import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { deflateSync, inflateSync } from "node:zlib";
import LZString from "lz-string";
import { RE2JS } from "re2js";
import { createHandler, PREFIX } from "../app/server.js";
import { createListener } from "../app/listener.js";
import { createMCenterCatalog } from "../app/mcenter-catalog.js";
import { mcenterQuickSavePreference, parseMCenter, selectMCenter } from "../app/mcenter.js";
import { nativeSaveArchive, saveArchive, saveZipEntries } from "../app/native-saves.js";
import { exportMToolLocks, importMToolLocks } from "../app/public/mtool-locks.js";
import { createTranslationRules } from "../app/translation-rules.js";
import { createStore } from "../app/state.js";
import { createTranslator } from "../app/translator.js";

let root;
let games;
let state;
let userGrants;
let denied;
let request;
let catalogOverride;

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "rpgmaker-test-")));
  games = path.join(root, "games");
  state = path.join(root, "state");
  await mkdir(games);
  userGrants = {};
  denied = new Set();
  const api = async (method, { uid, path: paths }) => method === "getUserAccessibleFolders"
    ? { paths: userGrants[uid] || [] }
    : paths.map(file => ({ path: file, readable: !denied.has(file) }));
  catalogOverride = null;
  const catalog = createMCenterCatalog();
  const handle = createHandler({ api, games, state, catalog: {
    search: (...args) => (catalogOverride || catalog).search(...args),
    download: (...args) => (catalogOverride || catalog).download(...args)
  } });
  request = (route, body, uid = 1000, extra = {}) => handle(new Request(`http://localhost${PREFIX}/api/${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "x-trim-userid": String(uid), "content-type": "application/json", ...extra },
    body: body === undefined || ["application/zip", "application/octet-stream"].includes(extra["content-type"]) ||
      extra["content-type"]?.startsWith("multipart/form-data;") ? body : JSON.stringify(body)
  }));
});

test("exchanges the original MTool variable and switch lock files", async () => {
  const base = path.join(games, "Native MTool locks");
  await sample(base, "MV");
  const fixture = name => readFile(new URL(`./fixtures/mtool-locks/${name}`, import.meta.url), "utf8");
  const [variable, switches, structured] = await Promise.all([
    fixture("numeric-varLock.json"), fixture("swLock.json"), fixture("structured-varLock.json")
  ]);
  const variableFile = await put(base, "varLock.json", variable);
  const switchFile = await put(base, "swLock.json", switches);
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/lock-preset`;
  const fromGame = section => request(`${route}?mtool=${section}`);
  expect(await (await fromGame("variables")).json()).toEqual({ locks: [{ section: "variables", id: 1, value: 0 }] });
  expect(await (await fromGame("switches")).json()).toEqual({ locks: [{ section: "switches", id: 1, value: true }] });
  expect(await (await fromGame("pair")).json()).toEqual({
    sections: ["variables", "switches"],
    locks: [{ section: "variables", id: 1, value: 0 }, { section: "switches", id: 1, value: true }]
  });
  await writeFile(switchFile, "[");
  expect((await fromGame("pair")).status).toBe(400);
  await writeFile(switchFile, "[]");
  expect(await (await fromGame("pair")).json()).toEqual({
    sections: ["variables", "switches"], locks: [{ section: "variables", id: 1, value: 0 }]
  });
  await writeFile(switchFile, switches);
  expect(JSON.parse(exportMToolLocks(importMToolLocks(variable, "variables"), "variables"))).toEqual(JSON.parse(variable));
  expect(JSON.parse(exportMToolLocks(importMToolLocks(switches, "switches"), "switches"))).toEqual(JSON.parse(switches));
  const object = JSON.parse(structured);
  expect(JSON.parse(exportMToolLocks(importMToolLocks(structured, "variables"), "variables"))).toEqual(object);
  const archive = `${route}?mtool=archive`;
  const portable = [...importMToolLocks(structured, "variables"), ...importMToolLocks(switches, "switches")];
  const downloaded = await request(archive, { locks: portable });
  expect(downloaded.headers.get("content-disposition")).toBe('attachment; filename="MTool-locks.zip"');
  const zip = Buffer.from(await downloaded.arrayBuffer());
  expect([...saveZipEntries(zip, () => 256 * 1024)].map(({ relative, contents }) => [relative, JSON.parse(contents)])).toEqual([
    ["varLock.json", object], ["swLock.json", JSON.parse(switches)]
  ]);
  const readZip = bytes => request(archive, bytes, undefined, { "content-type": "application/zip" });
  expect(await (await readZip(zip)).json()).toEqual({ sections: ["variables", "switches"], locks: portable });
  expect(await (await readZip(saveArchive([["game/swLock.json", Buffer.from("[]")]]))).json())
    .toEqual({ sections: ["switches"], locks: [] });
  expect((await readZip(saveArchive([["mv/varLock.json", Buffer.from(variable)], ["mz/swLock.json", Buffer.from(switches)]]))).status).toBe(400);
  expect((await readZip(saveArchive([["varLock.json", Buffer.from(variable)], ["swLock.json", Buffer.from("[")]]))).status).toBe(400);
  expect((await request(archive, { locks: [{ section: "gold", value: 10 }] })).status).toBe(400);
  expect(() => importMToolLocks('[{"id":1,"lockVal":{"__proto__":{"charge":1}}}]', "variables")).toThrow("mtool-lock-format");
  expect(() => importMToolLocks(variable, "switches")).toThrow("mtool-lock-format");
  denied.add(variableFile);
  expect((await fromGame("variables")).status).toBe(404);
  expect(await (await fromGame("pair")).json()).toEqual({
    sections: ["switches"], locks: [{ section: "switches", id: 1, value: true }]
  });
  expect(await (await request(route)).json()).toEqual({ locks: [] });
});

afterEach(async () => {
  if (root && path.basename(root).startsWith("rpgmaker-test-") && path.dirname(root) === await realpath(os.tmpdir())) {
    await rm(root, { recursive: true, force: true });
  }
});

async function put(base, name, value) {
  const file = path.join(base, name);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, value);
  return file;
}

async function sample(base, engine, html = "index.html") {
  const core = engine === "MV" ? "rpg_core.js" : "rmmz_core.js";
  const web = path.dirname(path.join(base, html));
  const entry = await put(base, html, `<script src="js/${core}"></script>`);
  await put(web, `js/${core}`, "/* engine marker */");
  await put(web, "data/System.json", JSON.stringify({ gameTitle: `测试 ${engine}` }));
  return entry;
}

function storedZip(entries) {
  let offset = 0;
  const contents = [];
  const directory = [];
  for (const [filename, value] of Object.entries(entries)) {
    const name = Buffer.from(filename);
    const data = Buffer.from(JSON.stringify(value));
    const local = Buffer.alloc(30);
    const central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);
    central.writeUInt32LE(0x02014b50);
    local.writeUInt32LE(Bun.hash.crc32(data), 14);
    central.writeUInt32LE(Bun.hash.crc32(data), 16);
    for (const field of [18, 22]) local.writeUInt32LE(data.length, field);
    for (const field of [20, 24]) central.writeUInt32LE(data.length, field);
    local.writeUInt16LE(name.length, 26);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    contents.push(local, name, data);
    directory.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const count = directory.length / 2;
  const listing = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(listing.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...contents, listing, end]);
}

test("traces active MCenter and draft rules in runtime order without rewriting the rule file", async () => {
  const base = path.join(games, "Rules trace");
  await sample(base, "MV");
  await put(base, "CollData.json", JSON.stringify({ 241: { type: "trs", name: "自带用语", data: [["", "草稿", "社区译文"]] } }));
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/translation-rules`;
  const rules = [
    { original: "Other", find: "社区译文", replacement: "其他" },
    { original: "", find: "C[1]", replacement: "C[2]" },
    { original: "", find: "社区译文", replacement: "最终译文" }
  ];
  const preview = await (await request(route, {
    preview: true, trace: true, includeMCenter: true, original: "Text", translated: "\\C[1]草稿", rules
  })).json();
  expect(preview.translated).toBe("\\C[1]最终译文");
  expect(preview.steps.map(step => [step.stage, step.status])).toEqual([
    ["mcenter", "applied"], ["local", "original-mismatch"], ["local", "translation-mismatch"], ["local", "applied"]
  ]);
  expect(preview.steps[0].source).toEqual({
    scope: "bundled", bundleName: "CollData.json", collectionId: "241", collectionName: "自带用语", index: 1
  });
  expect(preview.steps.at(-1)).toMatchObject({ index: 3, before: "\\C[1]社区译文", after: "\\C[1]最终译文" });
  expect((await (await request(`game/${game.id}/translations`)).json()).rules).toEqual([]);
});

test("identifies the winning MCenter source after collection overrides and rule sorting", async () => {
  const base = path.join(games, "Trace origin");
  await sample(base, "MZ");
  await put(base, "CollData.json", JSON.stringify({ 241: { type: "trs", name: "自带", data: [["", "旧", "自带"]] } }));
  const { game } = await (await request("add", { path: base })).json();
  const baseRoute = `game/${game.id}`;
  const install = async (scope, name, fix) => {
    const source = { kind: "upload", name, text: JSON.stringify({ [fix.id]: { type: "trs", ...fix } }) };
    const { bundle } = await (await request(`${baseRoute}/mcenter`, { action: "inspect", source, scope })).json();
    expect((await request(`${baseRoute}/mcenter`, {
      action: "install", scope, source, expected: bundle.id, selected: [String(fix.id)]
    })).status).toBe(200);
  };
  await install("shared", "共享.json", { id: 241, name: "共享用语", data: [["", "旧", "共享修订版"], ["", "后", "短"]] });
  await install("game", "单游戏.json", { id: 242, name: "单游戏用语", data: [["", "新", "另一个新译文"]] });
  const response = await (await request(`${baseRoute}/translation-rules`, {
    preview: true, trace: true, includeMCenter: true, original: "Original", translated: "旧新后", rules: []
  })).json();
  expect(response.translated).toBe("共享修订版另一个新译文短");
  expect(response.steps.map(({ source, status }) => [source, status])).toEqual([
    [{ scope: "game", bundleName: "单游戏.json", collectionId: "242", collectionName: "单游戏用语", index: 1 }, "applied"],
    [{ scope: "shared", bundleName: "共享.json", collectionId: "241", collectionName: "共享用语", index: 1 }, "applied"],
    [{ scope: "shared", bundleName: "共享.json", collectionId: "241", collectionName: "共享用语", index: 2 }, "applied"]
  ]);
});

test("scans the app directory and deduplicates custom package entry, renamed exe and picker", async () => {
  const base = path.join(games, "测试 空格");
  const entry = await sample(base, "MZ", "custom/play.htm");
  await put(base, "package.json", JSON.stringify({ main: "custom/play.htm" }));
  const exe = await put(base, "Renamed.exe", "file marker");
  const scanned = await (await request("scan", {})).json();
  expect(scanned.games).toHaveLength(1);
  const id = scanned.games[0].id;
  for (const file of [base, entry, exe]) {
    const info = await (await request("add", { path: file })).json();
    expect(info.game.id).toBe(id);
  }
  const data = await request(`game/${id}/asset?file=play.htm`);
  expect(data.headers.get("content-disposition")).toBe("attachment");
  expect(data.headers.get("x-game-mime")).toContain("text/html");
  expect(await data.text()).toContain("rmmz_core.js");
  expect((await request(`game/${id}/asset?file=play.htm`, undefined, 1001)).status).toBe(404);
});

test("falls back to a Windows www layout and reports legacy engines", async () => {
  const mv = path.join(games, "MV");
  await sample(mv, "MV", "www/index.html");
  await put(mv, "package.json", "{not valid json");
  expect((await (await request("add", { path: mv })).json()).game.engine).toBe("MV");
  for (const [extension, engine] of [["rxproj", "XP"], ["rvproj", "VX"], ["rvproj2", "VX Ace"]]) {
    const project = await put(games, `${engine}/Game.${extension}`, "");
    expect(await (await request("add", { path: project })).json()).toEqual({ status: "unsupported", engine });
  }
  const launcher = await put(games, "2003/RPG_RT.exe", "");
  await put(games, "2003/RPG_RT.ldb", "");
  await put(games, "2003/RPG_RT.lmt", "");
  expect(await (await request("add", { path: launcher })).json()).toEqual({ status: "unsupported", engine: "2000/2003" });
});

test("reports archive-only folders and split archives without misclassifying an unpacked game", async () => {
  const base = path.join(games, "分卷游戏");
  const part = await put(base, "Game.7z.001", "");
  await put(base, "Game.7z.002", "");
  await put(base, "Readme.txt", "");
  expect(await (await request("add", { path: base })).json()).toEqual({ status: "archive", split: true });
  expect(await (await request("add", { path: part })).json()).toEqual({ status: "archive", split: true });
  await put(games, "单文件/game.ZIP", "");
  const result = await (await request("scan", {})).json();
  expect(result.results).toContainEqual({ directory: "单文件", status: "archive", split: false });
  expect(result.games).toEqual([]);
  await sample(base, "MZ");
  expect((await (await request("add", { path: base })).json()).game.engine).toBe("MZ");
});

test("requires ACL and grants for registration and subsequent resource access", async () => {
  const base = path.join(root, "existing");
  const entry = await sample(base, "MV");
  expect((await request("add", { path: base })).status).toBe(403);
  userGrants[1000] = [base];
  const { game } = await (await request("add", { path: base })).json();
  expect(await (await request(`game/${game.id}/location`)).json()).toEqual({ path: base });
  denied.add(entry);
  expect((await request(`game/${game.id}/session`, {})).status).toBe(403);
  denied.clear();
  userGrants[1000] = [];
  expect((await request(`game/${game.id}/asset?file=index.html`)).status).toBe(403);
  expect((await request(`game/${game.id}/location`)).status).toBe(403);
});

test("keeps display names and labels independent of recognition and save paths", async () => {
  const base = path.join(games, "MZ");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const before = await (await request(`${route}/settings`)).json();
  const renamed = await (await request(`${route}/metadata`, {
    displayTitle: "日语练习", tags: ["RPG", "rpg", "待玩"], comment: "第一章\r\n\t第一个存档"
  })).json();
  expect(renamed).toEqual({ ...game, title: "日语练习", originalTitle: game.title, tags: ["rpg", "待玩"],
    comment: "第一章\n\t第一个存档" });
  const rescanned = await (await request("scan", {})).json();
  expect(rescanned.games).toEqual([renamed]);
  expect((await (await request(`${route}/settings`)).json()).savePath).toBe(before.savePath);
  expect((await request(`${route}/metadata`, { displayTitle: "", tags: ["a\nb"] })).status).toBe(400);
  expect((await request(`${route}/metadata`, { displayTitle: "", tags: [], comment: "\0" })).status).toBe(400);
  await request("add", { path: base }, 1001);
  expect((await (await request("library", undefined, 1001)).json()).games).toEqual([game]);
  expect(await (await request(`${route}/metadata`, { displayTitle: "", tags: [], comment: "" })).json()).toEqual(game);
});

test("serves the registered game's local title PNG only when authorized", async () => {
  const base = path.join(games, "MV");
  await sample(base, "MV");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==", "base64");
  const file = await put(base, "img/titles1/Title PNG.png", png);
  await put(base, "data/System.json", JSON.stringify({ gameTitle: "Cover sample", title1Name: "Title PNG" }));
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/cover`;
  const cover = await request(route);
  expect(cover.headers.get("content-type")).toBe("image/png");
  expect(Buffer.from(await cover.arrayBuffer())).toEqual(png);
  expect((await request(route, undefined, 1001)).status).toBe(404);
  denied.add(file);
  expect((await request(route)).status).toBe(204);
  await put(base, "img/other.png", png);
  await put(base, "data/System.json", JSON.stringify({ gameTitle: "Cover sample", title1Name: "../other" }));
  expect((await request(route)).status).toBe(204);
  expect((await request(route, { action: "upload", data: Buffer.from("<svg/>").toString("base64") })).status).toBe(400);
  expect(await (await request(route, { action: "upload", data: png.toString("base64") })).json()).toEqual({ customCover: true });
  expect(Buffer.from(await (await request(route)).arrayBuffer())).toEqual(png);
  await request("add", { path: base }, 1001);
  expect((await request(route, undefined, 1001)).status).toBe(204);
  expect(await (await request(route, { action: "reset" })).json()).toEqual({ customCover: false });
  expect((await request(route)).status).toBe(204);
});

for (const [engine, suffix] of [["MV", "rpgmvp"], ["MZ", "png_"]]) {
  test(`extracts ${engine} title layers into per-user AppShare PNGs`, async () => {
    const base = path.join(games, engine);
    await sample(base, engine, "web/index.html");
    await put(base, "package.json", JSON.stringify({ main: "web/index.html" }));
    const web = path.join(base, "web");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==", "base64");
    const overlay = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGP4z8AAQYwMAA0HAf8DMIgGAAAAAElFTkSuQmCC", "base64");
    const key = Buffer.from("e17a226671fc42ac9b25aad184a0248d", "hex");
    const config = { gameTitle: "封面样本", title1Name: "标题 背景", title2Name: "Logo",
      hasEncryptedImages: true, encryptionKey: key.toString("hex") };
    const system = "data/System.json";
    await put(web, system, "\uFEFF" + JSON.stringify(config));
    const encrypted = Buffer.concat([Buffer.from("5250474d560000000003010000000000", "hex"), png]);
    for (let index = 0; index < 16; index++) encrypted[16 + index] ^= key[index];
    const source = await put(web, `img/titles1/标题 背景.${suffix}`, encrypted);
    await put(web, "img/titles2/Logo.png", overlay);
    const { game } = await (await request("add", { path: web })).json();
    const route = `game/${game.id}/cover`;
    const settingsRoute = `game/${game.id}/settings`;
    const directory = path.join(state, "users", "1000", "covers", `封面样本 [${engine}]`);
    const expected = [path.join(directory, "title1.png"), path.join(directory, "title2.png")];
    expect(await readFile(expected[0])).toEqual(png);
    expect(await readFile(expected[1])).toEqual(overlay);
    const [baseImage, overlayImage] = await Promise.all([request(`${route}?layer=1`), request(`${route}?layer=2`)]);
    expect(Buffer.from(await baseImage.arrayBuffer())).toEqual(png);
    expect(Buffer.from(await overlayImage.arrayBuffer())).toEqual(overlay);
    expect((await (await request(settingsRoute)).json()).coverFiles).toEqual(expected);
    const scan = await (await request("scan", {}, 1001)).json();
    expect(scan.games.some(entry => entry.id === game.id)).toBe(true);
    const other = expected.map(file => path.join(state, "users", "1001", "covers", path.basename(directory), path.basename(file)));
    expect(await Bun.file(other[0]).exists()).toBe(false);
    expect((await (await request(settingsRoute, undefined, 1001)).json()).coverFiles).toEqual(other);
    expect(await readFile(other[0])).toEqual(png);

    const alternative = await put(web, `img/pictures/Logo.${suffix}`, encrypted);
    const outside = await put(games, "Outside.png", overlay);
    expect((await request(route, { action: "select", path: outside })).status).toBe(403);
    denied.add(alternative);
    expect((await request(route, { action: "select", path: alternative })).status).toBe(403);
    denied.delete(alternative);
    expect(await (await request(route, { action: "select", path: alternative })).json()).toEqual({ customCover: true });
    expect((await (await request(settingsRoute, undefined, 1001)).json()).customCover).toBe(false);
    expect(Buffer.from(await (await request(`${route}?layer=1`)).arrayBuffer())).toEqual(png);
    expect((await request(`${route}?layer=2`)).status).toBe(204);

    await request(route, { action: "upload", data: overlay.toString("base64") });
    expect(Buffer.from(await (await request(`${route}?layer=1`)).arrayBuffer())).toEqual(overlay);
    expect((await request(`${route}?layer=2`)).status).toBe(204);
    await request(route, { action: "reset" });
    expect(Buffer.from(await (await request(`${route}?layer=2`)).arrayBuffer())).toEqual(overlay);

    denied.add(source);
    expect((await (await request(settingsRoute)).json()).coverFiles).toEqual([expected[1]]);
    expect(await Bun.file(expected[0]).exists()).toBe(false);
    expect((await request(`${route}?layer=1`)).status).toBe(204);
    expect(Buffer.from(await (await request(route)).arrayBuffer())).toEqual(overlay);
    denied.clear();
    await put(web, system, JSON.stringify({ ...config, encryptionKey: "0".repeat(32) }));
    expect((await request(`${route}?layer=1`)).status).toBe(204);
    await put(web, system, JSON.stringify(config));
    await put(web, `img/titles1/标题 背景.${suffix}`, Buffer.alloc(encrypted.length));
    expect((await request(`${route}?layer=1`)).status).toBe(204);
  });
}

test("keeps custom font uploads scoped to one user and game and rejects invalid replacements", async () => {
  const base = path.join(games, "MZ");
  const entry = await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  await request("add", { path: base }, 1001);
  const secondBase = path.join(games, "MV");
  await sample(secondBase, "MV");
  const { game: second } = await (await request("add", { path: secondBase })).json();
  const route = `game/${game.id}`;
  const font = Buffer.alloc(32);
  font.writeUInt32BE(0x00010000);
  font.writeUInt16BE(1, 4);
  font.write("name", 12);
  font.writeUInt32BE(28, 20);
  font.writeUInt32BE(4, 24);
  const data = font.toString("base64");
  const upload = { action: "upload", name: "中文字体.ttf", data };
  expect((await (await request(`${route}/settings`)).json()).fontName).toBeNull();
  expect(await (await request(`${route}/font`, upload)).json()).toEqual({ fontName: upload.name });
  expect((await (await request(`${route}/session`, {})).json()).fontName).toBe(upload.name);
  const download = await request(`${route}/font`);
  expect(download.headers.get("content-disposition")).toBe("attachment");
  expect(download.headers.get("x-game-mime")).toBe("font/ttf");
  expect(Buffer.from(await download.arrayBuffer())).toEqual(font);
  expect((await request(`${route}/font`, undefined, 1001)).status).toBe(404);
  expect((await request(`game/${second.id}/font`)).status).toBe(404);
  expect((await request(`${route}/font`, { ...upload, name: "../other.ttf" })).status).toBe(400);
  expect((await request(`${route}/font`, { ...upload, data: font.subarray(0, 30).toString("base64") })).status).toBe(400);
  expect((await request(`${route}/font`, { ...upload, data: "A".repeat(12 * 1024 * 1024 / 3 * 4 + 4) })).status).toBe(413);
  expect((await (await request(`${route}/settings`)).json()).fontName).toBe(upload.name);
  denied.add(entry);
  expect((await request(`${route}/font`)).status).toBe(403);
  expect((await request(`${route}/font`, { action: "reset" })).status).toBe(403);
  denied.clear();
  expect(await (await request(`${route}/font`, { action: "reset" })).json()).toEqual({ fontName: null });
  expect((await (await request(`${route}/session`, {})).json()).fontName).toBeNull();
});

test("saves only valid keyboard and standard gamepad mappings for the signed-in game", async () => {
  const base = path.join(games, "MV");
  await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  await request("add", { path: base }, 1001);
  const route = `game/${game.id}`;
  const controls = [
    { device: "keyboard", code: 80, action: "ok" },
    { device: "gamepad", code: 0, action: "none" },
    { device: "gamepad-axis", code: 7, action: "ok" },
    { device: "shortcut", code: 80, action: "speed" },
    { device: "touch", code: 4, action: "pageup" }
  ];
  expect(await (await request(`${route}/controls`, { controls })).json()).toEqual({ controls });
  expect((await request(`${route}/controls`, { controls: [...controls, controls[0]] })).status).toBe(400);
  expect((await request(`${route}/controls`, { controls: [{ device: "gamepad", code: 190, action: "down" }] })).status).toBe(400);
  expect((await request(`${route}/controls`, { controls: [{ device: "gamepad-axis", code: 8, action: "down" }] })).status).toBe(400);
  expect((await request(`${route}/controls`, { controls: [{ device: "shortcut", code: 71, action: "speed" }] })).status).toBe(400);
  expect((await (await request(`${route}/session`, {})).json()).controls).toEqual(controls);
  expect((await (await request(`${route}/session`, {}, 1001)).json()).controls).toEqual([]);
  expect(await (await request(`${route}/controls`, { controls: [] })).json()).toEqual({ controls: [] });
  expect((await (await request(`${route}/settings`)).json()).controls).toEqual([]);
});

test("stores named control profiles, activates the selected bindings and rejects stale changes", async () => {
  const base = path.join(games, "Controller profiles");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  await request("add", { path: base }, 1001);
  const route = `game/${game.id}`;
  const endpoint = `${route}/controls`;
  const bindings = [{ device: "gamepad", code: 1, action: "ok" }];
  const { profiles: initial } = await (await request(endpoint)).json();
  expect(initial).toEqual({ revision: 0, activeId: null, controls: [], profiles: [] });
  const create = { action: "save", id: null, name: "自定义", controls: bindings, revision: initial.revision };
  const { profiles: saved } = await (await request(endpoint, create)).json();
  expect(saved.profiles).toHaveLength(1);
  expect(saved.profiles[0]).toMatchObject({ id: saved.activeId, name: "自定义", controls: bindings });
  expect((await (await request(`${route}/session`, {})).json()).controls).toEqual(bindings);
  expect((await request(endpoint, create)).status).toBe(409);
  expect((await request(endpoint, { ...create, revision: saved.revision })).status).toBe(400);
  expect((await (await request(endpoint, undefined, 1001)).json()).profiles.profiles).toEqual([]);
  const { profiles: baseProfile } = await (await request(endpoint, { action: "activate", id: null, revision: saved.revision })).json();
  expect(baseProfile.activeId).toBeNull();
  expect((await (await request(`${route}/session`, {})).json()).controls).toEqual([]);
  const { profiles: removed } = await (await request(endpoint,
    { action: "delete", id: saved.activeId, revision: baseProfile.revision })).json();
  expect(removed.profiles).toEqual([]);
});

test("stores a custom touch layout per account and rejects invalid geometry", async () => {
  const base = path.join(games, "Touch profile");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  await request("add", { path: base }, 1001);
  const route = `game/${game.id}`;
  const stick = { type: "stick", x: 5, y: 90, size: 100, opacity: 75, deadzone: 25, directions: 8 };
  const button = { type: "button", x: 95, y: 80, size: 44, opacity: 100, action: "ok", label: "对话" };
  const layout = [stick, button];
  expect(await (await request(`${route}/touch-layout`, { layout })).json()).toEqual({ touchLayout: layout });
  expect((await request(`${route}/touch-layout`, { layout: [{ ...stick, x: 125 }] })).status).toBe(400);
  expect((await request(`${route}/touch-layout`, { layout: [{ ...button, action: ["ok"] }] })).status).toBe(400);
  expect((await request(`${route}/touch-layout`, { layout: Array(17).fill(button) })).status).toBe(400);
  expect((await (await request(`${route}/settings`)).json()).touchLayout).toEqual(layout);
  expect((await (await request(`${route}/session`, {})).json()).touchLayout).toEqual(layout);
  expect((await (await request(`${route}/session`, {}, 1001)).json()).touchLayout).toBeNull();
  expect(await (await request(`${route}/touch-layout`, { layout: null })).json()).toEqual({ touchLayout: null });
  expect((await (await request(`${route}/settings`)).json()).touchLayout).toBeNull();
});

test("preserves legacy touch layouts and switches named layouts per account", async () => {
  const base = path.join(games, "Touch layout profiles");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  await request("add", { path: base }, 1001);
  const route = `game/${game.id}`;
  const old = [{ type: "button", x: 5, y: 85, size: 48, opacity: 80, action: "ok", label: "确认" }];
  const { savePath } = await (await request(`${route}/settings`)).json();
  await mkdir(savePath, { recursive: true });
  await writeFile(path.join(savePath, "touch-layout.json"), JSON.stringify(old));
  const settings = await (await request(`${route}/settings`)).json();
  expect(settings.touchLayout).toEqual(old);
  const profiles = settings.touchProfiles;
  expect(profiles.profiles).toHaveLength(1);
  const colored = [{ ...old[0], background: "#fd7356", foreground: "#ffffff" }];
  const response = await request(`${route}/touch-layout`, {
    action: "save", revision: profiles.revision, id: null, name: "左手", layout: colored
  });
  expect(response.status).toBe(200);
  const saved = (await response.json()).touchProfiles;
  expect(saved.profiles[0].layout).toEqual(old);
  expect((await (await request(`${route}/session`, {})).json()).touchLayout).toEqual(colored);
  expect((await (await request(`${route}/session`, {}, 1001)).json()).touchLayout).toBeNull();
  expect((await request(`${route}/touch-layout`, { action: "activate", id: null, revision: profiles.revision })).status).toBe(409);
  expect((await request(`${route}/touch-layout`, {
    action: "save", revision: saved.revision, id: null, name: "左手", layout: colored
  })).status).toBe(400);
  expect((await request(`${route}/touch-layout`, {
    action: "save", revision: saved.revision, id: null, name: "右手", layout: [{ ...colored[0], background: "url(example)" }]
  })).status).toBe(400);
  const activated = await request(`${route}/touch-layout`, { action: "activate", id: null, revision: saved.revision });
  expect((await activated.json()).touchProfiles.profiles).toHaveLength(2);
  expect((await (await request(`${route}/session`, {})).json()).touchLayout).toBeNull();
});

test("remembers a library display mode independently for each account", async () => {
  const mode = async uid => (await (await request("library", undefined, uid)).json()).viewMode;
  expect(await mode(1000)).toBe("auto");
  expect(await (await request("library-settings", { viewMode: "list" })).json()).toEqual({ viewMode: "list" });
  expect(await mode(1000)).toBe("list");
  expect(await mode(1001)).toBe("auto");
  expect((await request("library-settings", { viewMode: "some-style" })).status).toBe(400);
  expect(await mode(1000)).toBe("list");
});

test("records only authorized launch history and hides entries removed from the library", async () => {
  const base = path.join(games, "Played game");
  const entry = await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  await request("add", { path: base }, 1001);
  const route = `game/${game.id}`;
  const last = async uid => (await (await request("library", undefined, uid)).json()).lastPlayed;
  expect(await last(1000)).toBeNull();
  denied.add(entry);
  expect((await request(`${route}/played`, {})).status).toBe(403);
  denied.delete(entry);
  const launched = await (await request(`${route}/played`, {})).json();
  expect(launched).toEqual({ lastPlayed: game.id, firstPlayedAt: launched.lastPlayedAt, lastPlayedAt: expect.any(Number) });
  expect(launched.lastPlayedAt).toBeGreaterThan(1000000000000);
  expect((await (await request("library")).json()).games[0].firstPlayedAt).toBe(launched.firstPlayedAt);
  expect(await last(1000)).toBe(game.id);
  expect(await last(1001)).toBeNull();
  await request(`${route}/delete`, {});
  expect(await last(1000)).toBeNull();
});

test("keeps numeric locks as a separately requested per-account game preset", async () => {
  const base = path.join(games, "MV");
  await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  await request("add", { path: base }, 1001);
  const route = `game/${game.id}`;
  const locks = [{ section: "gold", id: 0, value: 90 }, { section: "switches", id: 1, value: true }];
  expect(await (await request(`${route}/lock-preset`, { locks })).json()).toEqual({ locks });
  expect((await request(`${route}/lock-preset`, { locks: [...locks, locks[0]] })).status).toBe(400);
  expect((await request(`${route}/lock-preset`, { locks: [{ section: "switches", id: 1, value: 1 }] })).status).toBe(400);
  expect(await (await request(`${route}/lock-preset`, undefined, 1001)).json()).toEqual({ locks: [] });
  expect((await (await request(`${route}/session`, {})).json()).locks).toBeUndefined();
  expect(await (await request(`${route}/lock-preset`)).json()).toEqual({ locks });
  const variables = Array.from({ length: 256 }, (_, i) => ({ section: "variables", id: i + 1, value: i }));
  const switches = Array.from({ length: 256 }, (_, i) => ({ section: "switches", id: i + 1, value: false }));
  const complete = [locks[0], ...variables, ...switches];
  expect((await request(`${route}/lock-preset`, { locks: complete })).status).toBe(200);
  expect((await request(`${route}/lock-preset`, { locks: [...complete, { section: "switches", id: 257, value: false }] })).status).toBe(400);
  expect(await (await request(`${route}/lock-preset`)).json()).toEqual({ locks: complete });
});

test("saves, validates and deletes a gameplay preset without affecting game startup", async () => {
  const base = path.join(games, "MZ");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const preset = { speed: 2, animationMode: "fast", moveSpeed: 0, fontScale: 100, boostKey: "", boostSpeed: 4,
    through: true, encounters: true, godMode: false, unlockEquip: false, dash: false, oneHit: false, stopShake: false };
  expect(await (await request(`${route}/play-preset`, { preset: { ...preset, autoSaveSeconds: 30 } })).json()).toEqual({ preset });
  expect((await request(`${route}/play-preset`, { preset: { ...preset, speed: 10 } })).status).toBe(400);
  expect((await (await request(`${route}/session`, {})).json()).preset).toBeUndefined();
  expect(await (await request(`${route}/play-preset`)).json()).toEqual({ preset });
  expect(await (await request(`${route}/play-preset`, { preset: null })).json()).toEqual({ preset: null });
  expect(await (await request(`${route}/play-preset`)).json()).toEqual({ preset: null });
});

test("resolves Windows-style asset casing while checking the actual filename's ACL", async () => {
  const base = path.join(games, "MV");
  await sample(base, "MV");
  const file = await put(base, "img/system/window.png", "window");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/asset?file=img/system/Window.png`;
  expect(await (await request(route)).text()).toBe("window");
  denied.add(file);
  expect((await request(route)).status).toBe(403);
});

test("bounds prefetch reads to authorized map assets while leaving gameplay reads available", async () => {
  const base = path.join(games, "MZ");
  await sample(base, "MZ");
  const small = await put(base, "data/Map001.json", '{"width":5}');
  await put(base, "data/Map002.json", Buffer.alloc(6 * 1024 * 1024 + 1));
  const { game } = await (await request("add", { path: base })).json();
  const asset = file => `game/${game.id}/asset?file=${encodeURIComponent(file)}`;
  const prefetch = file => request(`${asset(file)}&prefetch=map`);
  expect(await (await prefetch("data/Map001.json")).text()).toBe('{"width":5}');
  expect((await prefetch("data/Map002.json")).status).toBe(413);
  expect((await request(asset("data/Map002.json"))).status).toBe(200);
  expect((await prefetch("data/System.json")).status).toBe(400);
  denied.add(small);
  expect((await prefetch("data/Map001.json")).status).toBe(403);
});

test("serves plugin TSV and CSV with text types and enforces file permissions", async () => {
  const base = path.join(games, "MZ");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  for (const [ext, separator, mime] of [["tsv", "\t", "text/tab-separated-values"], ["csv", ",", "text/csv"]]) {
    const name = `js/plugins/data/talk/result_talks.${ext}`;
    const contents = `id${separator}text\n1${separator}测试\n`;
    const file = await put(base, name, contents);
    const route = `game/${game.id}/asset?file=${encodeURIComponent(name)}`;
    const response = await request(route);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-game-mime")).toBe(`${mime}; charset=utf-8`);
    expect(await response.text()).toBe(contents);
    denied.add(file);
    expect((await request(route)).status).toBe(403);
  }
});

test("allows custom assets only when the game owner disables its whitelist", async () => {
  const base = path.join(games, "Live2D");
  await sample(base, "MZ");
  const file = await put(base, "models/example.moc3", "model");
  await put(base, "save/example.moc3", "private");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const model = `${route}/asset?file=models/example.moc3`;
  expect((await (await request(`${route}/settings`)).json()).resourceWhitelist).toBe(true);
  expect((await request(model)).status).toBe(403);
  expect((await request(`${route}/settings`, { resourceWhitelist: false }, 1001)).status).toBe(404);
  expect((await request(`${route}/settings`, { resourceWhitelist: false })).status).toBe(200);
  await request("add", { path: base });
  expect(await (await request(model)).text()).toBe("model");
  expect((await request(`${route}/asset?file=save/example.moc3`)).status).toBe(403);
  denied.add(file);
  expect((await request(model)).status).toBe(403);
  denied.clear();
  await request(`${route}/settings`, { resourceWhitelist: true });
  expect((await request(model)).status).toBe(403);
});

test("remembers the image fallback choice and keeps HTTP authorization in force", async () => {
  const base = path.join(games, "Image fallback");
  await sample(base, "MZ");
  const protectedImage = await put(base, "img/pictures/protected.png", "owner fixture");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  expect((await (await request(`${route}/session`, {})).json()).missingImageFallback).toBe(false);
  expect((await (await request(`${route}/session`, {})).json()).missingAudioFallback).toBe(false);
  const choice = { resourceWhitelist: true, missingImageFallback: true, missingAudioFallback: true };
  expect(await (await request(`${route}/settings`, choice)).json()).toEqual(choice);
  await request("add", { path: base });
  expect((await (await request(`${route}/session`, {})).json()).missingImageFallback).toBe(true);
  expect((await (await request(`${route}/session`, {})).json()).missingAudioFallback).toBe(true);
  denied.add(protectedImage);
  expect((await request(`${route}/asset?file=img/pictures/protected.png`)).status).toBe(403);
  expect((await request(`${route}/asset?file=img/pictures/absent.png`)).status).toBe(404);
  expect((await request(`${route}/asset?file=img/pictures/absent.binmod`)).status).toBe(403);
});

test("keeps the bundled translation preference per account and game across registration", async () => {
  const base = path.join(games, "Translation preference");
  await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  await request("add", { path: base }, 1001);
  const route = `game/${game.id}`;
  expect((await (await request(`${route}/settings`)).json()).preferLibraryTranslation).toBe(false);
  const input = { resourceWhitelist: true, preferLibraryTranslation: true };
  expect((await (await request(`${route}/settings`, input)).json()).preferLibraryTranslation).toBe(true);
  await request("add", { path: base });
  expect((await (await request(`${route}/session`, {})).json()).preferLibraryTranslation).toBe(true);
  expect((await (await request(`${route}/settings`, undefined, 1001)).json()).preferLibraryTranslation).toBe(false);
  expect((await request(`${route}/settings`, { ...input, preferLibraryTranslation: "off" })).status).toBe(400);
  await request(`${route}/settings`, { ...input, preferLibraryTranslation: false });
  expect((await (await request(`${route}/session`, {})).json()).preferLibraryTranslation).toBeUndefined();
});

test("writes saves to distinguishable title folders and retains saves after re-adding", async () => {
  const base = path.join(games, "First");
  const secondBase = path.join(games, "Second");
  await sample(base, "MV");
  await sample(secondBase, "MV");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const changes = { file1: Buffer.from("N4XyA===").toString("base64") };
  const saved = await (await request(`${route}/save`, { revision: 0, changes })).json();
  const info = await (await request(`${route}/settings`)).json();
  expect(path.basename(info.savePath)).toBe("测试 MV [MV]");
  expect(info.slots).toEqual([1]);
  expect(saved.slots).toEqual(changes);
  expect(JSON.parse(await readFile(path.join(info.savePath, "state.json"), "utf8"))).toEqual(saved);
  const { game: second } = await (await request("add", { path: secondBase })).json();
  const secondInfo = await (await request(`game/${second.id}/settings`)).json();
  expect(path.basename(secondInfo.savePath)).toBe("测试 MV [MV] (2)");
  await request(`${route}/delete`, {});
  await request("add", { path: base });
  const session = await (await request(`${route}/session`, {})).json();
  expect(session.revision).toBe(1);
  expect(session.slots).toEqual(changes);
});

test("backs up, exports, imports and restores the signed-in user's save snapshot", async () => {
  const base = path.join(games, "Backup test");
  await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const slot = Buffer.from("N4XyA===").toString("base64");
  expect((await request(`${route}/backups`, { action: "create", label: "first" })).status).toBe(409);
  await request(`${route}/save`, { revision: 0, changes: { file1: slot } });
  const { id } = await (await request(`${route}/backups`, { action: "create", label: "first" })).json();
  expect((await request(`${route}/backups?id=${id}`, undefined, 1001)).status).toBe(404);
  const backup = await (await request(`${route}/backups?id=${id}`)).json();
  expect(backup.snapshot.slots).toEqual({ file1: slot });
  expect((await request(`${route}/backups`, { action: "import", backup: { ...backup, game: "wrong" } })).status).toBe(400);
  const imported = await (await request(`${route}/backups`, { action: "import", backup })).json();
  await request(`${route}/save`, { revision: 1, changes: { file1: null, file2: slot } });
  expect((await request(`${route}/backups`, { action: "restore", id: imported.id, revision: 1 })).status).toBe(409);
  expect((await request(`${route}/backups`, { action: "restore", id: imported.id, revision: 2 })).status).toBe(200);
  const after = await (await request(`${route}/session`, {})).json();
  expect(after.revision).toBe(3);
  expect(after.slots).toEqual({ file1: slot });
  const list = await (await request(`${route}/backups`)).json();
  expect(list.backups.some(item => item.label === "恢复前备份")).toBe(true);
  expect((await request(`${route}/backups`, { action: "remove", id })).status).toBe(200);
  expect((await request(`${route}/backups?id=${id}`)).status).toBe(404);
});

test("lists backups across games and keeps removed game backups available only to their owner", async () => {
  const mv = path.join(games, "Backup catalog MV");
  const mz = path.join(games, "Backup catalog MZ");
  await sample(mv, "MV");
  await sample(mz, "MZ");
  const { game: first } = await (await request("add", { path: mv })).json();
  const { game: second } = await (await request("add", { path: mz })).json();
  const emptyList = await (await request("backup-library")).json();
  expect(emptyList.games.every(game => game.count === 0 && game.registered)).toBe(true);
  const scope = `backup-library?game=${first.id}`;
  expect(await (await request(scope)).json()).toEqual({ backups: [], revision: 0, autoBackup: false, registered: true });
  const slot = Buffer.from(LZString.compressToBase64(JSON.stringify({ gold: 100 }))).toString("base64");
  await request(`game/${first.id}/save`, { revision: 0, changes: { file1: slot } });
  const { id } = await (await request(scope, { action: "create", label: "全库备份" })).json();
  expect((await (await request("backup-library")).json()).games.map(game => [game.id, game.count]))
    .toEqual([[first.id, 1], [second.id, 0]]);
  await request(`game/${first.id}/delete`, {});
  expect((await (await request(scope)).json())).toMatchObject({ registered: false, backups: [{ id, label: "全库备份" }] });
  expect((await request(`${scope}&id=${id}`, undefined, 1001)).status).toBe(404);
  expect((await request(scope, { action: "restore", id, revision: 1 })).status).toBe(409);
  expect((await (await request(`${scope}&id=${id}`)).json()).snapshot.slots.file1).toBe(slot);
  await request("add", { path: mv });
  expect((await (await request(scope)).json()).registered).toBe(true);
  expect((await request(scope, { action: "restore", id, revision: 1 })).status).toBe(200);
  await request(`game/${first.id}/delete`, {});
  expect((await request(scope, { action: "remove", id })).status).toBe(200);
  expect((await request(scope, { action: "remove", id })).status).toBe(404);
});

test("stages authorized MV/MZ ZIPs from a copied MTool backup library", async () => {
  const base = path.join(games, "MTool backup sample");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/mtool-saves`;
  const slots = {
    file1: deflateSync(JSON.stringify({ gold: 200 })).toString("base64"),
    global: deflateSync(JSON.stringify([null, { title: "MTool slot" }])).toString("base64")
  };
  const zip = nativeSaveArchive(slots, "MZ");
  const directory = path.join(base, "Tool", "gameSaveBackup");
  const name = "游戏名称/2026-12-03 ET.zip";
  const file = await put(directory, `MVMZSaveData/${name}`, zip);
  await put(directory, "RGSSSaveData/other game.zip", zip);
  expect(await (await request(route, { action: "list" })).json()).toEqual({
    archives: [{ id: `0/${name}`, name }], limited: false
  });
  expect((await (await request(route, { action: "list", directory })).json()).archives).toHaveLength(1);
  expect((await request(route, { action: "import", id: "0/../RGSSSaveData/other game.zip" })).status).toBe(400);
  denied.add(file);
  expect((await request(route, { action: "import", id: `0/${name}` })).status).toBe(404);
  denied.delete(file);
  const { id } = await (await request(route, { action: "import", id: `0/${name}` })).json();
  const backup = await (await request(`game/${game.id}/backups?id=${id}`)).json();
  expect(backup.label).toBe("MTool · 2026-12-03 ET");
  expect(backup.snapshot.slots.file1).toBe(slots.file1);
  expect((await (await request(`game/${game.id}/session`, {})).json()).slots).toEqual({});
  expect(await readFile(file)).toEqual(zip);
});

test("remembers an authorized MTool backup directory per account and rechecks it before use", async () => {
  const base = path.join(games, "Remember MTool directory");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  await request("add", { path: base }, 1001);
  const route = `game/${game.id}/mtool-saves`;
  const external = path.join(games, "Copied MTool backups");
  const source = await put(external, "MVMZSaveData/Copied/2026-11-18 01_02_03.zip", storedZip({
    "Contents.json": { system: { "@": "Game_System" }, party: { "@": "Game_Party" },
      map: { "@": "Game_Map" }, player: { "@": "Game_Player" } }
  }));
  const remembered = { action: "list", saved: true };
  expect((await request(route, remembered)).status).toBe(404);
  expect((await request(route, { action: "list", directory: source, remember: true })).status).toBe(404);
  const response = await (await request(route, { action: "list", directory: external, remember: true })).json();
  expect(response).toMatchObject({ directory: external, archives: [{ id: "0/Copied/2026-11-18 01_02_03.zip" }] });
  expect(await (await request(route, remembered)).json()).toEqual(response);
  expect((await request(route, remembered, 1001)).status).toBe(404);
  denied.add(external);
  expect((await request(route, remembered)).status).toBe(404);
  expect((await request(route, { action: "import", directory: external, id: response.archives[0].id })).status).toBe(403);
  denied.delete(external);
  expect((await request(route, { action: "import", directory: external, id: response.archives[0].id })).status).toBe(200);
  expect((await request(route, { action: "forget-directory" })).status).toBe(200);
  expect((await request(route, remembered)).status).toBe(404);
});

test("sorts native MTool autosaves by calendar time and preserves the original filename", async () => {
  const base = path.join(games, "MTool automatic backups");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/mtool-saves`;
  const directory = "Tool/gameSaveBackup/MVMZSaveData/HEROINEVILLAINsSIDE";
  const old = "2026-12-9 03_33_04_タイトル_3m_AutoSave.zip";
  const recent = "2026-12-10 03_45_04_タイトル_14m59s_AutoSave.zip";
  await put(base, `${directory}/${old}`, "");
  await put(base, `${directory}/${recent}`, "");
  await put(base, `${directory}/2026-2-30 04_51_22_Invalid_AutoSave.zip`, "");
  const { archives } = await (await request(route, { action: "list" })).json();
  expect(archives[0]).toEqual({ id: `0/HEROINEVILLAINsSIDE/${recent}`, name: `HEROINEVILLAINsSIDE/${recent}`,
    recordedAt: "2026-12-10 03:45:04", automatic: true, mapName: "タイトル", playtime: "14m59s" });
  expect(archives[1]).toMatchObject({ recordedAt: "2026-12-09 03:33:04", mapName: "タイトル" });
  expect(archives[2].recordedAt).toBeUndefined();
});

test("stages genuine-format MTool MZ JSON archives as an autosave and leaves the game's existing slots alone", async () => {
  const base = path.join(games, "MTool JSON backup");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const contents = {
    system: { "@": "Game_System", _framesOnSave: 3672 },
    player: { "@": "Game_Player", _x: 4, _y: 5 },
    party: { "@": "Game_Party", _actors: [1], _gold: 91 },
    map: { "@": "Game_Map", _mapId: 3 },
    actors: { "@": "Game_Actors", _data: [null, { _faceName: "Actor1", _faceIndex: 2, _characterName: "Actor3", _characterIndex: 1 }] }
  };
  const config = { bgmVolume: 50 };
  const archive = storedZip({ "Contents.json": contents, "GlobalInfo.json": [null, { title: "An unrelated slot" }], "Config.json": config });
  const oldSlot = deflateSync(JSON.stringify({ gold: 2 })).toString("base64");
  const global = deflateSync(JSON.stringify([null, { title: "Previous" }])).toString("base64");
  await request(`${route}/save`, { revision: 0, changes: { file1: oldSlot, global } });
  const native = body => request(`${route}/native-saves`, body, 1000, { "content-type": "application/zip" });
  const result = await native(archive);
  expect(result.status).toBe(200);
  const { id } = await result.json();
  const listed = await (await request(`${route}/backups?id=${id}`)).json();
  const decode = value => JSON.parse(inflateSync(Buffer.from(value, "base64")).toString("utf8"));
  expect(decode(listed.snapshot.slots.file0)).toEqual(contents);
  expect(decode(listed.snapshot.slots.config)).toEqual(config);
  expect(decode(listed.snapshot.slots.global)).toEqual([{
    title: game.title, characters: [["Actor3", 1]], faces: [["Actor1", 2]], playtime: "00:01:01", timestamp: expect.any(Number)
  }]);
  expect((await (await request(`${route}/session`, {})).json()).slots).toEqual({ file1: oldSlot, global });
  expect((await request(`${route}/backups`, { action: "restore", id, revision: 1, members: ["file0"] })).status).toBe(200);
  const restored = (await (await request(`${route}/session`, {})).json()).slots;
  expect(restored.file1).toBe(oldSlot);
  expect(restored.config).toBeUndefined();
  expect(decode(restored.global)[1]).toEqual({ title: "Previous" });
  expect((await native(storedZip({ "Contents.json": { system: { "@": "Game_System" } } }))).status).toBe(400);
  expect((await request(`${route}/native-saves?format=mtool&slot=file2`)).status).toBe(404);
  const exported = await request(`${route}/native-saves?format=mtool&slot=file0`);
  expect(exported.headers.get("content-disposition")).toBe('attachment; filename="MTool-MZ-file0.zip"');
  const reimport = await native(Buffer.from(await exported.arrayBuffer()));
  expect(reimport.status).toBe(200);
  const compared = await (await request(`${route}/backups?id=${(await reimport.json()).id}`)).json();
  expect(decode(compared.snapshot.slots.file0)).toEqual(contents);
  expect(compared.snapshot.slots.config).toBeUndefined();
});

test("stages an MV JsonEx snapshot without losing reference tags or changing other slots", async () => {
  const base = path.join(games, "MV JsonEx backup");
  await sample(base, "MV");
  const title = "  游戏标题  ";
  await put(base, "data/System.json", JSON.stringify({ gameTitle: title }));
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const contents = {
    "@c": 1, system: { "@": "Game_System", "@c": 2, _framesOnSave: 3672 },
    player: { "@": "Game_Player", "@c": 3, _x: 4, _y: 5 },
    party: { "@": "Game_Party", "@c": 4, _actors: { "@c": 5, "@a": [1] } },
    map: { "@": "Game_Map", "@c": 6, _mapId: 3 },
    actors: { "@": "Game_Actors", "@c": 7, _data: { "@c": 8, "@a": [
      null, { "@c": 9, _faceName: "Actor1", _faceIndex: 2, _characterName: "Actor3", _characterIndex: 1 }
    ] } },
    custom: { actor: { "@r": 9 } }
  };
  const encode = value => Buffer.from(LZString.compressToBase64(JSON.stringify(value))).toString("base64");
  const decode = value => JSON.parse(LZString.decompressFromBase64(Buffer.from(value, "base64").toString("ascii")));
  const oldSlot = encode({ gold: 2 });
  const global = encode([null, null, { title: "Previous" }]);
  await request(`${route}/save`, { revision: 0, changes: { file2: oldSlot, global } });
  const native = body => request(`${route}/native-saves`, body, 1000, { "content-type": "application/zip" });
  const response = await native(storedZip({ "Contents.json": contents, "GlobalInfo.json": [], "Config.json": { bgmVolume: 50 } }));
  expect(response.status).toBe(200);
  const { id } = await response.json();
  const { snapshot } = await (await request(`${route}/backups?id=${id}`)).json();
  expect(snapshot.slots.file0).toBeUndefined();
  expect(decode(snapshot.slots.file1)).toEqual(contents);
  expect(decode(snapshot.slots.global)[1]).toMatchObject({ globalId: "RPGMV", title,
    faces: [["Actor1", 2]], characters: [["Actor3", 1]], playtime: "00:01:01" });
  expect((await (await request(`${route}/session`, {})).json()).slots).toEqual({ file2: oldSlot, global });
  expect((await request(`${route}/backups`, { action: "restore", id, revision: 1, members: ["file1"] })).status).toBe(200);
  const restored = (await (await request(`${route}/session`, {})).json()).slots;
  expect(restored.file2).toBe(oldSlot);
  expect(restored.config).toBeUndefined();
  expect(decode(restored.global)[2]).toEqual({ title: "Previous" });
  const exported = await request(`${route}/native-saves?format=mtool&slot=file1`);
  expect(exported.headers.get("content-disposition")).toBe('attachment; filename="MTool-MV-file1.zip"');
  const imported = await native(Buffer.from(await exported.arrayBuffer()));
  expect(imported.status).toBe(200);
  const compared = await (await request(`${route}/backups?id=${(await imported.json()).id}`)).json();
  expect(compared.snapshot.slots.file1).toBe(restored.file1);
  expect((await request(`${route}/native-saves?format=mtool&slot=file0`)).status).toBe(404);
  delete contents.system["@c"];
  expect(await (await native(storedZip({ "Contents.json": contents }))).json()).toEqual({ error: "mtool-save-format" });
});

test("round-trips native MV and desktop MZ saves through a separate backup and ZIP", async () => {
  for (const engine of ["MV", "MZ"]) {
    const base = path.join(games, `Native ${engine}`);
    await sample(base, engine);
    const { game } = await (await request("add", { path: base })).json();
    const route = `game/${game.id}`;
    const ext = engine === "MV" ? "rpgsave" : "rmmzsave";
    const encode = value => {
      const json = JSON.stringify(value);
      return engine === "MV" ? Buffer.from(LZString.compressToBase64(json)) :
        Buffer.from(deflateSync(json).toString("latin1"), "utf8");
    };
    const decode = bytes => JSON.parse(engine === "MV" ? LZString.decompressFromBase64(bytes.toString("utf8")) :
      inflateSync(Buffer.from(new TextDecoder("utf-8", { fatal: true }).decode(bytes), "latin1")).toString("utf8"));
    const originals = {
      [`file1.${ext}`]: encode({ gold: 130 }),
      [`global.${ext}`]: encode([null, { title: "存档一" }, { title: "未选中的存档二" }])
    };
    const files = Object.entries(originals).map(([name, bytes]) => ({ name, data: bytes.toString("base64") }));
    expect((await request(`${route}/native-saves`, { files: [files[0]] })).status).toBe(400);
    expect((await request(`${route}/native-saves`, { files: [{ ...files[0], name: `../file1.${ext}` }, files[1]] })).status).toBe(400);
    const imported = await request(`${route}/native-saves`, { files });
    expect(imported.status).toBe(200);
    const { id } = await imported.json();
    expect((await (await request(`${route}/session`, {})).json()).slots).toEqual({});
    expect((await request(`${route}/backups`, { action: "restore", id, revision: 0, members: ["file1"] })).status).toBe(200);
    const response = await request(`${route}/native-saves`);
    expect(response.headers.get("content-type")).toBe("application/zip");
    const zip = Buffer.from(await response.arrayBuffer());
    const unpacked = new Map();
    for (let offset = 0; zip.readUInt32LE(offset) === 0x04034b50;) {
      const size = zip.readUInt32LE(offset + 18);
      const nameSize = zip.readUInt16LE(offset + 26);
      const start = offset + 30 + nameSize;
      unpacked.set(zip.toString("ascii", offset + 30, start), zip.subarray(start, start + size));
      offset = start + size;
    }
    expect(unpacked.size).toBe(2);
    expect(unpacked.get(`save/file1.${ext}`)).toEqual(originals[`file1.${ext}`]);
    expect(decode(unpacked.get(`save/global.${ext}`))).toEqual([null, { title: "存档一" }]);
    const zipHeaders = { "content-type": "application/zip" };
    const importedZip = await request(`${route}/native-saves`, zip, 1000, zipHeaders);
    expect(importedZip.status).toBe(200);
    const zipBackup = await (await request(`${route}/backups?id=${(await importedZip.json()).id}`)).json();
    const slotBytes = Buffer.from(zipBackup.snapshot.slots.file1, "base64");
    expect(engine === "MV" ? decode(slotBytes) : JSON.parse(inflateSync(slotBytes).toString("utf8"))).toEqual({ gold: 130 });
    expect((await request(`${route}/native-saves`, zip.subarray(0, zip.length - 1), 1000, zipHeaders)).status).toBe(400);
    expect((await request(`${route}/native-saves`, zip, 1000, { ...zipHeaders, "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await request(`${route}/native-saves`, undefined, 1001)).status).toBe(404);
  }
});

test("preserves extended MV slots through native ZIP backup and timed save settings", async () => {
  const base = path.join(games, "Extended slots");
  await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const encode = value => Buffer.from(LZString.compressToBase64(JSON.stringify(value))).toString("base64");
  const index = Array(1001).fill(null);
  index.push({ title: game.title, globalId: "RPGMV" });
  const progress = encode({ gold: 84 });
  expect((await request(`${route}/save`, { revision: 0, changes: { file1002: progress } })).status).toBe(400);
  const zip = nativeSaveArchive({ file1001: progress, global: encode(index) }, "MV");
  const staged = await request(`${route}/native-saves`, zip, 1000, { "content-type": "application/zip" });
  expect(staged.status).toBe(200);
  const { id } = await staged.json();
  const restore = await request(`${route}/backups`, { action: "restore", id, revision: 0, members: ["file1001"] });
  expect(restore.status).toBe(200);
  expect(await (await request(`${route}/save-inspector?slot=file1001`)).json()).toEqual({ gold: 84 });
  const policy = await request(`${route}/timed-autosave`, { policy: { seconds: 60, slot: 1001 } });
  expect((await policy.json()).policy.slot).toBe(1001);
});

test("downloads original save JSON and repairs a missing or invalid index without rewriting progress", async () => {
  for (const engine of ["MV", "MZ"]) {
    const base = path.join(games, `Index recovery ${engine}`);
    await sample(base, engine);
    const title = `  原始 ${engine} 标题  `;
    await put(base, "data/System.json", JSON.stringify({ gameTitle: title }));
    const { game } = await (await request("add", { path: base })).json();
    const route = `game/${game.id}`;
    const encode = text => (engine === "MV" ? Buffer.from(LZString.compressToBase64(text)) : deflateSync(text)).toString("base64");
    const tag = (name, id) => ({ "@": name, ...(engine === "MV" ? { "@c": id } : {}) });
    const contents = ` ${JSON.stringify({
      system: { ...tag("Game_System", 2), _framesOnSave: 3600 }, party: tag("Game_Party", 3),
      map: tag("Game_Map", 4), player: tag("Game_Player", 5)
    }, null, 2)}\n`;
    const initialIndex = [null, null, { title: "旧标题", pluginValue: 3 }, null, { title: "空槽位" }];
    const missing = engine === "MV" ? "file1" : "file0";
    const config = '{ "bgmVolume": 71 }\n';
    const current = { [missing]: encode(contents), file2: encode(contents), file3: encode('{"unrecognized":true}'),
      global: encode(JSON.stringify(initialIndex)), config: encode(config) };
    expect((await request(`${route}/save`, { revision: 0, changes: current })).status).toBe(200);
    const inspect = slot => request(`${route}/save-inspector${slot ? `?slot=${slot}` : ""}`);
    expect(await (await inspect()).json()).toEqual({ slots: Object.keys(current) });
    expect(await (await inspect(missing)).text()).toBe(contents);
    expect((await inspect("config")).headers.get("content-disposition")).toBe('attachment; filename="Config.json"');
    expect(await (await inspect("config")).text()).toBe(config);
    expect((await inspect("file99")).status).toBe(404);
    const maintenance = data => request(`${route}/save-inspector`, data);
    const preview = await (await maintenance({ action: "preview-index" })).json();
    expect(preview).toMatchObject({ revision: 1, indexInvalid: false, add: [Number(missing.slice(4))], remove: [4],
      update: engine === "MV" ? [2] : [], unreadable: [3] });
    expect((await maintenance({ action: "repair-index", revision: 0 })).status).toBe(409);
    const repaired = await (await maintenance({ action: "repair-index", revision: preview.revision })).json();
    expect(repaired.revision).toBe(2);
    expect(typeof repaired.backup).toBe("string");
    const index = await (await inspect("global")).json();
    expect(index[Number(missing.slice(4))]).toMatchObject({ title: engine === "MV" ? title : game.title, playtime: "00:01:00" });
    expect(index[2]).toMatchObject({ pluginValue: 3,
      ...(engine === "MV" ? { globalId: "RPGMV", title } : { title: "旧标题" }) });
    expect(index[4]).toBeUndefined();
    const after = (await (await request(`${route}/session`, {})).json()).slots;
    expect({ ...after, global: current.global }).toEqual(current);
    const backupResponse = await request(`${route}/backups?id=${repaired.backup}`);
    const old = await backupResponse.json();
    expect(backupResponse.status).toBe(200);
    expect(old.snapshot.slots).toEqual(current);
    expect(await (await maintenance({ action: "repair-index", revision: 2 })).json()).toMatchObject({ revision: 2, add: [], update: [] });
    await request(`${route}/save`, { revision: 2, changes: { global: encode("{}") } });
    expect(await (await maintenance({ action: "preview-index" })).json())
      .toMatchObject({ indexInvalid: true, add: [Number(missing.slice(4)), 2], unreadable: [3] });
  }
});

test("exchanges the live MTool snapshot ZIP without creating NAS save slots", async () => {
  const base = path.join(games, "Live snapshot MZ");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const contents = JSON.stringify({ system: { "@": "Game_System" }, party: { "@": "Game_Party" },
    map: { "@": "Game_Map" }, player: { "@": "Game_Player" } }, null, 2);
  const pack = await request(`${route}/save-inspector`, { action: "export-current", contents, global: "[]", config: "{\"bgmVolume\":75}" });
  expect(pack.status).toBe(200);
  expect(pack.headers.get("content-disposition")).toBe('attachment; filename="MTool-MZ-Raw.zip"');
  const zip = Buffer.from(await pack.arrayBuffer());
  const open = raw => request(`${route}/save-inspector?action=read-current`, raw, 1000, { "content-type": "application/zip" });
  expect(await (await open(zip)).text()).toBe(contents);
  expect((await open(storedZip({ "GlobalInfo.json": [] }))).status).toBe(400);
  const component = (key, raw, type) => request(`${route}/save-inspector?action=read-current&component=${key}`,
    raw, 1000, { "content-type": type });
  const direct = (key, raw) => component(key, raw, "application/octet-stream");
  expect(await (await component("config", zip, "application/zip")).json()).toEqual({ bgmVolume: 75 });
  expect(await (await component("global", storedZip({ "GlobalInfo.json": [null, { title: game.title }] }), "application/zip")).json())
    .toEqual([null, { title: game.title }]);
  expect((await component("global", storedZip({ "GlobalInfo.json": [null, { title: game.title }], "Config.json": 43 }), "application/zip")).status).toBe(200);
  expect(await (await direct("contents", contents)).text()).toBe(contents);
  expect(await (await direct("config", deflateSync('{"bgmVolume":61}'))).json()).toEqual({ bgmVolume: 61 });
  expect((await direct("global", '{"not":"an index"}')).status).toBe(400);
  expect((await request(`${route}/save-inspector`, { action: "export-current", contents, global: "{}", config: "{}" })).status).toBe(400);
  const snapshot = await request(`${route}/save-inspector`, {
    action: "backup-current", contents, global: "[]", config: "{}", mapName: " \u0007测试地图 ", playtime: 73
  });
  expect(snapshot.status).toBe(200);
  const { id: backupId } = await snapshot.json();
  const backup = await (await request(`${route}/backups?id=${backupId}`)).json();
  expect(backup).toMatchObject({ label: "游玩进度快照", mapName: "测试地图", playtime: 73 });
  const { backups: listed } = await (await request(`${route}/backups`)).json();
  expect(listed[0]).toMatchObject({ id: backupId, mapName: "测试地图", playtime: 73 });
  expect(inflateSync(Buffer.from(backup.snapshot.slots.file0, "base64")).toString("utf8")).toBe(contents);
  const query = `${route}/save-inspector?backup=${backupId}&slot=file0`;
  expect(await (await request(query)).text()).toBe(contents);
  expect((await request(query, undefined, 1001)).status).toBe(404);
  expect((await request(`${route}/save-inspector?backup=${backupId}&slot=file9`)).status).toBe(404);
  const name = "2026-12-4 03_39_04_タイトル_9m_AutoSave.zip";
  const original = await put(base, `Tool/gameSaveBackup/MVMZSaveData/Fixture/${name}`, zip);
  const list = await (await request(`${route}/mtool-saves`, { action: "list" })).json();
  const external = { action: "read-current", id: list.archives[0].id };
  expect(await (await request(`${route}/mtool-saves`, external)).text()).toBe(contents);
  denied.add(original);
  expect((await request(`${route}/mtool-saves`, external)).status).toBe(404);
  expect((await (await request(`${route}/backups`)).json()).backups).toHaveLength(1);
  expect(await (await request(`${route}/session`, {})).json()).toMatchObject({ revision: 0, slots: {} });
  const historical = `backup-library?game=${game.id}&id=${backupId}&format=mtool&slot=file0`;
  let fromHistory = await request(historical);
  expect(fromHistory.headers.get("content-disposition")).toBe('attachment; filename="MTool-MZ-file0.zip"');
  expect(await (await open(Buffer.from(await fromHistory.arrayBuffer()))).text()).toBe(contents);
  expect((await request(historical, undefined, 1001)).status).toBe(404);
  expect((await request(`${route}/delete`, {})).status).toBe(200);
  fromHistory = await request(historical);
  expect(fromHistory.status).toBe(200);
  expect(Buffer.from(await fromHistory.arrayBuffer()).subarray(0, 4).toString("hex")).toBe("504b0304");
});

test("retains five timed live backups independently of manual backups and normal slots", async () => {
  const base = path.join(games, "Timed live snapshots");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const policy = { seconds: 180, mode: "backup" };
  expect(await (await request(`${route}/timed-autosave`, { policy })).json()).toEqual({ policy });
  expect((await (await request(`${route}/session`, {})).json()).timedAutoSave).toEqual(policy);
  const contents = JSON.stringify({ system: { "@": "Game_System" }, party: { "@": "Game_Party" },
    map: { "@": "Game_Map" }, player: { "@": "Game_Player" } });
  const payload = { contents, global: "[]", config: "{}", mapName: "测试地图", playtime: 101 };
  const manual = await (await request(`${route}/save-inspector`, { ...payload, action: "backup-current" })).json();
  const ids = [];
  for (let count = 0; count < 7; count++) {
    const snapshot = JSON.parse(contents);
    snapshot.party._gold = count;
    const response = await request(`${route}/save-inspector`, { ...payload, contents: JSON.stringify(snapshot), action: "backup-timed" });
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.skipped).toBe(false);
    ids.push(result.id);
  }
  const { backups } = await (await request(`${route}/backups`)).json();
  expect(backups.filter(item => item.automatic).map(item => item.id)).toHaveLength(5);
  expect(backups.find(item => item.id === manual.id).automatic).toBe(false);
  expect(backups.find(item => item.id === ids.at(-1))).toMatchObject({
    label: "游玩自动备份", members: ["file0", "config"], mapName: "测试地图", playtime: 101
  });
  expect((await (await request(`${route}/session`, {})).json()).slots).toEqual({});
});

for (const engine of ["MV", "MZ"]) {
  test(`${engine} timed backups skip clock-only updates and retain actual progress and config changes`, async () => {
    const base = path.join(games, `${engine} timed duplicate`);
    await sample(base, engine);
    const { game } = await (await request("add", { path: base })).json();
    const route = `game/${game.id}`;
    const slot = engine === "MV" ? "file1" : "file0";
    const tag = (name, id) => ({ "@": name, ...(engine === "MV" ? { "@c": id } : {}) });
    const contents = {
      system: { ...tag("Game_System", 2), _saveCount: 1, _framesOnSave: 60, _sceneFramesOnSave: 80, _bgmOnSave: { name: "Town", pos: 1 } },
      party: { ...tag("Game_Party", 3), _gold: 50 }, map: { ...tag("Game_Map", 4), _mapId: 3 }, player: tag("Game_Player", 5)
    };
    const capture = async (config = {}, global = "[]") => {
      const response = await request(`${route}/save-inspector`, { contents: JSON.stringify(contents), global, config: JSON.stringify(config),
        action: "backup-timed" });
      expect(response.status).toBe(200);
      return response.json();
    };
    const first = await capture();
    expect(first.skipped).toBe(false);
    const { savePath } = await (await request(`${route}/settings`)).json();
    const backupPath = path.join(savePath, "backups", `${first.id}.json`);
    const previous = JSON.parse(await readFile(backupPath, "utf8"));
    expect(previous.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    delete previous.fingerprint;
    await writeFile(backupPath, JSON.stringify(previous));
    contents.system._saveCount++;
    contents.system._framesOnSave += 1800;
    contents.system._sceneFramesOnSave += 1800;
    contents.system._bgmOnSave.pos = 9;
    expect(await capture({}, "[null]")).toEqual({ id: first.id, skipped: true });
    const saved = await (await request(`${route}/save-inspector?backup=${first.id}&slot=${slot}`)).json();
    expect(saved.system._saveCount).toBe(1);
    expect(saved.system._bgmOnSave.pos).toBe(1);
    contents.party._gold += 5;
    const changed = await capture();
    expect(changed.skipped).toBe(false);
    const configured = await capture({ bgmVolume: 50 });
    expect(configured.skipped).toBe(false);
    contents.system._bgmOnSave.name = "Forest";
    expect((await capture({ bgmVolume: 50 })).skipped).toBe(false);
    expect((await (await request(`${route}/backups`)).json()).backups).toHaveLength(4);
  });
}

test("linked saving backs up the just-written slots after a successful commit", async () => {
  const base = path.join(games, "Linked progress");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const encode = value => deflateSync(JSON.stringify(value)).toString("base64");
  expect(await (await request(`${route}/backups`, { action: "linked-policy", linked: true })).json()).toEqual({ linked: true });
  expect(await (await request(`${route}/backups`, { action: "policy", autoBackup: true })).json()).toEqual({ autoBackup: true });
  expect((await (await request(`${route}/session`, {})).json()).linkedBackup).toBe(true);
  const untouched = encode({ gold: 8 });
  const info = encode([null, { title: "spare" }, { title: "chapter" }]);
  expect((await request(`${route}/save`, { revision: 0, changes: { file1: untouched, file2: untouched, global: info } })).status).toBe(200);
  for (let revision = 1; revision < 7; revision++) {
    const saved = await request(`${route}/save`, { revision, changes: { file2: encode({ gold: revision + 100 }), global: info } });
    expect((await saved.json()).backupError).toBeUndefined();
  }
  expect((await request(`${route}/save`, { revision: 2, changes: { file2: untouched } })).status).toBe(409);
  const { backups } = await (await request(`${route}/backups`)).json();
  const linked = backups.filter(item => item.label === "联动保存");
  expect(linked).toHaveLength(5);
  expect(backups.filter(item => item.label === "自动备份")).toHaveLength(5);
  const latest = await (await request(`${route}/backups?id=${linked[0].id}`)).json();
  expect(latest.snapshot.slots.file2).toBe(encode({ gold: 106 }));
  expect(latest.snapshot.slots.file1).toBeUndefined();
  expect(JSON.parse(inflateSync(Buffer.from(latest.snapshot.slots.global, "base64")).toString("utf8")))
    .toEqual([null, null, { title: "chapter" }]);
  expect((await (await request(`${route}/session`, {})).json()).slots.file1).toBe(untouched);
});

test("selectively restores slots and merges each engine's native save index", async () => {
  for (const engine of ["MV", "MZ"]) {
    const base = path.join(games, `Selective ${engine}`);
    await sample(base, engine);
    const { game } = await (await request("add", { path: base })).json();
    const route = `game/${game.id}`;
    const encode = value => (engine === "MV" ? Buffer.from(LZString.compressToBase64(JSON.stringify(value)))
      : deflateSync(JSON.stringify(value))).toString("base64");
    const decode = value => {
      const raw = Buffer.from(value, "base64");
      return JSON.parse(engine === "MV" ? LZString.decompressFromBase64(raw.toString("utf8")) : inflateSync(raw).toString("utf8"));
    };
    const first = engine === "MV" ? "file1" : "file0";
    const oldIndex = engine === "MV" ? [null, { title: "旧进度" }] : [{ title: "旧自动存档" }];
    const old = { [first]: encode({ gold: 50 }), global: encode(oldIndex), config: encode({ volume: 40 }) };
    expect((await request(`${route}/save`, { revision: 0, changes: old })).status).toBe(200);
    if (engine === "MV") expect((await request(`${route}/save`, { revision: 1, changes: { file0: old[first] } })).status).toBe(400);
    const { id } = await (await request(`${route}/backups`, { action: "create", label: "初版" })).json();
    const list = await (await request(`${route}/backups`)).json();
    expect(list.backups.find(record => record.id === id).members).toEqual([first, "config"]);
    const currentIndex = [{ title: "新自动存档" }, { title: "当前一号" }, { title: "保留二号" }];
    const current = { [first]: encode({ gold: 200 }), file2: encode({ gold: 90 }),
      global: encode(currentIndex), config: encode({ volume: 80 }) };
    await request(`${route}/save`, { revision: 1, changes: current });
    expect((await request(`${route}/backups`, { action: "restore", id, revision: 1, members: [first] })).status).toBe(409);
    expect((await request(`${route}/backups`, { action: "restore", id, revision: 2, members: ["global"] })).status).toBe(400);
    expect((await request(`${route}/backups`, { action: "restore", id, revision: 2, members: [first] })).status).toBe(200);
    const after = await (await request(`${route}/session`, {})).json();
    const slotNumber = Number(first.slice(4));
    currentIndex[slotNumber] = oldIndex[slotNumber];
    expect(decode(after.slots.global)).toEqual(currentIndex);
    expect(after.slots[first]).toBe(old[first]);
    expect(after.slots.file2).toBe(current.file2);
    expect(after.slots.config).toBe(current.config);
    const versions = await (await request(`${route}/backups`)).json();
    const undo = versions.backups.find(record => record.label === "恢复前备份");
    expect(undo).toBeDefined();
    const { snapshot } = await (await request(`${route}/backups?id=${undo.id}`)).json();
    expect(snapshot.slots).toEqual(current);
  }
});

test("backs up changed progress only when enabled and keeps five automatic snapshots alongside manual backups", async () => {
  const base = path.join(games, "Automatic backup");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const value = coins => deflateSync(Buffer.from(JSON.stringify({ coins }))).toString("base64");
  const backups = async () => (await request(`${route}/backups`)).json();
  let revision = 0;
  async function save(changes) {
    const response = await request(`${route}/save`, { revision, changes });
    expect(response.status).toBe(200);
    revision = (await response.json()).revision;
  }

  expect((await backups()).autoBackup).toBe(false);
  await save({ file1: value(1) });
  await save({ file1: value(2) });
  expect((await backups()).backups).toEqual([]);
  await request(`${route}/backups`, { action: "policy", autoBackup: true });
  expect((await backups()).autoBackup).toBe(true);
  await save({ file1: value(2) });
  await save({ config: value(10) });
  expect((await backups()).backups).toEqual([]);
  const manual = await (await request(`${route}/backups`, { action: "create", label: "Manual" })).json();
  for (let coins = 3; coins <= 9; coins++) await save({ file1: value(coins) });
  const list = (await backups()).backups;
  const automatic = list.filter(entry => entry.automatic);
  expect(automatic).toHaveLength(5);
  expect(list.some(entry => entry.id === manual.id && !entry.automatic)).toBe(true);
  const newest = await (await request(`${route}/backups?id=${automatic[0].id}`)).json();
  expect(newest.snapshot.slots.file1).toBe(value(8));
  await request(`${route}/backups`, { action: "policy", autoBackup: false });
  await save({ file1: value(10) });
  expect((await backups()).backups).toEqual(list);
  const restored = await request(`${route}/backups`, { action: "restore", id: automatic[0].id, revision });
  expect(restored.status).toBe(200);
  expect((await (await request(`${route}/session`, {})).json()).slots.file1).toBe(value(8));
});

test("stores the translation glossary per user and sends it only to their game session", async () => {
  const base = path.join(games, "Translation test");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  await request("add", { path: base }, 1001);
  const route = `game/${game.id}`;
  const glossary = { enabled: true, entries: [["こんにちは", "你好"], ["constructor", "构造器"]] };
  const saved = await request(`${route}/translations`, glossary);
  expect((await saved.json())).toEqual(glossary);
  expect((await request(`${route}/translations`, { enabled: true, entries: [["", "无效"]] })).status).toBe(400);
  expect((await (await request(`${route}/session`, {})).json()).translations).toEqual({ ...glossary, rules: [], editCount: glossary.entries.length });
  const rules = [{ original: "Hello", find: "你好", replacement: "您好" }];
  const preview = await request(`${route}/translation-rules`, {
    rules, preview: true, original: "Hello", translated: "\\C[1]你好"
  });
  expect(await preview.json()).toEqual({ translated: "\\C[1]您好" });
  expect((await (await request(`${route}/session`, {})).json()).translations.rules).toEqual([]);
  const csv = '\uFEFFA,B,C\r\n"/hello/i","/mir/gi","逗号,带""引号"""\r\n,末行,"甲\r\n乙"';
  const rulesRoute = `${route}/translation-rules`;
  const imported = await (await request(rulesRoute, { csvAction: "parse", csv })).json();
  expect(imported.rules).toEqual([
    { original: "hello", originalRegex: true, originalFlags: "i", find: "mir", findRegex: true,
      findFlags: "gi", replacement: '逗号,带"引号"' },
    { original: "", find: "末行", replacement: "甲\r\n乙" }
  ]);
  const ruleSample = await request(rulesRoute, { rules: imported.rules, preview: true,
    original: "Hello", translated: "MIR,\\C[1]mir" });
  expect((await ruleSample.json()).translated).toBe('逗号,带"引号",\\C[1]逗号,带"引号"');
  const exported = await (await request(rulesRoute, { csvAction: "format", rules: imported.rules })).json();
  expect(await (await request(rulesRoute, { csvAction: "parse", csv: exported.csv })).json()).toEqual(imported);
  expect((await request(rulesRoute, { csvAction: "parse", csv: 'A,B,C\r\n"unterminated' })).status).toBe(400);
  expect(await (await request(`${route}/translation-rules`, { rules })).json()).toEqual({ rules });
  expect((await (await request(`${route}/session`, {})).json()).translations).toEqual({ ...glossary, rules, editCount: glossary.entries.length });
  expect((await (await request(`${route}/session`, {}, 1001)).json()).translations).toEqual({ enabled: false, entries: [], rules: [] });
});

test("finds standard database names and keeps their overrides scoped to the selected dictionary", async () => {
  const base = path.join(games, "Terminology");
  await sample(base, "MZ");
  await put(base, "data/Actors.json", JSON.stringify([null, { id: 1, name: "フェリス", nickname: "魔女" }]));
  const items = await put(base, "data/Items.json", JSON.stringify([null, { id: 1, name: "紋章" }]));
  const first = await put(base, "First.json", JSON.stringify({ 魔女: "魔女", フェリス: "费利斯" }));
  const second = await put(base, "Second.json", JSON.stringify({ フェリス: "菲利斯" }));
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const termRoute = `${route}/translation-terms`;
  const select = file => request(`${route}/translation-source`, { kind: "nas", path: file }).then(response => response.json());
  const get = () => request(`${route}/translations`).then(response => response.json());
  expect((await (await request(termRoute)).json()).candidates).toEqual([
    { original: "フェリス", tags: ["角色"] }, { original: "魔女", tags: ["角色"] }, { original: "紋章", tags: ["道具"] }
  ]);
  denied.add(items);
  expect((await (await request(termRoute)).json()).candidates).toHaveLength(2);
  const { sourceId } = await select(first);
  const terms = [{ original: "フェリス", previous: "费利斯", replacement: "菲莉丝" }];
  expect((await (await request(termRoute, { sourceId, terms })).json()).terms).toEqual(terms);
  expect((await get()).terms).toEqual(terms);
  await select(second);
  expect((await get()).terms).toBeUndefined();
  expect((await request(termRoute, { sourceId, terms: [] })).status).toBe(409);
  await select(first);
  expect((await get()).terms).toEqual(terms);
  expect((await request(termRoute, { sourceId, terms: [...terms, ...terms] })).status).toBe(400);
});

test("undoes clearing only for the matching dictionary source and retains newer edits", async () => {
  const base = path.join(games, "Clear translation edits");
  await sample(base, "MZ");
  const source = await put(base, "dictionary.json", JSON.stringify({ A: "原译A", B: "原译B" }));
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const { sourceId } = await (await request(`${route}/translation-source`, { kind: "nas", path: source })).json();
  const translation = body => request(`${route}/translations`, body);
  const edit = entries => translation({ enabled: true, sourceId, merge: true, entries });
  await edit([["A", "修订A"], ["B", "修订B"]]);
  expect(await (await translation({ action: "clear-edits", sourceId })).json()).toEqual({ changed: 2 });
  const cleared = await (await translation()).json();
  expect(cleared.undoClearCount).toBe(2);
  expect(cleared.entries).toEqual([["A", "原译A"], ["B", "原译B"]]);
  expect((await translation({ action: "undo-clear-edits", sourceId: null })).status).toBe(409);
  await edit([["A", "更新的A"]]);
  expect(await (await translation({ action: "undo-clear-edits", sourceId })).json()).toEqual({ changed: 1 });
  const restored = await (await translation()).json();
  expect(restored.undoClearCount).toBeUndefined();
  expect(restored.entries).toEqual([["A", "更新的A"], ["B", "修订B"]]);
  expect(JSON.parse(await readFile(source, "utf8"))).toEqual({ A: "原译A", B: "原译B" });
});

test("retranslation uses the current source and rejects edits that changed after selection", async () => {
  const base = path.join(games, "Retranslate");
  await sample(base, "MZ");
  const source = await put(base, "dictionary.json", JSON.stringify({ A: "初始", B: "保留" }));
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const { sourceId } = await (await request(`${route}/translation-source`, { kind: "nas", path: source })).json();
  const before = { enabled: true, sourceId, merge: true, entries: [["A", "第二版"]], expected: [["A", "初始"]] };
  await writeFile(source, JSON.stringify({ A: "文件新版", B: "保留" }));
  expect((await request(`${route}/translations`, before)).status).toBe(409);
  const apply = await request(`${route}/translations`, { ...before, expected: [["A", "文件新版"]] });
  expect((await apply.json()).applied).toEqual([["A", "第二版"]]);
  expect(new Map((await (await request(`${route}/translations`)).json()).entries).get("B")).toBe("保留");
  expect((await request(`${route}/translations`, before)).status).toBe(409);
  expect(JSON.parse(await readFile(source, "utf8")).A).toBe("文件新版");
});

test("remembers a chosen NAS translation file, re-reads edits on launch, and respects revoked access", async () => {
  const base = path.join(games, "MZ translation source");
  await sample(base, "MZ");
  const file = await put(base, "自选译文.json", "\ufeff" + JSON.stringify({ "第一行\r\n第二行": "初版译文" }));
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  expect((await (await request(`${route}/translation-source`)).json()).files).toEqual([file]);
  const selected = await (await request(`${route}/translation-source`, { kind: "nas", path: file })).json();
  expect(selected.source.name).toBe("自选译文.json");
  expect(selected.enabled).toBe(true);
  expect(selected.entries).toEqual([["第一行\n第二行", "初版译文"]]);
  await writeFile(file, JSON.stringify({ "第一行\n第二行": "新版译文" }));
  const loaded = await (await request(`${route}/session`, {})).json();
  expect(loaded.translations.entries).toEqual([["第一行\n第二行", "新版译文"]]);
  denied.add(file);
  const revoked = await (await request(`${route}/session`, {})).json();
  expect(revoked.translations.sourceError).toBe("authorization");
  expect(revoked.translations.entries).toEqual([]);
});

test("previews literal replacement against a NAS word list and rejects stale previews", async () => {
  const base = path.join(games, "MZ");
  await sample(base, "MZ");
  const original = JSON.stringify({ "First line": "Old title", "Second line": "Old place" });
  const location = await put(base, "翻译文件.json", original);
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const { sourceId } = await (await request(`${route}/translation-source`, { kind: "nas", path: location })).json();
  const replace = `${route}/translation-replace`;
  const data = { sourceId, query: "First", find: "Old", replacement: "$&", apply: false };
  const preview = await (await request(replace, data)).json();
  expect(preview.preview).toEqual([["First line", "$& title"]]);
  await request(`${route}/translations`, { enabled: true, merge: true, sourceId, entries: [["First line", "Old king"]] });
  const stale = await request(replace, { ...data, apply: true, token: preview.token });
  expect(stale.status).toBe(409);
  expect((await stale.json()).error).toBe("translation-content-changed");
  const latest = await (await request(replace, data)).json();
  expect(await (await request(replace, { ...data, apply: true, token: latest.token })).json()).toEqual({ count: 1 });
  expect((await (await request(`${route}/session`, {})).json()).translations.entries).toEqual([
    ["First line", "$& king"], ["Second line", "Old place"]
  ]);
  expect(await readFile(location, "utf8")).toBe(original);
  await request(`${route}/translation-source`, { kind: "clear" });
  expect((await request(replace, { ...data, apply: true, token: latest.token })).status).toBe(409);
});

test("remembers an imported MTool dictionary and applies manual edits ahead of batch translations", async () => {
  const base = path.join(games, "MZ translation copy");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const baseEntries = [["最初の行", "原始译文"], ["二行目", "第二行"]];
  await request(`${route}/translation-source`, { kind: "upload", name: "翻译副本.json", entries: baseEntries });
  await request(`${route}/translations`, { merge: true, enabled: true, entries: [["最初の行", "手动修订"]] });
  await request(`${route}/translations`, { merge: true, missingOnly: true, enabled: true,
    entries: [["最初の行", "自动译文"], ["未翻訳", "已翻译"]] });
  const data = await (await request(`${route}/session`, {})).json();
  expect(data.translations.source).toEqual({ kind: "upload", name: "翻译副本.json" });
  expect(data.translations.entries).toEqual([["最初の行", "手动修订"], ["二行目", "第二行"], ["未翻訳", "已翻译"]]);
  await request(`${route}/translation-source`, { kind: "upload", name: "English.json", entries: [["最初の行", "First line"]] });
  const switched = await (await request(`${route}/session`, {})).json();
  expect(switched.translations.entries).toEqual([["最初の行", "First line"]]);
  const stale = await request(`${route}/translations`, { enabled: true, merge: true, sourceId: data.translations.sourceId,
    entries: [["最初の行", "其他浏览器的旧文件译文"]] });
  expect(stale.status).toBe(409);
  await request(`${route}/translation-source`, { kind: "upload", name: "翻译副本.json", entries: baseEntries });
  const restored = await (await request(`${route}/session`, {})).json();
  expect(restored.translations.entries).toEqual(data.translations.entries);
});

test("round-trips MTool metadata while keeping it out of the game session", async () => {
  const base = path.join(games, "MTool manual export");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const source = `game/${game.id}/translation-source`;
  const translations = `game/${game.id}/translations`;
  const metadata = ["MTool_Meta_DO_NOT_REMOVE_example", { nonCjk: true }];
  const emptyEntry = ["", ""];
  const entries = [metadata, emptyEntry, ["Hello", "你好"]];
  const file = await put(base, "ManualTransFile.json", JSON.stringify(Object.fromEntries(entries)));
  const nas = await (await request(source, { kind: "nas", path: file })).json();
  expect(nas.entries).toEqual([["Hello", "你好"]]);
  expect(await (await request(`${translations}?export=dictionary`)).json()).toEqual({ entries: nas.entries, metadata: [metadata, emptyEntry] });
  const uploaded = await (await request(source, { kind: "upload", name: "ManualTransFile.json", entries })).json();
  expect(uploaded.entries).toEqual(nas.entries);
  await request(translations, { enabled: true, merge: true, sourceId: uploaded.sourceId, entries: [["Hello", "您好"]] });
  expect(await (await request(`${translations}?export=dictionary`)).json()).toEqual({
    entries: [["Hello", "您好"]], metadata: [metadata, emptyEntry]
  });
  expect(JSON.stringify(await (await request(`game/${game.id}/session`, {})).json())).not.toContain(metadata[0]);
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual(Object.fromEntries(entries));
});

test("exports a portable dictionary with applied term and translation corrections", async () => {
  const base = path.join(games, "MTool effective dictionary");
  await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const metadata = [`MTool_Meta_DO_NOT_REMOVE {"v":1,"engOpt":false,"engine":"mv"}`, "导出信息"];
  const dialogue = "フェリスが来た";
  const controlledName = "\\C[2]フェリス\\!";
  const entries = [metadata, [dialogue, "原译\\C[3]来了，菲利斯也来了"], [controlledName, "旧译"], ["未訳", "未訳"]];
  const { sourceId } = await (await request(`${route}/translation-source`, { kind: "upload", name: "ManualTransFile.json", entries })).json();
  const terms = [{ original: "フェリス", previous: "暂定名", aliases: ["菲利斯"], replacement: "菲莉丝" }];
  expect((await request(`${route}/translation-terms`, { sourceId, terms })).status).toBe(200);
  await request(`${route}/translation-rules`, { rules: [{ original: dialogue, find: "中间译", replacement: "暂定名" }] });
  const source = { kind: "upload", name: "CollData.json", text: JSON.stringify({
    1: { type: "trs", data: [[dialogue, "原译", "中间译"], ["", "未訳", "错误覆盖"]] }
  }) };
  const { bundle } = await (await request(`${route}/mcenter`, { action: "inspect", source })).json();
  expect((await request(`${route}/mcenter`, { action: "install", source, expected: bundle.id, selected: ["1"], scripts: [] })).status).toBe(200);
  const getExport = format => request(`${route}/translations?export=${format}`).then(response => response.json());
  expect(await getExport("applied")).toEqual({
    metadata: [metadata],
    entries: [[dialogue, "菲莉丝\\C[3]来了，菲莉丝也来了"], [controlledName, "\\C[2]菲莉丝\\!"], ["未訳", "未訳"], ["フェリス", "菲莉丝"]]
  });
  expect(await getExport("dictionary")).toEqual({ entries: entries.slice(1), metadata: [metadata] });
  await request(`${route}/translation-source`, { kind: "upload", name: "另一份.json", entries: [["フェリス", "另一个译名"]] });
  expect((await getExport("applied")).entries).toEqual([["フェリス", "另一个译名"]]);
});

test("updates an uploaded MTool dictionary without losing its editing history", async () => {
  const base = path.join(games, "Replace MTool upload");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const start = `game/${game.id}`;
  const old = { kind: "upload", name: "ManualTransFile.json", entries: [["Line", "旧译"], ["Name", "旧名"], ["Old", "旧词"]] };
  const first = await (await request(`${start}/translation-source`, old)).json();
  const terms = [{ original: "Name", previous: "旧名", replacement: "校订名" }];
  await request(`${start}/translations`, { enabled: false, merge: true, sourceId: first.sourceId, entries: [["Name", "手动修订"]] });
  await request(`${start}/translation-terms`, { sourceId: first.sourceId, terms });
  const next = { name: "新版.json", entries: [["Line", "新译"], ["Name", "参考译名"], ["New", "新词"]] };
  const replacement = { kind: "replace-upload", ...next, sourceId: first.sourceId, revision: first.sourceRevision };
  const response = await request(`${start}/translation-source`, replacement);
  expect(response.status).toBe(200);
  const updated = await response.json();
  expect(updated.sourceRevision).not.toEqual(first.sourceRevision);
  expect(updated).toMatchObject({ sourceId: first.sourceId, enabled: false, terms, source: { kind: "upload", name: next.name },
    entries: [["Line", "新译"], ["Name", "手动修订"], ["New", "新词"]] });
  expect((await request(`${start}/translation-source`, replacement)).status).toBe(409);
  const stale = { sourceId: first.sourceId, sourceRevision: first.sourceRevision };
  expect((await request(`${start}/translations`, { ...stale, enabled: true, merge: true, entries: [["Line", "旧页面的修订"]] })).status).toBe(409);
  expect((await request(`${start}/translation-terms`, { ...stale, terms: [] })).status).toBe(409);
  expect((await request(`${start}/translations`, { ...stale, action: "clear-edits" })).status).toBe(409);
  expect((await request(`${start}/translation-replace`, { ...stale, find: "新译", replacement: "旧译", query: "", apply: false })).status).toBe(409);
  await request(`${start}/translation-source`, { kind: "upload", name: "独立.json", entries: [["Name", "独立译名"]] });
  const again = await (await request(`${start}/translation-source`, { kind: "upload", ...next })).json();
  expect(again).toMatchObject({ sourceId: first.sourceId, terms, entries: updated.entries });
  expect((await request(`${start}/translation-source`, { kind: "replace-upload", ...next, sourceId: first.sourceId,
    revision: again.sourceRevision, entries: [["Invalid", 1]] })).status).toBe(400);
  expect((await (await request(`${start}/translations`)).json()).entries).toEqual(updated.entries);
});

test("merges independent terminology changes and rejects a conflicting change to the same name", async () => {
  const base = path.join(games, "Concurrent terminology");
  await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/translation-terms`;
  const { sourceId, sourceRevision } = await (await request(`game/${game.id}/translation-source`, {
    kind: "upload", name: "词表.json", entries: [["原文", "译文"]]
  })).json();
  const initial = [{ original: "主角", previous: "旧称", replacement: "旧主角" }];
  const afterRemote = [...initial, { original: "路人", previous: "", replacement: "旅人" }];
  await request(route, { sourceId, sourceRevision, terms: afterRemote });
  const afterLocal = [{ ...initial[0], aliases: ["旧名"], replacement: "新主角" }];
  const combined = [afterLocal[0], afterRemote[1]];
  const response = await request(route, { sourceId, sourceRevision, expected: initial, terms: afterLocal });
  expect((await response.json()).terms).toEqual(combined);
  const conflict = { sourceId, sourceRevision, expected: initial, terms: [{ ...initial[0], replacement: "其他名字" }] };
  expect((await request(route, conflict)).status).toBe(409);
  const aliasesOnly = { sourceId, sourceRevision, expected: combined, terms: [{ ...combined[0], aliases: ["另一旧名"] }, combined[1]] };
  const changed = (await (await request(route, aliasesOnly)).json()).terms;
  expect(changed[0].aliases).toEqual(["另一旧名"]);
  expect((await request(route, { ...aliasesOnly, terms: [{ ...combined[0], aliases: ["并发旧名"] }, combined[1]] })).status).toBe(409);
  const result = await (await request(`game/${game.id}/translations`)).json();
  expect(result.terms).toEqual(changed);
});

test("uses a readable MTool pointer in the game directory without following it outside", async () => {
  const base = path.join(games, "MTool pointer");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/translation-source`;
  const select = () => request(route, { kind: "mtool" });
  expect(await (await select()).json()).toEqual({ error: "mtool-source-missing" });
  const dictionary = await put(base, "Dict/ManualTransFile.json", JSON.stringify({ Test: "词表测试" }));
  const marker = await put(base, "lastLoadedTrsFile", "\uFEFF.\\Dict\\ManualTransFile.json\r\n");
  const reply = await (await select()).json();
  expect(reply.source.path).toBe(dictionary);
  expect(reply.entries).toEqual([["Test", "词表测试"]]);
  denied.add(dictionary);
  expect(await (await select()).json()).toEqual({ error: "mtool-source-unavailable" });
  expect((await request(`game/${game.id}/translations?export=dictionary`)).status).toBe(403);
  await put(games, "outside.json", JSON.stringify({ Test: "其他游戏" }));
  await writeFile(marker, "../outside.json");
  expect(await (await select()).json()).toEqual({ error: "mtool-source-unavailable" });
  await writeFile(marker, path.join(games, "outside.json"));
  expect(await (await select()).json()).toEqual({ error: "mtool-source-unavailable" });
  expect((await (await request(`game/${game.id}/translations`)).json()).source.path).toBe(dictionary);
});

test("selects the lowercase MTool pointer used by some game bundles", async () => {
  const base = path.join(games, "Lowercase MTool pointer");
  await sample(base, "MV");
  const dictionary = await put(base, "OldDictionary.json", JSON.stringify({ Test: "旧版记录" }));
  await put(base, "lastloadedtrsfile", Buffer.from("\uFEFFOldDictionary.json\r\n", "utf16le"));
  const { game } = await (await request("add", { path: base })).json();
  const response = await request(`game/${game.id}/translation-source`, { kind: "mtool" });
  expect(response.status).toBe(200);
  expect((await response.json()).source.path).toBe(dictionary);
});

test("previews MTool library records and serves only authorized companion covers", async () => {
  const base = path.join(games, "Game moved from Windows");
  await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/mtool-library`;
  const key = "c51a294cd7161c7dd070acac69fd18fe";
  const otherKey = "00000000000000000000000000000001";
  const id = `0-${key}.gljson`;
  const sampleRecord = {
    injectAtOEP: true, constArgs: { gameExe: "C:\\old\\Game.exe", dllPath: "ignored" },
    libConf: { path: "D:\\games\\Game moved from Windows\\Game.exe", title: "原名", titleTrs: "译名",
      titleUser: "显示名", tags: ["RPG", "rpg", "收藏"], comment: "原版备注\r\n第二行",
      added: 1700000000000, lastLaunchInLib: 1700003600000, pic: `../gameLib/${key}_pic` }
  };
  const recordPath = await put(base, `Tool/gameLib/${key}.gljson`, JSON.stringify(sampleRecord));
  await put(base, `Tool/gameLib/${otherKey}.gljson`, JSON.stringify({
    libConf: { title: "另一个游戏", pic: `../gameLib/${key}_pic` }
  }));
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==", "base64");
  const cover = await put(base, `Tool/gameLib/${key}_pic`, png);
  const { records } = await (await request(route)).json();
  expect(records[0]).toEqual({ id, originalTitle: "原名", displayTitle: "显示名", directory: "Game moved from Windows",
    tags: ["rpg", "收藏"], match: true, engine: "", cover: true, comment: "原版备注\n第二行",
    firstPlayedAt: 1700000000000, lastPlayedAt: 1700003600000 });
  expect(records[1].cover).toBe(false);
  expect(JSON.stringify(records)).not.toContain("dllPath");
  const image = await request(`${route}?cover=${id}`);
  expect(image.headers.get("content-type")).toBe("image/png");
  expect(Buffer.from(await image.arrayBuffer())).toEqual(png);
  const nas = { kind: "nas", path: recordPath };
  const sourceImage = `${route}?${new URLSearchParams({ "cover-file": recordPath })}`;
  expect((await (await request(route, nas)).json()).record.cover).toBe(true);
  expect(Buffer.from(await (await request(sourceImage)).arrayBuffer())).toEqual(png);
  expect((await request(`${route}?cover=../../${key}.gljson`)).status).toBe(404);
  denied.add(cover);
  expect((await request(`${route}?cover=${id}`)).status).toBe(404);
  expect((await (await request(route, nas)).json()).record.cover).toBe(false);
  expect((await request(sourceImage)).status).toBe(404);
  denied.delete(cover);
  denied.add(recordPath);
  expect((await request(sourceImage)).status).toBe(404);
  denied.delete(recordPath);
  const uploaded = await (await request(route, { kind: "upload", text: JSON.stringify(sampleRecord) })).json();
  expect(uploaded.record.displayTitle).toBe("显示名");
  expect(uploaded.record.cover).toBe(false);
  expect((await (await request("library")).json()).games).toEqual([game]);
});

test("exports saved game metadata into a matching native MTool library record", async () => {
  const base = path.join(games, "MTool export");
  await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  const gameRoute = `game/${game.id}`;
  const endpoint = `${gameRoute}/mtool-library`;
  const id = "40ea7c5a548b41ca82bbae827901da82";
  const name = `${id}.gljson`;
  const template = {
    selfNWStart: true, constArgs: ["argument"],
    libConf: { path: "C:\\Original Games\\Test\\Game.exe", libConfKey: id, title: "Original title",
      titleTrs: "原译名", titleUser: "原自定义名", tags: ["旧标签"], pic: "", comment: "旧备注",
      added: 1700000000000, lastLaunchInLib: 1700003600000 }
  };
  const file = await put(base, `Tool/gameLib/${name}`, JSON.stringify(template));
  const input = { displayTitle: "新名称", tags: ["新标签"], comment: "新备注", firstPlayedAt: 1700000300000, lastPlayedAt: 1700303600000 };
  expect((await request(`${gameRoute}/metadata`, input)).status).toBe(200);
  const fromBundled = { kind: "bundled", id: `0-${name}` };
  const response = await request(endpoint, { kind: "export", source: fromBundled });
  expect(response.headers.get("content-disposition")).toBe(`attachment; filename="${name}"`);
  expect(await response.json()).toEqual({ ...template, libConf: { ...template.libConf, titleUser: "新名称",
    tags: ["新标签"], comment: "新备注", lastLaunchInLib: 1700303600000 } });
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual(template);
  const mismatch = { kind: "upload", name: `${"1".repeat(32)}.gljson`, text: JSON.stringify(template) };
  expect((await request(endpoint, { kind: "export", source: mismatch })).status).toBe(400);
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==";
  const companion = { kind: "upload", name, text: JSON.stringify({
    ...template, libConf: { ...template.libConf, pic: `../gameLib/${id}_pic` }
  }) };
  expect((await (await request(endpoint, companion)).json()).record.coverName).toBe(`${id}_pic`);
  expect((await request(endpoint, { kind: "export", source: { ...companion, cover: { name: "unrelated_pic", data: png } } })).status).toBe(400);
  const zip = await request(endpoint, { kind: "export", source: { ...companion, cover: { name: `${id}_pic`, data: png } } });
  expect(zip.headers.get("content-disposition")).toBe(`attachment; filename="${id}-gameLib.zip"`);
  const archive = await zip.arrayBuffer();
  const zipHeaders = { "content-type": "application/zip" };
  const preview = await request(endpoint, archive, undefined, zipHeaders);
  expect((await preview.json())).toMatchObject({
    template: { kind: "upload", name },
    record: { displayTitle: "新名称", cover: true },
    picture: { name: `${id}_pic`, type: "image/png", data: png }
  });
  const split = saveArchive([
    [`gameLib/${name}`, Buffer.from(companion.text)], [`other/${id}_pic`, Buffer.from(png, "base64")]
  ]);
  expect((await request(endpoint, split, undefined, zipHeaders)).status).toBe(400);
  const many = storedZip({ [`gameLib/${name}`]: template, [`gameLib/${"1".repeat(32)}.gljson`]: template });
  expect((await request(endpoint, many, undefined, zipHeaders)).status).toBe(400);
  expect((await request(endpoint, { kind: "export", source: fromBundled }, 1001)).status).toBe(404);
  denied.add(file);
  expect((await request(endpoint, { kind: "export", source: fromBundled })).status).toBe(404);
});

test("batch imports MTool library metadata and rechecks new game targets before committing", async () => {
  const oldBase = path.join(games, "Original");
  const newBase = path.join(games, "New from Windows");
  await sample(oldBase, "MV");
  const newEntry = await sample(newBase, "MZ");
  const { game } = await (await request("add", { path: oldBase })).json();
  await request(`game/${game.id}/metadata`, { displayTitle: "现有名", tags: ["现有"], comment: "本地记录" });
  const newMetadata = { libConf: { path: "D:\\PC\\New from Windows\\Game.exe", title: "日文名", titleTrs: "译名",
    tags: ["收藏"], comment: "原版记录", added: 1700000000000, lastLaunchInLib: 1700003600000 } };
  await put(games, "Tool/gameLib/library.gljson", JSON.stringify(newMetadata));
  await put(games, "Tool/gameLib/bad.gljson", "broken json");
  const imported = await (await request("mtool-library", { kind: "folder", path: games })).json();
  expect(imported.records[0]).toMatchObject({ displayTitle: "译名", directory: "New from Windows", tags: ["收藏"], comment: "原版记录" });
  expect(imported.skipped).toBe(1);
  const preview = await (await request("mtool-library", { kind: "targets", path: games,
    directories: imported.records.map(record => record.directory) })).json();
  const [target] = preview.games;
  expect(target.path).toBe(newBase);
  expect(target.engine).toBe("MZ");
  const selections = [
    { id: game.id, displayTitle: "导入名", tags: ["新标签"], comment: imported.records[0].comment },
    { id: target.id, path: target.path, displayTitle: "译名", tags: ["收藏"], comment: imported.records[0].comment,
      firstPlayedAt: imported.records[0].firstPlayedAt, lastPlayedAt: imported.records[0].lastPlayedAt }
  ];
  denied.add(newEntry);
  expect((await request("mtool-library", { kind: "apply", selections })).status).toBe(409);
  expect((await (await request("library")).json()).games).toHaveLength(1);
  expect((await (await request("library")).json()).games[0].title).toBe("现有名");
  denied.delete(newEntry);
  expect(await (await request("mtool-library", { kind: "apply", selections })).json()).toEqual({ added: 1, updated: 1 });
  const { games: result } = await (await request("library")).json();
  expect(result.map(item => [item.title, item.tags])).toEqual([["导入名", ["现有", "新标签"]], ["译名", ["收藏"]]]);
  expect(result.map(item => item.comment)).toEqual(["本地记录", "原版记录"]);
  expect(result[1]).toMatchObject({ firstPlayedAt: 1700000000000, lastPlayedAt: 1700003600000 });
  expect((await (await request("library")).json()).lastPlayed).toBe(target.id);
});

test("imports a batch MTool library ZIP and binds each cover to its selected record", async () => {
  const gamesToImport = await Promise.all(["MV", "MZ"].map(async engine => {
    const base = path.join(games, `ZIP ${engine}`);
    await sample(base, engine);
    return (await (await request("add", { path: base })).json()).game;
  }));
  const first = "40ea7c5a548b41ca82bbae827901da82";
  const second = "41b0cb72062176466e2f29b57c0d0221";
  const images = [
    Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==", "base64"),
    Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGP4z8AAQYwMAA0HAf8DMIgGAAAAAElFTkSuQmCC", "base64")
  ];
  const document = (id, engine) => ({ libConf: { path: `C:\\RPG\\ZIP ${engine}\\Game.exe`, libConfKey: id,
    titleUser: `导入 ${engine}`, tags: [engine], pic: `../gameLib/${id}_pic` } });
  const zip = saveArchive([
    [`Tool/gameLib/${first}.gljson`, Buffer.from(JSON.stringify(document(first, "MV")))],
    [`Tool/gameLib/${second}.gljson`, Buffer.from(JSON.stringify(document(second, "MZ")))],
    [`Tool/gameLib/${first}_pic`, images[0]],
    [`Tool/gameLib/${second}_pic`, images[1]],
    ["Tool/gameLib/broken.gljson", Buffer.from("{")]
  ]);
  const endpoint = "mtool-library";
  const { records, skipped, digest } = await (await request(endpoint, zip, undefined, { "content-type": "application/zip" })).json();
  expect(skipped).toBe(1);
  expect(records.map(record => [record.id, record.cover])).toEqual([[`${first}.gljson`, true], [`${second}.gljson`, true]]);
  expect((await (await request("library")).json()).games).toHaveLength(2);
  const selections = gamesToImport.map((game, i) => ({ id: game.id, recordId: records[i].id, cover: true }));
  const loosePicture = (bytes, key) => new File([bytes], `${key}_pic`, { type: "application/octet-stream" });
  const looseFiles = [new File([JSON.stringify(document(first, "MV"))], `${first}.gljson`, { type: "application/json" }),
    loosePicture(images[0], first), loosePicture(images[1], second)];
  async function submitLoose(files, selection) {
    const form = new FormData();
    for (const file of files) form.append("file", file);
    if (selection) form.append("selection", JSON.stringify(selection));
    const body = new Response(form);
    const headers = {
      "content-type": body.headers.get("content-type"), "x-rpgmaker-library-archive": "1"
    };
    return request(endpoint, await body.arrayBuffer(), undefined, headers);
  }
  const previewResponse = await submitLoose(looseFiles);
  expect(previewResponse.status).toBe(200);
  const loosePreview = await previewResponse.json();
  expect(loosePreview.records.map(record => [record.id, record.cover])).toEqual([[`${first}.gljson`, true]]);
  expect((await submitLoose([...looseFiles, loosePicture(images[1], first.toUpperCase())])).status).toBe(400);
  const looseSelection = { kind: "export", digest: loosePreview.digest, selections: [selections[0]] };
  expect((await submitLoose([looseFiles[0], loosePicture(images[1], first), looseFiles[2]], looseSelection)).status).toBe(409);
  const looseExport = await submitLoose(looseFiles, looseSelection);
  expect(looseExport.status).toBe(200);
  const looseOutput = [...saveZipEntries(Buffer.from(await looseExport.arrayBuffer()), () => 6 * 1024 * 1024)];
  expect(looseOutput.map(entry => entry.relative)).toEqual([`gameLib/${first}.gljson`, `gameLib/${first}_pic`]);
  expect(looseOutput[1].contents).toEqual(images[0]);
  async function apply(input) {
    const form = new FormData();
    form.append("archive", new File([zip], "gameLib.zip", { type: "application/zip" }));
    form.append("selection", JSON.stringify({ kind: "apply", digest, selections, ...input }));
    const body = new Response(form);
    const headers = { "content-type": body.headers.get("content-type"), "x-rpgmaker-library-archive": "1" };
    return request(endpoint, await body.arrayBuffer(), undefined, headers);
  }
  expect((await apply({ digest: "wrong" })).status).toBe(409);
  expect((await apply({ selections: [selections[0], { ...selections[1], recordId: selections[0].recordId }] })).status).toBe(400);
  expect((await (await request("library")).json()).games.map(game => game.title)).not.toContain("导入 MV");
  expect(await (await apply({})).json()).toEqual({ added: 0, updated: 2, importedCovers: 2, skippedCovers: 0 });
  for (const [index, game] of gamesToImport.entries()) {
    let result = await request(`game/${game.id}/cover`);
    expect(result.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await result.arrayBuffer())).toEqual(images[index]);
    result = await request(`game/${game.id}/settings`);
    expect((await result.json()).displayTitle).toBe(`导入 ${game.engine}`);
  }
  const mv = gamesToImport[0];
  const mz = gamesToImport[1];
  const changed = { displayTitle: "回导的 MV", tags: ["回导"], comment: "飞牛的备注" };
  expect((await request(`game/${mv.id}/metadata`, changed)).status).toBe(200);
  await request(`game/${mv.id}/cover`, { action: "upload", data: images[1].toString("base64") });
  await request(`game/${mz.id}/cover`, { action: "reset" });
  const output = await apply({ kind: "export" });
  expect(output.headers.get("content-disposition")).toBe('attachment; filename="MTool-gameLib.zip"');
  const outputZip = Buffer.from(await output.arrayBuffer());
  const files = new Map([...saveZipEntries(outputZip, () => 6 * 1024 * 1024)]
    .map(({ relative, contents }) => [relative, contents]));
  expect([...files.keys()]).toEqual([`gameLib/${first}.gljson`, `gameLib/${first}_pic`, `gameLib/${second}.gljson`, `gameLib/${second}_pic`]);
  const mvExport = JSON.parse(files.get(`gameLib/${first}.gljson`).toString("utf8"));
  expect(mvExport.libConf).toMatchObject({ libConfKey: first, path: "C:\\RPG\\ZIP MV\\Game.exe",
    titleUser: changed.displayTitle, tags: changed.tags, comment: changed.comment });
  expect(files.get(`gameLib/${first}_pic`)).toEqual(images[1]);
  expect(files.get(`gameLib/${second}_pic`)).toEqual(images[1]);

  const recordPath = await put(games, `Copied Tool/gameLib/${second}.gljson`, JSON.stringify(document(second, "MZ")));
  await put(games, `Copied Tool/gameLib/${second}_pic`, images[1]);
  const source = { kind: "upload", name: `${first}.gljson`, text: JSON.stringify(document(first, "MV")) };
  const selected = [{ id: mv.id, source }, { id: mz.id, source: { kind: "nas", path: recordPath } }];
  const loose = await request(endpoint, { kind: "files", files: [source] });
  expect((await loose.json()).records[0]).toMatchObject({ exportable: true, sourceIndex: 0 });
  const folder = await request(endpoint, { kind: "folder", path: path.dirname(recordPath) });
  expect((await folder.json()).records[0]).toMatchObject({ exportable: true, templatePath: recordPath });
  const fromSources = await request(endpoint, { kind: "export", selections: selected });
  expect(Buffer.from(await fromSources.arrayBuffer())).toEqual(outputZip);
  expect((await request(endpoint, { kind: "export", selections: [selected[0], { id: mz.id, source }] })).status).toBe(400);
  denied.add(recordPath);
  expect((await request(endpoint, { kind: "export", selections: selected })).status).toBe(404);
});

test("imports authorized MTool library companion covers while preserving a custom cover", async () => {
  const base = path.join(games, "MTool batch cover");
  await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  const id = "41b0cb72062176466e2f29b57c0d0221";
  const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==", "base64");
  const originalCover = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGP4z8AAQYwMAA0HAf8DMIgGAAAAAElFTkSuQmCC", "base64");
  const record = await put(games, `Tool/gameLib/${id}.gljson`, JSON.stringify({
    libConf: { path: "D:\\MTool batch cover\\Game.exe", title: "MTool batch cover", pic: `..\\gameLib\\${id}_pic` }
  }));
  const companion = await put(games, `Tool/gameLib/${id}_pic`, image);
  const batch = "mtool-library";
  const target = `game/${game.id}/cover`;
  const { records } = await (await request(batch, { kind: "folder", path: games })).json();
  expect(records[0]).toMatchObject({ cover: true, coverRecord: record });
  const selections = [{ id: game.id, displayTitle: "导入", tags: [], coverRecord: record }];
  denied.add(companion);
  expect(await (await request(batch, { kind: "apply", selections })).json())
    .toEqual({ added: 0, updated: 1, importedCovers: 0, skippedCovers: 1 });
  expect((await request(target)).status).toBe(204);
  denied.delete(companion);
  expect(await (await request(batch, { kind: "apply", selections })).json())
    .toEqual({ added: 0, updated: 1, importedCovers: 1, skippedCovers: 0 });
  expect(Buffer.from(await (await request(target)).arrayBuffer())).toEqual(image);
  expect((await request(target, { action: "upload", data: originalCover.toString("base64") })).status).toBe(200);
  expect(await (await request(batch, { kind: "apply", selections })).json())
    .toEqual({ added: 0, updated: 1, importedCovers: 0, skippedCovers: 1 });
  expect(Buffer.from(await (await request(target)).arrayBuffer())).toEqual(originalCover);
});

test("reads the selected engine's MTool timer and persists only the explicitly chosen slot", async () => {
  const base = path.join(games, "MTool timed saves");
  await sample(base, "MZ");
  const file = await put(base, "Tool/fakeLocalStorage.json", JSON.stringify({
    AutoSaveDisabled_mv: "1", AutoSaveInv_mv: "120000", AutoSaveDisabled_mz: "0", AutoSaveInv_mz: "180000",
    mvFixFontSize: "-3", unrelated: "not exposed"
  }));
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/timed-autosave`;
  const font = `game/${game.id}/play-preset?mtool=font`;
  const session = () => request(`game/${game.id}/session`, {}).then(response => response.json());
  expect(await (await request(route)).json()).toEqual({ policy: null, mtool: { seconds: 180 } });
  expect(await (await request(font)).json()).toEqual({ mtool: { offset: -3 } });
  expect((await session()).timedAutoSave).toBeUndefined();
  expect((await request(route, { policy: { seconds: 180, slot: 0 } })).status).toBe(400);
  expect(await (await request(route, { policy: { seconds: 180, slot: 2 } })).json()).toEqual({
    policy: { seconds: 180, slot: 2 }
  });
  expect((await session()).timedAutoSave).toEqual({ seconds: 180, slot: 2 });
  denied.add(file);
  expect(await (await request(route)).json()).toEqual({ policy: { seconds: 180, slot: 2 }, mtool: null });
  expect(await (await request(font)).json()).toEqual({ mtool: null });
  await request("add", { path: base }, 1001);
  expect((await (await request(route, undefined, 1001)).json()).policy).toBeNull();
});

test("reads a local MTool font family only on request and keeps it distinct from font uploads", async () => {
  const base = path.join(games, "MTool font");
  await sample(base, "MZ");
  const file = await put(base, "Tool/fixFontName", "\uFEFF黑体\r\n");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/font`;
  const session = () => request(`game/${game.id}/session`, {}).then(response => response.json());
  expect(await (await request(`${route}?mtool=family`)).json()).toEqual({ family: "黑体" });
  expect((await session()).fontFamily).toBeUndefined();
  expect((await request(route, { action: "family", family: `font", other` })).status).toBe(400);
  expect(await (await request(route, { action: "family", family: "黑体" })).json()).toEqual({ fontFamily: "黑体" });
  expect((await session()).fontFamily).toBe("黑体");
  expect((await session()).fontName).toBeNull();
  denied.add(file);
  expect(await (await request(`${route}?mtool=family`)).json()).toEqual({ family: null });
  await request(route, { action: "family", family: null });
  expect((await session()).fontFamily).toBeUndefined();
});

test("validates the original MCenter quick slot and tag file formats", () => {
  expect(mcenterQuickSavePreference("QuickSaveSystem_slot", "\uFEFF 19")).toBe("19");
  expect(() => mcenterQuickSavePreference("QuickSaveSystem_slot", "1001")).toThrow("mcenter-script");
  expect(() => mcenterQuickSavePreference("arbitrary", "1")).toThrow("mcenter-script");
  const tag = { id: "native-tag", name: "第一个标签", savefileId: 19 };
  expect(JSON.parse(mcenterQuickSavePreference("QuickSave_Tags", JSON.stringify({ tags: [tag] })))).toEqual({
    tags: [{ ...tag, star: 0 }]
  });
  expect(() => mcenterQuickSavePreference("QuickSave_Tags", JSON.stringify({ tags: [tag, tag] }))).toThrow("mcenter-script");
});

test("imports nested MCenter translation fixes while keeping opaque scripts out of the game session", async () => {
  const base = path.join(games, "MCenter exported structure");
  await sample(base, "MZ");
  const entry = {
    "100": { id: 100, name: "合集", type: "coll", gameengine: "RPG Maker MZ", data: [-1, 101, 102, 103, 104, 123] },
    "101": { id: 101, name: "嵌套合集", type: "coll", data: [100, 103] },
    "102": { id: 102, name: "脚本示例", type: "script", data: "instrumentation-only" },
    "103": { id: 103, name: "翻译修正", type: "trs", gameengine: "RPG Maker MZ", data: [["原文", "译文", "修订"]] },
    "104": { id: 104, name: "其他引擎", type: "trs", gameengine: "RPG Maker MV", data: [["", "错误", "绝不导入"]] },
    "105": { id: 105, name: "游戏内标记", type: "script", data: "//@AutoLoad @Evalv8\nwindow.fixtureOnly = true;" },
    "106": { id: 106, name: "工具脚本", type: "script", data: "//@GlobalAutoLoad @Evalv8\nwindow.fixtureOnly = true;" },
    "108": { id: 108, name: "v8Eval 样本", type: "script", data: "//@AutoLoad\nv8Eval('window.bridgeFixture = true');" },
    "109": { id: 109, name: "带示例的空脚本", type: "script", data: "//@AutoLoad\n/* v8Eval('example') */\n" }
  };
  const file = await put(base, "CollData.json", JSON.stringify(entry));
  const { game } = await (await request("add", { path: base })).json();
  await request("add", { path: base }, 1001);
  const route = `game/${game.id}`;
  const api = `${route}/mcenter`;
  expect((await (await request(api)).json()).bundle).toBeNull();
  denied.add(file);
  expect((await request(api, { action: "inspect", source: { kind: "game" } })).status).toBe(404);
  denied.delete(file);
  const { bundle } = await (await request(api, { action: "inspect", source: { kind: "game" } })).json();
  expect(bundle.objects.find(item => item.id === "102")).toEqual({
    id: "102", type: "script", name: "脚本示例", gameEngine: "", compatible: true, autoLoad: false, scriptStatus: "target"
  });
  expect(bundle.objects.find(item => item.id === "105")).toEqual({
    id: "105", type: "script", name: "游戏内标记", gameEngine: "", compatible: true, autoLoad: true, scriptStatus: "game"
  });
  expect(bundle.objects.find(item => item.id === "108").scriptMode).toBe("bridge");
  expect(bundle.objects.find(item => item.id === "109").scriptStatus).toBe("target");
  expect(bundle.objects.find(item => item.id === "104").compatible).toBe(false);
  const source = { kind: "upload", name: "CollData.json", text: JSON.stringify(entry) };
  expect((await request(api, { action: "install", expected: "stale", source, selected: ["100"] })).status).toBe(409);
  const persisted = (await (await request(api, { action: "install", expected: bundle.id, source, selected: ["100", "103"] })).json()).bundle;
  expect(persisted.missing).toEqual(["123"]);
  expect(persisted.activeRules).toBe(1);
  expect((await (await request(api, undefined, 1001)).json()).bundle).toBeNull();
  const session = await (await request(`${route}/session`, {})).json();
  expect(session.translations.mcenterRules).toEqual([{ original: "原文", find: "译文", replacement: "修订", first: true }]);
  expect(session.mcenterScripts).toBeUndefined();
  expect(JSON.stringify(session)).not.toContain("instrumentation-only");
  expect((await request(api, { action: "run", expected: bundle.id, id: "105" })).status).toBe(400);
  expect((await request(api, { action: "select", expected: bundle.id, scripts: ["106"], selected: ["100"] })).status).toBe(400);
  const enabled = await (await request(api, { action: "select", expected: bundle.id, scripts: ["105"], selected: ["100"] })).json();
  expect(enabled.bundle.scripts).toEqual(["105"]);
  expect((await (await request(`${route}/session`, {})).json()).mcenterScripts).toEqual([
    { id: "105", name: "游戏内标记", code: entry["105"].data, autoLoad: true }
  ]);
  expect((await request(api, { action: "run", expected: bundle.id, id: "105" }, 1001)).status).toBe(409);
  const otherContent = JSON.stringify({ 107: { id: 107, name: "额外修正", type: "trs", data: [["", "其他", "另外"]] } });
  const otherSource = { kind: "upload", name: "other.json", text: otherContent };
  const other = (await (await request(api, { action: "inspect", source: otherSource })).json()).bundle;
  const combined = await (await request(api, { action: "install", expected: other.id, source: otherSource, selected: ["107"] })).json();
  expect(combined.installed).toEqual([{ id: bundle.id, name: "CollData.json" }, { id: other.id, name: "other.json" }]);
  expect((await (await request(`${api}?id=${bundle.id}`)).json()).bundle.scripts).toEqual(["105"]);
  const combinedSession = await (await request(`${route}/session`, {})).json();
  expect(combinedSession.translations.mcenterRules.map(rule => rule.find).sort()).toEqual(["其他", "译文"]);
  expect((await request(api, { action: "select", expected: bundle.id, selected: ["missing"] })).status).toBe(400);
  const cleared = await (await request(api, { action: "clear", expected: bundle.id })).json();
  expect(cleared.bundle.id).toBe(other.id);
  expect((await (await request(`${route}/session`, {})).json()).mcenterScripts).toBeUndefined();
  expect((await (await request(api, { action: "clear", expected: other.id })).json()).bundle).toBeNull();
  await request(api, { action: "game-bundle", enabled: false });
  expect((await (await request(`${route}/session`, {})).json()).translations.mcenterRules).toBeUndefined();
});

test("shares MCenter choices across games of the same engine within only one account", async () => {
  const registered = [];
  for (const [dir, engine] of [["First MV", "MV"], ["Second MV", "MV"], ["Other MZ", "MZ"]]) {
    const base = path.join(games, dir);
    await sample(base, engine);
    registered.push((await (await request("add", { path: base })).json()).game);
    await request("add", { path: base }, 1001);
  }
  const center = `game/${registered[0].id}/mcenter`;
  const source = { kind: "upload", name: "Shared.json", text: JSON.stringify({
    60: { type: "trs", data: [["", "旧", "共享"]] },
    61: { type: "script", data: "//@AutoLoad @Evalv8\nwindow.sharedFixture = 1;" }
  }) };
  const shared = (await (await request(center, { action: "inspect", scope: "shared", source })).json()).bundle;
  expect((await request(center, { action: "install", scope: "shared", source,
    expected: shared.id, selected: ["60"], scripts: ["61"] })).status).toBe(200);
  const launch = async (game, uid) => (await (await request(`game/${game.id}/session`, {}, uid)).json());
  expect((await launch(registered[1])).translations.mcenterRules[0].replacement).toBe("共享");
  expect((await launch(registered[1])).mcenterScripts[0].id).toBe("61");
  expect((await launch(registered[1], 1001)).mcenterScripts).toBeUndefined();
  expect((await launch(registered[2])).translations.mcenterRules).toBeUndefined();
  expect((await (await request(`game/${registered[1].id}/mcenter?scope=shared`)).json()).bundle.id).toBe(shared.id);
  expect((await (await request(`game/${registered[1].id}/mcenter?scope=game`)).json()).bundle).toBeNull();
});

test("reads updated game-bundled MCenter fixes while requiring separate script opt-in", async () => {
  const base = path.join(games, "Bundled MCenter");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  await request("add", { path: base }, 1001);
  const route = `game/${game.id}`;
  const api = `${route}/mcenter`;
  const source = replacement => JSON.stringify({
    30: { type: "coll", data: [31, 32] },
    31: { type: "trs", data: [["", "旧", replacement]] },
    32: { type: "script", data: "//@Evalv8 @AutoLoad\nwindow.marker = true;" }
  });
  const file = await put(base, "CollData.json", source("刚开始"));
  const saved = async uid => (await (await request(`${route}/session`, {}, uid)).json());
  expect((await saved()).translations.mcenterRules[0].replacement).toBe("刚开始");
  expect((await saved()).mcenterScripts).toBeUndefined();
  const summary = await (await request(api)).json();
  expect(summary.gameBundle).toEqual({ enabled: true, name: "CollData.json", activeRules: 1 });
  await writeFile(file, source("已更新"));
  expect((await saved()).translations.mcenterRules[0].replacement).toBe("已更新");
  await request(api, { action: "game-bundle", enabled: false });
  expect((await saved()).translations.mcenterRules).toBeUndefined();
  expect((await saved(1001)).translations.mcenterRules[0].replacement).toBe("已更新");
  denied.add(file);
  expect((await saved(1001)).translations.mcenterRules).toBeUndefined();
});

test("suspends a changed or unreadable installed game bundle until the new version is approved", async () => {
  const base = path.join(games, "Bundled patch update");
  await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const center = `${route}/mcenter`;
  const bundleFor = value => JSON.stringify({
    100: { type: "trs", data: [["", "旧", value]] },
    102: { type: "script", data: `//@Evalv8 @AutoLoad\nwindow.marker = ${JSON.stringify(value)};` }
  });
  const file = await put(base, "CollData.json", bundleFor("旧版"));
  const source = { kind: "game" };
  const { bundle } = await (await request(center, { action: "inspect", source })).json();
  const install = (version, selected, scripts) =>
    request(center, { action: "install", source, expected: version.id, updatedFrom: version.updatedFrom, selected, scripts });
  expect((await install(bundle, ["100"], ["102"])).status).toBe(200);
  const session = () => request(`${route}/session`, {}).then(response => response.json());
  expect((await session()).mcenterScripts[0].code).toContain("旧版");
  await writeFile(file, bundleFor("新版"));
  expect((await session()).mcenterScripts).toBeUndefined();
  expect((await session()).translations.mcenterRules).toEqual([]);
  expect((await (await request(center)).json()).gameBundle.updateAvailable).toBe(true);
  expect((await request(center, { action: "run", id: "102", expected: bundle.id })).status).toBe(409);
  const { bundle: current } = await (await request(center, { action: "check-update", expected: bundle.id })).json();
  expect(current).toMatchObject({ bundled: true, updatedFrom: bundle.id, selected: ["100"], scripts: [] });
  const applied = await install(current, current.selected, current.scripts);
  expect((await applied.json()).installed.map(item => item.id)).toEqual([current.id]);
  expect((await session()).translations.mcenterRules[0].replacement).toBe("新版");
  expect((await session()).mcenterScripts).toBeUndefined();
  denied.add(file);
  expect((await (await request(center)).json()).gameBundle.sourceUnavailable).toBe(true);
  expect((await session()).translations.mcenterRules).toEqual([]);
});

test("preserves explicitly approved preload timing through CollData export", async () => {
  const base = path.join(games, "Center preload");
  await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/mcenter`;
  const script = { action: "save-script", name: "启动之前", mode: "direct", body: "window.example = true;",
    timing: "preload", autoLoad: true };
  expect((await request(route, { ...script, mode: "bridge" })).status).toBe(400);
  const { bundle } = await (await request(route, script)).json();
  const start = async () => (await (await request(`game/${game.id}/session`, {})).json()).mcenterScripts;
  expect(await start()).toBeUndefined();
  const [id] = bundle.roots;
  expect((await request(route, { action: "select", expected: bundle.id, selected: [], scripts: [id] })).status).toBe(200);
  expect((await start())[0]).toMatchObject({ id, autoLoad: true, timing: "preload" });
  expect((await request(route, { action: "run", expected: bundle.id, id })).status).toBe(400);
  const { objects } = await (await request(route, { action: "export", expected: bundle.id })).json();
  expect(objects[id].data.split("\n")[0]).toBe("//@Evalv8 @FnOSPreload");
  const source = { kind: "upload", name: "CollData.json", text: JSON.stringify(objects) };
  const imported = await (await request(route, { action: "inspect", source })).json();
  expect(imported.bundle.objects[0].timing).toBe("preload");
});

test("creates and edits local MCenter scripts without enabling new code by default", async () => {
  const base = path.join(games, "Center script editor");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  await request("add", { path: base }, 1001);
  const route = `game/${game.id}/mcenter`;
  const draft = { action: "save-script", name: "本地脚本", body: "window.marker = 'first';", autoLoad: true };
  let result = await (await request(route, draft)).json();
  const { id: first, roots } = result.bundle;
  const id = roots[0];
  expect(result.bundle.local).toBe(true);
  expect(result.bundle.scripts).toEqual([]);
  expect((await request(route, { action: "run", expected: first, id })).status).toBe(400);
  expect((await (await request(route, { action: "source", expected: first, id })).json()).code)
    .toBe(`//@Evalv8 @AutoLoad\n${draft.body}`);
  expect((await request(route, { action: "source", expected: first, id }, 1001)).status).toBe(409);
  await request(route, { action: "select", expected: first, selected: [], scripts: [id] });
  result = await (await request(route, { ...draft, expected: first, id, body: "window.marker = 'updated';" })).json();
  expect(result.bundle.roots).toEqual([id]);
  expect(result.bundle.scripts).toEqual([id]);
  expect(result.installed).toHaveLength(1);
  expect((await request(route, { ...draft, expected: first, id })).status).toBe(409);
  expect((await (await request(`game/${game.id}/session`, {})).json()).mcenterScripts[0].code).toContain("updated");
});

test("composes a portable local collection and keeps its output after the source bundle is removed", async () => {
  const base = path.join(games, "Compose center");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const api = `${route}/mcenter`;
  const source = await (await request(api, { action: "save-script", name: "原脚本", body: "window.fixture = 1;", autoLoad: false })).json();
  await request(`${route}/translation-rules`, { rules: [{ original: "", find: "旧词", replacement: "新词" }] });
  const authored = (await (await request(api, { action: "save-collection", name: "本地合集",
    dependencies: [source.bundle.id], localRules: true })).json()).bundle;
  expect(authored.components).toEqual({ ids: [source.bundle.id], localRules: true });
  expect(authored.scripts).toEqual([]);
  const root = authored.objects.find(entry => entry.id === authored.roots[0]);
  expect(root.children).toHaveLength(2);
  expect((await request(api, { action: "save-script", expected: authored.id, id: root.id, name: "错误",
    body: "window.fixture = 2;", autoLoad: false })).status).toBe(409);
  const renamed = (await (await request(api, { action: "save-collection", name: "更名后",
    expected: authored.id, dependencies: [source.bundle.id], localRules: true })).json()).bundle;
  expect(renamed.roots).toEqual(authored.roots);
  expect(renamed.name).toBe("更名后");
  await request(api, { action: "clear", expected: source.bundle.id });
  const exported = await (await request(api, { action: "export", expected: renamed.id })).json();
  expect(Object.values(exported.objects).map(entry => entry.type).sort()).toEqual(["coll", "script", "trs"]);
});

test("exports local replacements as authentic MCenter collection objects with equivalent matching", async () => {
  const base = path.join(games, "Center export");
  await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const rules = [
    { original: "/start/", find: "a+b", replacement: "$1" },
    { original: "", find: "(dog)", findRegex: true, findFlags: "", replacement: "$1go" }
  ];
  expect((await request(`${route}/mcenter`, { action: "export-local" })).status).toBe(400);
  expect((await request(`${route}/translation-rules`, { rules })).status).toBe(200);
  const exported = (await (await request(`${route}/mcenter`, { action: "export-local" })).json()).objects;
  const root = Object.values(exported).find(entry => entry.type === "coll");
  expect(Object.keys(exported)).toHaveLength(2);
  expect(exported[root.data[0]].type).toBe("trs");
  expect(exported[root.data[0]].gameengine).toBe("RPG Maker MV");
  const engine = createTranslationRules(pattern => RE2JS.compile(pattern));
  const parsed = parseMCenter(JSON.stringify(exported), "MV", engine.validate);
  const imported = engine.validate(selectMCenter(parsed, [String(root.id)]).rules);
  expect(engine.apply(imported, "/start/", "a+b a+b dog dog")).toBe("$1 $1 doggo dog");
  expect(engine.apply(imported, "start", "a+b dog dog")).toBe("a+b doggo dog");
});

test("fetches public MTool catalog items and resolves nested references without fetching an object twice", async () => {
  const calls = [];
  let downloadCount = 0;
  const catalog = createMCenterCatalog(async (url, options) => {
    const endpoint = new URL(url);
    assertEqualOrigin();
    const body = JSON.parse(options.body);
    calls.push([endpoint.pathname, body]);
    if (endpoint.pathname.endsWith("search.php")) {
      expect(body.gameengine).toBe("RPG Maker MZ");
      expect(body.name).toBe("试例");
      return Response.json({ data: [{ id: 2, name: "公开合集", type: "coll", public: 1 },
        { id: 3, name: "私人记录", type: "coll", public: 0 }], total: 2 });
    }
    downloadCount++;
    const objects = {
      2: { id: 2, name: "公开合集", type: "coll", public: 1, data: [-1, 4, 5], downloadcnt: downloadCount },
      4: { id: 4, name: "公开修正", type: "trs", public: 1, data: [["", "试例", "试"]], downloadcnt: downloadCount },
      5: { id: 5, name: "内部合集", type: "coll", public: 1, data: [2, 4] }
    };
    return Response.json(Object.fromEntries(body.filter(id => Object.hasOwn(objects, id)).map(id => [id, objects[id]])));
    function assertEqualOrigin() {
      expect(endpoint.origin).toBe("https://trs.mtool.app");
      expect(options.redirect).toBe("error");
    }
  });
  const results = await catalog.search("MZ", { name: " 试例 ", type: "coll", page: 1 });
  expect(results.items).toEqual([{ id: "2", name: "公开合集", type: "coll", owner: "", gameEngine: "", compatible: true }]);
  await expect(catalog.download("https://example.invalid")).rejects.toThrow();
  const first = await catalog.download("2");
  expect(first.root).toBe("2");
  expect(Object.keys(JSON.parse(first.text))).toEqual(["2", "4", "5"]);
  expect(calls.slice(1).map(([, body]) => body)).toEqual([[2], [4, 5]]);
  expect((await catalog.download(2)).text).toBe(first.text);
});

test("classifies public MTool save and load commands without evaluating the desktop environment", () => {
  const objects = {
    21938: { type: "script", data: "tEnv.MVClass.MvMain.instance.pushScene('Scene_Save')" },
    23912: { type: "script", data: `tEnv.MVClass.MvMain.instance.pushScene("Scene_Load");` },
    3: { type: "script", data: "//@evalv8\nwindow.marker = true;" },
    4: { type: "script", data: "tEnv.MVClass.MvMain.instance.pushScene('Scene_Save'); tEnv.other();" },
    5: { type: "script", data: "//@GlobalAutoLoad\n tEnv.MVClass.MvMain.instance.pushScene('Scene_Load');" },
    6: { type: "script", data: "//@AutoLoad\n tEnv.procTrsStrings = function (inputs) { return inputs; };" },
    7: { type: "script", data: "//@AutoLoad\n tEnv.Impl.Translate.instance.getStrings = async function () { return []; };" }
  };
  const result = parseMCenter(JSON.stringify(objects), "MV", () => []);
  const scripts = Object.fromEntries(result.objects.map(item => [item.id, item]));
  expect(scripts["21938"]).toMatchObject({ scriptStatus: "game", scriptMode: "command", scene: "save", autoLoad: false });
  expect(scripts["23912"]).toMatchObject({ scriptStatus: "game", scriptMode: "command", scene: "load", autoLoad: false });
  expect(scripts["3"].scriptStatus).toBe("game");
  expect(scripts["4"].scriptStatus).toBe("target");
  expect(scripts["5"].scriptStatus).toBe("target");
  expect(scripts["6"]).toMatchObject({ scriptStatus: "game", scriptMode: "text", autoLoad: true });
  expect(scripts["7"]).toMatchObject({ scriptStatus: "game", scriptMode: "text", autoLoad: true });
});

test("reads flags only from a complete MCenter userscript header", () => {
  const header = "// ==UserScript==\n";
  const footer = "// ==/UserScript==\n";
  const objects = {
    1: { type: "script", data: `${header}// @AutoLoad\n// @Evalv8\n${footer}window.marker = true;` },
    2: { type: "script", data: `${header}// @description mentions @AutoLoad\n// @Evalv8\n${footer}window.marker = true;` },
    3: { type: "script", data: `${header}// @AutoLoad\n// @Evalv8\nwindow.marker = true;` },
    4: { type: "script", data: `${header}// @AutoLoad\n// @EvalRGSS\n${footer}v8Eval('true');` }
  };
  const { objects: scripts } = parseMCenter(JSON.stringify(objects), "MV", () => []);
  expect(scripts[0]).toMatchObject({ scriptStatus: "game", autoLoad: true });
  expect(scripts[1]).toMatchObject({ scriptStatus: "game", autoLoad: false });
  expect(scripts[2]).toMatchObject({ scriptStatus: "target", autoLoad: false });
  expect(scripts[3].scriptStatus).toBe("target");
});

test("finds general MCenter objects without enabling scripts for other engines", async () => {
  const items = [
    { id: 15, name: "MV/MZ 通用脚本", type: "script", public: 1, gameengine: "", data: "//@Evalv8\nvoid 0;" },
    { id: 16, name: "VX Ace 脚本", type: "script", public: 1, gameengine: "RPG Maker VxAce", data: "//@Evalv8\nvoid 0;" }
  ];
  const catalog = createMCenterCatalog(async (_url, options) => {
    expect(JSON.parse(options.body).gameengine).toBe("");
    return Response.json({ data: items, total: items.length });
  });
  const search = await catalog.search("MZ", { name: "", type: "script", page: 1, allEngines: true });
  expect(search.items.map(({ id, compatible }) => [id, compatible])).toEqual([["15", true], ["16", false]]);
  const objects = parseMCenter(JSON.stringify(Object.fromEntries(items.map(item => [item.id, item]))), "MZ", () => [])
    .objects;
  expect(objects.map(item => item.scriptStatus)).toEqual(["game", "engine"]);
});

test("passes published MCenter language, engine and owner filters without coercing unknown values", async () => {
  const catalog = createMCenterCatalog(async (_url, options) => {
    expect(JSON.parse(options.body)).toMatchObject({
      gameengine: "RPG Maker MV", slang: "0", lang: "1", transengine: "XiaoYi", ownername: "Author", ownerid: "100"
    });
    return Response.json({ total: 1, data: [{ id: 12, type: "trs", public: 1, ownername: "Author", ownerid: 100,
      gameengine: "RPG Maker MV", slang: "0", lang: 1, transengine: "XiaoYi" }] });
  });
  const criteria = { name: "", type: "trs", page: 1, sourceLanguage: "0", targetLanguage: "1", translationEngine: "XiaoYi",
    ownerName: " Author ", ownerId: "100" };
  const result = await catalog.search("MV", criteria);
  expect(result.items[0]).toMatchObject({ id: "12", owner: "Author", ownerId: "100", sourceLanguage: 0,
    targetLanguage: 1, translationEngine: "XiaoYi" });
  await expect(catalog.search("MV", { ...criteria, targetLanguage: "999" })).rejects.toThrow("mcenter-selection");
});

test("checks catalog updates without preserving consent for a changed script", async () => {
  const base = path.join(games, "Catalog updates");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const api = `${route}/mcenter`;
  let version = 1;
  catalogOverride = { async download() {
    return { root: "90", name: "公开样本 #90", text: JSON.stringify({
      90: { type: "coll", data: [91, 92, 93] },
      91: { type: "trs", data: [["", "源", `译${version}`]] },
      92: { type: "script", data: `//@Evalv8 @AutoLoad\nwindow.fixtureMarker = ${version};` },
      93: { type: "script", data: "//@Evalv8 @AutoLoad\nwindow.unchangedMarker = true;" }
    }) };
  } };
  const source = { kind: "catalog", id: "90" };
  const inspected = (await (await request(api, { action: "inspect", source })).json()).bundle;
  await request(api, { action: "install", source, expected: inspected.id, selected: ["90"], scripts: ["92", "93"] });
  expect((await (await request(api, { action: "check-update", expected: inspected.id })).json()).bundle).toBeNull();
  version = 2;
  const update = (await (await request(api, { action: "check-update", expected: inspected.id })).json()).bundle;
  expect(update.selected).toEqual(["90"]);
  expect(update.scripts).toEqual(["93"]);
  expect(update.updatedFrom).toBe(inspected.id);
  expect(update.catalogId).toBe("90");
  expect((await (await request(`${route}/session`, {})).json()).mcenterScripts.map(script => script.id)).toEqual(["92", "93"]);
  const changed = await request(api, { action: "install", source, expected: update.id, updatedFrom: update.updatedFrom,
    selected: update.selected, scripts: update.scripts });
  expect(changed.status).toBe(200);
  const complete = await changed.json();
  expect(complete.installed).toEqual([{ id: update.id, name: "公开样本 #90" }]);
  const launch = await (await request(`${route}/session`, {})).json();
  expect(launch.mcenterScripts.map(script => script.id)).toEqual(["93"]);
  expect(launch.translations.mcenterRules[0].replacement).toBe("译2");
  expect((await request(api, { action: "install", source, expected: update.id, updatedFrom: inspected.id,
    selected: ["90"], scripts: ["92"] })).status).toBe(409);
});

test("refreshes a previously truncated MCenter bundle without changing its source hash", async () => {
  const base = path.join(games, "MCenter large refresh");
  await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  const endpoint = `${route}/mcenter`;
  const rows = Array.from({ length: 410 }, (_, index) => [`名词${index}`, `原译${index}`, `新译${index}`]);
  catalogOverride = { async download() {
    return { root: "501", name: "公开名词样本", text: JSON.stringify({
      501: { type: "coll", data: [502] }, 502: { type: "trs", data: rows }
    }) };
  } };
  const source = { kind: "catalog", id: "501" };
  const { bundle } = await (await request(endpoint, { action: "inspect", source })).json();
  const selected = ["501"];
  expect((await request(endpoint, { action: "install", source, expected: bundle.id, selected, scripts: [] })).status).toBe(200);
  const { savePath } = await (await request(`${route}/settings`)).json();
  const file = path.join(savePath, "mcenter.json");
  const records = JSON.parse(await readFile(file, "utf8"));
  const fix = records[0].bundle.objects.find(object => object.id === "502");
  fix.rules = fix.rules.slice(0, 384);
  fix.skipped = 26;
  await writeFile(file, JSON.stringify(records));
  const before = await (await request(`${route}/session`, {})).json();
  expect(before.translations.mcenterRules).toHaveLength(384);
  const { bundle: update } = await (await request(endpoint, { action: "check-update", expected: bundle.id })).json();
  expect(update).toMatchObject({ id: bundle.id, updatedFrom: bundle.id, activeRules: 410, selected });
  expect((await request(endpoint, { action: "install", source, expected: update.id, updatedFrom: update.updatedFrom,
    selected: update.selected, scripts: update.scripts })).status).toBe(200);
  const after = await (await request(`${route}/session`, {})).json();
  expect(after.translations.mcenterRules).toHaveLength(410);
});

test("extracts standard game text from unvisited authorized maps and excludes event scripts", async () => {
  const base = path.join(games, "Text test");
  await sample(base, "MV");
  const map = await put(base, "data/Map014.json", JSON.stringify({
    displayName: "Harbor", events: [null, { pages: [{ list: [
      { code: 101, parameters: ["", 0, 0, 2, "Guide"] },
      { code: 401, parameters: [String.raw`\N[1]Welcome`] }, { code: 401, parameters: ["Traveler"] },
      { code: 102, parameters: [["Yes", "No"]] },
      { code: 105, parameters: [2, false] },
      { code: 405, parameters: ["Credits"] }, { code: 405, parameters: ["End"] },
      { code: 355, parameters: ["A non-display script"] }
    ] }] }]
  }));
  await put(base, "data/System.json", JSON.stringify({ gameTitle: "Example", terms: { commands: ["Continue"] } }));
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/text`;
  const { texts, files } = await (await request(route)).json();
  expect(files).toBe(2);
  expect(texts.toSorted()).toEqual(["Continue", "Credits", "Credits\nEnd", "End", "Example", "Guide", "Harbor", "No",
    "Traveler", "Welcome", "Welcome\nTraveler", "Yes"]);
  denied.add(map);
  const limited = await (await request(route)).json();
  expect(limited.limited).toBe(true);
  expect(limited.texts).toEqual(["Example", "Continue"]);
});

test("extracts only recognized dialogue cells from readable Nanairo TSVs", async () => {
  const base = path.join(games, "Plugin dialogue");
  await sample(base, "MZ");
  const talk = await put(base, "js/plugins/data/talk/result_talks.tsv", [
    "id\tpriority\tactorId\ttext",
    "\t\t1\tNo attached dialogue",
    "talk_1\t0\t1_1\tTurn result\\nProceed now",
    "\t\t\tNo actor",
    "\t\t2\tMore dialogue"
  ].join("\r\n"));
  await put(base, "js/plugins/data/talk/unrelated.tsv", "id\tactorId\ttext\n1\t2\tUnrelated file");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/text`;
  const { texts } = await (await request(route)).json();
  expect(texts).toContain("Turn result\nProceed now");
  expect(texts).toContain("Proceed now");
  expect(texts).toContain("More dialogue");
  for (const value of ["talk_1", "No attached dialogue", "No actor", "Unrelated file"]) expect(texts).not.toContain(value);
  denied.add(talk);
  expect((await (await request(route)).json()).texts).not.toContain("More dialogue");
});

test("extracts ExternMessage quiz displays from a configured Shift_JIS CSV without exposing other files", async () => {
  const base = path.join(games, "ExternMessage fixture");
  await sample(base, "MV");
  const plugins = await put(base, "js/plugins.js", '// Generated configuration\nvar $plugins = ' +
    JSON.stringify([{ name: "ExternMessage", status: true, parameters: { "Csv File Path": "Questions/quiz.csv" } }]) + ";\n");
  const source = await put(base, "data/Questions/quiz.csv", Buffer.concat([
    Buffer.from('1,"'), Buffer.from("93fa967b8cea", "hex"), Buffer.from('\r\nQuestion",Answer One,Answer Two,Answer Three,Answer Four,4,Explanation')
  ]));
  await put(base, "data/Other.csv", "1,Unrelated,One,Two,Three,Four,4,Other");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/text`;
  const { texts } = await (await request(route)).json();
  for (const text of ["日本語\nQuestion", "日本語", "Answer One", "Explanation"]) expect(texts).toContain(text);
  for (const text of ["1", "4", "Unrelated"]) expect(texts).not.toContain(text);
  denied.add(source);
  expect((await (await request(route)).json()).texts).not.toContain("日本語");
  denied.clear();
  await writeFile(plugins, 'var $plugins=[{"name":"ExternMessage","status":true,"parameters":{"Csv File Path":"../data/Other.csv"}}];');
  expect((await (await request(route)).json()).texts).not.toContain("Unrelated");
});

test("continues text extraction inside a large map and reaches subsequent files", async () => {
  const base = path.join(games, "Large text fixture");
  await sample(base, "MZ");
  await put(base, "data/Map002.json", JSON.stringify({
    note: "x".repeat(9 * 1024 * 1024),
    events: [{ pages: [{ list: Array.from({ length: 3200 }, (_, index) => ({ code: 401, parameters: [`Line ${index}`] })) }] }]
  }));
  await put(base, "data/Map003.json", JSON.stringify({ displayName: "Last map" }));
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/text`;
  const first = await (await request(route)).json();
  expect(first.texts).toHaveLength(2500);
  expect(first.nextCursor).toBe("0:2500");
  const second = await (await request(`${route}?cursor=${first.nextCursor}`)).json();
  expect(second.texts).toHaveLength(702);
  expect(second.texts).toContain("Line 2500");
  expect(second.texts).toContain("Last map");
  expect(second.nextCursor).toBeNull();
});

test("searches events on other maps with pagination and checks each game's file permissions", async () => {
  const base = path.join(games, "Event search fixture");
  await sample(base, "MZ");
  await put(base, "data/MapInfos.json", JSON.stringify([null, { id: 1, name: "Village" }, { id: 2, name: "Castle" }]));
  await put(base, "data/Map001.json", JSON.stringify({
    events: Array.from({ length: 45 }, (_, index) => ({ id: index + 1, name: `Gate ${index}`, x: 1, y: 2 }))
  }));
  const remote = await put(base, "data/Map002.json", JSON.stringify({
    events: [null, { id: 4, name: "Gatekeeper", note: "North checkpoint", x: 2, y: 3 }]
  }));
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/map-events?query=gate`;
  const first = await (await request(route)).json();
  expect(first.events).toHaveLength(40);
  expect(first.nextCursor).toBe("0:40");
  const later = await (await request(`${route}&cursor=${first.nextCursor}`)).json();
  expect(later.events).toHaveLength(6);
  expect(later.events.at(-1)).toEqual({ id: 4, name: "Gatekeeper", note: "North checkpoint", mapId: 2, mapName: "Castle", x: 2, y: 3 });
  expect((await (await request(`game/${game.id}/map-events?query=checkpoint`)).json()).events)
    .toEqual([later.events.at(-1)]);
  denied.add(remote);
  expect((await (await request(`${route}&cursor=${first.nextCursor}`)).json()).limited).toBe(true);
  expect((await request(route, undefined, 1001)).status).toBe(404);
});

test("lists readable background tracks and deduplicates different audio encodings", async () => {
  const base = path.join(games, "Music fixture");
  await sample(base, "MZ");
  await put(base, "audio/bgm/Town.ogg_", "music");
  await put(base, "audio/bgm/Town.m4a", "music");
  const deniedTrack = await put(base, "audio/bgm/Private.ogg", "music");
  denied.add(deniedTrack);
  await put(base, "audio/bgm/Notes.txt", "notes");
  const { game } = await (await request("add", { path: base })).json();
  const { tracks } = await (await request(`game/${game.id}/audio`)).json();
  expect(tracks).toEqual(["Town"]);
});

test("keeps machine translation cache private and prevents stale writes after clearing a language", async () => {
  const base = path.join(games, "MV");
  const entry = await sample(base, "MV");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/translation-cache`;
  const profile = { provider: "device", source: "ja", target: "zh" };
  const ask = (body, uid) => request(route, { ...profile, ...body }, uid);
  const originals = ["勇者", "大広間"];
  const lookup = { action: "lookup", texts: originals };
  const pref = { action: "profile", autoCache: true };
  expect(await (await ask(pref)).json()).toEqual({ liveProfile: { ...profile, autoCache: true } });
  expect((await ask({ ...pref, target: "ja" })).status).toBe(400);
  expect((await (await request(`game/${game.id}/session`, {})).json()).translations.liveProfile)
    .toEqual({ ...profile, autoCache: true });
  expect((await (await ask({ action: "reset-profile" })).json()).liveProfile).toBeNull();
  expect((await (await request(`game/${game.id}/session`, {})).json()).translations.liveProfile).toBeUndefined();
  expect((await ask(pref)).status).toBe(200);
  const fresh = await (await ask(lookup)).json();
  expect(fresh).toEqual({ count: 0, generation: "0", translations: [null, null] });
  const write = { action: "store", generation: fresh.generation, entries: [["勇者", "勇者大人"]] };
  expect((await ask(write)).status).toBe(200);
  expect(await (await ask(lookup)).json()).toEqual({ count: 1, generation: "0", translations: ["勇者大人", null] });
  expect((await (await ask({ ...lookup, provider: "service" })).json()).count).toBe(0);
  expect((await (await ask({ ...lookup, target: "en" })).json()).count).toBe(0);
  await request("add", { path: base }, 1001);
  expect((await (await ask(lookup, 1001)).json()).count).toBe(0);
  expect((await (await request(`game/${game.id}/session`, {}, 1001)).json()).translations.liveProfile).toBeUndefined();
  expect((await ask({ ...lookup, target: "invalid" })).status).toBe(400);
  expect((await ask({ ...lookup, texts: Array(101).fill("a") })).status).toBe(400);
  expect((await (await request(`game/${game.id}/translations`)).json()).entries).toEqual([]);

  const cleared = await (await ask({ action: "clear" })).json();
  expect(cleared.generation).not.toBe(fresh.generation);
  expect((await ask(write)).status).toBe(409);
  expect((await ask({ ...write, generation: cleared.generation })).status).toBe(200);
  expect((await (await ask(lookup)).json()).count).toBe(1);
  denied.add(entry);
  expect((await ask(lookup)).status).toBe(403);
});

test("sends a bounded batch only to the configured translator", async () => {
  let calls = 0;
  const translate = createTranslator({ url: "http://translator.test/translate" }, async (url, request) => {
    calls++;
    expect(url.href).toBe("http://translator.test/translate");
    expect(request.redirect).toBe("error");
    expect(JSON.parse(request.body)).toEqual({ q: ["Hi"], source: "en", target: "zh", format: "text" });
    return Response.json({ translatedText: ["你好"] });
  });
  expect(await translate(1000, { source: "en", target: "zh", texts: ["Hi"], url: "http://other.test" })).toEqual(["你好"]);
  await expect(translate(1000, { source: "en", target: "zh", texts: Array(21).fill("Hi") })).rejects.toThrow("translation-format");
  expect(calls).toBe(1);
});

test("checks expanded translation pairs and limits automatic detection to the server provider", async () => {
  let queries = 0;
  const translate = createTranslator({ url: "https://translator.test/tools/translate" }, async (url, options) => {
    expect(options.redirect).toBe("error");
    if (url.pathname.endsWith("/languages")) {
      queries++;
      expect(url.href).toBe("https://translator.test/tools/languages");
      expect(options.body).toBeUndefined();
      return Response.json([{ code: "ru", targets: ["en"] }, { code: "vi", targets: ["en", "zh"] }, { code: "en", targets: ["ru"] }]);
    }
    expect(JSON.parse(options.body)).toMatchObject({ source: "auto", target: "vi" });
    return Response.json({ translatedText: ["Xin chào"] });
  });
  expect(await translate.checkLanguages({ source: "vi", target: "zh" })).toEqual({ available: true });
  expect(await translate.checkLanguages({ source: "ru", target: "zh" })).toEqual({ available: false });
  expect(await translate.checkLanguages({ source: "auto", target: "zh" })).toEqual({ available: true });
  expect(queries).toBe(1);
  expect(await translate(1000, { source: "auto", target: "vi", texts: ["Hello"] })).toEqual(["Xin chào"]);
  const base = path.join(games, "Translation language");
  await sample(base, "MZ");
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}/translation-cache`;
  expect((await request(route, { action: "profile", provider: "device", source: "vi", target: "ru" })).status).toBe(200);
  expect((await request(route, { action: "profile", provider: "device", source: "auto", target: "ru" })).status).toBe(400);
  expect((await request(route, { action: "profile", provider: "service", source: "auto", target: "vi" })).status).toBe(200);
});

test("imports MZ data without source writes and commits only one concurrent revision", async () => {
  const base = path.join(games, "MZ");
  await sample(base, "MZ");
  const original = deflateSync(Buffer.from('{"coins":123}'));
  const native = await put(base, "save/file1.rmmzsave", original);
  const { game } = await (await request("add", { path: base })).json();
  const url = `game/${game.id}`;
  const info = await (await request(`${url}/session`, {})).json();
  expect(info.sources).toEqual([{ id: "web", count: 1 }]);
  const imported = await (await request(`${url}/import`, { revision: info.revision, source: "web" })).json();
  expect(imported.slots.file1).toBe(original.toString("base64"));
  const changed = deflateSync(Buffer.from('{"coins":456}')).toString("base64");
  const result = await Promise.all([1, 2].map(() => request(`${url}/save`, {
    revision: imported.revision, changes: { file1: changed }
  })));
  expect(result.map(item => item.status).sort()).toEqual([200, 409]);
  const secondDevice = await (await request(`${url}/session`, {})).json();
  expect(secondDevice.slots.file1).toBe(changed);
  expect(await readFile(native)).toEqual(original);
  expect((await request(`${url}/asset?file=save/file1.rmmzsave`)).status).toBe(403);
});

test("rejects an out-of-directory manifest and preserves an explicit import skip", async () => {
  const base = path.join(games, "bad");
  await put(base, "package.json", JSON.stringify({ main: "../other/index.html" }));
  await sample(path.join(games, "other"), "MV");
  expect((await (await request("add", { path: base })).json()).status).toBe("unknown");
  await sample(base, "MZ");
  const data = deflateSync(Buffer.from("{}"));
  await put(base, "save/file1.rmmzsave", data);
  const { game } = await (await request("add", { path: base })).json();
  const route = `game/${game.id}`;
  await request(`${route}/import`, { revision: 0, source: "skip" });
  const session = await (await request(`${route}/session`, {})).json();
  expect(session.sources).toEqual([]);
  expect(session.slots).toEqual({});
});

test("opens a real LZString container for MV and ignores corrupt native saves", async () => {
  const base = path.join(games, "MV");
  await sample(base, "MV", "www/index.html");
  await put(base, "save/file1.rpgsave", "N4XyA===");
  await put(base, "save/file2.rpgsave", "NotARealMvSave");
  const { game } = await (await request("add", { path: base })).json();
  const url = `game/${game.id}`;
  const info = await (await request(`${url}/session`, {})).json();
  expect(info.sources).toEqual([{ id: "wrapper", count: 1 }]);
  const imported = await (await request(`${url}/import`, { revision: 0, source: "wrapper" })).json();
  expect(imported.slots).toEqual({ file1: Buffer.from("N4XyA===").toString("base64") });
});

test("uses a declared HTML base for a custom launcher and reports conflicting versions", async () => {
  const base = path.join(games, "Custom");
  await sample(base, "MZ", "web/index.html");
  await put(base, "package.json", JSON.stringify({ main: "launch/play.htm" }));
  const entry = await put(base, "launch/play.htm", '<base href="../web/"><script src="js/rmmz_core.js"></script>');
  const added = await (await request("add", { path: base })).json();
  const opened = await (await request("add", { path: entry })).json();
  expect(opened.game.id).toBe(added.game.id);
  const route = `game/${added.game.id}`;
  const session = await (await request(`${route}/session`, {})).json();
  expect(session.entry).toBe("launch/play.htm");
  expect((await request(`${route}/asset?file=web/js/rmmz_core.js`)).status).toBe(200);

  await put(games, "mixed/Game.rxproj", "");
  await put(games, "mixed/Game.rvproj2", "");
  const mixed = await (await request("add", { path: path.join(games, "mixed") })).json();
  expect(mixed.status).toBe("ambiguous");
  expect(mixed.engines.sort()).toEqual(["VX Ace", "XP"]);
});

test("leaves TCP closed by default and requires a gateway-issued session after enabling it", async () => {
  let starts = 0;
  let stops = 0;
  const api = async method => method === "getUserAccessibleFolders" ? { paths: [] } : [];
  const settings = path.join(state, "listener.json");
  const store = createStore(state);
  const options = { games, state, api, store, access: () => listener };
  const gateway = createHandler(options);
  const direct = createHandler({ ...options, gateway: false });
  const listener = createListener(settings, direct, PREFIX, () => {
    starts++;
    return { stop: async () => { stops++; } };
  });
  const send = (handler, route, { body, admin = false, cookie } = {}) => handler(new Request(
    `http://localhost${PREFIX}/api/${route}`, {
      method: body ? "POST" : "GET",
      headers: { "x-trim-userid": "1000", "x-trim-isadmin": String(admin), "content-type": "application/json",
        ...(cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined
    }
  ));
  await listener.restore();
  expect(starts).toBe(0);
  expect(listener.inspect().enabled).toBe(false);
  const body = { enabled: true, address: "127.0.0.1", port: 17880 };
  expect((await send(gateway, "listener", { body })).status).toBe(403);
  expect((await send(gateway, "listener", { body, admin: true })).status).toBe(200);
  expect(starts).toBe(1);
  expect((await send(direct, "library", { admin: true })).status).toBe(401);
  const { ticket } = await (await send(gateway, "listener-ticket", { body: {} })).json();
  const redeem = await send(direct, "connect", { body: { ticket } });
  const cookie = redeem.headers.get("set-cookie").split(";")[0];
  expect((await send(direct, "library", { cookie })).status).toBe(200);
  expect((await send(direct, "connect", { body: { ticket } })).status).toBe(401);
  expect((await send(direct, "listener", { body, admin: true, cookie })).status).toBe(404);
  await send(gateway, "listener", { body: { ...body, enabled: false }, admin: true });
  expect(stops).toBe(1);
  expect((await send(direct, "library", { cookie })).status).toBe(401);
  expect(JSON.parse(await readFile(settings, "utf8")).enabled).toBe(false);
});
