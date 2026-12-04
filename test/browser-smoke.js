import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createServer } from "node:net";
import { deflateSync } from "node:zlib";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const { chromium } = await import(process.env.RPG_PLAYWRIGHT || "playwright-core");
const PREFIX = "/app/appstore-rpgmaker-player";
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "rpgmaker-browser-")));
const games = path.join(root, "games");
const state = path.join(root, "state");
const sampleFont = process.env.RPG_TEST_FONT;
const mzCompressed = JSON.stringify(deflateSync(Buffer.from('{"gold":20}'), { level: 1 }).toString("latin1"));
const toolFixtures = `
if (globalThis.fixtureMCenterPhases) fixtureMCenterPhases.push('game');
var Bitmap = class {
  drawText(text) { return text; }
  measureTextWidth(text) { return text.length; }
};
var Game_Party = class {
  constructor() { this.amount = 25; this.inventory = 5; }
  gold() { return this.amount; }
  maxGold() { return 9999; }
  gainGold(amount) { this.amount += amount; }
  maxItems() { return 999; }
  numItems() { return this.inventory; }
  gainItem(item, amount) { this.inventory += amount; }
  inBattle() { return false; }
};
var Game_Variables = class {
  constructor() { this.data = []; }
  value(id) { return this.data[id] || 0; }
  setValue(id, value) { this.data[id] = value; }
};
var Game_Switches = class {
  constructor() { this.state = []; }
  value(id) { return Boolean(this.state[id]); }
  setValue(id, value) { this.state[id] = value; }
};
var Game_Message = class {
  constructor() { this._texts = []; }
  clear() { this._texts = []; }
  allText() { return this._texts.join("\\n"); }
  add(text) { this._texts.push(text); document.body.dataset.gameText = text; }
};
var $gameMessage = new Game_Message();
var Window_RecList = class {
  is_valid_picture(id) { return id === 1; }
};
var Window_Message = class { canStart() { return $gameMessage._texts.length > 0; } };
var $gameParty = new Game_Party();
var $gameVariables = new Game_Variables();
var $gameSystem = { onBeforeSave() {} };
var $gameMap = { mapId: () => 1, events: () => [] };
var $gamePlayer = { x: 1, y: 2, reserveTransfer(...args) { this.destination = args; } };
var $dataMapInfos = [null, { id: 1, name: "Current map" }, { id: 2, name: "Harbor" }];
var $dataMap = { width: 10, height: 8, events: [] };
var $dataItems = [null, { id: 1, name: "Potion" }];
var $dataSystem = { variables: ["", "Counter"] };
var SceneManager = { calls: 0, updateScene() { this.calls++; } };
window.addEventListener("load", () => {
  DataManager.isItem = item => item === $dataItems[1];
  new Game_Message().add("Hello");
});
`;
const graphicsCode = `
var Graphics = {
  _width: 816, _height: 624, _realScale: 1,
  _updateRealScale() { this._realScale = 1; },
  _updateAllElements() {
    this._updateRealScale();
    canvas.style.width = this._width * this._realScale + "px";
    canvas.style.height = this._height * this._realScale + "px";
  },
  pageToCanvasX(x) { return Math.round((x - canvas.offsetLeft) / this._realScale); }
};
const canvas = document.createElement("canvas");
canvas.width = Graphics._width;
canvas.height = Graphics._height;
document.body.append(canvas);
window.addEventListener("load", () => Graphics._updateAllElements());
window.addEventListener("resize", () => Graphics._updateAllElements());
`;
const fontCode = mz => `
var Input = {
  keyMapper: { 13: "ok" }, gamepadMapper: { 0: "ok" }, _currentState: {},
  isPressed(key) { return Boolean(this._currentState[key]); },
  update() {
    if (this.isPressed("ok")) document.body.dataset.touchOk = "true";
    if (this.isPressed("pageup")) document.body.dataset.touchPageUp = "true";
    document.body.dataset.touchLeft = String(this.isPressed("left"));
    document.body.dataset.touchUp = String(this.isPressed("up"));
  }
};
window.addEventListener("load", () => setInterval(() => Input.update(), 16));
var Game_System = class {
  mainFontFace() { return "Game default, sans-serif"; }
  numberFontFace() { return "Game numbers, monospace"; }
};
$gameSystem = Object.assign(new Game_System(), $gameSystem);
var Window_Base = class {
  constructor() { this.contents = {}; }
  standardFontFace() { return "Game default, sans-serif"; }
  resetFontSettings() { this.contents.fontFace = ${mz ? "$gameSystem.mainFontFace()" : "this.standardFontFace()"}; }
};`;
const harborMap = JSON.stringify({ width: 16, height: 12, tilesetId: 1, data: Array(16 * 12 * 5).fill(1), events: [null, {
  id: 1, name: "Harbor Gate", note: "North pier marker", x: 4, y: 3, pages: [
    { image: { tileId: 0, characterName: "" }, trigger: 1, list: [{ code: 201, parameters: [0, 1, 2, 3, 0, 0] }] },
    { image: { tileId: 0, characterName: "Door" }, trigger: 0, list: [{ code: 201, parameters: [0, 1, 3, 3, 0, 0] }] }
  ]
}, { id: 2, name: "Bell on the same tile", x: 4, y: 3, pages: [] },
{ id: 3, name: "Other tile", x: 7, y: 6, pages: [] }] });
const tileCode = mz => `
var Tilemap = class {};
var $dataTilesets = [null, { tilesetNames: ["Fixture"], flags: [0, 0] }];
var ImageManager = {
  loadTileset() {
    const image = document.createElement("canvas");
    image.width = image.height = 48;
    const context = image.getContext("2d");
    context.fillStyle = "#19a536";
    context.fillRect(0, 0, 48, 48);
    return { isReady: () => true, canvas: image };
  }
};
${mz ? `Tilemap.prototype._addSpot = function(_, __, x, y) {
  this._lowerLayer.addRect(0, 0, 0, x * 48, y * 48, 48, 48);
};` : `Tilemap.prototype._paintTiles = function(_, __, x, y) {
  this._lowerBitmap.bltImage(this.bitmaps[0], 0, 0, 48, 48, x * 48, y * 48, 48, 48);
};`}`;
const mvCode = `
var LZString = { compressToBase64: value => btoa(value), decompressFromBase64: value => atob(value) };
var StorageManager = {};
var Scene_File = function(){};
Scene_File.prototype.onSavefileOk = function(){};
var Scene_Save = function(){};
Scene_Save.prototype.savefileId = () => 1;
Scene_Save.prototype.onSaveSuccess = () => document.body.dataset.saved = "true";
Scene_Save.prototype.onSaveFailure = () => document.body.dataset.saved = "failed";
var $gameSystem = { onBeforeSave(){} };
var DataManager = { saveGame(id) {
  StorageManager.saveToWebStorage(id, '{"gold":10}');
  StorageManager.saveToWebStorage(0, '[]');
  return true;
} };
window.addEventListener("load", () => {
  document.body.dataset.previous = StorageManager.loadFromWebStorage(1) || "";
  const xhr = new XMLHttpRequest();
  xhr.open("GET", "data/System.json");
  xhr.onload = () => document.body.dataset.title = JSON.parse(xhr.responseText).gameTitle;
  xhr.send();
  const image = new Image();
  image.onload = () => document.body.dataset.image = "true";
  image.src = "img/test.png";
  document.querySelector("button").onclick = () => new Scene_Save().onSavefileOk();
});`;
const mzCode = `
var pako = { inflate(data) {
  if (data instanceof Uint8Array && data.length !== ${mzCompressed}.length) throw new Error("invalid binary bytes");
} };
var StorageManager = { async saveObject(key) { await this.saveToForage(key, ${mzCompressed}); } };
var DataManager = {
  _globalInfo: [],
  saveGame(id) {
    return StorageManager.saveObject("file" + id, {}).then(() => {
      this._globalInfo[id] = { id };
      this.saveGlobalInfo();
      return 0;
    });
  }
};
document.querySelector("button").onclick = () => DataManager.saveGame(1).then(() => document.body.dataset.saved = "true");
window.addEventListener("load", async () => {
  if (await StorageManager.loadFromForage("file1") === ${mzCompressed}) document.body.dataset.restored = "true";
});
`;

async function put(base, name, data) {
  const file = path.join(base, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
}

let server;
let browser;
try {
  const mv = path.join(games, "MV");
  await put(mv, "index.html", `<html><body><button>Save</button><script src="js/rpg_core.js"></script></body></html>`);
  await put(mv, "js/rpg_core.js", mvCode + graphicsCode + toolFixtures + fontCode(false) + tileCode(false));
  await put(mv, "data/System.json", JSON.stringify({ gameTitle: "MV fixture", title1Name: "Game Cover", title2Name: "Title Frame" }));
  await put(mv, "data/Map002.json", harborMap);
  await put(mv, "data/Actors.json", JSON.stringify([null, { name: "Hello" }]));
  const testPNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==", "base64");
  await put(mv, "img/test.png", testPNG);
  await put(mv, "img/titles1/Game Cover.png", testPNG);
  await put(mv, "img/titles2/Title Frame.png", testPNG);
  const mz = path.join(games, "MZ");
  await put(games, "Archive fixture/Game.part1.rar", "");
  await put(games, "Archive fixture/Game.part2.rar", "");
  await put(mz, "package.json", JSON.stringify({ main: "web/play.html" }));
  await put(mz, "web/play.html", `<html><body><button>Save</button><script src="js/main.js"></script></body></html>`);
  await put(mz, "web/js/main.js", `
let xhrSucceeded = false;
const xhr = new XMLHttpRequest();
xhr.open("GET", document.currentScript.src);
xhr.onload = () => xhrSucceeded = xhr.status === 200;
xhr.send();
const script = document.createElement("script");
script.src = "js/rmmz_core.js";
script.async = false;
document.body.append(script);
window.addEventListener("load", () => {
  if (xhrSucceeded && typeof DataManager !== "undefined") document.body.dataset.ready = "true";
});`);
  await put(mz, "web/js/rmmz_core.js", mzCode + graphicsCode + toolFixtures + fontCode(true) + tileCode(true));
  await put(mz, "web/data/System.json", JSON.stringify({ gameTitle: "MZ fixture" }));
  await put(mz, "web/data/Map002.json", harborMap);
  await put(mz, "web/data/Actors.json", JSON.stringify([null, { name: "Hello" }]));
  await put(mz, "web/js/plugins.js", 'var $plugins=[{"name":"ExternMessage","status":true,"parameters":{"Csv File Path":"Questions/quiz.csv"}}];');
  await put(mz, "web/data/Questions/quiz.csv", Buffer.concat([
    Buffer.from("1,"), Buffer.from("93fa967b8cea", "hex"), Buffer.from(",Answer One,Answer Two,Answer Three,Answer Four,1,Explanation")
  ]));
  await put(mz, "web/js/plugins/data/talk/result_talks.tsv", "id\tactorId\ttext\n1\t2\tPlugin fixture text");
  if (sampleFont) {
    const bytes = await readFile(sampleFont);
    await put(mv, "fonts/game-fixture.ttf", bytes);
    await put(mz, "web/fonts/game-fixture.ttf", bytes);
  }
  await put(mz, "web/data/Map003.json", JSON.stringify({
    events: [{ pages: [{ list: Array.from({ length: 205 }, (_, index) => ({
      code: 401, parameters: [`Batch line ${index}`]
    })) }] }]
  }));
  const start = `
    import { createHandler, PREFIX } from "./app/server.js";
    import { createStore } from "./app/state.js";
    import { createListener } from "./app/listener.js";
    import { join } from "node:path";
    const [games, state] = process.argv.slice(1);
    const api = async (method, { path: files }) => method === "getUserAccessibleFolders"
      ? { paths: [] } : files.map(file => ({ path: file, readable: true }));
    const options = { games, state, api, store: createStore(state), access: () => listener };
    const direct = createHandler({ ...options, gateway: false });
    const listener = createListener(join(state, ".listener.json"), direct, PREFIX);
    const handler = createHandler(options);
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
      const headers = new Headers(req.headers);
      headers.set("x-trim-userid", "1000");
      headers.set("x-trim-isadmin", "true");
      return handler(new Request(req, { headers }));
    } });
    console.log(server.url.origin);
  `;
  server = spawn("bun", ["-e", start, games, state], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  const origin = await new Promise((resolve, reject) => {
    const lines = createInterface({ input: server.stdout });
    const timer = setTimeout(() => reject(new Error("Fixture server startup timed out")), 10000);
    server.once("error", error => { clearTimeout(timer); reject(error); });
    server.once("exit", code => { clearTimeout(timer); reject(new Error(`Fixture server exited with ${code}`)); });
    lines.once("line", line => { clearTimeout(timer); resolve(line); });
  });
  browser = await chromium.launch({
    executablePath: process.env.RPG_CHROMIUM || undefined,
    headless: true,
    args: ["--disable-gpu"]
  });
  const page = await browser.newPage({ locale: "zh-CN" });
  page.setDefaultTimeout(10000);
  async function selectTool(label, extra) {
    if (extra) await page.getByLabel("更多工具", { exact: true }).selectOption(extra);
    else await page.locator("#tools-tabs").getByRole("button", { name: label, exact: true }).click();
  }
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "Translator", { configurable: true, value: {
      async availability({ sourceLanguage, targetLanguage }) {
        return sourceLanguage === "ru" && targetLanguage === "zh" ? "unavailable" : "available";
      },
      async create() {
        globalThis.fixtureTranslatorStarts = (globalThis.fixtureTranslatorStarts || 0) + 1;
        if (globalThis.fixtureTranslationUnavailable) throw new Error("Fixture translator unavailable");
        return { async translate(text) { return "译：" + text; }, destroy() {} };
      }
    } });
  });
  await page.route("**/icon.png", route => route.fulfill({ status: 204, body: "" }));
  await page.route("**/trim-web-app.js", route => route.fulfill({
    contentType: "text/javascript",
    body: `export default class {
      isWeb = true; isStandaloneWeb = false;
      async ready() {}
      async getPlatformConfig() { return { language: "zh-CN" }; }
      async pickUserFile() { return "/mock-picker"; }
    }`
  }));
  page.on("pageerror", error => console.warn(error));
  page.on("console", message => { if (message.type() === "error") console.warn(message.text()); });
  await page.goto(`${origin}${PREFIX}/`);
  await page.getByRole("button", { name: "扫描应用目录" }).click();
  await page.locator("#status").getByText(/Archive fixture · 发现分卷压缩包/).waitFor();
  const libraryFilters = page.locator("#library-filters");
  await libraryFilters.waitFor();
  assert.deepEqual(await libraryFilters.evaluate(element => {
    const style = getComputedStyle(element);
    return [style.display, style.flexWrap, style.gap, style.alignItems];
  }), ["flex", "wrap", "8px", "end"]);
  const mvCard = page.locator(".game").filter({ hasText: "MV fixture" });
  const mzCard = page.locator(".game").filter({ hasText: "MZ fixture" });
  const changeLibraryMode = async mode => {
    await page.locator("#game-view-mode").selectOption(mode);
    await page.locator(`#library[data-view="${mode}"]`).waitFor();
  };
  await changeLibraryMode("list");
  assert.equal(await page.locator(".game-cover img").count(), 0);
  await page.reload();
  await page.locator('#library[data-view="list"]').waitFor();
  const coverSettings = page.locator("#game-cover-settings");
  await mvCard.getByRole("button", { name: "游戏设置" }).click();
  await coverSettings.getByText("游戏封面", { exact: true }).click();
  assert.match(await coverSettings.getByLabel("已提取的标题图").inputValue(), /title1\.png\n.*title2\.png$/u);
  await page.locator("#game-settings-close").click();
  await changeLibraryMode("cover");
  const modeCover = mvCard.locator(".game-cover");
  await modeCover.waitFor();
  const rect = await modeCover.boundingBox();
  assert(Math.abs(rect.width / rect.height - 4 / 3) < 0.02);
  await changeLibraryMode("auto");
  await mvCard.locator(".game-cover img").nth(1).waitFor();
  await page.waitForFunction(() => {
    const layers = [...document.querySelectorAll(".game.has-cover img")];
    return layers.length === 2 && layers.every(image => image.naturalWidth === 1);
  });
  const layerRects = await mvCard.locator(".game-cover img").evaluateAll(layers => layers.map(layer => layer.getBoundingClientRect().toJSON()));
  assert(layerRects[0].width > 10);
  assert.deepEqual(layerRects[0], layerRects[1]);
  await mzCard.getByRole("button", { name: "游戏设置" }).click();
  await coverSettings.getByText("游戏封面", { exact: true }).click();
  await coverSettings.getByLabel("封面图片").setInputFiles({ name: "custom.png", mimeType: "image/png", buffer: testPNG });
  await coverSettings.getByRole("button", { name: "上传封面" }).click();
  await coverSettings.getByText("已保存自定义封面。").waitFor();
  await page.locator("#game-settings-close").click();
  await page.locator(".game.has-cover").filter({ hasText: "MZ fixture" }).locator(".game-cover img").waitFor();
  await mzCard.getByRole("button", { name: "游戏设置" }).click();
  await coverSettings.getByText("游戏封面", { exact: true }).click();
  await coverSettings.getByRole("button", { name: "恢复默认封面" }).click();
  await coverSettings.getByText("已恢复默认封面。").waitFor();
  await page.locator("#game-settings-close").click();
  await mzCard.getByRole("button", { name: "游戏设置" }).click();
  const labels = page.locator("#game-metadata-settings");
  await labels.getByText("名称、标签与备注", { exact: true }).click();
  await labels.getByLabel("显示名称").fill("MZ Sandbox");
  await labels.getByLabel("标签（每行一个）").fill("待玩\n日本语");
  await labels.getByRole("button", { name: "保存游戏资料" }).click();
  await labels.getByText("已保存游戏资料。").waitFor();
  await page.locator("#game-settings-close").click();
  const renamedCard = page.locator(".game").filter({ hasText: "MZ Sandbox" });
  await page.locator("#game-tag-filter summary").click();
  await page.getByRole("checkbox", { name: "待玩", exact: true }).check();
  await page.getByRole("checkbox", { name: "日本语", exact: true }).check();
  await page.locator("#game-tag-match").selectOption("all");
  assert.equal(await mvCard.isVisible(), false);
  await page.getByLabel("搜索游戏").fill("MZ fixture");
  assert.equal(await renamedCard.isVisible(), true);
  await page.locator("#game-engine-filter").selectOption("MV");
  await page.getByText("没有匹配的游戏", { exact: true }).waitFor();
  await page.getByRole("button", { name: "清除筛选" }).click();
  assert.equal(await mvCard.isVisible(), true);
  const libraryResponse = await page.request.get(`${origin}${PREFIX}/api/library`);
  assert(libraryResponse.ok());
  const { games: registeredGames } = await libraryResponse.json();
  assert.equal(registeredGames.length, 2);
  await page.locator("#game-sort").selectOption("recent");
  assert.deepEqual(await page.locator(".game-title").allTextContents(),
    registeredGames.toReversed().map(({ displayTitle, title }) => displayTitle || title));
  await page.locator("#game-sort").selectOption("name");
  await renamedCard.getByRole("button", { name: "游戏设置" }).click();
  await labels.getByText("名称、标签与备注", { exact: true }).click();
  await labels.getByLabel("显示名称").clear();
  await labels.getByLabel("标签（每行一个）").clear();
  await labels.getByRole("button", { name: "保存游戏资料" }).click();
  await labels.getByText("已保存游戏资料。").waitFor();
  await page.locator("#game-settings-close").click();
  await mvCard.getByRole("button", { name: "游戏设置" }).click();
  await page.locator("#game-settings").waitFor();
  assert.match(await page.locator("#game-save-path").inputValue(), /MV fixture \[MV\]$/);
  assert.equal(await page.locator("#game-whitelist").isChecked(), true);
  await page.locator("#game-whitelist").uncheck();
  await page.getByRole("button", { name: "保存设置" }).click();
  await page.locator("#game-settings").waitFor({ state: "hidden" });
  await mvCard.getByRole("button", { name: "游戏设置" }).click();
  await page.locator("#game-settings").waitFor();
  assert.equal(await page.locator("#game-whitelist").isChecked(), false);
  await page.locator("#game-settings-close").click();
  if (sampleFont) {
    const font = { name: path.basename(sampleFont), mimeType: "application/octet-stream", buffer: await readFile(sampleFont) };
    for (const card of [mvCard, mzCard]) {
      await card.getByRole("button", { name: "游戏设置" }).click();
      await page.locator("#game-settings").waitFor();
      const input = page.locator("#game-font-file");
      await input.setInputFiles({ name: "invalid.ttf", mimeType: "font/ttf", buffer: Buffer.from("not a font") });
      await page.getByRole("button", { name: "上传并使用" }).click();
      await page.getByText("无法读取该字体", { exact: false }).waitFor();
      await input.setInputFiles(font);
      await page.getByRole("button", { name: "上传并使用" }).click();
      await page.getByText(`已启用 ${font.name}`).waitFor();
      await page.locator("#game-settings-close").click();
    }
    await page.reload();
  }
  for (const card of [mvCard, mzCard]) {
    await card.getByRole("button", { name: "游戏设置" }).click();
    const settings = page.locator("#game-settings");
    await settings.getByText("键盘与手柄映射", { exact: true }).click();
    await settings.getByLabel("按键动作").selectOption("shift");
    await settings.getByLabel("键盘按键").press("KeyP");
    await settings.getByRole("button", { name: "添加键盘映射" }).click();
    await settings.getByLabel("按键动作").selectOption("none");
    await settings.getByLabel("标准手柄按键").selectOption("gamepad:0");
    await settings.getByRole("button", { name: "添加手柄映射" }).click();
    await page.evaluate(() => {
      window.testPad = { index: 0, connected: true, mapping: "standard", axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
      Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => [window.testPad] });
    });
    await settings.getByRole("button", { name: "侦测手柄输入" }).click();
    await page.evaluate(() => { window.testPad.buttons[4] = { pressed: true, value: 1 }; });
    await settings.getByText(/已选中左肩键/).waitFor();
    assert.equal(await settings.getByLabel("标准手柄按键").inputValue(), "gamepad:4");
    await page.evaluate(() => { window.testPad.buttons[4] = { pressed: false, value: 0 }; });
    await settings.getByRole("button", { name: "依次绑定四方向" }).click();
    for (const [direction, axis, value] of [["上", 3, -1], ["下", 3, 1], ["左", 2, -1], ["右", 2, 1]]) {
      await settings.getByText(`请按或拨动${direction}，然后松开。`).waitFor();
      await page.evaluate(async ([axis, value]) => {
        window.testPad.axes = [0, 0, 0, 0];
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        window.testPad.axes[axis] = value;
      }, [axis, value]);
    }
    for (const label of ["上", "下", "左", "右"]) {
      await settings.getByRole("button", { name: `移除手柄 右摇杆${label}的映射` }).waitFor();
    }
    await page.evaluate(() => { delete navigator.getGamepads; delete window.testPad; });
    await settings.getByLabel("工具动作").selectOption("speed");
    await settings.getByLabel("快捷键").selectOption("80");
    await settings.getByRole("button", { name: "添加工具快捷键" }).click();
    await settings.getByLabel("触屏按钮").selectOption("4");
    await settings.getByLabel("触屏动作").selectOption("pageup");
    await settings.getByRole("button", { name: "添加触屏映射" }).click();
    await settings.getByRole("button", { name: "保存映射" }).click();
    await settings.getByText("已保存映射，下次启动生效。").waitFor();
    await page.locator("#game-settings-close").click();
  }
  await mzCard.getByRole("button", { name: "游戏设置" }).click();
  const layoutEditor = page.locator("#game-touch-layout");
  await layoutEditor.getByText("触屏布局", { exact: true }).click();
  await layoutEditor.getByRole("button", { name: "载入摇杆布局" }).click();
  await layoutEditor.getByLabel("横向位置（%）").fill("7");
  await layoutEditor.getByLabel("摇杆死区（%）").fill("30");
  await layoutEditor.getByLabel("布局名称").fill("八向手柄");
  await layoutEditor.getByLabel("背景颜色").fill("#173456");
  await layoutEditor.getByRole("button", { name: "保存触屏布局" }).click();
  await layoutEditor.getByText("已保存布局，下次启动生效。").waitFor();
  await layoutEditor.getByRole("button", { name: "复制布局" }).click();
  assert.equal(await layoutEditor.getByLabel("布局名称").inputValue(), "八向手柄 副本");
  await layoutEditor.getByLabel("方向数").selectOption("4");
  await layoutEditor.getByRole("button", { name: "保存触屏布局" }).click();
  await layoutEditor.getByText("当前启用 · 八向手柄 副本", { exact: true }).waitFor();
  await layoutEditor.getByLabel("触屏布局方案").selectOption({ label: "八向手柄" });
  await layoutEditor.getByRole("button", { name: "启用选中布局" }).click();
  await layoutEditor.getByText("当前启用 · 八向手柄", { exact: true }).waitFor();
  await page.locator("#game-settings-close").click();
  const checkFont = async (custom = Boolean(sampleFont)) => {
    const runner = await (await page.locator("iframe").elementHandle()).contentFrame();
    const face = await runner.evaluate(() => {
      const window = new Window_Base();
      window.resetFontSettings();
      return [window.contents.fontFace, $gameSystem.numberFontFace(),
        [...document.fonts].some(font => font.family === "RPGGameLibraryCustomFont" && font.status === "loaded")];
    });
    const prefix = custom ? "RPGGameLibraryCustomFont, " : "";
    assert.deepEqual(face, [prefix + "Game default, sans-serif", prefix + "Game numbers, monospace", custom]);
    if (sampleFont) {
      const loaded = await runner.evaluate(async () => {
        const face = new FontFace("GameFixtureFont", "url(fonts/game-fixture.ttf)");
        await face.load();
        document.fonts.add(face);
        return [...document.fonts].some(font => font.family === "GameFixtureFont" && font.status === "loaded");
      });
      assert(loaded);
    }
  };
  const checkControls = async (custom = true) => {
    const runner = await (await page.locator("iframe").elementHandle()).contentFrame();
    assert.deepEqual(await runner.evaluate(() => [Input.keyMapper[13], Input.keyMapper[80], Input.gamepadMapper[0]]),
      ["ok", custom ? "shift" : undefined, custom ? undefined : "ok"]);
  };
  const checkTouch = async (custom = false) => {
    const frame = page.frameLocator("iframe");
    const panel = page.locator("#touch-controls");
    const toggle = page.getByRole("button", { name: "触屏按键" });
    assert.equal(await panel.isVisible(), false);
    await toggle.click();
    await panel.getByRole("button", { name: "确认" }).click();
    await frame.locator('body[data-touch-ok="true"]').waitFor();
    await panel.getByRole("button", { name: "上一页" }).click();
    await frame.locator('body[data-touch-page-up="true"]').waitFor();
    if (custom) {
      const stick = panel.getByRole("button", { name: /虚拟摇杆/ });
      assert.equal(await stick.evaluate(node => getComputedStyle(node).backgroundColor), "rgb(23, 52, 86)");
      const bounds = await stick.boundingBox();
      const x = bounds.x + bounds.width / 2;
      const y = bounds.y + bounds.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await frame.locator('body[data-touch-left="false"][data-touch-up="false"]').waitFor();
      await page.mouse.move(x - bounds.width * 0.32, y - bounds.height * 0.32);
      await frame.locator('body[data-touch-left="true"][data-touch-up="true"]').waitFor();
      await page.mouse.up();
      await frame.locator('body[data-touch-left="false"][data-touch-up="false"]').waitFor();
    } else {
      const left = await panel.getByRole("button", { name: "左" }).boundingBox();
      await page.mouse.move(left.x + left.width / 2, left.y + left.height / 2);
      await page.mouse.down();
      await frame.locator('body[data-touch-left="true"]').waitFor();
      await page.mouse.up();
      await frame.locator('body[data-touch-left="false"]').waitFor();
    }
    await toggle.click();
    await panel.waitFor({ state: "hidden" });
  };
  const clickPlay = title => page.locator(".game").filter({ hasText: title }).getByRole("button", { name: "开始游戏" }).click();
  const checkTitleTools = async runner => {
    await runner.evaluate(() => {
      globalThis.Scene_Title = class Scene_Title {};
      SceneManager._scene = new Scene_Title();
    });
    await page.getByRole("button", { name: "游戏工具" }).click();
    const tools = page.locator("#runtime-tools");
    await tools.getByText("开始游戏或读档后可修改进度。", { exact: true }).waitFor();
    assert(await tools.getByRole("button", { name: "打开存档备份库", exact: true }).isEnabled());
    assert(await tools.getByRole("button", { name: "立即备份当前游玩进度", exact: true }).isDisabled());
    await tools.getByRole("button", { name: "关闭", exact: true }).click();
    await runner.evaluate(() => {
      delete SceneManager._scene;
      delete globalThis.Scene_Title;
    });
  };
  const checkTools = async traceFixture => {
    const runner = await (await page.locator("iframe").elementHandle()).contentFrame();
    await checkTitleTools(runner);
    await page.locator("iframe").focus();
    await page.keyboard.press("Alt+Shift+KeyP");
    await runner.waitForFunction(() => {
      const previous = SceneManager.calls;
      SceneManager.updateScene();
      return SceneManager.calls === previous + 2;
    });
    await page.keyboard.press("Alt+Shift+KeyP");
    await runner.waitForFunction(() => {
      const previous = SceneManager.calls;
      SceneManager.updateScene();
      return SceneManager.calls === previous + 1;
    });
    await page.getByRole("button", { name: "游戏工具" }).click();
    const tools = page.locator("#runtime-tools");
    const isRecollectionAvailable = () => runner.evaluate(() => new Window_RecList().is_valid_picture(2));
    assert.equal(await isRecollectionAvailable(), false);
    await tools.getByRole("button", { name: "解锁本次回想浏览", exact: true }).click();
    await tools.getByRole("button", { name: "恢复回想锁定", exact: true }).waitFor();
    assert.equal(await isRecollectionAvailable(), true);
    await tools.getByRole("button", { name: "恢复回想锁定", exact: true }).click();
    await tools.getByRole("button", { name: "解锁本次回想浏览", exact: true }).waitFor();
    assert.equal(await isRecollectionAvailable(), false);
    await runner.evaluate(() => {
      $gameMap._interpreter = {
        _index: 1,
        _list: [{ code: 101 }, { code: 401, indent: 1, parameters: ["Gate description"] }],
        isRunning() { return true; },
        eventId() { return 3; },
        currentCommand() { return this._list[this._index]; }
      };
    });
    await selectTool(null, "interpreter");
    await tools.getByRole("button", { name: "查看指令" }).click();
    await tools.locator("#tools-tabs").getByRole("button", { name: /^事件解释器 · .+/, pressed: true }).waitFor();
    const currentCommand = tools.locator('.event-command[aria-current="step"]');
    await currentCommand.getByText("2. 文章内容（401）").waitFor();
    assert.match(await currentCommand.textContent(), /Gate description/);
    await runner.evaluate(() => { $gameMap._interpreter = null; });
    await runner.evaluate(() => {
      $dataSystem.switches = [null, "Gate"];
      window.$gameSwitches = new Game_Switches();
      const eventPage = { conditions: { switch1Valid: true, switch1Id: 1 } };
      const event = { x: 2, y: 1, _pageIndex: -1, eventId: () => 3,
        event: () => ({ name: "Gate fixture", pages: [eventPage] }),
        meetsConditions: () => $gameSwitches.value(1) };
      $gameMap.events = () => [event];
      $gameMap.event = () => event;
    });
    await selectTool(null, "events");
    await tools.getByRole("button", { name: "查看条件" }).click();
    page.once("dialog", confirmation => confirmation.accept());
    await tools.getByRole("button", { name: "满足第 1 页条件" }).click();
    await runner.waitForFunction(() => $gameSwitches.value(1));
    await runner.evaluate(() => { $gameMap.events = () => []; });
    await selectTool("主页");
    await runner.evaluate(() => { DataManager.maxSavefiles = () => 20; });
    await tools.locator("#tools-refresh").click();
    const originalGoldInput = await tools.getByLabel("金钱").elementHandle();
    const overview = tools.locator('#tools-content[data-section="overview"]');
    assert.deepEqual(await overview.locator(".tool-home-column").evaluateAll(columns =>
      columns.map(column => [...column.children].map(node => node.dataset.group))),
    [["switches", "scenes", "recovery", "raw", "audio"], ["resources", "battle", "speed", "display"]]);
    const checkHomeColumns = stacked => {
      const columns = document.querySelectorAll('#tools-content[data-section="overview"] .tool-home-column');
      if (columns.length !== 2) return false;
      const [first, second] = [...columns].map(column => column.getBoundingClientRect());
      return first.width > 0 && second.width > 0 && (stacked
        ? Math.abs(first.x - second.x) < 1 && second.y >= first.bottom - 1
        : Math.abs(first.y - second.y) < 1 && second.x >= first.right - 1);
    };
    await page.waitForFunction(checkHomeColumns, false);
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 760 });
    await page.waitForFunction(checkHomeColumns, true);
    await page.setViewportSize(desktop);
    await overview.locator('[data-group="quick"]').getByRole("button", { name: "打开存档备份库" }).waitFor();
    await overview.locator('[data-group="quick"]').getByRole("button", { name: "立即备份当前游玩进度" }).waitFor();
    const autoSave = overview.getByRole("checkbox", { name: "启用自动保存", exact: true });
    page.once("dialog", confirmation => confirmation.accept());
    await autoSave.check();
    await autoSave.uncheck();
    assert(await overview.locator('[data-group="recovery"]').getByRole("button", { name: "恢复画面淡入" }).isVisible());
    assert(await overview.getByRole("button", { name: "重试资源加载" }).isDisabled());
    assert(await overview.getByRole("button", { name: "战斗胜利" }).isDisabled());
    const throughToggle = overview.locator('[data-group="switches"]').getByRole("checkbox", { name: "穿墙", exact: true });
    await throughToggle.check();
    await throughToggle.uncheck();
    await tools.getByLabel("游戏速度").selectOption("2");
    await tools.locator(".tool-row").filter({ hasText: "游戏速度" }).getByRole("button", { name: "应用" }).click();
    await runner.waitForFunction(() => {
      const previous = SceneManager.calls;
      SceneManager.updateScene();
      return SceneManager.calls === previous + 2;
    });
    await originalGoldInput.waitForElementState("hidden");
    await tools.getByText("更多设置", { exact: true }).click();
    const playback = page.waitForResponse(response => response.url().endsWith("/play-preset") && response.request().method() === "POST");
    await tools.getByRole("button", { name: "保存游玩方案" }).click();
    assert.equal((await (await playback).json()).preset.speed, 2);
    const speedControl = tools.locator(".tool-row").filter({ hasText: /^游戏速度/ });
    await speedControl.locator("select").selectOption("1");
    await speedControl.getByRole("button", { name: "应用" }).click();
    await tools.getByRole("button", { name: "恢复游玩方案" }).click();
    await runner.waitForFunction(() => {
      const previous = SceneManager.calls;
      SceneManager.updateScene();
      return SceneManager.calls === previous + 2;
    });
    await tools.getByLabel("金钱").fill("345");
    await tools.getByRole("button", { name: "锁定", exact: true }).click();
    await tools.getByRole("button", { name: "解锁", exact: true }).waitFor();
    assert.equal(await runner.evaluate(() => { $gameParty.gainGold(-10); return $gameParty.gold(); }), 345);
    const savedLocks = page.waitForResponse(response => response.url().endsWith("/lock-preset") && response.request().method() === "POST");
    await tools.getByRole("button", { name: "保存锁定方案" }).click();
    assert.deepEqual((await (await savedLocks).json()).locks, [{ section: "gold", id: 0, value: 345 }]);
    await tools.getByRole("button", { name: "解锁", exact: true }).click();
    await tools.getByText("已锁定 0 项", { exact: true }).waitFor();
    await runner.evaluate(() => $gameParty.gainGold(-10));
    await tools.getByRole("button", { name: "恢复锁定方案" }).click();
    await tools.getByText("已锁定 1 项", { exact: true }).waitFor();
    assert.equal(await runner.evaluate(() => { $gameParty.gainGold(-10); return $gameParty.gold(); }), 345);
    await tools.getByText("MTool 锁定文件", { exact: true }).click();
    const nativeLocks = (name, value) => ({ name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(value)) });
    const importLocks = tools.getByRole("button", { name: "一并导入 MTool 锁定", exact: true });
    const pickLocks = tools.getByLabel("MTool 变量和开关锁定文件");
    await pickLocks.setInputFiles([
      nativeLocks("varLock.json", [{ id: 1, lockVal: 12, LockIdFSave: 1 }]),
      nativeLocks("swLock.json", [{ id: 1, lockVal: false, LockIdFSave: 1 }])
    ]);
    page.once("dialog", dialog => dialog.accept());
    await importLocks.click();
    await tools.getByText("已锁定 3 项", { exact: true }).waitFor();
    assert.deepEqual(await runner.evaluate(() => {
      $gameParty.gainGold(5);
      $gameVariables.setValue(1, 99);
      $gameSwitches.setValue(1, true);
      return [$gameParty.gold(), $gameVariables.value(1), $gameSwitches.value(1)];
    }), [345, 12, false]);
    const archiveDownload = page.waitForEvent("download");
    await tools.getByRole("button", { name: "导出 MTool 锁定 ZIP", exact: true }).click();
    const lockArchive = await archiveDownload;
    assert.equal(lockArchive.suggestedFilename(), "MTool-locks.zip");
    await put(traceFixture, "varLock.json", "[]");
    await put(traceFixture, "swLock.json", '[{"id":1,"lockVal":true,"LockIdFSave":1}]');
    const attached = tools.getByRole("button", { name: "读取附带的 MTool 锁定", exact: true });
    page.once("dialog", dialog => dialog.accept());
    await attached.click();
    await tools.getByText("已锁定 2 项", { exact: true }).waitFor();
    assert.equal(await runner.evaluate(() => { $gameSwitches.setValue(1, false); return $gameSwitches.value(1); }), true);
    await pickLocks.setInputFiles({ name: lockArchive.suggestedFilename(), mimeType: "application/zip",
      buffer: await readFile(await lockArchive.path()) });
    page.once("dialog", dialog => dialog.accept());
    await importLocks.click();
    await tools.getByText("已锁定 3 项", { exact: true }).waitFor();
    assert.deepEqual(await runner.evaluate(() => {
      $gameParty.gainGold(5);
      $gameVariables.setValue(1, 99);
      $gameSwitches.setValue(1, true);
      return [$gameParty.gold(), $gameVariables.value(1), $gameSwitches.value(1)];
    }), [345, 12, false]);
    page.once("dialog", dialog => dialog.accept());
    await attached.click();
    await tools.getByText("已锁定 2 项", { exact: true }).waitFor();
    await selectTool("变量");
    const variableTable = tools.getByRole("table", { name: "变量", exact: true });
    await variableTable.waitFor();
    assert.deepEqual(await variableTable.getByRole("columnheader").allTextContents(), ["锁定", "名称", "值"]);
    await tools.getByRole("button", { name: "变量", pressed: true }).waitFor();
    const toolbar = tools.locator("#tools-toolbar");
    await toolbar.getByRole("textbox", { name: "搜索" }).waitFor();
    await toolbar.getByRole("button", { name: "保存锁定状态", exact: true }).waitFor();
    await toolbar.getByRole("button", { name: "读取锁定状态", exact: true }).waitFor();
    const variable = variableTable.getByLabel("当前值");
    await variable.fill("76");
    await variable.press("Enter");
    await runner.waitForFunction(() => $gameVariables.value(1) === 76);
    await tools.getByText("快捷数值", { exact: true }).click();
    await tools.getByRole("button", { name: "99999", exact: true }).click();
    await runner.waitForFunction(() => $gameVariables.value(1) === 99999);
    await variable.fill("99");
    await variable.press("Escape");
    assert.equal(await variable.inputValue(), "99999");
    assert.equal(await runner.evaluate(() => $gameVariables.value(1)), 99999);
    const openLockFile = page.waitForEvent("filechooser");
    await toolbar.getByRole("button", { name: "读取锁定状态", exact: true }).click();
    const lockChooser = await openLockFile;
    page.once("dialog", dialog => dialog.accept());
    await lockChooser.setFiles(nativeLocks("varLock.json", [{ id: 1, lockVal: 29, LockIdFSave: 1 }]));
    await runner.waitForFunction(() => $gameVariables.value(1) === 29);
    await variableTable.locator(".tool-value-locked").waitFor();
    const saveLockFile = page.waitForEvent("download");
    await toolbar.getByRole("button", { name: "保存锁定状态", exact: true }).click();
    const exportedLock = await saveLockFile;
    assert.equal(exportedLock.suggestedFilename(), "varLock.json");
    assert.deepEqual(JSON.parse(await readFile(await exportedLock.path(), "utf8")), [{ id: 1, lockVal: 29, LockIdFSave: 1 }]);
    await selectTool("开关");
    const gameSwitch = tools.getByRole("table", { name: "开关", exact: true }).getByLabel("当前值").first();
    await gameSwitch.uncheck();
    await runner.waitForFunction(() => !$gameSwitches.value(1));
    await gameSwitch.check();
    await runner.waitForFunction(() => $gameSwitches.value(1));
    await selectTool("物品");
    await tools.getByRole("button", { name: "#1 Potion", exact: true }).click();
    const itemDetails = tools.getByRole("region", { name: "所选物品详情" });
    await itemDetails.getByRole("button", { name: "1", exact: true }).click();
    await runner.waitForFunction(() => $gameParty.numItems($dataItems[1]) === 1);
    await page.waitForFunction(() => document.querySelector("#tools-content input[type=number]")?.value === "1");
    await itemDetails.getByRole("button", { name: "+1", exact: true }).click();
    await runner.waitForFunction(() => $gameParty.numItems($dataItems[1]) === 2);
    await tools.getByLabel("当前值").fill("8");
    await tools.getByRole("checkbox", { name: /锁定 #1 Potion/ }).check();
    await runner.waitForFunction(() => $gameParty.numItems($dataItems[1]) === 8);
    await tools.locator(".tool-value-locked").waitFor();
    assert(await tools.getByRole("button", { name: "1", exact: true }).isDisabled());
    assert.equal(await runner.evaluate(() => {
      $gameParty.gainItem($dataItems[1], -1);
      return $gameParty.numItems($dataItems[1]);
    }), 8);
    await runner.evaluate(() => {
      for (let id = 2; id <= 82; id++) {
        $dataItems[id] = { id, name: `Bonus item ${id}` };
        $dataSystem.variables[id] = `Variable ${id}`;
        $dataSystem.switches[id] = `Switch ${id}`;
      }
    });
    await tools.locator("#tools-refresh").click();
    await tools.getByRole("button", { name: "#82 Bonus item 82", exact: true }).waitFor();
    assert.equal(await tools.getByRole("button", { name: "下一页", exact: true }).count(), 0);
    await selectTool("变量");
    const variableColumns = tools.locator(".tool-value-columns table");
    await variableColumns.nth(1).getByText("#82 Variable 82", { exact: true }).waitFor();
    assert.equal(await variableColumns.locator("tbody tr").count(), 82);
    await selectTool("开关");
    const switchColumns = tools.locator(".tool-value-columns table");
    await switchColumns.nth(1).getByText("#82 Switch 82", { exact: true }).waitFor();
    await runner.evaluate(() => {
      $dataItems.length = $dataSystem.variables.length = $dataSystem.switches.length = 2;
      $gameParty.members = () => [];
      const hero = {
        actorId: () => 2, name() { return this._name; }, _name: "Reserve hero", setName(name) { this._name = name; },
        nickname: () => "", profile: () => "Reserve actor",
        _classId: 1, currentClass() { return { id: this._classId }; }, changeClass(id) { this._classId = id; },
        hp: 28, setHp(hp) { this.hp = Math.min(hp, this.mhp); }, mp: 5, tp: 0, level: 1, currentExp: () => 0,
        mhp: 28, mmp: 5, maxTp: () => 100, maxLevel: () => 99,
        _paramPlus: Array(8).fill(0), param(id) { return 28 + this._paramPlus[id]; },
        paramMin: () => 1, paramMax: () => 999, addParam(id, amount) { this._paramPlus[id] += amount; },
        learned: false, isLearnedSkill() { return this.learned; }, learnSkill() { this.learned = true; }
      };
      globalThis.$gameActors = { _data: [null, null, hero], actor: id => id === 2 ? hero : null };
      globalThis.$dataActors = [null, null, { id: 2, name: "Reserve hero" }];
      for (let id = 3; id <= 80; id++) $dataActors[id] = { id, name: `Reserve ${id}` };
      globalThis.$dataClasses = [null, { id: 1, name: "Scout" }, { id: 2, name: "Mage" }];
      globalThis.$dataSkills = [null, { id: 1, name: "Observe" }];
    });
    await selectTool("角色");
    await tools.getByRole("button", { name: "#80 Reserve 80", exact: true }).waitFor();
    assert.equal(await tools.locator(".tool-actor-roster").evaluate(element => getComputedStyle(element).overflowY), "visible");
    await tools.getByRole("button", { name: "#2 Reserve hero" }).click();
    const actorDetails = tools.getByRole("region", { name: "角色详情" });
    assert.equal(await actorDetails.getByLabel("职业").inputValue(), "1");
    const rosterSearch = tools.getByLabel("搜索角色");
    assert(await rosterSearch.evaluate(el => Boolean(el.closest(".tool-split-list"))));
    await actorDetails.getByLabel("职业").selectOption("2");
    await runner.waitForFunction(() => $gameActors.actor(2)._classId === 2);
    const hp = actorDetails.getByLabel("HP", { exact: true });
    await hp.fill("35");
    await hp.press("Enter");
    await page.waitForFunction(() => document.querySelector('#tools-content input[aria-label="HP"]')?.value === "28");
    const actorName = actorDetails.getByLabel("角色名");
    await actorName.fill("Reserve mage");
    await actorName.press("Enter");
    await tools.getByRole("button", { name: "#2 Reserve mage" }).waitFor();
    await rosterSearch.fill("unmatched");
    await tools.getByText("没有匹配的角色。", { exact: true }).waitFor();
    assert.equal(await actorName.inputValue(), "Reserve mage");
    await rosterSearch.clear();
    await actorDetails.getByRole("button", { name: "属性", exact: true }).click();
    await actorDetails.getByRole("table", { name: "角色属性" }).waitFor();
    await actorDetails.getByRole("button", { name: "+1", exact: true }).first().click();
    await runner.waitForFunction(() => $gameActors.actor(2)._paramPlus[0] === 1);
    const bonusHp = actorDetails.getByLabel("最大 HP 加值");
    await bonusHp.fill("7");
    await actorDetails.getByRole("button", { name: "+1", exact: true }).first().click();
    await runner.waitForFunction(() => $gameActors.actor(2)._paramPlus[0] === 8);
    await actorDetails.getByRole("button", { name: "技能", exact: true }).click();
    const skills = page.getByRole("dialog", { name: "技能", exact: true });
    await skills.getByLabel("1. Observe").check();
    await runner.waitForFunction(() => $gameActors.actor(2).learned);
    await skills.getByRole("button", { name: "关闭", exact: true }).click();
    await selectTool("数据锁定");
    await tools.getByRole("button", { name: "打开新的搜索", exact: true }).click();
    await tools.getByRole("button", { name: /^搜索 \d+$/, pressed: true }).waitFor();
    await tools.getByLabel("搜索游戏中的值").fill("28");
    await tools.getByRole("button", { name: "开始新搜索", exact: true }).click();
    await tools.getByText(/^匹配 \d+ 项/).waitFor();
    await tools.getByRole("button", { name: "关闭搜索页", exact: true }).click();
    await tools.getByRole("button", { name: "数据锁定", pressed: true }).waitFor();
    await selectTool("手柄");
    const inlineMapping = tools.getByRole("region", { name: "键盘与手柄映射" });
    await inlineMapping.getByLabel("按键动作").waitFor();
    await inlineMapping.getByRole("button", { name: "侦测手柄输入" }).waitFor();
    await inlineMapping.getByRole("button", { name: "保存映射" }).waitFor();
    assert(!await page.locator("#game-settings").isVisible());
    await inlineMapping.getByLabel("手柄预设").selectOption({ label: "Switch Pro" });
    const controller = inlineMapping.getByRole("group", { name: "Switch Pro 手柄按键示意图" });
    await controller.getByRole("button", { name: "右方键 A 确认", exact: true }).click();
    assert.equal(await inlineMapping.getByLabel("标准手柄按键").inputValue(), "gamepad:1");
    await inlineMapping.getByRole("button", { name: "载入预设", exact: true }).click();
    await inlineMapping.getByRole("button", { name: "移除手柄 右侧键（B / ○）的映射" }).waitFor();
    await inlineMapping.getByRole("button", { name: "新建空白方案", exact: true }).click();
    assert.equal(await inlineMapping.getByRole("button", { name: /移除.+的映射/ }).count(), 0);
    await inlineMapping.getByLabel("方案名称").fill("测试空白方案");
    await inlineMapping.getByRole("button", { name: "保存自定义方案" }).click();
    await inlineMapping.getByText("当前方案：测试空白方案", { exact: true }).waitFor();
    page.once("dialog", dialog => dialog.accept());
    await inlineMapping.getByRole("button", { name: "删除所选方案" }).click();
    await inlineMapping.getByLabel("已保存方案").getByRole("option", { name: /测试空白方案/ }).waitFor({ state: "detached" });
    await runner.evaluate(() => {
      globalThis.JsonEx = { stringify: JSON.stringify };
      globalThis.ConfigManager = { makeData: () => ({ enabled: true }) };
      globalThis.Scene_Map = class {};
      SceneManager._scene = new Scene_Map();
      DataManager.makeSaveContents = () => ({ wrapped: { array: ["value", 4, true, null] } });
    });
    await selectTool("数据修改");
    const jsonTree = tools.getByRole("region", { name: "JSON 树" });
    await jsonTree.getByText('"wrapped"', { exact: true }).click();
    await jsonTree.getByText('"array"', { exact: true }).click();
    await jsonTree.locator(".json-string").getByText('"value"', { exact: true }).waitFor();
    await jsonTree.locator(".json-number").getByText("4", { exact: true }).waitFor();
    await jsonTree.getByText('"wrapped"', { exact: true }).click();
    await jsonTree.locator(".json-number").getByText("4", { exact: true }).waitFor({ state: "hidden" });
    await tools.getByLabel("数据编辑方式").selectOption("json");
    await tools.locator(".tool-json-highlight .json-key").getByText('"wrapped"', { exact: true }).waitFor();
    await tools.getByLabel("游戏数据 JSON").fill('{"test":false}');
    await tools.locator(".tool-json-highlight .json-literal").getByText("false", { exact: true }).waitFor();
    await runner.evaluate(() => {
      globalThis.$dataCommonEvents = [];
      $dataCommonEvents[4] = { list: [
        { code: 119, indent: 0, parameters: ["depart"] },
        { code: 355, indent: 0, parameters: ["unused route fixture"] },
        { code: 118, indent: 0, parameters: ["depart"] },
        { code: 201, indent: 0, parameters: [0, 2, 1, 1, 0, 0] }
      ] };
      $dataMap.events = [null, { id: 1, name: "Ferry", x: 2, y: 2, pages: [{
        trigger: 0, priorityType: 0, conditions: {}, list: [
          { code: 117, indent: 0, parameters: [4] }
        ]
      }] }];
      $gameMap.isPassable = () => true;
    });
    await selectTool("地图");
    await tools.getByLabel("地图", { exact: true }).waitFor();
    assert.equal(await tools.locator("#tools-search").isVisible(), false);
    await tools.getByText("地图缓存", { exact: true }).click();
    await tools.getByRole("button", { name: "预缓存地图", exact: true }).click();
    await tools.getByText(/当前会话已缓存 1 张地图.*已检查 2 \/ 2 张，跳过 1 张/).waitFor();
    let unbufferedMapReads = 0;
    const inspectMapRead = request => {
      const url = new URL(request.url());
      if (url.pathname.endsWith("/asset") && url.searchParams.get("file")?.endsWith("/Map002.json") &&
          !url.searchParams.has("prefetch")) unbufferedMapReads++;
    };
    page.on("request", inspectMapRead);
    assert.equal(await runner.evaluate(async () => (await (await fetch("data/Map002.json")).json()).width), 16);
    assert.equal(unbufferedMapReads, 0);
    await tools.getByRole("button", { name: "清除地图缓存" }).click();
    await tools.getByText("当前会话已缓存 0 张地图。", { exact: true }).waitFor();
    assert.equal(await runner.evaluate(async () => (await (await fetch("data/Map002.json")).json()).width), 16);
    assert.equal(unbufferedMapReads, 1);
    page.off("request", inspectMapRead);
    await tools.getByLabel("地图", { exact: true }).selectOption("2");
    const map = tools.locator(".tool-map-pane > .tool-entry");
    await map.getByRole("button", { name: "查询路线", exact: true }).click();
    await map.getByText(/Current map \(2, 1\) · Ferry/).waitFor().catch(async error => {
      throw new Error(`Map route did not render: ${await map.locator(".tool-list").first().textContent()}`, { cause: error });
    });
    await map.getByText(/确定键 → Harbor \(1, 1\)/).waitFor();
    await map.getByText("站位 (2, 1) · 步行 2 格", { exact: true }).waitFor();
    assert.equal(await runner.evaluate(() => $gamePlayer.destination), undefined);
    await runner.evaluate(() => {
      const ferry = $dataMap.events[1];
      $dataSystem.switches.push("Ferry Closed");
      const value = $gameSwitches.value.bind($gameSwitches);
      $gameSwitches.value = id => id === 2 ? false : value(id);
      ferry.pages[0].conditions = { switch1Valid: true, switch1Id: 2 };
    });
    await map.getByRole("button", { name: "查询路线", exact: true }).click();
    await map.getByText("满足所列条件后，可尝试以下路线。", { exact: true }).waitFor();
    await map.getByText("入口条件 开关 #2 · 关 → 开", { exact: true }).waitFor();
    assert.equal(await runner.evaluate(() => $gameSwitches.value(2)), false);
    await tools.getByLabel("搜索此地图事件").fill("pier marker");
    await map.getByRole("button", { name: "#1 Harbor Gate", exact: true }).click();
    await map.getByText("North pier marker", { exact: true }).waitFor();
    await map.getByRole("button", { name: "填入坐标", exact: true }).click();
    assert.equal(await map.getByLabel("X", { exact: true }).inputValue(), "4");
    assert.equal(await map.getByLabel("Y", { exact: true }).inputValue(), "3");
    await map.getByRole("button", { name: "事件解释器", exact: true }).nth(1).click();
    await tools.locator("#tools-tabs").getByRole("button", { name: "事件解释器 · Harbor Gate", exact: true, pressed: true }).waitFor();
    await tools.getByText("Current map (3, 3)", { exact: true }).waitFor();
    await tools.getByRole("button", { name: "关闭解释器", exact: true }).click();
    await map.getByRole("button", { name: "打开事件迷你地图", exact: true }).click();
    await tools.locator("#tools-tabs").getByRole("button", { name: "地图Ex", pressed: true }).waitFor();
    const canvas = map.locator("canvas");
    const tileEvents = map.getByRole("region", { name: "所选区块事件" });
    async function clickTile(x, y) {
      const bounds = await canvas.boundingBox();
      await canvas.click({ position: { x: bounds.width * (x + 0.5) / 16, y: bounds.height * (y + 0.5) / 12 } });
    }
    assert((await tools.boundingBox()).width >= 1000);
    await clickTile(4, 3);
    await tileEvents.getByRole("status").getByText("区块 (4, 3) · 2 个事件").waitFor();
    const mapBox = await map.locator(".map-view").boundingBox();
    const inspectorBox = await map.locator(".map-inspector").boundingBox();
    assert(inspectorBox.x >= mapBox.x + mapBox.width && inspectorBox.y === mapBox.y);
    await tileEvents.getByText("#1 Harbor Gate", { exact: true }).waitFor();
    await tileEvents.getByText("#2 Bell on the same tile", { exact: true }).waitFor();
    await tileEvents.getByText(/第 2 页 · .*按当前数据将生效/).waitFor();
    assert.equal(await tileEvents.getByText("Other tile").count(), 0);
    assert.equal(await map.getByLabel("X", { exact: true }).inputValue(), "4");
    assert.equal(await map.getByLabel("Y", { exact: true }).inputValue(), "3");
    const desktopSize = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 760 });
    const mobileMap = await map.locator(".map-view").boundingBox();
    const mobileInspector = await map.locator(".map-inspector").boundingBox();
    assert(mobileInspector.y >= mobileMap.y + mobileMap.height && mobileInspector.x === mobileMap.x);
    assert((await tools.boundingBox()).width <= 390);
    await page.setViewportSize(desktopSize);
    await tileEvents.getByRole("button", { name: "事件解释器", exact: true }).first().click();
    await tools.getByText("1. 场所移动（201）", { exact: true }).waitFor();
    await tools.getByRole("button", { name: "关闭解释器", exact: true }).click();
    await clickTile(0, 0);
    await tileEvents.getByRole("status").getByText("区块 (0, 0) · 没有事件").waitFor();
    await map.getByLabel("X", { exact: true }).fill("7");
    await map.getByLabel("Y", { exact: true }).fill("6");
    await map.getByText("地图控制", { exact: true }).click();
    await map.getByRole("button", { name: "查看坐标事件" }).click();
    await tileEvents.getByText("#3 Other tile", { exact: true }).waitFor();
    await map.getByLabel("显示落点与起点").check();
    await map.getByRole("button", { name: "查找传送落点" }).click();
    const inbound = map.locator(".tool-row").filter({ hasText: /Current map \(\d+, \d+\) · Ferry 第 1 页/ });
    await inbound.getByText("落点 (1, 1)", { exact: true }).waitFor().catch(async error => {
      throw new Error(`Map arrival did not render: ${await map.textContent()}`, { cause: error });
    });
    await inbound.getByRole("button", { name: "选中落点坐标" }).click();
    assert.equal(await map.getByLabel("X", { exact: true }).inputValue(), "1");
    assert.equal(await map.getByLabel("Y", { exact: true }).inputValue(), "1");
    await map.getByLabel("显示落点与起点").uncheck();
    const showTiles = map.getByRole("button", { name: "显示地图图块" });
    await showTiles.click();
    await map.getByRole("button", { name: "显示地图图块", pressed: true }).waitFor();
    const [red, green, blue, alpha] = await map.locator("canvas").evaluate(canvas =>
      Array.from(canvas.getContext("2d").getImageData(40, 40, 1, 1).data));
    assert(green > 150 && red < 45 && blue < 70 && alpha === 255, "the map shows the fixture tileset's green pixels");
    const fit = await map.locator("canvas").evaluate(canvas => canvas.getBoundingClientRect().width);
    await map.getByLabel("缩放").selectOption("2");
    assert(await map.locator("canvas").evaluate(canvas => canvas.getBoundingClientRect().width) > fit);
    await map.getByLabel("缩放").selectOption("1");
    await map.getByLabel("可能的隐藏入口").check();
    await map.getByText("前往 Current map (2, 3)").waitFor();
    await map.getByRole("button", { name: "选中入口坐标" }).click();
    assert.equal(await map.getByLabel("X", { exact: true }).inputValue(), "4");
    assert.equal(await map.getByLabel("Y", { exact: true }).inputValue(), "3");
    await map.getByLabel("显示传送点").check();
    await map.getByText("前往 Current map (3, 3)").waitFor();
    assert.equal(await map.getByLabel("可能的隐藏入口").isChecked(), false);
    await map.getByText("当前事件页", { exact: true }).waitFor();
    await map.getByText("未生效", { exact: true }).waitFor();
    await map.getByLabel("仅显示生效页").check();
    await map.getByText("前往 Current map (2, 3)").waitFor({ state: "hidden" });
    await map.getByText("前往 Current map (3, 3)").waitFor();
    await map.locator("canvas").click();
    const x = Number(await map.getByLabel("X", { exact: true }).inputValue());
    const y = Number(await map.getByLabel("Y", { exact: true }).inputValue());
    assert(x > 0 && x < 16 && y > 0 && y < 12);
    await map.getByRole("button", { name: "传送", exact: true }).click();
    await runner.waitForFunction(value => JSON.stringify($gamePlayer.destination?.slice(0, 3)) === value, JSON.stringify([2, x, y]));
    await selectTool(null, "worldEvents");
    await tools.getByLabel("事件名称或编号").fill("Harbor Gate");
    await tools.getByRole("button", { name: "搜索全部地图" }).click();
    await tools.getByText("#1 Harbor Gate").waitFor();
    await tools.getByRole("button", { name: "传送", exact: true }).click();
    await runner.waitForFunction(() => $gamePlayer.destination?.slice(0, 3).join(",") === "2,4,3");
    await tools.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "游戏工具" }).click();
    await runner.evaluate(() => {
      globalThis.$dataArmors = [null, { id: 1, name: "Shield" }];
      globalThis.$dataWeapons = [null, { id: 1, name: "Sword" }];
    });
    await selectTool("翻译词表");
    await tools.getByLabel("翻译 JSON").setInputFiles({
      name: "translation.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ Hello: "你好", "First line\r\nSecond line": "第一行\n第二行",
        Potion: "药水", Shield: "盾牌", Sword: "长剑", Counter: "计数器", Gate: "城门",
        "Branch fixture": "分支示例", "Fixture common": "公共事件示例" }))
    });
    await tools.getByLabel("启用游戏内翻译").check();
    await tools.getByRole("button", { name: "导入词表" }).click();
    await tools.getByText("已加载 9 条词条", { exact: false }).waitFor();
    for (const [tab, source, translation] of [
      ["物品", "Potion", "药水"], ["装备", "Shield", "盾牌"], ["武器", "Sword", "长剑"],
      ["变量", "Counter", "计数器"], ["开关", "Gate", "城门"]
    ]) {
      await selectTool(tab);
      const table = tools.getByRole("table", { name: tab, exact: true });
      const bilingual = table.getByRole("row").filter({ hasText: source }).filter({ hasText: translation });
      await bilingual.first().waitFor();
      const search = tools.getByRole("textbox", { name: "搜索", exact: true });
      await search.fill(translation);
      await bilingual.first().waitFor();
      await search.fill(source);
      await bilingual.first().waitFor();
      if (["物品", "装备", "武器"].includes(tab)) {
        await bilingual.first().locator(".tool-pick").click();
        await tools.getByRole("region", { name: "所选物品详情" }).locator("h3").getByText(translation, { exact: true }).waitFor();
      }
    }
    await runner.evaluate(() => {
      const list = [
        { code: 111, indent: 0, parameters: [0, 1, 0] },
        { code: 401, indent: 1, parameters: ["First branch"] },
        { code: 102, indent: 1, parameters: [["Accept", "Leave"], -2] },
        { code: 402, indent: 1, parameters: [0, "Accept"] },
        { code: 401, indent: 2, parameters: ["Nested choice"] },
        { code: 402, indent: 1, parameters: [1, "Leave"] },
        { code: 119, indent: 2, parameters: ["exit"] },
        { code: 403, indent: 1 },
        { code: 115, indent: 2 },
        { code: 404, indent: 1 },
        { code: 411, indent: 0 },
        ...Array.from({ length: 27 }, (_, i) => ({ code: 401, indent: 1, parameters: [`Else line ${i}`] })),
        { code: 412, indent: 0 }, { code: 118, indent: 0, parameters: ["exit"] }
      ];
      $dataMap.events.push({ id: 6, name: "Branch fixture", x: 5, y: 6, pages: [{ list }] });
      $dataCommonEvents[5] = { id: 5, name: "Fixture common", list };
      list.push({ code: 122, indent: 0, parameters: [1, 1, 1, 0, 4] }, { code: 117, indent: 0, parameters: [5] });
    });
    await selectTool("地图");
    await tools.getByLabel("地图", { exact: true }).selectOption("1");
    await tools.getByLabel("搜索此地图事件").fill("分支示例");
    const eventPick = tools.getByRole("button", { name: /Branch fixture.*分支示例/ });
    await eventPick.click();
    await tools.getByRole("region", { name: "地图事件详情" })
      .getByRole("button", { name: "事件解释器", exact: true }).click();
    await tools.locator("#tools-tabs").getByRole("button", { name: /事件解释器.*Branch fixture.*分支示例/, pressed: true }).waitFor();
    const fold = label => tools.locator(".event-branch > summary").filter({ hasText: label });
    const yesBranch = fold(/^成立 · 开关 #1「Gate → 城门」 为开/);
    const noBranch = fold(/^否则 · 开关 #1「Gate → 城门」 为开 不成立/);
    await tools.getByText("开关 #1「Gate → 城门」 为开", { exact: true }).waitFor();
    const nested = fold(/选择「Accept」/);
    await fold(/选择「Leave」/).getByText(/跳到第 \d+ 条标签「exit」/).waitFor();
    await fold(/^取消时/).getByText(/结束事件处理/).waitFor();
    await nested.waitFor();
    await nested.click();
    assert(!(await tools.getByText('["Nested choice"]', { exact: true }).isVisible()));
    await nested.click();
    assert(await tools.getByText('["Nested choice"]', { exact: true }).isVisible());
    await yesBranch.click();
    assert(await noBranch.isVisible());
    assert(!(await nested.isVisible()));
    await noBranch.click();
    await tools.getByRole("button", { name: "下一批指令", exact: true }).click();
    await noBranch.waitFor();
    assert(!(await tools.getByText('["Else line 17"]', { exact: true }).isVisible()));
    await noBranch.click();
    assert(await tools.getByText('["Else line 17"]', { exact: true }).isVisible());
    await tools.getByText("变量 #1「Counter → 计数器」 加上 4", { exact: true }).waitFor();
    await tools.getByText("调用公共事件 #5「Fixture common → 公共事件示例」", { exact: true }).waitFor();
    await tools.getByRole("button", { name: "关闭解释器", exact: true }).click();
    await selectTool("公共事件");
    const commonRow = tools.locator(".tool-common-row").filter({ hasText: "Fixture common" });
    await commonRow.getByText("公共事件示例", { exact: true }).waitFor();
    await commonRow.getByRole("button", { name: "事件解释器", exact: true }).click();
    await tools.locator("#tools-tabs").getByRole("button",
      { name: /事件解释器.*Fixture common.*公共事件示例/, pressed: true }).waitFor();
    await tools.getByRole("button", { name: "关闭解释器", exact: true }).click();
    assert.equal(await runner.evaluate(() => {
      const message = new Game_Message();
      message.add("First line");
      message.add("Second line");
      return message.allText();
    }), "第一行\n第二行");
    await runner.waitForFunction(() => {
      const message = new Game_Message();
      message.add("Hello");
      return message.allText() === "你好";
    });
    await selectTool("日志");
    await tools.locator(".tool-dialogue-log").getByText("你好", { exact: true }).first().waitFor();
    const translatedLine = tools.locator(".tool-dialogue-line").filter({ has: page.getByText("你好", { exact: true }) }).first();
    await translatedLine.getByLabel("有误？").check();
    const issueDownload = page.waitForEvent("download");
    await tools.getByRole("button", { name: "导出标记", exact: true }).click();
    const report = await issueDownload;
    assert.equal(report.suggestedFilename(), "translation-issues.json");
    assert.deepEqual(JSON.parse(await readFile(await report.path(), "utf8"))
      .map(({ text, translated }) => [text, translated]), [["Hello", "你好"]]);
    await selectTool("MCenter");
    const center = tools.locator("details").filter({ has: page.getByText("MCenter 合集", { exact: true }) });
    await center.getByText("尚未选择合集。").waitFor();
    await center.getByLabel("MCenter 合集 JSON").setInputFiles({
      name: "CollData.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({
        101: { id: 101, type: "coll", name: "我的合集", data: [-1, 102] },
        102: { id: 102, type: "trs", name: "修正你好", data: [["Hello", "你好", "早上好"]] },
        103: { id: 103, type: "script", name: "游戏内标记", data: "//@Evalv8\nwindow.mcenterMarker = 'game iframe';" }
      }))
    });
    await center.getByRole("button", { name: "预览上传的合集" }).click();
    await center.getByText(/待导入/).waitFor();
    assert.equal(await center.getByRole("checkbox", { name: "我的合集 · #101" }).isChecked(), true);
    await center.getByRole("button", { name: "应用合集所选条目" }).click();
    await center.getByText(/已启用 1 条翻译修正/).waitFor();
    assert.equal(await center.getByRole("button", { name: "运行脚本" }).count(), 0);
    await runner.waitForFunction(() => {
      const message = new Game_Message();
      message.add("Hello");
      return message.allText() === "早上好";
    });
    await center.getByRole("checkbox", { name: "游戏内标记 · #103" }).check();
    await center.getByRole("button", { name: "应用合集所选条目" }).click();
    await center.getByRole("button", { name: "运行脚本" }).click();
    await center.getByText("已运行脚本 · 游戏内标记", { exact: true }).waitFor();
    assert.equal(await runner.evaluate(() => window.mcenterMarker), "game iframe");
    assert.equal(await page.evaluate(() => window.mcenterMarker), undefined);
    const installed = center.getByLabel("已安装合集");
    await center.getByLabel("MCenter 合集 JSON").setInputFiles({
      name: "later.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({
        104: { id: 104, type: "trs", name: "加一项", data: [["", "早上好", "欢迎"]] }
      }))
    });
    await center.getByRole("button", { name: "预览上传的合集" }).click();
    await center.getByText(/later\.json.*待导入/).waitFor();
    await center.getByRole("button", { name: "应用合集所选条目" }).click();
    await installed.getByRole("option", { name: "later.json" }).waitFor({ state: "attached" });
    await installed.selectOption({ label: "later.json" });
    await center.getByRole("button", { name: "卸载 MCenter 合集" }).click();
    await installed.getByRole("option", { name: "later.json" }).waitFor({ state: "detached" });
    await center.getByRole("button", { name: "卸载 MCenter 合集" }).click();
    await center.getByText("尚未选择合集。").waitFor();
    await center.getByLabel("合集范围").selectOption("shared");
    await center.getByLabel("自动加载游戏自带的合集修正").waitFor({ state: "hidden" });
    await center.getByLabel("合集范围").selectOption("game");
    await center.getByLabel("自动加载游戏自带的合集修正").waitFor({ state: "visible" });
    await center.getByRole("button", { name: "新建游戏内脚本" }).click();
    const scriptEditor = center.locator("details").filter({ has: page.getByText("游戏内脚本编辑器", { exact: true }) });
    await scriptEditor.getByLabel("脚本名称").fill("本地测试脚本");
    await scriptEditor.getByLabel("脚本源码").fill("window.mcenterLocalMarker = 'local';");
    await scriptEditor.getByRole("button", { name: "保存本地脚本" }).click();
    await scriptEditor.getByText("已保存到本地合集。").waitFor();
    const deferSource = async route => {
      const body = route.request().postDataJSON();
      if (body?.action !== "source") return route.continue();
      const response = await route.fetch();
      await new Promise(resolve => setTimeout(resolve, 300));
      await route.fulfill({ response });
    };
    await page.route("**/api/game/*/mcenter", deferSource);
    await center.getByRole("button", { name: "编辑脚本" }).click();
    assert.equal(await scriptEditor.getByLabel("脚本源码").isDisabled(), true);
    await scriptEditor.getByLabel("脚本源码").fill("window.mcenterLocalMarker = 'edited';");
    await scriptEditor.getByRole("button", { name: "保存本地脚本" }).click();
    await scriptEditor.getByText("已保存到本地合集。").waitFor();
    await page.unroute("**/api/game/*/mcenter", deferSource);
    await center.getByRole("button", { name: "查看脚本" }).click();
    await scriptEditor.getByRole("button", { name: "复制为本地脚本" }).click();
    assert.equal(await scriptEditor.getByLabel("脚本名称").inputValue(), "本地测试脚本 副本");
    assert.equal(await scriptEditor.getByLabel("脚本源码").inputValue(), "window.mcenterLocalMarker = 'edited';");
    await center.getByRole("button", { name: "新建本地合集" }).click();
    const collectionEditor = center.locator("details").filter({ has: page.getByText("本地合集编辑器", { exact: true }) });
    await collectionEditor.getByLabel("本地合集名称").fill("本地组合测试");
    await collectionEditor.getByRole("checkbox", { name: "本地测试脚本", exact: true }).check();
    await collectionEditor.getByRole("button", { name: "保存本地合集" }).click();
    await collectionEditor.getByText("已保存本地合集。").waitFor();
    await center.getByRole("button", { name: "卸载 MCenter 合集" }).click();
    await center.getByLabel("已安装合集").getByRole("option", { name: "本地组合测试" }).waitFor({ state: "detached" });
    await center.getByRole("button", { name: "卸载 MCenter 合集" }).click();
    await center.getByText("尚未选择合集。").waitFor();
    await selectTool("翻译词表");
    const rules = tools.locator("details").filter({ hasText: "运行时翻译修正" });
    await rules.getByText("运行时翻译修正", { exact: true }).click();
    await rules.getByLabel("MTool 规则 CSV").setInputFiles({
      name: "translate-fix.csv", mimeType: "text/csv", buffer: Buffer.from("A,B,C\r\n/H[ae]llo/i,/你(好)/g,您$1")
    });
    await rules.getByRole("button", { name: "导入 CSV" }).click();
    await rules.getByText("已加载 1 条规则。保存后生效。").waitFor();
    assert.equal(await rules.getByLabel("译文用正则").isChecked(), true);
    await rules.getByText("试算规则", { exact: true }).click();
    await rules.getByLabel("测试原文").fill("Hello");
    await rules.getByLabel("测试译文").fill("\\C[1]你好\\!");
    await rules.getByRole("button", { name: "查看修正结果" }).click();
    await rules.locator(".translation-rule-result").getByText("\\C[1]您好\\!", { exact: true }).waitFor();
    await rules.getByText("逐条试算", { exact: true }).click();
    await rules.getByText("游戏库第 1 条 · 已替换", { exact: true }).waitFor();
    await put(traceFixture, "CollData.json", JSON.stringify({
      501: { type: "trs", name: "试算测试合集", data: [["No match", "你好", "其他文字"]] }
    }));
    await rules.getByLabel("包含已启用的 MCenter 修正").check();
    await rules.getByRole("button", { name: "查看修正结果" }).click();
    await rules.getByLabel("显示未替换的规则").check();
    await rules.getByText("游戏自带 · CollData.json · 试算测试合集 · #501 中第 1 条可用规则", { exact: true }).waitFor();
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true, value: { async writeText(value) { globalThis.fixtureCopiedTrace = value; } }
      });
    });
    await rules.getByRole("button", { name: "复制试算详情" }).click();
    await rules.getByText("已复制试算详情。").waitFor();
    assert.match(await page.evaluate(() => globalThis.fixtureCopiedTrace), /试算测试合集[\s\S]*查找 \/你\(好\)\/g → 您\$1/u);
    await rm(path.join(traceFixture, "CollData.json"));
    await rules.getByRole("button", { name: "保存修正规则" }).click();
    await rules.getByText("已保存翻译修正规则。").waitFor();
    assert.equal(await runner.evaluate(() => {
      const message = new Game_Message();
      message.add("\\C[1]Hello\\!");
      return message.allText();
    }), "\\C[1]您好\\!");
    const terms = tools.locator("details").filter({ has: page.getByText("名词修订", { exact: true }) });
    await terms.getByText("名词修订", { exact: true }).click();
    await terms.getByLabel("名词原文").fill("Hello");
    await terms.getByLabel("其他旧译名（每行一个）").fill("旧称\n其他叫法");
    await terms.getByLabel("统一译名").fill("问候语");
    await terms.getByRole("button", { name: "加入修订" }).click();
    await terms.getByRole("button", { name: "保存名词修订" }).click();
    await terms.getByText("已保存 1 项名词修订。").waitFor();
    assert.equal(await runner.evaluate(() => {
      const message = new Game_Message();
      message.add("\\C[1]Hello\\!");
      return message.allText();
    }), "\\C[1]问候语\\!");
    await terms.getByLabel("名词分类").selectOption("角色");
    await terms.getByText("匹配 1 个名词", { exact: true }).waitFor();
    await terms.getByRole("button", { name: "修订", exact: true }).click();
    assert.equal(await terms.getByLabel("其他旧译名（每行一个）").inputValue(), "旧称\n其他叫法");
    await terms.getByText("批量处理筛选结果", { exact: true }).click();
    await terms.getByLabel("查找现译名").fill("问候");
    await terms.getByLabel("替换为").fill("招呼");
    await terms.getByRole("button", { name: "替换筛选结果", exact: true }).click();
    await terms.getByText("已更新 1 项待保存的名词修订。").waitFor();
    await terms.getByRole("button", { name: "保存名词修订" }).click();
    await terms.getByText("已保存 1 项名词修订。").waitFor();
    assert.equal(await runner.evaluate(() => {
      const message = new Game_Message();
      message.add("Hello");
      return message.allText();
    }), "招呼语");
    await terms.getByRole("button", { name: "恢复筛选结果", exact: true }).click();
    await terms.getByRole("button", { name: "保存名词修订" }).click();
    await terms.getByText("已保存 0 项名词修订。").waitFor();
    await tools.getByLabel("原文语言", { exact: true }).selectOption("ru");
    await tools.getByRole("button", { name: "检测语言组合", exact: true }).click();
    await tools.getByText("所选服务不支持该翻译语言组合。", { exact: true }).waitFor();
    await tools.getByLabel("原文语言", { exact: true }).selectOption("ja");
    await tools.getByRole("button", { name: "开启即时翻译" }).click();
    await tools.getByRole("button", { name: "关闭即时翻译" }).waitFor();
    assert.equal(await runner.evaluate(() => {
      $gameMessage.add("New line");
      return new Window_Message().canStart();
    }), false);
    await runner.waitForFunction(() => new Window_Message().canStart() && $gameMessage._texts[0] === "译：New line");
    await runner.evaluate(() => $gameMessage.allText());
    await tools.getByText("翻译记录", { exact: true }).click();
    const log = tools.locator(".translation-log");
    await log.getByText("译：New line", { exact: true }).waitFor();
    const liveEntry = log.locator(".tool-entry").filter({ hasText: "译：New line" });
    await liveEntry.getByRole("button", { name: "用此条创建修正" }).click();
    const draft = rules.locator(".tool-entry").filter({ has: page.getByLabel("原文包含（可选）") }).last();
    assert.equal(await draft.getByLabel("原文包含（可选）").inputValue(), "New line");
    assert.equal(await draft.getByLabel("查找译文").inputValue(), "译：New line");
    await draft.getByRole("button", { name: "移除此规则" }).click();
    await liveEntry.getByRole("button", { name: "加入词表" }).click();
    await liveEntry.getByLabel("译文").fill("人工修订");
    await liveEntry.getByRole("button", { name: "保存到词表" }).click();
    await liveEntry.getByText("词表已更新。").waitFor();
    assert.equal(await runner.evaluate(() => {
      const message = new Game_Message();
      message.add("\\N[1]New line\\!");
      return message.allText();
    }), "\\N[1]人工修订\\!");
    await log.getByLabel("来源").selectOption("dictionary");
    await log.getByText("第一行\n第二行", { exact: true }).waitFor();
    await log.getByLabel("搜索记录").fill("no matching phrase");
    await log.getByLabel("搜索记录").press("Enter");
    await log.getByText("没有符合条件的记录。").waitFor();
    await tools.getByRole("button", { name: "关闭即时翻译" }).click();
    await tools.getByRole("button", { name: "开启即时翻译" }).waitFor();
    await runner.evaluate(() => {
      const message = new Game_Message();
      message.add("\\C[1]A cached line\\!");
      message.add("A cached second line");
      message.allText();
    });
    await tools.getByRole("button", { name: "预生成翻译缓存" }).click();
    await tools.getByText(/缓存生成完成，当前语言缓存 \d+ 条。/).waitFor();
    await page.evaluate(() => { globalThis.fixtureTranslationUnavailable = true; });
    await tools.getByRole("button", { name: "开启即时翻译" }).click();
    await tools.getByRole("button", { name: "关闭即时翻译" }).waitFor();
    await runner.evaluate(() => { $gameMessage.clear(); $gameMessage.add("\\C[1]A cached line\\!"); });
    await runner.waitForFunction(() => new Window_Message().canStart() &&
      $gameMessage._texts[0] === "\\C[1]译：A cached line\\!");
    await runner.evaluate(() => {
      $gameMessage.clear();
      $gameMessage.add("\\C[1]A cached line\\!");
      $gameMessage.add("A cached second line");
    });
    await runner.waitForFunction(() => new Window_Message().canStart() &&
      $gameMessage.allText() === "\\C[1]译：A cached line\\!\nA cached second line");
    page.once("dialog", confirmation => confirmation.accept());
    await tools.getByRole("button", { name: "清除当前缓存" }).click();
    await tools.getByText("已清除当前语言缓存。").waitFor();
    await tools.getByRole("button", { name: "查看缓存数量" }).click();
    await tools.getByText("当前语言缓存 0 条。", { exact: true }).waitFor();
    await tools.getByRole("button", { name: "关闭即时翻译" }).click();
    await page.evaluate(() => { globalThis.fixtureTranslationUnavailable = false; });
    await tools.getByRole("button", { name: "关闭", exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.tagName === "IFRAME");
    await page.keyboard.press("Alt+Shift+KeyG");
    await tools.waitFor();
    const oldBoost = await tools.getByLabel("按住加速键").elementHandle();
    await tools.getByLabel("按住加速键").selectOption("Control");
    await tools.locator(".tool-row").filter({ hasText: "按住加速键" }).getByRole("button", { name: "应用" }).click();
    await oldBoost.waitForElementState("hidden");
    await tools.getByRole("button", { name: "关闭", exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.tagName === "IFRAME");
    const runOne = () => runner.evaluate(() => {
      const previous = SceneManager.calls;
      SceneManager.updateScene();
      return SceneManager.calls - previous;
    });
    await page.keyboard.down("Control");
    assert.equal(await runOne(), 4);
    await page.keyboard.up("Control");
    assert.equal(await runOne(), 2);
  };
  const checkDialoguePanel = async () => {
    await page.getByRole("button", { name: "对白记录", exact: true }).click();
    const panel = page.locator("#dialogue-panel");
    await panel.waitFor();
    const recent = panel.getByLabel("最近对白");
    const runner = await (await page.locator("iframe").elementHandle()).contentFrame();
    await runner.evaluate(() => {
      const message = new Game_Message();
      message.add("Dialogue panel fixture");
      message.allText();
    });
    await page.waitForFunction(() => document.getElementById("dialogue-lines").value.includes("Dialogue panel fixture"));
    await panel.getByLabel("对白显示方式", { exact: true }).selectOption("original");
    assert.match(await recent.inputValue(), /Dialogue panel fixture/);
    await panel.getByRole("button", { name: "复制", exact: true }).click();
    await panel.getByText(/已复制|已选中文本/).waitFor();
    await panel.getByRole("button", { name: "清空", exact: true }).click();
    await page.waitForFunction(() => document.getElementById("dialogue-lines").value === "");
    await panel.getByRole("button", { name: "收起", exact: true }).click();
    await panel.waitFor({ state: "hidden" });
  };
  const checkFit = async () => {
    const runner = await (await page.locator("iframe").elementHandle()).contentFrame();
    for (const [width, height] of [[640, 900], [1400, 940]]) {
      await page.setViewportSize({ width, height });
      await runner.waitForFunction(() => {
        const { width, height } = canvas.getBoundingClientRect();
        const expected = Math.min(innerWidth / Graphics._width, innerHeight / Graphics._height);
        return Math.abs(width - Graphics._width * expected) < 1 &&
          Math.abs(height - Graphics._height * expected) < 1 &&
          Graphics.pageToCanvasX(canvas.offsetLeft + width / 2) === Graphics._width / 2;
      });
    }
  };
  await clickPlay("MV fixture");
  const frame = page.frameLocator("iframe");
  await frame.locator('body[data-title="MV fixture"][data-image="true"]').waitFor();
  await checkFont();
  await checkControls();
  await checkTouch();
  await checkFit();
  await checkDialoguePanel();
  await checkTools(mv);
  await frame.getByRole("button", { name: "Save" }).click();
  await frame.locator("body[data-saved]").waitFor();
  assert.equal(await frame.locator("body").getAttribute("data-saved"), "true", await page.locator("#status").textContent());
  const list = await fetch(`${origin}${PREFIX}/api/library`).then(response => response.json());
  const mvId = list.games.find(game => game.engine === "MV").id;
  const saveEndpoint = `${origin}${PREFIX}/api/game/${mvId}`;
  const beforeBackup = await fetch(`${saveEndpoint}/session`, {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}"
  }).then(response => response.json());
  await page.getByRole("button", { name: "游戏工具", exact: true }).click();
  const playTools = page.locator("#runtime-tools");
  await playTools.getByRole("button", { name: "立即备份已有存档", exact: true }).click();
  await page.locator("#status").getByText("已备份最近写入的存档。", { exact: true }).waitFor();
  const backups = await fetch(`${saveEndpoint}/backups`).then(response => response.json());
  const immediate = backups.backups.find(backup => backup.label === "游玩中备份");
  assert(immediate);
  const backup = await fetch(`${saveEndpoint}/backups?id=${immediate.id}`).then(response => response.json());
  assert.deepEqual(backup.snapshot.slots, beforeBackup.slots);
  assert.equal(backups.revision, beforeBackup.revision);
  await playTools.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByRole("button", { name: "返回游戏库" }).click();
  await clickPlay("MV fixture");
  await frame.locator('body[data-previous=\'{"gold":10}\']').waitFor();
  await page.getByRole("button", { name: "返回游戏库" }).click();
  const resume = page.getByRole("button", { name: /继续上次游戏.*MV fixture/ });
  await resume.waitFor();
  await page.reload();
  await resume.click();
  await frame.locator('body[data-previous=\'{"gold":10}\']').waitFor();
  await page.getByRole("button", { name: "返回游戏库" }).click();
  await mzCard.getByRole("button", { name: "游戏设置", exact: true }).click();
  const fallback = page.getByRole("checkbox", { name: "缺失图片使用透明占位", exact: true });
  assert.equal(await fallback.isChecked(), false);
  await fallback.check();
  await page.locator("#game-settings-save").click();
  await page.locator("#game-settings").waitFor({ state: "hidden" });
  await clickPlay("MZ fixture");
  await frame.locator('body[data-ready="true"]').waitFor();
  const fallbackRunner = await (await page.locator("iframe").elementHandle()).contentFrame();
  assert.deepEqual(await fallbackRunner.evaluate(async () => {
    const response = await fetch("img/pictures/optional-absent.png");
    const bitmap = await createImageBitmap(await response.blob());
    const result = [response.status, bitmap.width, bitmap.height,
      (await fetch("img/system/required-absent.png")).status];
    bitmap.close();
    return result;
  }), [200, 1, 1, 404]);
  await checkFont();
  await checkControls();
  await checkTouch(true);
  await checkFit();
  await checkTools(path.join(mz, "web"));
  await page.getByRole("button", { name: "游戏工具", exact: true }).click();
  await selectTool(null, "console");
  const scriptBox = page.getByLabel("游戏 JavaScript", { exact: true });
  const outputBox = page.getByLabel("控制台输出", { exact: true });
  await scriptBox.fill(`console.log("QA game log"); ({ map: $gameMap.mapId(), hostRuntime: typeof Bun });`);
  await page.getByRole("button", { name: "运行游戏脚本", exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll("#tools-content textarea")][1]?.value
    .includes('← {"map":1,"hostRuntime":"undefined"}'));
  assert.match(await outputBox.inputValue(), /日志 QA game log/);
  await scriptBox.fill(`throw new Error("QA console error")`);
  await page.getByRole("button", { name: "运行游戏脚本", exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll("#tools-content textarea")][1]?.value
    .includes("错误 Error: QA console error"));
  await page.getByRole("button", { name: "清空控制台", exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll("#tools-content textarea")][1]?.value === "");
  await page.locator("#tools-close").click();
  await frame.getByRole("button", { name: "Save" }).click();
  await frame.locator('body[data-saved="true"]').waitFor();
  const response = await fetch(`${origin}${PREFIX}/api/library`);
  const { games: registered } = await response.json();
  const game = registered.find(game => game.engine === "MZ");
  const session = await fetch(`${origin}${PREFIX}/api/game/${game.id}/session`, {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}"
  });
  const { slots, revision } = await session.json();
  assert.equal(revision, 1);
  assert.deepEqual(Object.keys(slots).sort(), ["file1", "global"]);
  await page.getByRole("button", { name: "返回游戏库" }).click();
  const gameRoute = `${origin}${PREFIX}/api/game/${game.id}`;
  const postGame = (action, body) => fetch(`${gameRoute}/${action}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  });
  const phaseDrafts = [
    { name: "Before scripts", timing: "preload", body: "window.fixtureMCenterPhases = ['preload'];" },
    { name: "After scripts", timing: "ready", body: "window.fixtureMCenterPhases.push('ready');" }
  ];
  const phaseBundles = [];
  for (const draft of phaseDrafts) {
    const response = await postGame("mcenter", { ...draft, action: "save-script", autoLoad: true });
    assert.equal(response.status, 200);
    const { bundle } = await response.json();
    phaseBundles.push(bundle.id);
    assert.equal((await postGame("mcenter", { action: "select", expected: bundle.id,
      selected: [], scripts: bundle.roots })).status, 200);
  }
  await clickPlay("MZ fixture");
  await frame.locator("body[data-ready=true]").waitFor();
  const phaseRunner = await (await page.locator("iframe").elementHandle()).contentFrame();
  assert.deepEqual(await phaseRunner.evaluate(() => window.fixtureMCenterPhases), ["preload", "game", "ready"]);
  assert.equal(await page.evaluate(() => window.fixtureMCenterPhases), undefined);
  await page.getByRole("button", { name: "返回游戏库" }).click();
  for (const expected of phaseBundles) {
    assert.equal((await postGame("mcenter", { action: "clear", expected })).status, 200);
  }
  const cacheProfile = { provider: "device", source: "ja", target: "zh" };
  const cached = await (await postGame("translation-cache", { ...cacheProfile, action: "lookup", texts: [] })).json();
  assert.equal((await postGame("translation-cache", { ...cacheProfile, action: "store", generation: cached.generation,
    entries: [["Automatic cached line", "自动缓存译文"], ["Plugin fixture text", "插件译文"], ["日本語", "CSV 测试译文"]] })).status, 200);
  await mzCard.getByRole("button", { name: "存档与翻译" }).click();
  const preferences = page.locator("#game-data-tools");
  await preferences.getByLabel("启动时自动使用缓存").check();
  await preferences.getByRole("button", { name: "保存翻译偏好" }).click();
  await preferences.getByText("已保存翻译偏好，下次启动生效。").waitFor();
  await preferences.getByRole("button", { name: "关闭", exact: true }).click();
  const initialStarts = await page.evaluate(() => globalThis.fixtureTranslatorStarts || 0);
  await clickPlay("MZ fixture");
  await frame.locator("body[data-ready=true]").waitFor();
  const cacheRunner = await (await page.locator("iframe").elementHandle()).contentFrame();
  await cacheRunner.evaluate(() => { $gameMessage.clear(); $gameMessage.add("Automatic cached line"); });
  await cacheRunner.waitForFunction(() => new Window_Message().canStart() && $gameMessage._texts[0] === "自动缓存译文");
  assert.equal(await cacheRunner.evaluate(async () => {
    const response = await fetch("js/plugins/data/talk/result_talks.tsv");
    if (!response.ok) throw new Error("Fixture TSV was not read");
    return new Bitmap().drawText("Plugin fixture text");
  }), "Plugin fixture text");
  await cacheRunner.waitForFunction(() => new Bitmap().drawText("Plugin fixture text") === "插件译文");
  assert.equal(await cacheRunner.evaluate(() => new Bitmap().measureTextWidth("Plugin fixture text")), 4);
  assert.equal(await cacheRunner.evaluate(() => new Bitmap().drawText("Automatic cached line")), "Automatic cached line");
  const decodedCsv = await cacheRunner.evaluate(async () => {
    await fetch("js/plugins.js");
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", "data/Questions/quiz.csv");
      xhr.overrideMimeType("text/plain; charset=shift_jis");
      xhr.onload = () => xhr.status === 200 ? resolve(xhr.responseText) : reject(new Error(`CSV HTTP ${xhr.status}`));
      xhr.onerror = reject;
      xhr.send();
    });
  });
  assert.match(decodedCsv, /^1,日本語,/);
  await cacheRunner.waitForFunction(() => new Bitmap().drawText("日本語") === "CSV 测试译文");
  await page.getByRole("button", { name: "显示原文", exact: true }).click();
  await page.getByRole("button", { name: "恢复译文", exact: true, pressed: true }).waitFor();
  assert.equal(await cacheRunner.evaluate(() => $gameMessage.allText()), "Automatic cached line");
  await page.getByRole("button", { name: "恢复译文", exact: true }).click();
  await page.getByRole("button", { name: "显示原文", exact: true, pressed: false }).waitFor();
  assert.equal(await cacheRunner.evaluate(() => $gameMessage.allText()), "自动缓存译文");
  await cacheRunner.evaluate(() => { $gameMessage.clear(); $gameMessage.add("Automatic unknown line"); });
  await cacheRunner.waitForFunction(() => new Window_Message().canStart() && $gameMessage._texts[0] === "Automatic unknown line");
  assert.equal(await page.evaluate(() => globalThis.fixtureTranslatorStarts || 0), initialStarts);
  await page.getByRole("button", { name: "返回游戏库" }).click();
  assert.equal((await postGame("translation-cache", { ...cacheProfile, action: "profile", autoCache: false })).status, 200);
  const encodeMz = value => deflateSync(JSON.stringify(value)).toString("base64");
  const originalIndex = encodeMz([null, { title: "第一章" }]);
  assert.equal((await postGame("save", { revision: 1, changes: { global: originalIndex } })).status, 200);
  assert.equal((await postGame("backups", { action: "create", label: "槽位回归" })).status, 200);
  assert.equal((await postGame("save", { revision: 2, changes: {
    file1: encodeMz({ gold: 200 }), file2: encodeMz({ gold: 300 }),
    global: encodeMz([null, { title: "第二章" }, { title: "第三章" }])
  } })).status, 200);
  await mzCard.getByRole("button", { name: "存档与翻译" }).click();
  const dataTools = page.locator("#game-data-tools");
  const beforeNativeImport = await (await postGame("session", {})).json();
  await dataTools.getByText("存档检查与修复", { exact: true }).click();
  await dataTools.getByRole("option", { name: "读档索引 GlobalInfo", exact: true }).waitFor({ state: "attached" });
  await dataTools.getByRole("combobox", { name: "检查存档文件", exact: true }).selectOption("global");
  const rawIndex = page.waitForEvent("download");
  await dataTools.getByRole("button", { name: "下载原始 JSON", exact: true }).click();
  const indexFile = await rawIndex;
  assert.equal(indexFile.suggestedFilename(), "GlobalInfo.json");
  assert.deepEqual(JSON.parse(await readFile(await indexFile.path(), "utf8")), [null, { title: "第二章" }, { title: "第三章" }]);
  await dataTools.getByRole("button", { name: "检查存档索引", exact: true }).click();
  await dataTools.getByText("未发现需要修复的存档索引条目。", { exact: true }).waitFor();
  await dataTools.getByLabel("原生存档 .rmmzsave").setInputFiles([
    { name: "file1.rmmzsave", mimeType: "application/octet-stream", buffer: Buffer.from(encodeMz({ gold: 500 }), "base64") },
    { name: "global.rmmzsave", mimeType: "application/octet-stream", buffer: Buffer.from(encodeMz([null, { title: "导入进度" }]), "base64") }
  ]);
  await dataTools.getByRole("button", { name: "导入原生存档为备份" }).click();
  await dataTools.getByText(/导入的原生存档 ·/).waitFor();
  const nativeDownload = page.waitForEvent("download");
  await dataTools.getByRole("button", { name: "下载当前原生存档 ZIP" }).click();
  const zipped = await nativeDownload;
  assert.equal(zipped.suggestedFilename(), "RPG-Maker-MZ-save.zip");
  const nativeBackupList = dataTools.locator(".tool-row").filter({ hasText: /导入的原生存档 ·/ });
  page.once("dialog", confirmation => confirmation.accept());
  await nativeBackupList.getByRole("button", { name: "删除备份" }).click();
  await nativeBackupList.waitFor({ state: "hidden" });
  await dataTools.getByLabel("原生存档 .rmmzsave").setInputFiles({
    name: zipped.suggestedFilename(), mimeType: "application/zip", buffer: await readFile(await zipped.path())
  });
  await dataTools.getByRole("button", { name: "导入原生存档为备份" }).click();
  await nativeBackupList.waitFor();
  page.once("dialog", confirmation => confirmation.accept());
  await nativeBackupList.getByRole("button", { name: "删除备份" }).click();
  await nativeBackupList.waitFor({ state: "hidden" });
  await put(mz, "Tool/gameSaveBackup/MVMZSaveData/MZ fixture/2026-12-4 03_39_04_タイトル_9m_AutoSave.zip", await readFile(await zipped.path()));
  await dataTools.getByText("从 MTool 备份库导入", { exact: true }).click();
  await dataTools.getByRole("button", { name: "查找游戏附带的备份", exact: true }).click();
  await dataTools.getByRole("option", { name: "2026-12-04 03:39:04 · タイトル · 9m · 自动备份", exact: true }).waitFor({ state: "attached" });
  await dataTools.getByText("找到 1 份备份。", { exact: true }).waitFor();
  await dataTools.getByRole("button", { name: "导入 MTool 备份", exact: true }).click();
  const importedMTool = dataTools.locator(".tool-row").filter({ hasText: /^MTool · 2026-12-4 03_39_04_タイトル_9m_AutoSave · / });
  await importedMTool.waitFor();
  page.once("dialog", confirmation => confirmation.accept());
  await importedMTool.getByRole("button", { name: "删除备份", exact: true }).click();
  await importedMTool.waitFor({ state: "hidden" });
  const afterNativeImport = await (await postGame("session", {})).json();
  assert.deepEqual(afterNativeImport.slots, beforeNativeImport.slots);
  assert.equal(afterNativeImport.revision, beforeNativeImport.revision);
  await dataTools.getByText("选择要恢复的槽位", { exact: true }).click();
  await dataTools.getByRole("checkbox", { name: "存档 1" }).check();
  page.once("dialog", confirmation => confirmation.accept());
  const restoreResponse = page.waitForResponse(response => response.url().endsWith("/backups") &&
    response.request().method() === "POST");
  await dataTools.getByRole("button", { name: "恢复所选槽位" }).click();
  assert.equal((await restoreResponse).ok(), true);
  const selectedRestore = await (await postGame("session", {})).json();
  assert.equal(selectedRestore.slots.file1, slots.file1);
  assert.equal(selectedRestore.slots.file2, encodeMz({ gold: 300 }));
  const autoBackup = dataTools.getByRole("checkbox", { name: "自动备份旧进度" });
  assert.equal(await autoBackup.isChecked(), false);
  const policySaved = page.waitForResponse(response => response.url().endsWith(`/api/game/${game.id}/backups`) &&
    response.request().method() === "POST");
  await autoBackup.check();
  assert.deepEqual(await (await policySaved).json(), { autoBackup: true });
  await dataTools.getByRole("button", { name: "翻译未翻译文本" }).click();
  await dataTools.getByText(/翻译结束，保存了 \d+ 条译文。/).waitFor({ timeout: 25000 });
  await dataTools.getByRole("button", { name: "逐条修订" }).click();
  await dataTools.getByLabel("搜索原文或译文").fill("Batch line 204");
  await dataTools.getByLabel("译文", { exact: true }).fill("修订后的末行");
  await dataTools.getByRole("button", { name: "保存此条" }).click();
  let updated;
  for (let attempt = 0; attempt < 25; attempt++) {
    const response = await fetch(`${origin}${PREFIX}/api/game/${game.id}/translations`);
    updated = new Map((await response.json()).entries);
    if (updated.get("Batch line 204") === "修订后的末行") break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(updated.get("Batch line 203"), "译：Batch line 203");
  assert.equal(updated.get("Batch line 204"), "修订后的末行");
  const replacement = dataTools.locator("details").filter({ hasText: "批量替换译文" });
  await replacement.getByText("批量替换译文", { exact: true }).click();
  await replacement.getByLabel("限定词条（可选）").fill("Batch line 204");
  await replacement.getByLabel("查找译文").fill("末行");
  await replacement.getByLabel("替换为").fill("最后一行");
  await replacement.getByRole("button", { name: "预览批量替换" }).click();
  await replacement.getByText("将替换 1 条译文。").waitFor();
  await replacement.getByRole("button", { name: "应用批量替换" }).click();
  await replacement.getByText("已替换 1 条译文。").waitFor();
  const afterReplacement = await fetch(`${origin}${PREFIX}/api/game/${game.id}/translations`).then(response => response.json());
  assert.equal(new Map(afterReplacement.entries).get("Batch line 204"), "修订后的最后一行");
  await dataTools.getByLabel("限定重译词条").fill("Batch line 204");
  page.once("dialog", confirmation => {
    assert.match(confirmation.message(), /匹配的 1 条/);
    return confirmation.accept();
  });
  await dataTools.getByRole("button", { name: "重译匹配词条", exact: true }).click();
  await dataTools.getByText("翻译结束，保存了 1 条译文。", { exact: true }).waitFor();
  const afterRetranslate = await fetch(`${origin}${PREFIX}/api/game/${game.id}/translations`).then(response => response.json());
  const retranslated = new Map(afterRetranslate.entries);
  assert.equal(retranslated.get("Batch line 204"), "译：Batch line 204");
  assert.equal(retranslated.get("Batch line 203"), "译：Batch line 203");
  const editManager = dataTools.locator("details").filter({ has: page.getByText("管理本地译文", { exact: true }) });
  await editManager.getByText("管理本地译文", { exact: true }).click();
  page.once("dialog", confirmation => confirmation.accept());
  await editManager.getByRole("button", { name: "清空本地译文", exact: true }).click();
  await editManager.getByText(/已清空 \d+ 条本地译文。/).waitFor();
  assert(await editManager.getByRole("button", { name: "清空本地译文", exact: true }).isDisabled());
  await editManager.getByRole("button", { name: "撤销清空", exact: true }).click();
  await editManager.getByText(/已恢复 \d+ 条本地译文。/).waitFor();
  const restoredTerms = await fetch(`${origin}${PREFIX}/api/game/${game.id}/translations`).then(response => response.json());
  assert.equal(new Map(restoredTerms.entries).get("Batch line 204"), "译：Batch line 204");
  const autoCenter = dataTools.locator("details").filter({ has: page.getByText("MCenter 合集", { exact: true }) });
  await autoCenter.getByText("MCenter 合集", { exact: true }).click();
  await autoCenter.getByText("尚未选择合集。").waitFor();
  const bundled = value => JSON.stringify({
    20: { type: "trs", name: "随游戏修正", data: [["", "原译", value]] },
    21: { type: "script", name: "随游戏脚本", data: `//@Evalv8 @AutoLoad\nwindow.bundledValue=${JSON.stringify(value)};` }
  });
  await put(mz, "web/CollData.json", bundled("一版"));
  await autoCenter.getByRole("button", { name: "读取游戏目录合集" }).click();
  await autoCenter.getByRole("checkbox", { name: "随游戏脚本 · #21" }).check();
  await autoCenter.getByRole("button", { name: "应用合集所选条目" }).click();
  await autoCenter.getByText(/已选择 1 个游戏内脚本/).waitFor();
  await put(mz, "web/CollData.json", bundled("二版"));
  await autoCenter.getByRole("button", { name: "检查合集更新" }).click();
  await autoCenter.getByText(/发现新版本，待应用/).waitFor();
  assert.equal(await autoCenter.getByRole("checkbox", { name: "随游戏脚本 · #21" }).isChecked(), false);
  await autoCenter.getByRole("button", { name: "应用合集所选条目" }).click();
  await autoCenter.getByText("由当前游戏已安装的合集管理。").waitFor();
  await autoCenter.getByRole("button", { name: "卸载 MCenter 合集" }).click();
  await autoCenter.getByText("尚未选择合集。").waitFor();
  await rm(path.join(mz, "web", "CollData.json"));
  await autoCenter.getByLabel("MCenter 合集 JSON").setInputFiles({
    name: "CollData.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({
      201: { id: 201, type: "script", name: "启动标记", data: "//@Evalv8 @AutoLoad\nwindow.mcenterAutoMarker = Boolean(window.SceneManager);" },
      202: { id: 202, type: "script", name: "启动桥接标记",
        data: "//@AutoLoad\n(async () => { window.mcenterBridgeResult = await v8Eval('({ value: 7 })'); alert('桥接返回值 ' + window.mcenterBridgeResult.value); })()" }
    }))
  });
  await autoCenter.getByRole("button", { name: "预览上传的合集" }).click();
  await autoCenter.getByRole("checkbox", { name: "启动标记 · #201" }).check();
  await autoCenter.getByRole("checkbox", { name: "启动桥接标记 · #202" }).check();
  await autoCenter.getByRole("button", { name: "应用合集所选条目" }).click();
  await autoCenter.getByText(/已选择 2 个游戏内脚本/).waitFor();
  await dataTools.getByRole("button", { name: "关闭", exact: true }).click();
  await clickPlay("MZ fixture");
  await frame.locator('body[data-restored="true"]').waitFor();
  const autoRunner = await (await page.locator("iframe").elementHandle()).contentFrame();
  assert.equal(await autoRunner.evaluate(() => window.mcenterAutoMarker), true);
  await autoRunner.waitForFunction(() => window.mcenterBridgeResult?.value === 7);
  await page.getByText(/桥接返回值 7/).waitFor();
  assert.equal(await page.evaluate(() => window.mcenterBridgeResult), undefined);
  await page.getByRole("button", { name: "返回游戏库" }).click();
  await mzCard.getByRole("button", { name: "游戏设置" }).click();
  const mappingSettings = page.locator("#game-settings");
  await mappingSettings.getByText("键盘与手柄映射", { exact: true }).click();
  await mappingSettings.getByRole("button", { name: "恢复默认映射" }).click();
  await mappingSettings.getByRole("button", { name: "保存映射" }).click();
  await mappingSettings.getByText("已保存映射，下次启动生效。").waitFor();
  await page.locator("#game-settings-close").click();
  if (sampleFont) {
    await mzCard.getByRole("button", { name: "游戏设置" }).click();
    await page.getByRole("button", { name: "恢复游戏字体" }).click();
    await page.getByText("当前使用游戏自带字体").waitFor();
    await page.locator("#game-settings-close").click();
  }
  await clickPlay("MZ fixture");
  await frame.locator('body[data-restored="true"]').waitFor();
  await checkFont(false);
  await checkControls(false);
  await page.getByRole("button", { name: "返回游戏库" }).click();
  await put(mz, "prefs/ManualTransFile.json", JSON.stringify({
    "MTool_Meta_DO_NOT_REMOVE_fixture": { engine: "MZ", flags: ["round-trip"] },
    "Batch line 204": "已有译文"
  }));
  await put(mz, "lastLoadedTrsFile", "prefs\\ManualTransFile.json");
  await mzCard.getByRole("button", { name: "存档与翻译" }).click();
  await dataTools.getByRole("button", { name: "沿用 MTool 词表", exact: true }).click();
  await dataTools.getByText("当前文件：ManualTransFile.json", { exact: true }).waitFor();
  await dataTools.getByText("导出 MTool 待译文件", { exact: true }).click();
  for (const [label, expectedValue] of [["导出待译原文", "Batch line 204"], ["导出带译文的原文", "已有译文"],
    ["导出已应用修正的词表", "已有译文"]]) {
    const download = page.waitForEvent("download");
    await dataTools.getByRole("button", { name: label, exact: true }).click();
    const output = await download;
    assert.equal(output.suggestedFilename(), "ManualTransFile.json");
    const exported = JSON.parse(await readFile(await output.path(), "utf8"));
    assert.deepEqual(exported.MTool_Meta_DO_NOT_REMOVE_fixture, { engine: "MZ", flags: ["round-trip"] });
    assert.equal(exported["Batch line 204"], expectedValue);
  }
  await dataTools.getByRole("button", { name: "关闭", exact: true }).click();
  const glKey = "c51a294cd7161c7dd070acac69fd18fe";
  await put(mz, `Tool/gameLib/${glKey}.gljson`, JSON.stringify({
    libConf: { path: "D:\\legacy\\MZ\\Game.exe", libConfKey: glKey, title: "MZ fixture", titleUser: "MTool 导入测试",
      tags: ["收藏"], comment: "测试备注\n待继续", added: 1700000000000, lastLaunchInLib: 1700003600000,
      pic: `../gameLib/${glKey}_pic` }
  }));
  await put(mz, `Tool/gameLib/${glKey}_pic`, testPNG);
  await mzCard.getByRole("button", { name: "游戏设置" }).click();
  await page.getByText("名称、标签与备注", { exact: true }).click();
  await page.getByText("导入 MTool 游戏资料", { exact: true }).click();
  await page.getByRole("button", { name: "读取游戏附带的 MTool 游戏库", exact: true }).click();
  const metadata = page.locator("#game-metadata-editor");
  await metadata.getByRole("img", { name: "MTool 封面预览" }).waitFor();
  await metadata.getByRole("button", { name: "填入游戏资料", exact: true }).click();
  assert.equal(await metadata.getByLabel("显示名称").inputValue(), "MTool 导入测试");
  assert.equal(await metadata.getByLabel("标签（每行一个）").inputValue(), "收藏");
  assert.equal(await metadata.getByLabel("游戏备注").inputValue(), "测试备注\n待继续");
  await metadata.getByText(/^首次游玩 · /).waitFor();
  await metadata.getByText(/^最近游玩 · /).waitFor();
  await metadata.getByRole("button", { name: "使用 MTool 封面", exact: true }).click();
  await metadata.getByText("已使用 MTool 封面。", { exact: true }).waitFor();
  const exportedMetadata = page.waitForEvent("download");
  await metadata.getByRole("button", { name: "导出已保存的游戏资料", exact: true }).click();
  const metadataArchive = await exportedMetadata;
  assert.equal(metadataArchive.suggestedFilename(), `${glKey}-gameLib.zip`);
  await metadata.getByLabel("MTool 游戏库文件").setInputFiles({
    name: metadataArchive.suggestedFilename(), mimeType: "application/zip", buffer: await readFile(await metadataArchive.path())
  });
  await metadata.getByRole("button", { name: "读取上传的记录", exact: true }).click();
  await metadata.locator('canvas[aria-label="MTool 封面预览"]').waitFor();
  await page.locator("#game-settings-close").click();
  await mzCard.waitFor();
  await page.getByRole("button", { name: "导入 MTool 游戏库", exact: true }).click();
  const bulk = page.locator("#mtool-library-batch");
  await bulk.getByLabel("MTool 游戏库记录").setInputFiles([
    { name: "fixture.gljson", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({
      libConf: { path: "D:\\legacy\\MV\\Game.exe", title: "MV fixture", tags: ["批量导入"] }
    })) },
    { name: "bad.gljson", mimeType: "application/json", buffer: Buffer.from("invalid") }
  ]);
  await bulk.getByRole("button", { name: "读取游戏库文件", exact: true }).click();
  await bulk.getByText("已读取 1 份记录，跳过 1 份。", { exact: true }).waitFor();
  await bulk.getByRole("button", { name: "导入所选游戏", exact: true }).click();
  await page.getByText("已添加 0 款游戏，更新 1 款游戏的资料。", { exact: true }).waitFor();
  await mvCard.getByText("批量导入", { exact: true }).waitFor();
  const bulkCoverKey = "b51a294cd7161c7dd070acac69fd18fd";
  await put(mv, `Tool/gameLib/${bulkCoverKey}.gljson`, JSON.stringify({
    libConf: { path: "D:\\legacy\\MV\\Game.exe", title: "MV fixture", pic: `../gameLib/${bulkCoverKey}_pic` }
  }));
  await put(mv, `Tool/gameLib/${bulkCoverKey}_pic`, testPNG);
  await page.route("**/api/mtool-library", async route => {
    const body = route.request().postDataJSON();
    if (body?.kind === "folder" && body.path === "/mock-picker") {
      await route.continue({ postData: JSON.stringify({ ...body, path: mv }) });
    } else await route.continue();
  });
  await page.getByRole("button", { name: "导入 MTool 游戏库", exact: true }).click();
  await bulk.getByRole("button", { name: "从 NAS 选择游戏库目录", exact: true }).click();
  const bulkCover = bulk.getByRole("checkbox", { name: "导入附带封面", exact: true });
  await bulkCover.waitFor();
  assert.equal(await bulkCover.isChecked(), true);
  await bulkCover.uncheck();
  await bulkCover.check();
  await bulk.getByRole("button", { name: "导入所选游戏", exact: true }).click();
  await page.getByText(/导入 1 张封面，跳过 0 张/).waitFor();
  await mvCard.locator(".game-cover img").first().waitFor();
  const importedCover = await page.request.get(`${origin}${PREFIX}/api/game/${await mvCard.getAttribute("data-game-id")}/cover`);
  assert(importedCover.ok());
  assert.deepEqual(await importedCover.body(), testPNG);
  await page.unroute("**/api/mtool-library");
  await page.getByRole("button", { name: "导入 MTool 游戏库", exact: true }).click();
  await bulk.getByLabel("MTool 游戏库记录").setInputFiles([
    { name: `${bulkCoverKey}.gljson`, mimeType: "application/json", buffer: Buffer.from(JSON.stringify({
      libConf: { libConfKey: bulkCoverKey, path: "D:\\legacy\\MV\\Game.exe", title: "MV fixture",
        pic: `../gameLib/${bulkCoverKey}_pic` }
    })) },
    { name: `${bulkCoverKey}_pic`, mimeType: "application/octet-stream", buffer: testPNG }
  ]);
  await bulk.getByRole("button", { name: "读取游戏库文件", exact: true }).click();
  await bulk.getByText("已读取 1 份记录。", { exact: true }).waitFor();
  assert(await bulkCover.isChecked());
  const bulkExported = page.waitForEvent("download");
  await bulk.getByRole("button", { name: "导出所选游戏资料", exact: true }).click();
  assert.equal((await bulkExported).suggestedFilename(), "MTool-gameLib.zip");
  await bulk.getByRole("button", { name: "导入所选游戏", exact: true }).click();
  await page.getByText(/导入 0 张封面，跳过 1 张/).waitFor();
  await page.getByRole("button", { name: "存档备份库", exact: true }).click();
  const backupLibrary = page.locator("#backup-library-dialog");
  await backupLibrary.getByLabel("查找备份的游戏").fill("MZ fixture");
  await backupLibrary.getByText(/^槽位回归 · /).waitFor();
  await backupLibrary.getByRole("button", { name: "恢复", exact: true }).first().waitFor();
  await backupLibrary.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByRole("button", { name: "访问设置" }).click();
  assert.equal(await page.locator("#listener-enable").isChecked(), false);
  const port = await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(error => error ? reject(error) : resolve(address.port));
    });
  });
  await page.locator("#listener-enable").check();
  await page.locator("#listener-address").fill("127.0.0.1");
  await page.locator("#listener-port").fill(String(port));
  await page.locator("#settings-save").click();
  const [directPage] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("button", { name: "通过端口打开" }).click()
  ]);
  await directPage.locator(".game").filter({ hasText: "MV fixture" }).waitFor({ timeout: 10000 });
  assert.equal(new URL(directPage.url()).port, String(port));
  assert.equal(new URL(directPage.url()).hash, "");
  await directPage.locator(".game").filter({ hasText: "MV fixture" }).getByRole("button", { name: "开始游戏" }).click();
  await directPage.frameLocator("iframe").locator('body[data-previous=\'{"gold":10}\']').waitFor({ timeout: 10000 });
  await page.getByRole("button", { name: "访问设置" }).click();
  await page.locator("#listener-enable").uncheck();
  await page.locator("#settings-save").click();
  await page.getByRole("button", { name: "通过端口打开" }).waitFor({ state: "hidden" });
  await assert.rejects(fetch(`http://127.0.0.1:${port}${PREFIX}/`));

  const languagePage = await browser.newPage({ locale: "de-DE" });
  await languagePage.route("**/trim-web-app.js", route => route.fulfill({
    contentType: "text/javascript",
    body: `export default class {
      isWeb = true;
      isStandaloneWeb = !new URLSearchParams(location.search).has("host");
      async ready() {}
      async getPlatformConfig() { return { systemLanguage: "en_US" }; }
      async $on(event, receive) { if (event === "os/language") window.setFixtureLanguage = receive; }
      parseAppAuthCallback() { return {}; }
    }`
  }));
  await languagePage.goto(`${origin}${PREFIX}/`);
  await languagePage.getByRole("heading", { name: "Alle Spiele" }).waitFor();
  assert.equal(await languagePage.locator("html").getAttribute("lang"), "de-DE");
  await languagePage.goto(`${origin}${PREFIX}/callback?lang=fr-FR`);
  await languagePage.getByText("Accès au dossier autorisé.", { exact: true }).waitFor();
  assert.equal(await languagePage.locator("html").getAttribute("lang"), "fr-FR");
  await languagePage.goto(`${origin}${PREFIX}/?host`);
  await languagePage.getByRole("heading", { name: "All games" }).waitFor();
  const card = languagePage.locator(".game").filter({ hasText: "MV fixture" });
  await card.locator(".actions button").first().click();
  const gameFrame = languagePage.frameLocator("#player iframe");
  await gameFrame.locator("html[lang=en]").waitFor();
  await gameFrame.locator("body[data-previous]").waitFor();
  await languagePage.locator("#tools").click();
  await languagePage.locator("#tools-tabs").getByRole("button", { name: "Items", exact: true }).click();
  await languagePage.locator("#tools-search").fill("fixture");
  await languagePage.evaluate(() => window.setFixtureLanguage("fr-FR"));
  await gameFrame.locator("html[lang=fr-FR]").waitFor();
  await languagePage.locator("#tools-tabs").getByRole("button", { name: "Objets", exact: true }).waitFor();
  assert.equal(await languagePage.locator("#tools-search").inputValue(), "fixture");
  await gameFrame.locator("body[data-previous]").waitFor();
  await languagePage.close();
  console.log("Chromium smoke passed: MV/MZ playback, saves, optional HTTP, browser locale, host language switch and authorization callback.");
} finally {
  if (browser) await browser.close();
  if (server) server.kill();
  if (path.basename(root).startsWith("rpgmaker-browser-") && path.dirname(root) === await realpath(os.tmpdir())) {
    await rm(root, { recursive: true, force: true });
  }
}
