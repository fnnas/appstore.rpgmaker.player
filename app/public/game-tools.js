import { currentLocale, localize, t } from "./ui-language.js";
import { copyLockVariable, exportMToolLocks, importMToolLocks, mtoolLockFiles, mtoolLockLimit } from "./mtool-locks.js";

const get = id => document.getElementById(id);
const dialog = get("runtime-tools");
const tabs = get("tools-tabs");
const moreTools = get("tools-more");
const toolbar = get("tools-toolbar");
const toolbarActions = get("tools-actions");
const searchWrap = get("tools-search-wrap");
const search = get("tools-search");
const content = get("tools-content");
const status = get("tools-status");
const sections = {
  overview: "主页", actors: "角色属性", parameters: "角色参数", classes: "职业", formation: "队伍",
  items: "物品", weapons: "武器", armors: "装备", skills: "技能",
  states: "状态", variables: "变量", switches: "开关", selfSwitches: "独立开关", maps: "地图", mapEx: "地图Ex", events: "地图事件",
  worldEvents: "跨地图事件搜索", commonEvents: "公共事件", interpreter: "正在运行的事件", translation: "翻译词表",
  audio: "试听配乐", console: "游戏控制台", playBackups: "游玩存档备份", dataSearch: "游戏数据搜索与锁定",
  dataEdit: "数据修改", eventCommands: "事件解释器", filters: "画面滤镜", mcenter: "MCenter", dialogue: "日志", gamepad: "手柄",
  dataSearchSession: "搜索"
};
const primaryTools = ["overview", "items", "armors", "weapons", "switches", "variables", "actors",
  "maps", "commonEvents", "dataEdit", "translation", "mcenter", "gamepad", "dataSearch", "dialogue"];
const extraTools = [
  ["游玩", ["playBackups", "audio", "filters"]],
  ["角色", ["formation", "classes", "parameters", "skills", "states"]],
  ["事件", ["events", "selfSwitches", "worldEvents", "interpreter"]],
  ["游戏数据", ["console"]]
];
const eventCommandNames = {
  0: "结束", 101: "显示文章", 102: "显示选项", 103: "输入数值", 104: "选择物品",
  105: "滚动文字", 108: "注释", 111: "条件分歧", 112: "循环", 113: "中断循环",
  115: "结束事件处理", 117: "公共事件", 118: "标签", 119: "跳转标签",
  121: "操作开关", 122: "操作变量", 123: "操作独立开关", 125: "增减金钱",
  126: "增减物品", 201: "场所移动", 202: "设置载具位置", 203: "设置事件位置", 205: "设置移动路线", 206: "上下船或起降",
  212: "显示动画", 221: "画面淡出", 222: "画面淡入", 230: "等待",
  231: "显示图片", 235: "消除图片", 241: "播放 BGM", 250: "播放音效",
  301: "战斗处理", 302: "商店处理", 318: "增减技能", 351: "打开菜单", 352: "打开存档界面",
  355: "脚本", 356: "插件指令", 357: "插件指令", 401: "文章内容", 405: "滚动文字内容",
  402: "选项分支", 403: "取消选项", 404: "结束选项", 408: "注释内容", 411: "否则", 412: "结束分歧",
  413: "重复循环", 601: "胜利分支", 602: "逃跑分支", 603: "失败分支", 604: "结束战斗分支", 655: "脚本续行"
};
const inventorySections = ["items", "weapons", "armors"];
const valueSections = [...inventorySections, "variables", "switches", "selfSwitches"];
let execute;
let translationTools;
let mcenterTools;
let listAudio;
let findMapEvents;
let lockPreset;
let playPreset;
let timedAutoSave;
let backupProgress;
let changeLinkedBackup;
let linkedBackupEnabled;
let listPlayBackups;
let readPlayBackup;
let listMToolBackups;
let selectMToolFolder;
let readMToolBackup;
let exportRawBackup;
let restoreRawBackup;
let applyGameDataDraft;
let mtoolFont;
let openControls;
let renderControls;
let openSaveInspector;
let actorId;
let keepClassExp = true;
let ownedOnly = false;
let generation = 0;
let selectedTool = "overview";
let selectedMapId;
let selectedMapEvent;
let selectedEventPage;
let actorPanel = "";
let actorQuery = "";
let dataSearchId;
let pendingDataSearch;
let selectedInventory = new Map();
let pendingValueWrites = new Set();

const node = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text || "", className: cls || "" });
function bilingualText(entry, prefix = "") {
  return `${prefix}${entry.name}${entry.translatedName ? ` → ${entry.translatedName}` : ""}`;
}

function bilingualName(tag, entry, prefix = "", className = "tool-entry-name") {
  const element = node(tag, "", className);
  element.append(node("span", `${prefix}${entry.name}`, "tool-name-original"));
  if (entry.translatedName) element.append(node("span", entry.translatedName, "tool-name-translated"));
  return element;
}
function option(value, label = value) {
  return Object.assign(node("option", label), { value });
}
function toolTab(key) {
  const link = localize(node("button"), "textContent", key === "actors" ? "角色" : key === "dataSearch" ? "数据锁定" : sections[key]);
  link.type = "button";
  link.setAttribute("aria-controls", "tools-content");
  link.onclick = () => selectTool(key);
  return link;
}
const tabLinks = new Map(primaryTools.map(key => [key, toolTab(key)]));
tabs.append(...tabLinks.values());
function openToolTab(key) {
  if (!tabLinks.has(key)) {
    const link = toolTab(key);
    tabLinks.set(key, link);
    tabs.append(link);
  }
  if (selectedTool === key) void refresh();
  else selectTool(key);
}
moreTools.append(localize(option(""), "textContent", "更多工具"));
moreTools.options[0].disabled = true;
for (const [label, keys] of extraTools) {
  const options = document.createElement("optgroup");
  localize(options, "label", label);
  options.append(...keys.map(key => localize(option(key), "textContent", sections[key])));
  moreTools.append(options);
}
moreTools.onchange = () => selectTool(moreTools.value);

function syncNavigation() {
  for (const [key, tab] of tabLinks) tab.setAttribute("aria-pressed", String(key === selectedTool));
  moreTools.value = tabLinks.has(selectedTool) ? "" : selectedTool;
  revealSelectedTab();
}

function revealSelectedTab() {
  const tab = tabLinks.get(selectedTool);
  if (!dialog.open || !tab) return;
  const strip = tabs.getBoundingClientRect();
  const link = tab.getBoundingClientRect();
  if (link.left < strip.left) tabs.scrollLeft += link.left - strip.left;
  else if (link.right > strip.right) tabs.scrollLeft += link.right - strip.right;
}
new ResizeObserver(revealSelectedTab).observe(tabs);

function updateToolbar(actions = []) {
  toolbarActions.replaceChildren(...actions);
  toolbarActions.hidden = !actions.length;
  toolbar.hidden = searchWrap.hidden && !actions.length;
}

function selectTool(key) {
  if (selectedTool === key) return;
  selectedTool = key;
  search.value = "";
  error();
  syncNavigation();
  updateToolbar();
  content.replaceChildren();
  get("tools-body").scrollTop = 0;
  void refresh();
}

function error(message = "") {
  status.textContent = message;
  status.hidden = !message;
}

function row(...children) {
  const line = node("div", "", "tool-row");
  line.append(...children);
  return line;
}

function field(label, input) {
  const wrapper = node("label", label, "field-label");
  wrapper.append(input);
  return wrapper;
}

function button(text, operation) {
  const result = node("button", text);
  result.type = "button";
  result.onclick = async () => {
    result.disabled = true;
    try {
      error();
      const result = await operation();
      if (result?.close) dialog.close();
      if (dialog.open && !result?.keepOpen) await refresh();
    } catch (failure) {
      error(failure.message);
    } finally {
      result.disabled = false;
    }
  };
  return result;
}

function input(value, type = "number", min, max) {
  const entry = document.createElement("input");
  entry.type = type;
  entry.value = value;
  if (min !== undefined) entry.min = min;
  if (max !== undefined) entry.max = max;
  return entry;
}

function checked(value) {
  const entry = document.createElement("input");
  entry.type = "checkbox";
  entry.checked = value;
  return entry;
}

function renderMapCache() {
  const state = node("p", "", "detail");
  state.setAttribute("role", "status");
  const start = localize(node("button", ""), "textContent", "预缓存地图");
  const stop = localize(node("button", ""), "textContent", "停止预缓存");
  const clear = localize(node("button", ""), "textContent", "清除地图缓存");
  for (const control of [start, stop, clear]) {
    control.type = "button";
    control.disabled = true;
  }
  const panel = node("div", "", "tool-entry");
  panel.append(row(start, stop, clear), state);
  let timer;
  let sequence = 0;
  async function update(action) {
    clearTimeout(timer);
    const request = ++sequence;
    try {
      const result = await command(`map-cache-${action}`);
      if (request !== sequence || !panel.isConnected || !dialog.open) return;
      const { running, total, checked, skipped, cached, bytes } = result;
      const size = bytes ? `，${(bytes / 1024 / 1024).toFixed(1)} MiB` : "";
      const progress = total ? t("。已检查 {arg1} / {arg2} 张{arg3}", { arg1: checked, arg2: total, arg3: skipped ? t("，跳过 {arg1} 张", { arg1: skipped }) : "" }) : "";
      localize(state, "textContent", "当前会话已缓存 {arg1} 张地图{arg2}{arg3}。", { arg1: cached, arg2: size, arg3: progress });
      start.disabled = running;
      stop.disabled = !running;
      clear.disabled = !cached && !running;
      if (running) timer = setTimeout(() => {
        if (panel.isConnected && dialog.open) void update("status");
      }, 350);
    } catch (failure) {
      if (request === sequence && panel.isConnected) {
        state.textContent = failure.message;
        start.disabled = false;
      }
    }
  }
  start.onclick = () => { start.disabled = true; void update("start"); };
  stop.onclick = () => { stop.disabled = true; void update("stop"); };
  clear.onclick = () => { clear.disabled = true; void update("clear"); };
  queueMicrotask(() => { if (panel.isConnected) void update("status"); });
  return panel;
}

const command = (action, section, values = {}) => execute({ action, section, ...values });
const set = (section, input, values = {}) => command("set", section, {
  ...values, value: input.type === "checkbox" ? input.checked : input.type === "number" ? input.valueAsNumber : input.value
});

function overview(data, overviewOpen) {
  function panel(title, name) {
    const group = node("section", "", "tool-overview-panel");
    group.dataset.group = name;
    group.append(node("h3", title, "tool-overview-label"));
    return group;
  }
  const quickPanel = panel(t("常用"), "quick");
  const quick = row();
  const autosave = row();
  const movement = panel(t("游戏开关"), "switches");
  const scenesPanel = panel(t("场景"), "scenes");
  const recoveryPanel = panel(t("修复"), "recovery");
  const resourcePanel = panel(t("队伍数值锁定"), "resources");
  const battle = panel(t("战斗"), "battle");
  const raw = panel(t("存档与控制台"), "raw");
  const speedPanel = panel(t("速度"), "speed");
  const speedRows = node("div", "", "tool-overview-inline");
  speedPanel.append(speedRows);
  const display = panel(t("显示与输入"), "display");
  const audio = panel(t("音频与滤镜"), "audio");
  const state = panel(t("方案与锁定文件"), "presets");
  const extra = node("details", "", "tool-overview-extra");
  extra.id = "tools-overview-extra";
  extra.open = overviewOpen.extra;
  extra.append(localize(node("summary", ""), "textContent", "更多设置"), state);
  const currentEvent = localize(node("button", ""), "textContent", "查看当前事件");
  currentEvent.type = "button";
  currentEvent.disabled = !data.ready;
  currentEvent.onclick = () => selectTool("interpreter");
  const openBackups = localize(node("button", ""), "textContent", "打开存档备份库");
  openBackups.type = "button";
  openBackups.onclick = () => openToolTab("playBackups");
  quick.append(currentEvent);
  if (data.ready) {
    const gold = input(data.gold, "number", 0, data.maxGold);
    quick.prepend(localize(field("", gold), "textContent", "金钱"), localize(button("", () => set("gold", gold)), "textContent", "应用金钱"),
      button(data.goldLocked ? t("解锁") : t("锁定"), () =>
        command("lock", "gold", { enabled: !data.goldLocked, value: gold.valueAsNumber })));
  }
  const inputSettings = localize(node("button", ""), "textContent", "按键设定");
  inputSettings.type = "button";
  inputSettings.onclick = () => { void openControls().catch(failure => error(failure.message)); };
  const jump = (text, target) => {
    const control = node("button", text);
    control.type = "button";
    control.onclick = () => selectTool(target);
    return control;
  };
  const currentBackup = localize(button("", () => exportRawBackup(true)), "textContent", "立即备份当前游玩进度");
  currentBackup.disabled = !data.ready;
  quick.append(openBackups, currentBackup);
  quickPanel.append(quick, autosave);
  const columns = node("div", "", "tool-home-columns");
  const primary = node("div", "", "tool-home-column");
  const secondary = node("div", "", "tool-home-column");
  if (data.ready) primary.append(movement, scenesPanel, recoveryPanel);
  if (data.ready) secondary.append(resourcePanel, battle);
  primary.append(raw, audio);
  secondary.append(speedPanel, display);
  columns.append(primary, secondary);
  content.append(quickPanel, columns, extra);
  audio.append(row(jump(t("试听配乐"), "audio"), jump(t("画面滤镜"), "filters")));
  if (data.previewBgm) audio.append(row(node("span", data.previewBgm, "detail"), localize(button("", () => command("audio-stop")), "textContent", "停止试听")));
  const speed = document.createElement("select");
  [0.5, 1, 1.5, 2, 3, 4, 5].forEach(value => speed.append(option(value, `${value}×`)));
  speed.value = data.speed;
  speedRows.append(row(localize(field("", speed), "textContent", "游戏速度"), localize(button("", () => command("option", "speed", { value: Number(speed.value) })), "textContent", "应用")));
  const experience = input(data.experienceRate, "number", 0, 100);
  experience.step = "any";
  speedRows.append(row(localize(field("", experience), "textContent", "战斗经验倍率"), localize(button("", () =>
    command("option", "experienceRate", { value: experience.valueAsNumber })), "textContent", "应用经验倍率")));
  const boostKey = document.createElement("select");
  [["", t("关闭")], ["Control", "Ctrl"], ["Shift", "Shift"]].forEach(([key, name]) => boostKey.append(option(key, name)));
  boostKey.value = data.boostKey;
  const boostSpeed = document.createElement("select");
  [2, 3, 4, 5].forEach(value => boostSpeed.append(option(value, `${value}×`)));
  boostSpeed.value = data.boostSpeed;
  speedRows.append(row(localize(field("", boostKey), "textContent", "按住加速键"), localize(field("", boostSpeed), "textContent", "加速倍率"), localize(button("", () =>
    command("option", "boost", { key: boostKey.value, value: Number(boostSpeed.value) })), "textContent", "应用")));
  const warnLowFps = checked(data.warnLowFps);
  warnLowFps.onchange = () => command("option", "warnLowFps", { value: warnLowFps.checked });
  speedRows.append(row(localize(field("", warnLowFps), "textContent", "加速掉帧时提醒"), node("span",
    Number.isFinite(data.framesPerSecond) ? t("浏览器帧率 {arg1} FPS", { arg1: data.framesPerSecond }) : t("正在测量浏览器帧率"), "detail")));
  const animationMode = document.createElement("select");
  for (const [value, label] of [["normal", t("正常播放")], ["fast", t("加速时跳过")], ["always", t("始终跳过")]]) {
    animationMode.append(option(value, label));
  }
  animationMode.value = data.animationMode;
  display.append(row(localize(field("", animationMode), "textContent", "地图和战斗动画"), localize(button("", () =>
    command("option", "animationMode", { value: animationMode.value })), "textContent", "应用")));
  const font = input(data.fontScale, "number", 50, 175);
  const fontOffset = input(data.fontOffset, "number", -24, 24);
  const fontStatus = node("p", "", "detail");
  fontStatus.setAttribute("role", "status");
  const readFont = localize(node("button", ""), "textContent", "读取 MTool 字号偏移");
  readFont.type = "button";
  readFont.onclick = async () => {
    readFont.disabled = true;
    try {
      const { mtool } = await mtoolFont();
      if (!mtool) throw new Error(t("游戏目录中没有可读取的 MTool 字号偏移。"));
      fontOffset.value = mtool.offset;
      localize(fontStatus, "textContent", "已填入 MTool 的字号偏移。");
    } catch (failure) { fontStatus.textContent = failure.message; }
    finally { readFont.disabled = false; }
  };
  display.append(row(localize(field("", font), "textContent", "文字大小（%）"), localize(button("", () => command("option", "fontScale", { value: font.valueAsNumber })), "textContent", "应用")),
    row(localize(field("", fontOffset), "textContent", "字号偏移"),
      localize(button("", () => command("option", "fontOffset", { value: fontOffset.valueAsNumber })), "textContent", "应用字号偏移"), readFont, inputSettings),
    fontStatus);
  state.append(row(localize(button("", async () => playPreset(await command("play-preset-read"))), "textContent", "保存游玩方案"),
    localize(button("", async () => {
      const { preset } = await playPreset();
      if (!preset) throw new Error(t("当前游戏没有已保存的游玩方案"));
      await command("play-preset-apply", "", { preset });
    }), "textContent", "恢复游玩方案"), localize(button("", async () => {
      if (confirm(t("删除当前游戏保存的游玩方案？"))) await playPreset({ preset: null });
    }), "textContent", "删除游玩方案")));
  if (data.ready) {
    const rawFile = document.createElement("input");
    rawFile.type = "file";
    rawFile.accept = ".zip,.json,.txt,.bin,.rpgsave,.rmmzsave";
    const readRaw = (text, component, confirmation) => button(text, async () => {
      const file = rawFile.files[0];
      if (!file) throw new Error(t("请先选择存档或配置文件。"));
      if (confirm(confirmation)) await restoreRawBackup(file, component);
    });
    raw.append(row(localize(button("", () => exportRawBackup(false)), "textContent", "导出当前进度为 MTool ZIP"), localize(field("", rawFile), "textContent", "存档或配置文件")),
      row(readRaw(t("读取到当前游玩"), "contents", t("读取后会替换当前游玩进度。继续读取？")),
        readRaw(t("读取游戏配置"), "config", t("读取后会应用文件中的游戏配置。继续读取？")),
        readRaw(t("读取存档索引"), "global", t("读取后会更新当前存档的读档条目。继续读取？"))));
  }
  raw.append(row(localize(button("", backupProgress), "textContent", "立即备份已有存档"), localize(button("", async () => {
    await openSaveInspector();
    return { keepOpen: true };
  }), "textContent", "检查和修复存档索引"), jump(t("游戏控制台"), "console")));
  if (data.gallery?.supported) {
    display.append(row(button(data.gallery.enabled ? t("恢复回想锁定") : t("解锁本次回想浏览"),
      () => command("gallery", "", { value: !data.gallery.enabled })),
    node("span", data.gallery.enabled ? t("本次会话已解锁") : t("仅本次游玩生效"), "detail")));
  }
  if (!data.ready) {
    if (data.resourceRetry) {
      recoveryPanel.append(row(localize(button("", () => command("retry-resource")), "textContent", "重试资源加载")));
      quickPanel.after(recoveryPanel);
    }
    display.append(localize(node("p", "", "detail"), "textContent", "开始游戏或读档后可修改进度。"));
    return;
  }
  const gameSwitches = row();
  function liveToggle(value, caption, change) {
    const toggle = checked(value);
    toggle.onchange = async () => {
      toggle.disabled = true;
      try {
        error();
        await change(toggle.checked);
      } catch (failure) {
        toggle.checked = !toggle.checked;
        error(failure.message);
      } finally { toggle.disabled = false; }
    };
    return field(caption, toggle);
  }
  function optionToggle(key, label) {
    return liveToggle(data[key], label, value => command("option", key, { value }));
  }
  gameSwitches.append(optionToggle("through", t("穿墙")), optionToggle("encounters", t("随机遇敌")));
  for (const [key, label] of [["menu", t("菜单")], ["save", t("存档")], ["formation", t("整队")]]) {
    if (typeof data.gameFlags?.[key] === "boolean") {
      gameSwitches.append(liveToggle(data.gameFlags[key], label, value => command("game-system-flag", key, { value })));
    }
  }
  if (typeof data.followersVisible === "boolean") {
    gameSwitches.append(liveToggle(data.followersVisible, t("显示跟随者"), value => command("followers", "", { value })));
  }
  for (const [key, label] of [["dash", t("始终冲刺")], ["godMode", t("无敌")], ["unlockEquip", t("解锁装备")], ["unlockChoices", t("解锁选项")]]) {
    gameSwitches.append(optionToggle(key, label));
  }
  movement.append(gameSwitches);
  const moveSpeed = document.createElement("select");
  [t("游戏默认"), t("极慢"), t("很慢"), t("慢"), t("普通"), t("快"), t("很快")].forEach((name, value) => moveSpeed.append(option(value, name)));
  moveSpeed.value = data.moveSpeed;
  speedRows.append(row(localize(field("", moveSpeed), "textContent", "移动速度"), localize(button("", () =>
    command("option", "moveSpeed", { value: Number(moveSpeed.value) })), "textContent", "应用移动速度")));
  const mapClick = document.createElement("select");
  for (const [value, text] of [["game", t("游戏默认")], ["off", t("关闭点击移动")], ["teleport", t("点击传送")]]) {
    mapClick.append(option(value, text));
  }
  mapClick.value = data.mapClick;
  movement.append(row(localize(field("", mapClick), "textContent", "地图点击"), localize(button("", () =>
    command("option", "mapClick", { value: mapClick.value })), "textContent", "应用点击设置")));
  const choices = new Map();
  const resources = node("div", "", "tool-resource-rows");
  for (const [key, name] of [["hp", "HP"], ["mp", "MP"], ["tp", "TP"]]) {
    const current = data.resourceLocks?.[key];
    const enabled = checked(current !== undefined);
    const max = checked(current === "max" || current === undefined);
    const amount = input(Number.isInteger(current) ? current : 9999, "number", key === "hp" ? 1 : 0, 999999999);
    const update = () => { max.disabled = !enabled.checked; amount.disabled = !enabled.checked || max.checked; };
    enabled.onchange = max.onchange = update;
    update();
    choices.set(key, { enabled, max, amount });
    const line = row(node("span", name, "tool-resource-name"), localize(field("", enabled), "textContent", "锁定 {arg1}", { arg1: name }),
      localize(field("", amount), "textContent", "{arg1} 指定值", { arg1: name }), localize(field("", max), "textContent", "{arg1} 使用最大值", { arg1: name }));
    resources.append(line);
  }
  resources.append(row(localize(button("", async () => {
    const values = {};
    for (const [key, { enabled, max, amount }] of choices) {
      if (!enabled.checked) continue;
      if (!max.checked && (!amount.checkValidity() || !Number.isSafeInteger(amount.valueAsNumber))) {
        throw new Error(t("请填写有效的锁定值。"));
      }
      values[key] = max.checked ? "max" : amount.valueAsNumber;
    }
    await command("option", "resourceLocks", { value: values });
  }), "textContent", "应用队伍锁定")));
  resourcePanel.append(resources);
  const saveLocks = localize(button("", async () => lockPreset(await command("lock-preset-read"))), "textContent", "保存锁定方案");
  saveLocks.disabled = !data.lockCount;
  state.append(row(localize(node("span", "", "detail"), "textContent", "已锁定 {arg1} 项", { arg1: data.lockCount }), saveLocks,
    localize(button("", async () => {
      const { locks } = await lockPreset();
      if (!locks.length) throw new Error(t("当前游戏没有已保存的锁定方案"));
      await command("lock-preset-apply", "", { locks });
    }), "textContent", "恢复锁定方案")));
  const portableLocks = node("details", "", "setting-group");
  portableLocks.id = "runtime-mtool-lock-files";
  portableLocks.open = overviewOpen.locks;
  portableLocks.append(localize(node("summary", ""), "textContent", "MTool 锁定文件"), mtoolLockPair());
  state.append(portableLocks);
  battle.append(row(localize(button("", () => command("heal")), "textContent", "恢复队伍"), optionToggle("oneHit", t("一击击倒敌人"))));
  display.append(row(optionToggle("stopShake", t("停止画面震动"))));
  if (!data.battle) {
    const scenes = { status: t("状态"), equip: t("装备"), skill: t("技能"), item: t("物品"), menu: t("菜单"),
      load: t("读档"), save: t("存档"), options: t("游戏设置"), debug: t("调试") };
    scenesPanel.append(row(...Object.entries(scenes).map(([key, label]) => button(label, () => command("scene", key)))));
    const recovery = node("div", "", "tool-overview-recovery");
    recovery.id = "game-map-recovery";
    const repair = (text, action, confirmation) => button(text, () =>
      !confirmation || confirm(confirmation) ? command("recover-map", action) : undefined);
    recovery.append(row(
      repair(t("清除游戏图片"), "pictures", t("清除当前游戏图片？")),
      localize(button("", async () => {
        const { active } = await command("interpreter");
        const event = active.find(item => item.source === "map" && item.depth === 0);
        if (!event) throw new Error(t("当前没有正在执行的地图事件。"));
        if (!confirm(t("终止「{arg1}」？尚未执行的指令会被跳过。", { arg1: event.name }))) return { keepOpen: true };
        return command("stop-interpreter", "", { id: event.id, index: event.index, token: event.token });
      }), "textContent", "终止当前地图事件"),
      repair(t("结束强制移动"), "forced-route", t("结束当前地图的强制移动路线？")),
      repair(t("结束阻塞对话"), "close-message", t("结束当前对话、选项或输入？")),
      repair(t("关闭场景内所有窗口"), "close-layer", t("关闭当前游戏场景的全部窗口？")),
      repair(t("返回上一界面"), "pop"),
      repair(t("返回地图"), "return-map"),
      repair(t("返回标题"), "title", t("返回标题？当前未保存的进度会丢失。")),
      repair(t("恢复画面淡入"), "fade")));
    const resume = repair(t("从地图错误恢复"), "resume-error");
    resume.disabled = !data.mapFailure;
    const retry = localize(button("", () => command("retry-resource")), "textContent", "重试资源加载");
    retry.disabled = !data.resourceRetry;
    recovery.append(row(resume, retry, ...(data.mapFailure ? [node("span", data.mapFailure, "detail")] : [])));
    recoveryPanel.append(recovery);
  } else {
    scenesPanel.hidden = true;
    const closeWindows = localize(button("", () => {
      if (confirm(t("关闭当前战斗场景的全部窗口？"))) return command("recover-map", "close-layer");
    }), "textContent", "关闭场景内所有窗口");
    const retry = localize(button("", () => command("retry-resource")), "textContent", "重试资源加载");
    retry.disabled = !data.resourceRetry;
    recoveryPanel.append(row(closeWindows, retry));
  }
  if (data.resourceFallback) {
    recoveryPanel.append(row(
      liveToggle(data.resourceFallback.image, t("缺图时用透明占位"), value => command("resource-fallback", "missingImageFallback", { value })),
      liveToggle(data.resourceFallback.audio, t("缺音频时用静音占位"), value => command("resource-fallback", "missingAudioFallback", { value })),
      localize(node("span", "", "detail"), "textContent", "本次游玩")));
  }
  const battleAction = (text, operation) => {
    const control = button(text, operation);
    control.disabled = !data.battleInput;
    return control;
  };
  battle.append(row(battleAction(t("战斗胜利"), async () => {
    if (confirm(t("结束当前战斗并领取奖励？"))) await command("battle", "", { value: "win" });
  }), battleAction(t("战斗失败"), async () => {
    if (confirm(t("将当前战斗设为失败？部分游戏会返回标题画面。"))) await command("battle", "", { value: "lose" });
  }), battleAction(t("退出战斗"), () => command("battle", "", { value: "abort" })),
    battleAction(t("敌人 HP 设为 1"), () => command("battle", "", { value: "enemies-one" })),
    battleAction(t("恢复敌人 HP"), () => command("battle", "", { value: "enemies-full" })),
    battleAction(t("出战队伍 HP 设为 1"), () => command("battle", "", { value: "party-one" })),
    battleAction(t("出战队伍 HP 清零"), async () => {
      if (confirm(t("将出战队伍的 HP 清零？游戏可能会判定战斗失败。"))) {
        await command("battle", "", { value: "party-zero" });
      }
    })));
  if (data.maxSlots > 0) {
    const slot = input(1, "number", 1, data.maxSlots);
    raw.append(row(localize(field("", slot), "textContent", "存档槽位"), localize(button("", async () => {
      if (confirm(t("保存进度到存档 {arg1}？已有存档会被覆盖。", { arg1: slot.value }))) {
        await command("save", "", { value: slot.valueAsNumber });
      }
    }), "textContent", "保存当前进度")));
    const autoSlot = input(data.autoSaveSlot, "number", 1, data.maxSlots);
    const interval = input(data.autoSaveInterval || 180, "number", 30, 3600);
    const enabled = checked(data.autoSaveSeconds > 0);
    const target = document.createElement("select");
    target.append(localize(option("slot", ""), "textContent", "写入存档槽"), localize(option("backup", ""), "textContent", "存入备份库"));
    target.value = data.autoSaveMode;
    const updateTarget = () => { autoSlot.disabled = target.value === "backup"; };
    target.onchange = updateTarget;
    updateTarget();
    const linked = checked(linkedBackupEnabled);
    linked.onchange = async () => {
      linked.disabled = true;
      try {
        linkedBackupEnabled = await changeLinkedBackup(linked.checked);
        linked.checked = linkedBackupEnabled;
      } catch (failure) {
        linked.checked = linkedBackupEnabled;
        error(failure.message);
      } finally {
        linked.disabled = false;
      }
    };
    const sourceStatus = node("p", "", "detail");
    sourceStatus.setAttribute("role", "status");
    const applyAutoSave = async (persist, active = enabled.checked) => {
      const seconds = active ? interval.valueAsNumber : 0;
      const slot = autoSlot.valueAsNumber;
      const toBackup = target.value === "backup";
      if (!Number.isInteger(seconds) || (seconds !== 0 && (seconds < 30 || seconds > 3600)) ||
        (!toBackup && (!Number.isInteger(slot) || slot < 1 || slot > data.maxSlots))) throw new Error(t("请选择有效的间隔及槽位。"));
      if (seconds && !toBackup && !confirm(t("自动保存会更新存档 {arg1}。启用？", { arg1: slot }))) return false;
      const policy = toBackup ? { seconds, mode: "backup" } : { seconds, slot };
      if (persist) await timedAutoSave({ policy });
      await command("autosave", "", { value: seconds, slot, mode: target.value });
      return true;
    };
    enabled.onchange = async () => {
      enabled.disabled = true;
      const active = enabled.checked;
      try {
        error();
        if (!await applyAutoSave(false, active)) enabled.checked = !active;
      } catch (failure) {
        enabled.checked = !active;
        error(failure.message);
      } finally { enabled.disabled = false; }
    };
    const readMTool = localize(node("button", ""), "textContent", "读取 MTool 存档间隔");
    readMTool.type = "button";
    readMTool.onclick = async () => {
      readMTool.disabled = true;
      try {
        const { mtool } = await timedAutoSave();
        if (!mtool) throw new Error(t("游戏目录中没有可读取的 MTool 存档间隔。"));
        interval.value = mtool.seconds;
        target.value = "backup";
        updateTarget();
        localize(sourceStatus, "textContent", "已填入 MTool 的间隔，目标为备份库。");
      } catch (failure) { sourceStatus.textContent = failure.message; }
      finally { readMTool.disabled = false; }
    };
    autosave.append(localize(field("", enabled), "textContent", "启用自动保存"), localize(field("", interval), "textContent", "自动保存间隔（秒）"),
      localize(button("", () => applyAutoSave(false)), "textContent", "本次应用"), localize(field("", linked), "textContent", "联动保存"));
    const advanced = node("details", "", "tool-overview-extra");
    advanced.id = "tools-autosave-options";
    advanced.open = overviewOpen.autosave;
    advanced.append(localize(node("summary", ""), "textContent", "自动保存设置"), row(localize(field("", target), "textContent", "定时目标"), localize(field("", autoSlot), "textContent", "指定槽位"),
      localize(button("", () => applyAutoSave(true)), "textContent", "记住定时存档"), readMTool), sourceStatus);
    quickPanel.append(advanced);
    if (data.autoSaveStatus) quickPanel.append(node("p", data.autoSaveStatus, "detail"));
  }
}

function describeRouteChange({ key, before, after }) {
  const captions = { switch: t("开关"), var: t("变量"), self: t("独立开关"), item: t("道具"), actor: t("队伍角色"),
    weapon: t("武器"), armor: t("防具"), "equipped-weapon": t("已装备武器"), "equipped-armor": t("已装备防具"), actorName: t("角色名称"),
    "learned-skill": t("已学技能") };
  const describe = value => typeof value === "boolean" ? (value ? t("开") : t("关")) : String(value).slice(0, 80);
  const [kind, ...ids] = key.split(":");
  const caption = kind === "gold" ? t("金钱") : `${captions[kind] || kind} #${ids.join("/")}`;
  return `${caption} · ${describe(before)} → ${describe(after)}`;
}

const routeVehicleNames = { boat: t("小船"), ship: t("大船"), airship: t("飞空艇") };

function appendRouteInstructions(container, { entrance, changes, additionalChanges, requirements, vehicleChanges = [] }) {
  if (entrance.checked) {
    const directions = [t("下"), t("左"), t("右"), t("上")];
    const formatDirections = leg => leg.segments.map(segment => t("向{arg1} {arg2} 格", { arg1: directions[segment.direction], arg2: segment.count }))
      .join("、") + (leg.truncated ? "……" : "");
    const face = entrance.face === null ? "" : t("，面向{arg1}", { arg1: directions[entrance.face] });
    const counter = entrance.counter ? t(" · 隔柜台交互") : "";
    const at = t("站位 ({arg1}){arg2}", { arg1: entrance.stand.join(", "), arg2: face });
    if (entrance.transport) {
      const vehicles = entrance.transport.vehicles.map(item => routeVehicleNames[item.kind]);
      container.append(localize(node("p", "", "detail"), "textContent", "{arg1} · 乘坐{arg2}{arg3}", { arg1: at, arg2: vehicles.join(" → "), arg3: counter }));
      for (const leg of entrance.transport.legs) {
        const vehicle = routeVehicleNames[leg.kind];
        const direction = leg.face === null ? "" : t("，面向{arg1}", { arg1: directions[leg.face] });
        const coordinates = leg.at ? t("在 ({arg1}){arg2}", { arg1: leg.at.join(", "), arg2: direction }) : "";
        const instructions = {
          board: () => t("{arg1}乘坐{arg2}", { arg1: coordinates, arg2: vehicle }),
          leave: () => t("{arg1}离开{arg2}，到 ({arg3})", { arg1: coordinates, arg2: vehicle, arg3: leg.to.join(", ") }),
          walk: () => t("步行 · {arg1}", { arg1: formatDirections(leg) }),
          ride: () => t("乘{arg1} · {arg2}", { arg1: vehicle, arg2: formatDirections(leg) })
        };
        container.append(node("p", instructions[leg.action](), "detail"));
      }
    } else {
      container.append(localize(node("p", "", "detail"), "textContent", "{arg1} · 步行 {arg2} 格{arg3}", { arg1: at, arg2: entrance.distance, arg3: counter }));
      if (entrance.segments.length) container.append(node("p", formatDirections(entrance), "detail"));
    }
  }
  for (const requirement of requirements || []) container.append(localize(node("p", "", "detail"), "textContent", "入口条件 {arg1}", { arg1: describeRouteChange(requirement) }));
  if (!changes.length && !vehicleChanges.length) return;
  const details = node("details", "", "translation-log");
  details.append(localize(node("summary", ""), "textContent", "预计状态变化"));
  for (const change of changes) details.append(node("p", describeRouteChange(change), "detail"));
  const describeLocation = location => location?.id
    ? `${location.name || t("地图 #{arg1}", { arg1: location.id })} (${location.x}, ${location.y})` : t("未配置地图");
  for (const { kind, before, after } of vehicleChanges) {
    details.append(localize(node("p", "", "detail"), "textContent", "{arg1}位置 · {arg2} → {arg3}", { arg1: routeVehicleNames[kind], arg2: describeLocation(before), arg3: describeLocation(after) }));
  }
  if (additionalChanges) details.append(localize(node("p", "", "detail"), "textContent", "另有 {arg1} 项变化。", { arg1: additionalChanges }));
  container.append(details);
}

function branchTargetText(target) {
  return t("第 {arg1} 条 · {arg2}", { arg1: target.index + 1, arg2: target.summary || t(eventCommandNames[target.code] || "事件指令") });
}

function branchRouteText(arm) {
  if (arm.start) return t("进入{arg1}", { arg1: branchTargetText(arm.start) });
  if (arm.code === 112) return t("空循环体，返回循环开头");
  if (arm.after) return t("无分支指令，继续{arg1}", { arg1: branchTargetText(arm.after) });
  if (arm.resumesParent) return t("无分支指令，回到上一层分支流程");
  return Object.hasOwn(arm, "start") ? t("无分支指令，继续到事件末尾") : "";
}

function appendBranchRoute(parent, arm) {
  const route = branchRouteText(arm);
  if (route) parent.append(node("span", route, "event-branch-route"));
  if (arm.destinations?.length) {
    parent.append(localize(node("span", "", "event-branch-route"), "textContent", "分支内还有 {arg1}", { arg1: arm.destinations.map(branchTargetText).join("、") }));
  }
}

function appendCommandList(container, commands, render, collapsed, activeIndex) {
  const groups = new Map();
  const visible = new Set(commands.map(entry => entry.index));
  const visibleArms = new Set(commands.flatMap(entry => (entry.scopes ?? []).filter(scope => !scope.block).map(scope => scope.id)));
  const activeScopes = new Set(commands.find(entry => entry.index === activeIndex)?.scopes?.map(scope => scope.id));
  for (const entry of commands) {
    let parent = container;
    for (const scope of entry.scopes ?? []) {
      if (!groups.has(scope.id)) {
        if (scope.block) {
          const block = node("section", "", "event-branch-block");
          if (!visible.has(scope.index)) {
            block.append(localize(node("p", "", "detail"), "textContent", "第 {arg1} 条 {arg2}（续）", { arg1: scope.index + 1, arg2: t(eventCommandNames[scope.code] || "事件指令") }));
          }
          const branches = node("div", "", "event-branch-arms");
          block.append(branches);
          parent.append(block);
          groups.set(scope.id, branches);
        } else {
          const group = node("details", "", "event-branch");
          group.open = !collapsed.has(scope.id) || activeScopes.has(scope.id);
          const summary = node("summary");
          summary.append(node("span", scope.caption, "event-branch-caption"));
          appendBranchRoute(summary, scope);
          const body = node("div", "", "event-branch-body");
          group.append(summary, body);
          group.ontoggle = () => {
            if (group.open) collapsed.delete(scope.id);
            else collapsed.add(scope.id);
          };
          parent.append(group);
          groups.set(scope.id, body);
        }
      }
      parent = groups.get(scope.id);
    }
    const card = render(entry);
    const preview = entry.branch?.arms.filter(arm => !visibleArms.has(arm.id)) ?? [];
    if (preview.length) {
      const guide = node("ul", "", "event-branch-guide");
      for (const arm of preview) {
        const line = node("li");
        line.append(node("span", arm.caption, "event-branch-caption"));
        appendBranchRoute(line, arm);
        guide.append(line);
      }
      card.append(guide);
    }
    parent.append(card);
  }
}

function eventPagePreview(mapId, eventId, pageCount, initialPage = 1, execution = null, expanded = false) {
  const details = node("details", "", "setting-group");
  const page = document.createElement("select");
  localize(page, "aria-label", "事件页");
  for (let index = 1; index <= pageCount; index++) page.append(localize(option(index, ""), "textContent", "第 {arg1} 页", { arg1: index }));
  page.value = String(initialPage);
  page.hidden = pageCount === 1;
  const body = node("div", "", "tool-list");
  const common = execution === "common";
  let sequence = 0;
  const collapsedByPage = new Map();
  async function load(offset = 0) {
    const id = ++sequence;
    const pageNumber = Number(page.value);
    const { commands, length, previous, next } = await command(common ? "common-event-commands" : "event-page-commands", "",
      { id: eventId, mapId, page: pageNumber, offset });
    if (id !== sequence || !details.open || !details.isConnected) return;
    body.replaceChildren(localize(node("p", "", "detail"), "textContent", "共 {arg1} 条指令", { arg1: length }));
    if (!collapsedByPage.has(pageNumber)) collapsedByPage.set(pageNumber, new Set());
    appendCommandList(body, commands, entry => {
      const card = node("div", "", "event-command");
      card.append(node("b", `${entry.index + 1}. ${t(eventCommandNames[entry.code] || "事件指令")}（${entry.code}）`));
      if (entry.summary) card.append(node("p", entry.summary, "detail"));
      if (entry.movement?.length) {
        const list = node("ol");
        for (const move of entry.movement) list.append(node("li", move));
        const movement = node("details", "", "event-movement");
        movement.append(localize(node("summary", ""), "textContent", "移动路线"), list);
        if (entry.more) card.append(localize(node("p", "", "detail"), "textContent", "还有 {arg1} 条动作。", { arg1: entry.more }));
        card.append(movement);
      }
      if (entry.parameters && entry.parameters !== "[]") card.append(node("pre", entry.parameters));
      if (entry.translated) card.append(node("pre", entry.translated, "tool-command-translation"));
      if (execution) card.append(button(expanded ? "GoTo" : t("从此指令运行"), () => {
        const detail = execution === "remote" ? t("事件会在当前地图执行。") : t("此操作可能改变当前进度。");
        if (confirm(t("从第 {arg1} 条指令运行事件？{arg2}", { arg1: entry.index + 1, arg2: detail }))) {
          return command(common ? "common-event-start" : "event-page-start", "",
            { id: eventId, mapId, page: pageNumber, index: entry.index });
        }
        return { keepOpen: true };
      }));
      return card;
    }, collapsedByPage.get(pageNumber));
    const navigation = row();
    for (const [label, target] of [[t("上一批指令"), previous], [t("下一批指令"), next]]) {
      if (target === null) continue;
      const navigate = node("button", label);
      navigate.onclick = () => load(target).catch(failure => error(failure.message));
      navigation.append(navigate);
    }
    body.append(navigation);
  }
  details.ontoggle = () => { if (details.open) load().catch(failure => error(failure.message)); };
  page.onchange = () => {
    body.replaceChildren();
    load().catch(failure => error(failure.message));
  };
  details.append(node("summary", common ? t("查看公共事件指令") : t("查看事件页指令")), page, body);
  details.open = expanded;
  return details;
}

function openEventPage(mapId, event, page, execution, live = false) {
  selectedEventPage = { mapId, event, page, execution, live, source: selectedTool };
  openToolTab("eventCommands");
  const tab = tabLinks.get("eventCommands");
  tab.textContent = bilingualText(event, t("事件解释器 · "));
  tab.title = tab.textContent;
  revealSelectedTab();
}

function liveEventCommands(item, version) {
  const container = node("div", "", "event-command-list");
  const collapsed = new Set();
  let request = 0;

  async function load(offset) {
    const latest = ++request;
    try {
      const result = await command("interpreter-commands", "", { token: item.token, offset });
      if (latest !== request || version !== generation || !container.isConnected) return;
      const links = row();
      for (const [label, target] of [[t("上一页"), result.previous], [t("当前指令"), undefined], [t("下一页"), result.next]]) {
        const page = node("button", label);
        page.type = "button";
        page.disabled = target === null;
        page.onclick = () => { void load(target); };
        links.append(page);
      }
      container.replaceChildren(links);
      appendCommandList(container, result.commands, entry => {
        const card = node("div", "", "event-command");
        if (entry.index === result.index) card.setAttribute("aria-current", "step");
        card.append(node("b", `${entry.index + 1}. ${t(eventCommandNames[entry.code] || "事件指令")}（${entry.code}）`));
        if (entry.summary) card.append(node("p", entry.summary, "detail"));
        if (entry.movement?.length) {
          const movement = node("details", "", "event-movement");
          const steps = node("ol");
          for (const action of entry.movement) steps.append(node("li", action));
          movement.append(localize(node("summary", ""), "textContent", "移动路线"), steps);
          if (entry.more) movement.append(localize(node("p", "", "detail"), "textContent", "还有 {arg1} 条动作。", { arg1: entry.more }));
          card.append(movement);
        }
        if (entry.parameters && entry.parameters !== "[]") {
          const parameters = node("pre", entry.parameters);
          if (entry.summary) {
            const raw = node("details");
            raw.append(localize(node("summary", ""), "textContent", "原始参数"), parameters);
            card.append(raw);
          } else card.append(parameters);
        }
        if (entry.translated) card.append(node("pre", entry.translated, "tool-command-translation"));
        card.append(localize(button("", () => {
          if (confirm(t("将当前事件跳转到第 {arg1} 条指令？", { arg1: entry.index + 1 }))) {
            return command("interpreter-jump", "", { token: item.token, expectedIndex: result.index, index: entry.index });
          }
          return { keepOpen: true };
        }), "textContent", "跳转执行此指令"));
        return card;
      }, collapsed, result.index);
    } catch (failure) {
      if (latest === request && version === generation && container.isConnected) {
        container.replaceChildren(node("p", failure.message, "detail"));
      }
    }
  }
  queueMicrotask(() => { if (container.isConnected) void load(); });
  return container;
}

function eventConditionText(condition) {
  const state = condition.satisfied === null ? t("状态未知") : condition.satisfied ? t("满足") : t("未满足");
  const value = condition.currentValue === undefined ? "" : t(" · 当前 {arg1}", { arg1: condition.currentValue });
  return `${condition.label}${value} · ${state}`;
}

function eventPageStatus(page) {
  if (page.current) return t("正在使用");
  if (page.predicted) return t("按当前数据将生效");
  if (page.satisfied === null) return t("状态未知");
  return page.satisfied ? t("满足条件") : t("未满足条件");
}

function appendMapEvent(rows, event, mapId, locate, execution, interpret = false) {
  const state = event.erased ? t("已擦除") : event.page > 0 ? t("第 {arg1} 页", { arg1: event.page }) : event.page === 0 ? t("无生效事件页") : "";
  const line = row(bilingualName("b", event, `#${event.id} `),
    node("span", [`(${event.x}, ${event.y})`, state].filter(Boolean).join(" · "), "detail"));
  if (locate) line.append(localize(button("", locate), "textContent", "填入坐标"));
  if (event.note) line.append(node("p", event.note, "detail"));
  rows.append(line);
  if (event.pages && interpret) {
    for (let page = 1; page <= event.pages; page++) {
      const open = localize(node("button", ""), "textContent", "事件解释器");
      open.type = "button";
      open.onclick = () => openEventPage(mapId, event, page, event.erased ? null : execution);
      const info = event.pageConditions?.[page - 1];
      const caption = [t("第 {arg1} 页", { arg1: page }), info?.trigger, info ? eventPageStatus(info) : null,
        t("{arg1} 条指令", { arg1: event.pageLengths?.[page - 1] ?? 0 })].filter(Boolean).join(" · ");
      rows.append(row(node("span", caption, "detail"), open));
      if (info) {
        if (!info.conditions.length) rows.append(localize(node("p", "", "detail"), "textContent", "无附加条件。"));
        else {
          const conditions = node("ul", "", "tool-event-conditions");
          for (const condition of info.conditions) conditions.append(node("li", eventConditionText(condition)));
          rows.append(conditions);
        }
      }
    }
  } else if (event.pages) rows.append(eventPagePreview(mapId, event.id, event.pages,
    Math.max(1, event.page || 1), event.erased ? null : execution));
}

function drawRow(kind, data, info, inMapDetail = false, mapQuery = null) {
  const name = bilingualName("b", data, `#${data.id} `);
  if (data.description) name.title = data.description;
  if (kind === "maps" || kind === "mapEx") {
    const result = node("div", "", "tool-entry");
    const preview = node("div", "", "map-preview");
    const route = node("div", "", "tool-list");
    route.hidden = true;
    const plan = localize(node("button", ""), "textContent", "查询路线");
    plan.type = "button";
    plan.onclick = async () => {
      plan.disabled = true;
      route.hidden = false;
      route.replaceChildren(localize(node("p", "", "detail"), "textContent", "正在查询传送路线。"));
      try {
        const { steps, alternatives, limited, walkToken, canFollow } = await command("map-route", "", { id: data.id });
        route.replaceChildren();
        const result = steps ?? alternatives;
        if (!result?.length) route.append(node("p", steps ? t("已在目标地图。") : t("当前条件下没有找到路线。"), "detail"));
        if (!steps && alternatives) route.append(localize(node("p", "", "detail"), "textContent", "满足所列条件后，可尝试以下路线。"));
        for (const step of result || []) {
          const trigger = [t("确定键"), t("玩家接触"), t("事件接触")][step.trigger];
          const choices = step.choices.length ? t(" · 选择「{arg1}」", { arg1: step.choices.join(" → ") }) : "";
          const position = `${step.fromName} (${step.x}, ${step.y})`;
          route.append(row(node("b", `${position} · ${step.eventName || t("事件 #{arg1}", { arg1: step.eventId })}`),
            localize(node("span", "", "detail"), "textContent", "第 {arg1} 页 · {arg2}{arg3} → {arg4} ({arg5})", { arg1: step.page, arg2: trigger, arg3: choices, arg4: step.toName, arg5: step.arrival.join(", ") })));
          if (step.landing) route.append(localize(node("p", "", "detail"), "textContent", "传送坐标 ({arg1})，事件走位后到 ({arg2})", { arg1: step.landing.join(", "), arg2: step.arrival.join(", ") }));
          appendRouteInstructions(route, step);
        }
        if (walkToken) {
          const label = steps[0].entrance.transport ? t("乘载具到首个入口") : t("步行到首个入口");
          route.append(button(label, () => command("map-route-walk", "", { token: walkToken })));
        }
        if (walkToken && canFollow && steps.length > 1) {
          route.append(localize(button("", () => command("map-route-walk", "", { token: walkToken, follow: true })), "textContent", "跟随整条路线"));
        }
        if (limited) route.append(localize(node("p", "", "detail"), "textContent", "部分地图或指令无法校验。"));
      } catch (failure) {
        route.replaceChildren(node("p", failure.message, "detail"));
      } finally { plan.disabled = false; }
    };
    const x = input(data.id === info.map ? info.x : 0, "number", 0);
    const y = input(data.id === info.map ? info.y : 0, "number", 0);
    if (kind === "maps") {
      const split = splitTool(t("地图事件详情"));
      const query = mapQuery ?? input("", "text");
      query.maxLength = 100;
      const rows = node("div", "", "tool-list");
      let request = 0;
      function select(event) {
        selectedMapEvent = { map: data.id, id: event.id };
        for (const pick of rows.querySelectorAll(".tool-pick")) pick.setAttribute("aria-pressed", String(Number(pick.dataset.id) === event.id));
        split.detail.replaceChildren();
        appendMapEvent(split.detail, event, data.id, () => {
          x.value = event.x;
          y.value = event.y;
          return { keepOpen: true };
        }, data.id === info.map ? "local" : "remote", true);
        if (!event.erased) {
          split.detail.append(row(localize(button("", () =>
            command("transfer", "", { id: data.id, x: event.x, y: event.y })), "textContent", "传送至事件")));
          if (data.id === info.map) split.detail.append(drawRow("events", event, info, true));
        }
      }
      async function load() {
        const sequence = ++request;
        const { events: matches, total } = await command("map-event-list", "", { id: data.id, query: query.value, all: true });
        if (sequence !== request || !split.workspace.isConnected) return;
        rows.replaceChildren();
        let selected;
        for (const event of matches) {
          const pick = bilingualName("button", event, `#${event.id} `, "tool-pick tool-entry-name");
          pick.type = "button";
          pick.dataset.id = event.id;
          pick.setAttribute("aria-pressed", "false");
          pick.onclick = () => select(event);
          rows.append(pick);
          if (selectedMapEvent?.map === data.id && selectedMapEvent?.id === event.id) selected = event;
        }
        if (!total) rows.append(localize(node("p", "", "detail"), "textContent", "没有匹配的地图事件。"));
        if (selected) select(selected);
        else split.detail.replaceChildren(localize(node("p", "", "detail"), "textContent", "从左侧选择事件。"));
      }
      query.oninput = () => load().catch(failure => error(failure.message));
      if (!mapQuery) split.list.append(localize(field("", query), "textContent", "搜索此地图事件"));
      split.list.append(rows);
      preview.append(split.workspace);
      queueMicrotask(() => { if (result.isConnected) void load().catch(failure => error(failure.message)); });
    }
    async function openPreview() {
      try {
        const map = await command("map-preview", "", { id: data.id });
        if (!preview.isConnected) return;
        renderMap(preview, map, x, y, data.id);
      } catch (failure) {
        if (preview.isConnected) error(failure.message);
      }
    }
    const show = node("button", kind === "maps" ? t("打开事件迷你地图") : t("地图事件列表"));
    show.type = "button";
    show.onclick = () => kind === "maps" ? openToolTab("mapEx") : selectTool("maps");
    const mapHeader = row(name, field("X", x), field("Y", y), show, plan,
      button(info.through ? t("关闭穿墙") : t("开启穿墙"), () => command("option", "through", { value: !info.through })),
      localize(button("", () =>
        command("transfer", "", { id: data.id, x: x.valueAsNumber, y: y.valueAsNumber })), "textContent", "传送"));
    if (kind === "maps" && data.id === info.map && !info.battle) {
      for (const [type, label] of [["switch", t("切换地图条件开关")], ["self", t("切换地图独立开关")]]) {
        mapHeader.append(button(label, () => {
          if (confirm(t("切换「{arg1}」事件引用的全部{arg2}？", { arg1: data.name, arg2: type === "self" ? t("独立开关") : t("条件开关") }))) {
            return command("map-toggle-event-switches", "", { mapId: data.id, kind: type });
          }
          return { keepOpen: true };
        }));
      }
    }
    mapHeader.classList.add("map-entry-header");
    result.append(mapHeader, preview, route);
    if (kind === "mapEx") queueMicrotask(() => { if (result.isConnected) void openPreview(); });
    return result;
  }
  if (kind === "events") {
    const entry = node("div", "", "tool-entry");
    const details = node("div", "", "tool-entry");
    details.hidden = true;
    const inspect = localize(node("button", ""), "textContent", "查看条件");
    inspect.onclick = async () => {
      if (!details.hidden) {
        details.hidden = true;
        return;
      }
      inspect.disabled = true;
      try {
        error();
        const { pages } = await command("event-conditions", "", { id: data.id, mapId: info.map });
        details.replaceChildren();
        const toggle = (kind, key) => command("event-toggle-conditions", "", { id: data.id, mapId: info.map, kind, key });
        for (const page of pages) {
          const caption = [t("第 {arg1} 页", { arg1: page.page }), page.trigger, eventPageStatus(page)].filter(Boolean).join(" · ");
          details.append(node("b", caption));
          for (const condition of page.conditions) {
            const description = node("span", eventConditionText(condition), "detail");
            if (condition.toggle) details.append(row(description, localize(button("", () =>
              toggle(condition.toggle.kind, condition.toggle.key)), "textContent", "切换 {arg1}", { arg1: condition.label })));
            else details.append(description);
          }
          if (!inMapDetail) details.append(eventPagePreview(info.map, data.id, pages.length, page.page, "local"));
          if (page.satisfied === false && page.conditions.some(condition => condition.satisfied === false)) {
            details.append(row(localize(button("", async () => {
              if (!confirm(t("调整「{arg1}」第 {arg2} 页的未满足条件？", { arg1: data.name, arg2: page.page }))) return;
              const result = await command("event-satisfy-page", "", { id: data.id, mapId: info.map, page: page.page });
              if (!result.satisfied) throw new Error(t("事件页仍有未满足的条件"));
            }), "textContent", "满足第 {arg1} 页条件", { arg1: page.page })));
          }
        }
        const setAll = value => async () => {
          if (confirm(t("将此事件的独立开关 A–D {arg1}？", { arg1: value ? t("全部开启") : t("全部关闭") }))) {
            await command("event-self-switches", "", { id: data.id, mapId: info.map, value });
          }
        };
        const toggleActions = row();
        if (pages.some(page => page.conditions.some(condition => condition.toggle?.kind === "switch"))) {
          toggleActions.append(localize(button("", () => toggle("switch")), "textContent", "切换引用的条件开关"));
        }
        if (pages.some(page => page.conditions.some(condition => condition.toggle?.kind === "self"))) {
          toggleActions.append(localize(button("", () => toggle("self")), "textContent", "切换引用的独立开关"));
        }
        if (toggleActions.childElementCount) details.append(toggleActions);
        details.append(row(localize(button("", setAll(true)), "textContent", "开启 A–D"), localize(button("", setAll(false)), "textContent", "关闭 A–D")));
        details.hidden = false;
      } catch (failure) { error(failure.message); }
      finally { inspect.disabled = false; }
    };
    if (inMapDetail) entry.append(row(inspect));
    else {
      entry.append(row(name, node("span", `(${data.x}, ${data.y})`), inspect,
        localize(button("", () => command("event-transfer", "", { id: data.id, mapId: info.map })), "textContent", "传送")));
      if (data.note) entry.append(node("p", data.note, "detail"));
    }
    entry.append(details);
    return entry;
  }
  if (kind === "commonEvents") {
    const open = localize(node("button", ""), "textContent", "事件解释器");
    open.type = "button";
    open.onclick = () => openEventPage(info.map, { ...data, pages: 1 }, 1, "common");
    const entry = row(open, name, localize(node("span", "", "detail"), "textContent", "{arg1} 条指令", { arg1: data.length }), localize(button("", async () => {
      if (confirm(t("运行 {arg1}？公共事件可能改变游戏进度。", { arg1: data.name }))) await command("common-event", "", { id: data.id });
    }), "textContent", "运行"));
    entry.classList.add("tool-common-row");
    return entry;
  }
  if (kind === "formation") {
    if (!data.value) return row(name, localize(button("", () => command("set", kind, { id: data.id, value: true })), "textContent", "加入"));
    const position = input(data.position, "number", 1);
    return row(name, localize(field("", position), "textContent", "顺序"), localize(button("", () => set(kind, position, { id: data.id })), "textContent", "应用"),
      localize(button("", () => command("set", kind, { id: data.id, value: false })), "textContent", "离队"));
  }
  if (kind === "classes") {
    return row(name, data.active ? localize(node("span", "", "detail"), "textContent", "当前职业") :
      localize(button("", () => command("set", kind, { id: data.id, actor: actorId, keepExp: keepClassExp })), "textContent", "切换"));
  }
  if (kind === "parameters") {
    const value = input(data.value, "number", data.min, data.max);
    const values = row(name, localize(field("", value), "textContent", "当前值"),
      localize(button("", () => set(kind, value, { id: data.id, actor: actorId })), "textContent", "设置当前值"));
    if (data.bonus !== null) {
      const bonus = input(data.bonus, "number", -1000000, 1000000);
      values.append(localize(field("", bonus), "textContent", "加算值"), localize(button("",
        () => set(kind, bonus, { id: data.id, actor: actorId, field: "bonus" })), "textContent", "设置加算值"));
    }
    return values;
  }
  if (kind === "states") {
    const change = button(data.value ? t("移除状态") : t("添加状态"),
      () => command("set", kind, { id: data.id, actor: actorId, value: !data.value }));
    const battleOnly = data.battleOnly && !info.battle;
    if (battleOnly && !data.value) change.disabled = true;
    return row(name, node("span", data.value ? t("已添加") : t("未添加"), "detail"),
      ...(data.battleOnly ? [localize(node("span", "", "detail"), "textContent", "仅限战斗")] : []), change);
  }
  if (kind === "skills") {
    const learned = checked(data.value);
    return row(name, localize(field("", learned), "textContent", "当前值"), localize(button("", () => set(kind, learned, { id: data.id, actor: actorId })), "textContent", "应用"));
  }
  return row(name);
}

function renderValueTable(kind, entries, title = t(sections[kind])) {
  const executeRow = execute;
  const writes = pendingValueWrites;
  const rowCommand = (action, values) => executeRow({ action, section: kind, ...values });
  const table = node("table", "", "tool-value-table");
  table.setAttribute("aria-label", title);
  const head = table.createTHead().insertRow();
  const inventory = inventorySections.includes(kind);
  const split = inventory ? splitTool(t("所选物品详情")) : null;
  const choices = new Map();
  let activeChoice;
  const binary = kind === "switches" || kind === "selfSwitches";
  for (const label of [t("锁定"), t("名称"), binary ? t("开") : inventory ? t("数量") : t("值")]) {
    const cell = node("th", label);
    cell.scope = "col";
    head.append(cell);
  }
  const body = table.createTBody();
  for (const data of entries) {
    const line = body.insertRow();
    const lockCell = line.insertCell();
    const name = line.insertCell();
    const valueCell = line.insertCell();
    const namePrefix = `#${data.id}${data.letter ? ` ${data.letter}` : ""} `;
    const pick = inventory ? bilingualName("button", data, namePrefix, "tool-pick tool-entry-name") : null;
    name.append(pick ?? bilingualName("b", data, namePrefix));
    if (data.description) name.title = data.description;
    if (!data.editable) {
      valueCell.append(localize(node("span", "", "detail"), "textContent", "复杂值"));
      continue;
    }
    const complex = kind === "variables" && data.value && typeof data.value === "object";
    const value = complex ? document.createElement("textarea") : typeof data.value === "boolean" ? checked(data.value)
      : input(data.value, typeof data.value === "number" ? "number" : "text", inventory ? 0 : undefined, data.max);
    let committed = data.value;
    let intended = committed;
    let edit = 0;
    let locked = data.locked === true;
    let pending = Promise.resolve();
    const lock = typeof data.locked === "boolean" ? checked(locked) : null;
    const count = inventory ? node("output", String(data.value)) : null;
    const editor = inventory ? node("div", "", "tool-detail-editor") : null;
    const shortcuts = [];
    const format = amount => complex ? JSON.stringify(amount, null, 2) : String(amount);
    const draft = () => value.type === "checkbox" ? value.checked : value.value;
    const matches = amount => draft() === (value.type === "checkbox" ? amount : format(amount));
    function write(amount) {
      if (value.type === "checkbox") value.checked = amount;
      else value.value = format(amount);
    }
    function syncRow() {
      line.classList.toggle("tool-value-locked", locked);
      if (count) count.textContent = String(committed);
      for (const { control, amount } of shortcuts) control.disabled = locked || amount === committed;
    }
    function enqueue(task, failed) {
      const work = pending.then(async () => {
        if (line.isConnected) error();
        try { await task(); }
        catch (failure) {
          failed?.();
          if (line.isConnected) error(failure.message);
        }
      });
      pending = work;
      writes.add(work);
      const cleanup = () => writes.delete(work);
      void work.then(cleanup, cleanup);
    }
    function readValue() {
      if (value.type === "checkbox") return value.checked;
      if (value.type === "number") {
        if (!value.checkValidity() || !Number.isSafeInteger(value.valueAsNumber)) throw new Error(t("请输入有效的整数。"));
        return value.valueAsNumber;
      }
      if (!complex) return value.value;
      let next;
      try { next = copyLockVariable(JSON.parse(value.value)); }
      catch { throw new Error(t("请输入有效的 JSON。")); }
      if (next === undefined) throw new Error(t("变量的数据类型或大小超出支持范围。"));
      return next;
    }
    function writeIfUnchanged(previous, amount) {
      if (draft() === previous) write(amount);
    }
    function setAmount(amount) {
      const request = ++edit;
      intended = amount;
      write(amount);
      const submitted = draft();
      enqueue(async () => {
        if (format(amount) !== format(committed)) {
          await rowCommand("set", { id: data.id, letter: data.letter, value: amount });
          committed = amount;
        }
        syncRow();
      }, () => {
        if (request !== edit) return;
        intended = committed;
        writeIfUnchanged(submitted, committed);
      });
    }
    value.setAttribute("aria-label", complex ? t("当前值 JSON") : t("当前值"));
    if (complex) {
      value.rows = 3;
      value.spellcheck = false;
      write(committed);
    }
    value.onchange = () => {
      try { setAmount(readValue()); }
      catch (failure) { write(intended); error(failure.message); }
    };
    if (value.type !== "checkbox") {
      value.title = complex ? t("Ctrl+Enter 保存，Esc 撤销本次编辑") : t("回车保存，Esc 撤销本次编辑");
      value.onkeydown = event => {
        if (event.isComposing) return;
        if (event.key === "Escape") {
          if (matches(intended)) return;
          event.preventDefault();
          event.stopPropagation();
          write(intended);
          value.blur();
        } else if (event.key === "Enter" && (!complex || event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          value.blur();
        }
      };
    }
    if (lock) {
      localize(lock, "aria-label", "锁定 #{arg1} {arg2}", { arg1: data.id, arg2: data.name });
      lock.onchange = () => {
        const enabled = lock.checked;
        lock.disabled = true;
        enqueue(async () => {
          try {
            await rowCommand("lock", { id: data.id, enabled, value: enabled ? committed : undefined });
            locked = enabled;
            syncRow();
          } finally { lock.disabled = false; }
        }, () => { lock.checked = locked; });
      };
      lockCell.append(lock);
    }
    if (inventory) {
      valueCell.append(count);
      editor.append(bilingualName("h3", data, namePrefix), node("p", data.description || t("没有说明。"), "detail"), localize(field("", value), "textContent", "数量"));
      const select = () => {
        if (activeChoice === pick) return;
        activeChoice?.setAttribute("aria-pressed", "false");
        activeChoice = pick;
        pick.setAttribute("aria-pressed", "true");
        selectedInventory.set(kind, data.id);
        split.detail.replaceChildren(editor);
      };
      pick.type = "button";
      pick.setAttribute("aria-pressed", "false");
      pick.onclick = select;
      choices.set(data.id, select);
    } else valueCell.append(value);
    const presets = inventory && Number.isSafeInteger(data.max) ? [0, 1, 99].filter(amount => amount <= data.max) :
      kind === "variables" && typeof data.value === "number" ? [0, 1, 99999] : [];
    if (presets.length || inventory) {
      const quick = node("details", "", "tool-quick-values");
      const options = node("div", "", "actions");
      for (const amount of presets) {
        const control = node("button", String(amount));
        control.type = "button";
        control.onclick = () => setAmount(amount);
        shortcuts.push({ control, amount });
        options.append(control);
      }
      if (inventory) {
        for (const delta of [-100, -1, 1, 100]) {
          const control = node("button", delta > 0 ? `+${delta}` : String(delta));
          control.type = "button";
          control.onclick = () => {
            const request = ++edit;
            const previous = draft();
            enqueue(async () => {
              const { value: actual } = await rowCommand("inventory-delta", { id: data.id, value: delta });
              committed = actual;
              if (request === edit) {
                intended = actual;
                writeIfUnchanged(previous, actual);
              }
              syncRow();
            });
          };
          shortcuts.push({ control });
          options.append(control);
        }
        if (Number.isSafeInteger(data.max)) {
          const max = localize(node("button", ""), "textContent", "最大数量");
          max.type = "button";
          max.onclick = () => setAmount(data.max);
          options.append(max);
        }
      }
      if (inventory) editor.append(options);
      else {
        quick.append(localize(node("summary", ""), "textContent", "快捷数值"), options);
        name.append(quick);
      }
    }
    syncRow();
  }
  const wrapper = node("div", "", "tool-table-scroll");
  wrapper.append(table);
  if (!split) return wrapper;
  split.list.append(wrapper);
  const selected = choices.get(selectedInventory.get(kind));
  if (selected) selected();
  else split.detail.append(localize(node("p", "", "detail"), "textContent", "从左侧选择条目。"));
  return split.workspace;
}

function splitTool(label) {
  const workspace = node("div", "", "tool-split");
  const list = node("div", "", "tool-split-list");
  const detail = node("section", "", "tool-split-detail");
  detail.setAttribute("aria-label", label);
  workspace.append(list, detail);
  return { workspace, list, detail };
}

function actorEditor(member, classes, info, updateName) {
  const form = node("div", "", "tool-actor-form");
  const controls = new Map();
  const writes = pendingValueWrites;
  const executeField = execute;
  let pending = Promise.resolve();
  const read = key => key === "classId" ? member.classId ?? classes.find(entry => entry.active)?.id : member[key];
  function update(updated, key, draft) {
    const previous = new Map([...controls].map(([name]) => [name, String(read(name) ?? "")]));
    member = updated;
    for (const [name, item] of controls) {
      if ((name === key && item.control.value === draft) || item.control.value === previous.get(name)) {
        item.control.value = String(read(name) ?? "");
      }
      if (item.max) item.limit.textContent = Number.isFinite(member[item.max]) ? `／ ${member[item.max]}` : "";
    }
    if (key === "name") updateName(updated.name);
  }
  function addField(key, label, control, max) {
    const limit = node("span", "", "detail");
    const group = control ? field(label, control) : node("div", label, "field-label");
    group.classList.add("tool-actor-field");
    if (control) {
      control.setAttribute("aria-label", label);
      const render = () => { control.value = String(read(key) ?? ""); };
      render();
      controls.set(key, { control, limit, max });
      control.onchange = () => {
        const draft = control.value;
        const valid = control.checkValidity() && (control.type !== "number" || Number.isSafeInteger(control.valueAsNumber));
        const request = pending.then(async () => {
          if (draft === String(read(key) ?? "")) return;
          try {
            if (!valid) throw new Error(t("请输入有效的角色数值。"));
            if (form.isConnected) error();
            const payload = key === "classId" ?
              { section: "classes", id: Number(draft), actor: member.id, keepExp: keepClassExp } :
              { section: "actors", id: member.id, field: key, value: control.type === "number" ? Number(draft) : draft };
            await executeField({ action: "set", ...payload });
            const { rows: [updated] } = await executeField({ action: "list", section: "actorDetail", actor: member.id });
            if (updated) update(updated, key, draft);
          } catch (failure) {
            if (control.value === draft) render();
            if (form.isConnected) error(failure.message);
          }
        });
        pending = request;
        writes.add(request);
        void request.finally(() => writes.delete(request));
      };
      if (control.tagName === "INPUT") {
        control.onkeydown = event => {
          if (event.isComposing) return;
          if (event.key === "Escape" && control.value !== String(read(key) ?? "")) {
            event.preventDefault();
            event.stopPropagation();
            render();
            control.blur();
          } else if (event.key === "Enter") {
            event.preventDefault();
            control.blur();
          }
        };
      }
    } else group.append(node("span", read(key) || "—", "tool-actor-description"));
    if (max && Number.isFinite(member[max])) limit.textContent = `／ ${member[max]}`;
    if (control) group.append(limit);
    form.append(group);
  }
  for (const [key, label] of [["name", t("角色名")], ["nickname", t("昵称")]]) {
    const control = input(member[key], "text");
    control.maxLength = 100;
    addField(key, label, control);
  }
  addField("profile", t("描述"));
  if (classes.length) {
    const career = document.createElement("select");
        career.append(...classes.map(entry => option(entry.id, bilingualText(entry, `${entry.id} · `))));
    career.disabled = info.battle;
    addField("classId", t("职业"), career);
  } else addField("className", t("职业"));
  for (const [key, label, max] of [["level", t("等级"), "maxLevel"], ["exp", t("经验"), "nextExp"],
    ["hp", "HP", "maxHp"], ["mp", "MP", "maxMp"], ["tp", "TP", "maxTp"]]) {
    addField(key, label, input(member[key], "number", key === "level" ? 1 : 0), max);
  }
  return { form, update };
}

async function renderActorBrowser(info, version) {
  const { workspace, list, detail } = splitTool(t("角色详情"));
  workspace.classList.add("tool-actor-browser");
  const query = input(actorQuery, "search");
  localize(query, "placeholder", "搜索角色");
  localize(query, "aria-label", "搜索角色");
  const entries = node("div", "", "tool-actor-roster");
  const heading = node("div", "", "tool-actor-list-heading");
  heading.append(localize(node("span", ""), "textContent", "在队伍中"), query);
  list.append(heading, entries);
  let request = 0;
  let searchRequest = 0;
  const updateRow = (pick, checkbox, id, name) => {
    pick.textContent = `#${id}${name ? ` ${name}` : ""}`;
    localize(checkbox, "aria-label", "{arg1} 在队伍中", { arg1: pick.textContent });
  };
  async function select(id) {
    const current = ++request;
    actorId = id;
    for (const pick of list.querySelectorAll(".tool-pick")) pick.setAttribute("aria-pressed", String(Number(pick.dataset.id) === id));
    detail.replaceChildren(localize(node("p", "", "detail"), "textContent", "正在读取角色。"));
    try {
      const [{ rows: [member] }, { rows: classes }] = await Promise.all([
        command("list", "actorDetail", { actor: id }), command("list", "classes", { actor: id, all: true })
      ]);
      if (current !== request || version !== generation) return;
      const editor = actorEditor(member, classes, info, name => {
        const pick = entries.querySelector(`.tool-pick[data-id="${id}"]`);
        if (pick) updateRow(pick, pick.parentElement.querySelector("input"), id, name);
      });
      detail.replaceChildren(editor.form);
      const panels = row();
      const parameters = node("div", "", "tool-actor-parameters");
      const toggle = localize(node("button", ""), "textContent", "属性");
      toggle.type = "button";
      toggle.setAttribute("aria-expanded", String(actorPanel === "parameters"));
      const executeParameter = execute;
      const writes = pendingValueWrites;
      let pendingParameter = Promise.resolve();
      async function displayParameters() {
        parameters.hidden = actorPanel !== "parameters";
        toggle.setAttribute("aria-expanded", String(!parameters.hidden));
        if (parameters.hidden) return;
        const { rows } = await command("list", "parameters", { actor: id });
        if (current !== request || version !== generation || parameters.hidden) return;
        const table = node("table", "", "tool-actor-stat-table");
        localize(table, "aria-label", "角色属性");
        const header = table.createTHead().insertRow();
        for (const label of [t("名称"), t("当前值"), t("加值"), t("快捷调整")]) {
          const cell = node("th", label);
          cell.scope = "col";
          header.append(cell);
        }
        const body = table.createTBody();
        const editors = new Map();
        for (const entry of rows) {
          const line = body.insertRow();
          line.insertCell().textContent = entry.name;
          const currentValue = line.insertCell();
          currentValue.textContent = String(entry.value);
          const valueCell = line.insertCell();
          const shortcuts = line.insertCell();
          const bonus = entry.bonus !== null;
          const value = bonus ? input(entry.bonus, "number", -1000000, 1000000) : input(entry.value, "number", entry.min, entry.max);
          editors.set(entry.id, { value, currentValue, committed: bonus ? entry.bonus : entry.value });
          const edit = (target, valid, delta = false) => {
            const submitted = value.value;
            const next = pendingParameter.then(async () => {
              const cell = editors.get(entry.id);
              try {
                if (!valid) throw new Error(t("请输入有效的整数。"));
                const amount = delta ? Math.max(-1000000, Math.min(1000000, cell.committed + target)) : target;
                if (amount === cell.committed) return;
                await executeParameter({ action: "set", section: "parameters", id: entry.id, actor: id,
                  field: bonus ? "bonus" : undefined, value: amount });
                const [{ rows: updatedRows }, { rows: [updatedActor] }] = await Promise.all([
                  executeParameter({ action: "list", section: "parameters", actor: id }),
                  executeParameter({ action: "list", section: "actorDetail", actor: id })
                ]);
                if (current !== request || version !== generation) return;
                for (const item of updatedRows) {
                  const field = editors.get(item.id);
                  if (!field) continue;
                  const lastValue = String(field.committed);
                  field.committed = item.bonus ?? item.value;
                  field.currentValue.textContent = String(item.value);
                  if (field.value.value === lastValue || (item.id === entry.id && field.value.value === submitted)) {
                    field.value.value = String(field.committed);
                  }
                }
                if (updatedActor) editor.update(updatedActor);
              } catch (failure) {
                if (value.value === submitted) value.value = cell.committed;
                if (current === request && version === generation) error(failure.message);
              }
            });
            pendingParameter = next;
            writes.add(next);
            void next.finally(() => writes.delete(next));
          };
          value.setAttribute("aria-label", bonus ? t("{arg1} 加值", { arg1: entry.name }) : t("{arg1} 当前值", { arg1: entry.name }));
          valueCell.append(value);
          if (bonus) {
            const actions = node("div", "", "tool-actor-stat-actions");
            for (const delta of [-100, -1, 1, 100]) {
              const shortcut = node("button", delta > 0 ? `+${delta}` : `${delta}`);
              shortcut.type = "button";
              shortcut.onclick = () => edit(delta, true, true);
              actions.append(shortcut);
            }
            shortcuts.append(actions);
          }
          value.onchange = () => {
            const target = value.valueAsNumber;
            edit(target, value.checkValidity() && Number.isSafeInteger(target));
          };
          value.onkeydown = event => {
            if (!event.isComposing && event.key === "Enter") { event.preventDefault(); value.blur(); }
          };
        }
        parameters.replaceChildren(table);
      }
      toggle.onclick = () => {
        actorPanel = actorPanel === "parameters" ? "" : "parameters";
        void displayParameters().catch(failure => error(failure.message));
      };
      for (const kind of ["states", "skills"]) {
        const open = localize(node("button"), "textContent", sections[kind]);
        open.type = "button";
        open.onclick = () => openActorOverlay(workspace, kind, id, info, open);
        panels.append(open);
      }
      const attribute = row(toggle);
      attribute.classList.add("tool-actor-actions");
      panels.classList.add("tool-actor-actions");
      detail.append(attribute, parameters, panels);
      await displayParameters();
    } catch (failure) {
      if (current === request && version === generation) detail.replaceChildren(node("p", failure.message, "detail"));
    }
  }
  async function load() {
    const current = ++searchRequest;
    const { rows, total } = await command("list", "actors", { roster: true, query: query.value, all: true });
    if (current !== searchRequest || version !== generation) return;
    entries.replaceChildren();
    for (const entry of rows) {
      const pick = node("button", "", "tool-pick");
      pick.type = "button";
      pick.dataset.id = entry.id;
      pick.setAttribute("aria-pressed", String(entry.id === actorId));
      pick.onclick = () => {
        if (entry.id !== actorId || !detail.querySelector(".tool-actor-form")) void select(entry.id);
      };
      const member = checked(entry.inParty);
      updateRow(pick, member, entry.id, entry.name);
      member.disabled = info.battle;
      member.onchange = async () => {
        member.disabled = true;
        try { await command("set", "formation", { id: entry.id, value: member.checked }); }
        catch (failure) { member.checked = !member.checked; error(failure.message); }
        finally { member.disabled = info.battle; }
      };
      entries.append(row(member, pick));
    }
    if (!total) entries.append(localize(node("p", "", "detail"), "textContent", "没有匹配的角色。"));
  }
  detail.append(localize(node("p", "", "detail"), "textContent", "选择角色后即可编辑。"));
  content.append(workspace);
  query.oninput = () => { actorQuery = query.value; void load().catch(failure => error(failure.message)); };
  await Promise.all([load(), ...(actorId === undefined ? [] : [select(actorId)])]);
}

function openActorOverlay(workspace, kind, id, info, trigger) {
  const overlay = node("dialog", "", "tool-actor-overlay");
  localize(overlay, "aria-label", sections[kind]);
  const query = input("", "search");
  const owned = checked(false);
  const close = localize(node("button", ""), "textContent", "关闭");
  close.type = "button";
  close.onclick = () => overlay.close();
  const results = node("div", "", "tool-actor-entries");
  const notice = node("p", "", "detail");
  notice.setAttribute("role", "status");
  overlay.append(row(localize(field("", query), "textContent", "搜索"), localize(field("", owned), "textContent", "只显示已拥有"), close), notice, results);
  overlay.onclose = () => { overlay.remove(); trigger.focus(); };
  workspace.append(overlay);
  overlay.showModal();
  let sequence = 0;
  async function load() {
    const request = ++sequence;
    try {
      const { rows, total } = await command("list", kind, { actor: id, query: query.value, ownedOnly: owned.checked, all: true });
      if (request !== sequence || !overlay.open) return;
      notice.textContent = "";
      results.replaceChildren();
      for (const entry of rows) {
        const active = checked(entry.value);
        active.disabled = kind === "states" && entry.battleOnly && !info.battle && !entry.value;
        active.onchange = async () => {
          active.disabled = true;
          try {
            await command("set", kind, { id: entry.id, actor: id, value: active.checked });
            await load();
          } catch (failure) { active.checked = !active.checked; notice.textContent = failure.message; }
          finally { active.disabled = false; }
        };
        const label = `${bilingualText(entry, `${entry.id}. `)}${kind === "states" && entry.battleOnly ? t("（仅限战斗）") : ""}`;
        results.append(row(field(label, active), ...(entry.description ? [node("span", entry.description, "detail")] : [])));
      }
      if (!total) results.append(localize(node("p", "", "detail"), "textContent", "没有匹配的条目。"));
    } catch (failure) { if (request === sequence && overlay.open) notice.textContent = failure.message; }
  }
  query.oninput = owned.onchange = () => { void load(); };
  void load();
}

function renderMap(container, map, x, y, id) {
  const viewport = node("div", "", "map-viewport");
  viewport.tabIndex = 0;
  localize(viewport, "aria-label", "地图预览，可以滚动查看");
  const target = document.createElement("canvas");
  const scale = Math.min(640 / map.width, 420 / map.height);
  target.width = Math.max(1, Math.round(map.width * scale));
  target.height = Math.max(1, Math.round(map.height * scale));
  localize(target, "aria-label", "点击地图格子查看事件");
  const ctx = target.getContext("2d");
  const tileEvents = node("section", "", "tool-list");
  localize(tileEvents, "aria-label", "所选区块事件");
  const inspector = node("aside", "", "map-inspector");
  inspector.hidden = true;
  const closeInspector = localize(node("button", ""), "textContent", "关闭区块");
  closeInspector.type = "button";
  closeInspector.onclick = () => { inspector.hidden = true; inspection++; };
  let inspectedPoint;
  let inspection = 0;
  const showPassage = checked(true);
  const showTransfers = checked(false);
  const showHidden = checked(false);
  const activeOnly = checked(false);
  const showArrivals = checked(false);
  const arrivals = [];
  const live = checked(false);
  const followPlayer = checked(false);
  let refreshTransferList;
  let tiles;
  let showTiles = false;
  const zoom = document.createElement("select");
  [1, 2, 3].forEach(value => zoom.append(option(value, `${value}×`)));
  zoom.onchange = () => {
    viewport.dataset.zoom = zoom.value;
    viewport.scrollTop = viewport.scrollLeft = 0;
  };
  viewport.append(target);
  const left = point => (point + 0.5) * scale;
  function draw() {
    if (inspectedPoint && (inspectedPoint.x !== x.valueAsNumber || inspectedPoint.y !== y.valueAsNumber)) {
      inspectedPoint = undefined;
      inspection++;
      inspector.hidden = true;
    }
    ctx.fillStyle = "#222c3c";
    ctx.fillRect(0, 0, target.width, target.height);
    if (showTiles && tiles) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tiles, 0, 0, target.width, target.height);
    }
    if (scale >= 5 && !showTiles) {
      ctx.strokeStyle = "#3f4c61";
      ctx.beginPath();
      for (let col = 0; col < map.width; col++) {
        ctx.moveTo(col * scale, 0);
        ctx.lineTo(col * scale, target.height);
      }
      for (let line = 0; line < map.height; line++) {
        ctx.moveTo(0, line * scale);
        ctx.lineTo(target.width, line * scale);
      }
      ctx.stroke();
    }
    if (showPassage.checked && map.passable?.length === map.width * map.height) {
      ctx.fillStyle = showTiles ? "#b4435570" : "#784452";
      ctx.strokeStyle = "#bd6575";
      ctx.beginPath();
      for (let i = 0; i < map.passable.length; i++) {
        const flags = map.passable[i];
        if (flags === 15) continue;
        const left = (i % map.width) * scale;
        const top = Math.floor(i / map.width) * scale;
        if (flags === 0) {
          ctx.fillRect(left, top, scale, scale);
        } else if (scale >= 5) {
          const right = left + scale;
          const bottom = top + scale;
          if (!(flags & 1)) { ctx.moveTo(left, bottom); ctx.lineTo(right, bottom); }
          if (!(flags & 2)) { ctx.moveTo(left, top); ctx.lineTo(left, bottom); }
          if (!(flags & 4)) { ctx.moveTo(right, top); ctx.lineTo(right, bottom); }
          if (!(flags & 8)) { ctx.moveTo(left, top); ctx.lineTo(right, top); }
        }
      }
      ctx.stroke();
    }
    for (const event of map.events) {
      const px = left(event.x);
      const py = left(event.y);
      const radius = Math.max(2, Math.min(10, scale * 0.38));
      ctx.fillStyle = "#f4bd67";
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, 2 * Math.PI);
      ctx.fill();
      if (event.id && scale >= 12) {
        ctx.fillStyle = "#202838";
        ctx.font = `${Math.min(12, Math.floor(radius * 1.4))}px sans-serif`;
        ctx.textBaseline = "middle";
        ctx.textAlign = "center";
        ctx.fillText(String(event.id), px, py, radius * 1.8);
      }
    }
    if (showHidden.checked || showTransfers.checked) {
      for (const route of visibleTransfers().sort((a, b) => Number(a.active) - Number(b.active))) {
        ctx.fillStyle = route.active ? "#89dcab" : "#ddb86e";
        ctx.fillRect(left(route.x) - 3, left(route.y) - 3, 6, 6);
      }
    }
    if (showArrivals.checked) {
      ctx.strokeStyle = "#dd98ff";
      for (const arrival of arrivals) ctx.strokeRect(left(arrival.targetX) - 3, left(arrival.targetY) - 3, 6, 6);
      if (map.start) {
        ctx.fillStyle = "#ff82da";
        ctx.fillRect(left(map.start[0]) - 3, left(map.start[1]) - 3, 6, 6);
      }
    }
    if (map.position) {
      ctx.fillStyle = "#84d3ff";
      ctx.fillRect(left(map.position[0]) - 3, left(map.position[1]) - 3, 6, 6);
    }
    ctx.strokeStyle = "#fff";
    ctx.strokeRect(left(x.valueAsNumber) - 4, left(y.valueAsNumber) - 4, 8, 8);
  }
  async function inspectTile(offset = 0) {
    const point = { x: x.valueAsNumber, y: y.valueAsNumber };
    if (!x.validity.valid || !y.validity.valid || !Number.isInteger(point.x) || !Number.isInteger(point.y)) {
      error(t("请输入地图范围内的整数坐标。"));
      return;
    }
    error();
    inspectedPoint = point;
    const request = ++inspection;
    const label = t("区块 ({arg1}, {arg2})", { arg1: point.x, arg2: point.y });
    const status = localize(node("p", "", "detail"), "textContent", "{arg1} · 正在读取事件", { arg1: label });
    status.setAttribute("role", "status");
    inspector.hidden = false;
    tileEvents.replaceChildren(status);
    try {
      const { events, total } = await command("map-event-list", "", { id, ...point, offset, includeConditions: true });
      if (request !== inspection || !target.isConnected) return;
      status.textContent = total ? t("{arg1} · {arg2} 个事件", { arg1: label, arg2: total }) : t("{arg1} · 没有事件", { arg1: label });
      for (const event of events) appendMapEvent(tileEvents, event, id, null, map.position ? "local" : "remote", true);
      const navigation = row();
      for (const [title, next] of [[t("上一页"), offset - 30], [t("下一页"), offset + 30]]) {
        if (next < 0 || next >= total) continue;
        const page = node("button", title);
        page.type = "button";
        page.onclick = () => inspectTile(next);
        navigation.append(page);
      }
      if (navigation.childElementCount) tileEvents.append(navigation);
    } catch (failure) {
      if (request === inspection && target.isConnected) status.textContent = `${label} · ${failure.message}`;
    }
  }
  target.onclick = event => {
    const bounds = target.getBoundingClientRect();
    const coordinate = (delta, size, count) => Math.max(0, Math.min(count - 1, Math.floor(delta / size * count)));
    x.value = coordinate(event.clientX - bounds.left, bounds.width, map.width);
    y.value = coordinate(event.clientY - bounds.top, bounds.height, map.height);
    draw();
    void inspectTile();
  };
  x.oninput = y.oninput = draw;
  showPassage.onchange = draw;
  let refreshTimer;
  let refreshing = false;
  async function refreshMarkers(manual = false) {
    if (refreshing) return;
    if (!dialog.open || !target.isConnected || (!manual && !live.checked)) return;
    refreshing = true;
    try {
      const markers = await command("map-markers", "", { id, transfers: showTransfers.checked || showHidden.checked });
      if (!markers) { live.checked = false; return; }
      map.events = markers.events;
      map.position = markers.position;
      if (followPlayer.checked && map.position) {
        viewport.scrollLeft = left(map.position[0]) * Number(zoom.value) - viewport.clientWidth / 2;
        viewport.scrollTop = left(map.position[1]) * Number(zoom.value) - viewport.clientHeight / 2;
      }
      if (markers.transfers && JSON.stringify(markers.transfers) !== JSON.stringify(map.transfers)) {
        map.transfers = markers.transfers;
        refreshTransferList?.();
      } else draw();
    } catch (failure) {
      live.checked = false;
      error(failure.message);
    } finally {
      refreshing = false;
      if (dialog.open && target.isConnected && live.checked) refreshTimer = setTimeout(refreshMarkers, 700);
    }
  }
  live.onchange = () => {
    clearTimeout(refreshTimer);
    if (live.checked) void refreshMarkers();
  };
  x.max = map.width - 1;
  y.max = map.height - 1;
  draw();
  const controls = node("div", "", "actions");
  const inspectPoint = localize(node("button", ""), "textContent", "查看坐标事件");
  inspectPoint.type = "button";
  inspectPoint.onclick = () => inspectTile();
  controls.append(inspectPoint);
  if (map.drawTiles) {
    const toggleTiles = localize(node("button", ""), "textContent", "显示地图图块");
    toggleTiles.type = "button";
    toggleTiles.setAttribute("aria-pressed", "false");
    toggleTiles.onclick = async () => {
      if (showTiles) {
        showTiles = false;
      } else {
        toggleTiles.disabled = true;
        try {
          if (!tiles) {
            const { image } = await command("map-image", "", { id });
            tiles = await createImageBitmap(image);
          }
          if (!target.isConnected) { tiles?.close(); return; }
          showTiles = true;
        } catch (failure) {
          error(failure.message);
        } finally {
          toggleTiles.disabled = false;
        }
      }
      toggleTiles.setAttribute("aria-pressed", String(showTiles));
      draw();
    };
    controls.append(toggleTiles);
  }
  if (map.passable) controls.append(localize(field("", showPassage), "textContent", "显示通行标记"));
  const routes = node("div", "", "tool-list");
  routes.hidden = true;
  let transferListOpen = false;
  function visibleTransfers() {
    return map.transfers.routes.filter(route =>
      (!activeOnly.checked || route.active) && (showTransfers.checked || (showHidden.checked && route.hidden)));
  }
  if (map.transfers?.routes.length || map.transfers?.limited) {
    const transferList = localize(node("button", ""), "textContent", "传送点列表");
    transferList.type = "button";
    transferList.setAttribute("aria-expanded", "false");
    transferList.onclick = () => {
      transferListOpen = routes.hidden;
      if (!transferListOpen) {
        showTransfers.checked = false;
        showHidden.checked = false;
      }
      showRoutes();
    };
    controls.append(transferList);
    controls.append(localize(field("", showTransfers), "textContent", "显示传送点"), localize(field("", activeOnly), "textContent", "仅显示生效页"));
    if (map.transfers.routes.some(route => route.hidden)) controls.append(localize(field("", showHidden), "textContent", "可能的隐藏入口"));
    function showRoutes() {
      routes.hidden = !transferListOpen && !showTransfers.checked && !showHidden.checked;
      transferList.setAttribute("aria-expanded", String(!routes.hidden));
      routes.replaceChildren(localize(node("p", "", "detail"), "textContent", "绿色是当前事件页，黄色是未生效的事件页。"));
      const entries = showTransfers.checked || showHidden.checked ? visibleTransfers() :
        map.transfers.routes.filter(route => !activeOnly.checked || route.active);
      for (const route of entries) {
        const dest = route.destination;
        const refs = route.variableIds;
        const destination = dest ? t("前往 {arg1} ({arg2}, {arg3})", { arg1: dest.name || t("地图 #{arg1}", { arg1: dest.mapId }), arg2: dest.x, arg3: dest.y }) : "";
        const variableNote = refs ? t("地图/X/Y 变量 #{arg1}", { arg1: refs.join(" / #") }) : "";
        const state = route.active ? t("当前事件页") : t("未生效");
        const locate = localize(node("button", ""), "textContent", "选中入口坐标");
        locate.onclick = () => {
          x.value = route.x;
          y.value = route.y;
          draw();
        };
        const entry = row(node("b", t("{arg1} · 第 {arg2} 页 · ({arg3}, {arg4})", { arg1: route.name || t("事件 #{arg1}", { arg1: route.id }), arg2: route.page, arg3: route.x, arg4: route.y })),
          node("span", [destination, variableNote].filter(Boolean).join(" · "), "detail"),
          node("span", state, "detail"), locate);
        if (dest || refs) entry.append(localize(button("", async () => {
          if (refs) await command("transfer-variables", "", { variableIds: refs });
          else await command("transfer", "", { id: dest.mapId, x: dest.x, y: dest.y });
          return { close: true };
        }), "textContent", "前往目标"));
        routes.append(entry);
        for (const requirement of route.requirements) routes.append(node("p", describeRouteChange(requirement), "detail"));
      }
      if (map.transfers.limited) routes.append(localize(node("p", "", "detail"), "textContent", "地图事件较多，已显示能读取的前一批入口。"));
      draw();
    }
    showTransfers.onchange = () => {
      if (showTransfers.checked) showHidden.checked = false;
      transferListOpen = false;
      showRoutes();
    };
    showHidden.onchange = () => {
      if (showHidden.checked) showTransfers.checked = false;
      transferListOpen = false;
      showRoutes();
    };
    activeOnly.onchange = showRoutes;
    refreshTransferList = showRoutes;
  }
  if (map.position) {
    const update = localize(node("button", ""), "textContent", "刷新位置");
    update.onclick = async () => {
      update.disabled = true;
      clearTimeout(refreshTimer);
      try { await refreshMarkers(true); }
      finally { update.disabled = false; }
    };
    followPlayer.onchange = () => {
      if (!followPlayer.checked) return;
      live.checked = true;
      void refreshMarkers(true);
    };
    controls.append(update, localize(field("", live), "textContent", "自动刷新位置"), localize(field("", followPlayer), "textContent", "跟随玩家"));
  }
  const arrivalList = node("div", "", "tool-list");
  const arrivalRows = node("div", "", "tool-list");
  const arrivalStatus = node("p", "", "detail");
  arrivalStatus.setAttribute("role", "status");
  const scanArrivals = localize(node("button", ""), "textContent", "查找传送落点");
  let arrivalOffset = 0;
  let arrivalLimited = false;
  const arrivalKeys = new Set();
  function selectPoint(label, px, py) {
    const locate = node("button", label);
    locate.type = "button";
    locate.onclick = () => { x.value = px; y.value = py; draw(); };
    return locate;
  }
  if (map.start) arrivalRows.append(row(localize(node("b", ""), "textContent", "新游戏起点 ({arg1})", { arg1: map.start.join(", ") }),
    selectPoint(t("选中起点坐标"), ...map.start)));
  scanArrivals.type = "button";
  scanArrivals.onclick = async () => {
    scanArrivals.disabled = true;
    try {
      const batch = await command("map-arrivals", "", { id, offset: arrivalOffset });
      if (!target.isConnected) return;
      arrivalOffset = batch.nextOffset;
      arrivalLimited ||= batch.limited;
      for (const arrival of batch.arrivals) {
        const key = [arrival.mapId, arrival.id, arrival.page, arrival.targetX, arrival.targetY].join(":");
        if (arrivalKeys.has(key)) continue;
        arrivalKeys.add(key);
        arrivals.push(arrival);
        const point = `(${arrival.targetX}, ${arrival.targetY})`;
        const pageName = arrival.active ? t("当前事件页") : t("未生效页");
        const variables = arrival.variableIds ? t(" · 按查询时的变量计算") : "";
        arrivalRows.append(row(localize(node("b", ""), "textContent", "落点 {arg1}", { arg1: point }), node("span",
          t("{arg1} ({arg2}, {arg3}) · {arg4} 第 {arg5} 页", { arg1: arrival.mapName, arg2: arrival.x, arg3: arrival.y, arg4: arrival.name || t("事件 #{arg1}", { arg1: arrival.id }), arg5: arrival.page }),
          "detail"), node("span", `${pageName}${variables}`, "detail"),
        selectPoint(t("选中落点坐标"), arrival.targetX, arrival.targetY)));
      }
      const status = arrivalOffset === null ? t("已查完") : t("已查询 {arg1} 张地图", { arg1: arrivalOffset });
      arrivalStatus.textContent = t("{arg1}，找到 {arg2} 条传送落点。{arg3}", { arg1: status, arg2: arrivals.length, arg3: arrivalLimited ? t("部分地图或事件无法完整读取。") : "" });
      scanArrivals.hidden = arrivalOffset === null;
      localize(scanArrivals, "textContent", "继续查找");
      draw();
    } catch (failure) { error(failure.message); }
    finally { scanArrivals.disabled = false; }
  };
  showArrivals.onchange = () => {
    arrivalList.hidden = !showArrivals.checked;
    draw();
  };
  controls.append(localize(field("", showArrivals), "textContent", "显示落点与起点"));
  arrivalList.hidden = true;
  arrivalList.append(localize(node("p", "", "detail"), "textContent", "紫框是传送落点，粉色方块是新游戏起点。"), arrivalRows, scanArrivals, arrivalStatus);
  const legend = t("黄色是地图事件，蓝色是当前位置，白框是传送目标。");
  const passageLegend = map.passable ? t(" 红色区块不可通行，红线标记被挡住的方向。") : t(" 当前地图没有通行标记。");
  const workspace = node("div", "", "map-workspace");
  const mapView = node("div", "", "map-view");
  const menu = node("details", "", "tool-map-controls");
  menu.append(localize(node("summary", ""), "textContent", "地图控制"), controls);
  mapView.append(viewport, row(node("span", legend + passageLegend, "detail"), localize(field("", zoom), "textContent", "缩放")));
  inspector.append(row(localize(node("b", ""), "textContent", "区块事件"), closeInspector), tileEvents);
  workspace.append(mapView, inspector);
  container.replaceChildren(menu, workspace, routes, arrivalList);
}

async function renderConsole(version) {
  const source = document.createElement("textarea");
  source.rows = 4;
  source.maxLength = 16 * 1024;
  source.spellcheck = false;
  const output = document.createElement("textarea");
  output.readOnly = true;
  output.rows = 11;
  output.spellcheck = false;
  const run = localize(node("button", ""), "textContent", "运行游戏脚本");
  const read = localize(node("button", ""), "textContent", "刷新控制台");
  const clear = localize(node("button", ""), "textContent", "清空控制台");
  async function update(action) {
    for (const button of [run, read, clear]) button.disabled = true;
    try {
      error();
      const { rows } = await execute({ action, source: source.value });
      if (generation !== version) return;
      const names = { input: ">", result: "←", error: t("错误"), warn: t("警告") };
      output.value = rows.map(({ level, text }) => `${names[level] || t("日志")} ${text}`).join("\n");
      output.scrollTop = output.scrollHeight;
    } catch (failure) {
      if (generation === version) error(failure.message);
    } finally {
      for (const button of [run, read, clear]) button.disabled = false;
    }
  }
  run.onclick = () => update("game-console-run");
  read.onclick = () => update("game-console-log");
  clear.onclick = () => update("game-console-clear");
  source.onkeydown = event => {
    if (event.ctrlKey && event.key === "Enter" && !run.disabled) {
      event.preventDefault();
      run.click();
    }
  };
  content.replaceChildren(localize(field("", source), "textContent", "游戏 JavaScript"), row(run, read, clear), localize(field("", output), "textContent", "控制台输出"),
    localize(node("p", "", "detail"), "textContent", "命令在当前游戏页面运行，日志随本次游玩结束而清除。"));
  await update("game-console-log");
}

async function renderPlayBackups(version) {
  const { backups } = await listPlayBackups();
  if (version !== generation) return;
  const rows = backups.filter(item => item.members.some(key => /^file\d+$/.test(key)));
  content.replaceChildren(localize(node("p", "", "detail"), "textContent", "读取备份会替换当前游玩的进度。"));
  if (!rows.length) {
    content.append(localize(node("p", "", "detail"), "textContent", "还没有可读取的进度备份。"));
  }
  for (const record of rows) {
    const slot = document.createElement("select");
    for (const key of record.members.filter(key => /^file\d+$/.test(key))) {
      slot.append(option(key, key === "file0" ? t("自动存档") : t("存档 {arg1}", { arg1: key.slice(4) })));
    }
    content.append(row(node("b", backupTitle(record)), localize(field("", slot), "textContent", "备份槽位"),
      localize(button("", () => {
        if (confirm(t("读取所选备份？当前游玩进度会被替换。"))) return readPlayBackup(record.id, slot.value);
      }), "textContent", "读取备份到当前游玩")));
  }
  const archive = document.createElement("select");
  localize(archive, "aria-label", "MTool 备份文件");
  const archiveRow = row(localize(field("", archive), "textContent", "MTool 备份文件"));
  archiveRow.hidden = true;
  const status = node("p", "", "detail");
  status.setAttribute("role", "status");
  let folder = null;
  let sequence = 0;
  const read = localize(button("", () => {
    if (archive.value && confirm(t("读取所选 MTool 备份？当前游玩进度会被替换。"))) {
      return readMToolBackup(folder, archive.value);
    }
  }), "textContent", "读取 MTool 备份到当前游玩");
  archiveRow.append(read);
  async function lookup(options = {}) {
    const request = ++sequence;
    archiveRow.hidden = true;
    localize(status, "textContent", "正在读取 MTool 备份…");
    try {
      const { archives, limited, directory } = await listMToolBackups(options);
      if (version !== generation || request !== sequence) return;
      folder = directory ?? null;
      archive.replaceChildren(...archives.map(item => {
        const entry = option(item.id, item.label);
        entry.title = item.name;
        return entry;
      }));
      archiveRow.hidden = !archives.length;
      status.textContent = archives.length ? t("找到 {arg1} 份 MTool 备份。", { arg1: archives.length }) : t("没有找到 MTool 备份 ZIP。");
      if (limited) status.textContent += t("可选择更具体的备份目录。");
    } catch (failure) {
      if (version === generation && request === sequence) status.textContent = failure.message;
    }
  }
  const controls = row();
  const attached = localize(node("button", ""), "textContent", "查找游戏附带的 MTool 备份");
  attached.onclick = () => lookup();
  const remembered = localize(node("button", ""), "textContent", "打开已记住的目录");
  remembered.onclick = () => lookup({ saved: true });
  controls.append(attached, remembered);
  if (selectMToolFolder) {
    const choose = localize(node("button", ""), "textContent", "选择并记住备份目录");
    choose.onclick = async () => {
      choose.disabled = true;
      try {
        const directory = await selectMToolFolder();
        if (directory && version === generation) await lookup({ directory, remember: true });
      } catch (failure) {
        if (version === generation) status.textContent = failure.message;
      } finally {
        choose.disabled = false;
      }
    };
    controls.append(choose);
  }
  content.append(controls, archiveRow, status);
}

async function renderDataSearch(version) {
  const locksOnly = selectedTool === "dataSearch";
  const query = input("", "text");
  query.maxLength = 1000;
  const exact = checked(true);
  const plugins = checked(true);
  const mode = document.createElement("select");
  for (const [value, label] of [["match", t("匹配当前搜索值")], ["changed", t("值已变化")], ["unchanged", t("值未变化")],
    ["greater", t("数值增加")], ["less", t("数值减少")]]) mode.append(option(value, label));
  const results = node("div", "", "tool-list");
  const summary = node("p", "", "detail");
  summary.setAttribute("role", "status");
  const selected = document.createElement("select");
  localize(selected, "aria-label", "当前数据搜索");
  let searchId = dataSearchId;
  let view = locksOnly ? "data-search-locks" : "data-search-page";
  let page = 0;
  let busy = false;
  const control = (text, work) => {
    const button = node("button", text);
    button.type = "button";
    button.onclick = async () => {
      if (busy) return;
      busy = true;
      button.disabled = true;
      try { error(); await work(); }
      catch (failure) { if (generation === version) error(failure.message); }
      finally { busy = false; button.disabled = false; }
    };
    return button;
  };
  const back = control(t("撤销上次筛选"), () => search("data-search-back", true));
  const close = control(t("关闭搜索页"), async () => {
    if (selected.options.length > 1) await search("data-search-close", true);
    tabLinks.get("dataSearchSession")?.remove();
    tabLinks.delete("dataSearchSession");
    selectTool("dataSearch");
  });
  async function search(action = view, reset = false) {
    if (reset) page = 0;
    const data = await execute({ action, searchId, query: query.value, exact: exact.checked, plugins: plugins.checked,
      mode: mode.value, offset: page * 40 });
    if (generation !== version) return;
    if (searchId !== data.searchId || action === "data-search-back" || action === "data-search-switch" || action === "data-search-page") {
      query.value = data.query;
      exact.checked = data.exact;
      plugins.checked = data.plugins;
    }
    searchId = data.searchId;
    dataSearchId = searchId;
    selected.replaceChildren(...data.searches.map(({ id, query: label }) =>
      localize(option(id, ""), "textContent", "搜索 {arg1}{arg2}", { arg1: id + 1, arg2: label ? ` · ${label.slice(0, 60)}` : "" })));
    selected.value = String(searchId);
    view = locksOnly ? "data-search-locks" : "data-search-page";
    const tab = tabLinks.get("dataSearchSession");
    if (!locksOnly && tab) localize(tab, "textContent", "搜索 {arg1}", { arg1: searchId + 1 });
    back.hidden = !data.canBack || view === "data-search-locks";
    summary.textContent = t("{arg1} {arg2} 项{arg3}", { arg1: view === "data-search-locks" ? t("已锁定") : t("匹配"), arg2: data.total, arg3: data.limited ? t("，搜索范围已达上限") : "" });
    results.replaceChildren();
    for (const item of data.rows) {
      const value = item.type === "boolean" ? checked(item.value) : input(item.value, item.type === "number" ? "number" : "text");
      if (item.type === "number") value.step = "any";
      if (item.type === "string") value.maxLength = 1000;
      const write = locked => execute({ action: "data-search-set", searchId, id: item.id, locked,
        value: item.type === "boolean" ? value.checked : item.type === "number" ? value.valueAsNumber : value.value });
      const actions = row(node("code", item.path.join(" › ")), localize(field("", value), "textContent", "值"),
        control(t("应用"), async () => { await write(item.locked || undefined); await search(); }),
        control(item.locked ? t("解除锁定") : t("锁定"), async () => { await write(!item.locked); await search(); }));
      results.append(actions);
    }
    if (page || (page + 1) * 40 < data.total) {
      const backPage = control(t("上一页"), () => { page--; return search(); });
      const nextPage = control(t("下一页"), () => { page++; return search(); });
      backPage.disabled = page === 0;
      nextPage.disabled = (page + 1) * 40 >= data.total;
      results.append(row(backPage, nextPage));
    }
  }
  selected.onchange = async () => {
    if (busy) { selected.value = String(searchId); return; }
    searchId = Number(selected.value);
    await search("data-search-switch", true).catch(failure => error(failure.message));
  };
  const newSearch = control(t("打开新的搜索"), () => {
    pendingDataSearch = "data-search-new";
    openToolTab("dataSearchSession");
  });
  const resume = control(t("继续已有搜索"), () => openToolTab("dataSearchSession"));
  if (locksOnly) {
    content.replaceChildren(row(newSearch, resume), summary, results);
    await search();
    return;
  }
  content.replaceChildren(row(localize(field("", selected), "textContent", "当前数据搜索"), newSearch, close),
    row(localize(field("", query), "textContent", "搜索游戏中的值"), localize(field("", exact), "textContent", "全匹配"), localize(field("", plugins), "textContent", "包含插件全局数据"),
      control(t("开始新搜索"), () => search("data-search-start", true))),
    row(localize(field("", mode), "textContent", "筛选已有结果"), control(t("继续筛选"), () => search("data-search-refine", true)), back,
      control(t("查看已锁定的数据"), () => selectTool("dataSearch"))), summary, results);
  const initial = pendingDataSearch;
  pendingDataSearch = undefined;
  await search(initial);
}

function downloadLockData(data, filename) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(data);
  link.download = filename;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function mtoolLockPair() {
  const files = document.createElement("input");
  files.type = "file";
  files.accept = ".json,.zip,application/json,application/zip";
  files.multiple = true;
  const labels = { variables: t("变量"), switches: t("开关") };
  function load({ sections, locks }) {
    const counts = sections.map(section => t("{arg1} 项{arg2}", { arg1: locks.filter(entry => entry.section === section).length, arg2: labels[section] }));
    if (confirm(t("应用 {arg1}锁定？将替换这些类别中现有的锁定。", { arg1: counts.join("、") }))) {
      return command("lock-preset-apply", "", { sections, locks });
    }
  }
  return row(localize(field("", files), "textContent", "MTool 变量和开关锁定文件"),
    localize(button("", async () => {
      const picked = [...files.files];
      if (picked.some(file => /\.zip$/i.test(file.name))) {
        if (picked.length !== 1 || picked[0].size > 2 * mtoolLockLimit + 64 * 1024) throw new Error(t("请选择一份 MTool 锁定 ZIP。"));
        await load(await lockPreset({ archive: picked[0] }));
        return;
      }
      if (!picked.length || picked.length > 2) throw new Error(t("请选择 varLock.json 或 swLock.json。"));
      const sections = [];
      const locks = [];
      for (const file of picked) {
        const section = Object.keys(mtoolLockFiles).find(kind => mtoolLockFiles[kind].toLowerCase() === file.name.toLowerCase());
        if (!section || sections.includes(section) || file.size > mtoolLockLimit) throw new Error(t("请选择 varLock.json 或 swLock.json。"));
        try { locks.push(...importMToolLocks(await file.text(), section)); }
        catch { throw new Error(t("无法读取 {arg1}。", { arg1: file.name })); }
        sections.push(section);
      }
      await load({ sections, locks });
    }), "textContent", "一并导入 MTool 锁定"),
    localize(button("", async () => load(await lockPreset({ mtool: "pair" }))), "textContent", "读取附带的 MTool 锁定"),
    localize(button("", async () => {
      const { locks } = await command("lock-preset-read");
      const portable = locks.filter(lock => Object.hasOwn(mtoolLockFiles, lock.section));
      downloadLockData(await lockPreset({ exportArchive: portable }), "MTool-locks.zip");
    }), "textContent", "导出 MTool 锁定 ZIP"));
}

function lockFiles(kind) {
  const file = document.createElement("input");
  file.type = "file";
  file.accept = ".json,application/json";
  file.hidden = true;
  const name = mtoolLockFiles[kind];
  file.setAttribute("aria-label", name);
  const load = locks => {
    if (confirm(t("应用 {arg1} 项 MTool 锁定？此类现有锁定将被替换。", { arg1: locks.length }))) {
      return command("lock-preset-apply", kind, { locks });
    }
  };
  file.onchange = async () => {
    const picked = file.files[0];
    file.value = "";
    if (!picked) return;
    const version = generation;
    try {
      if (picked.size > mtoolLockLimit) throw new Error("mtool-lock-format");
      const locks = importMToolLocks(await picked.text(), kind);
      if (generation !== version || !dialog.open) return;
      error();
      await load(locks);
      if (generation === version) await refresh();
    } catch (failure) {
      if (generation === version) error(failure.message === "mtool-lock-format" ? t("无法读取此类型的 MTool 锁定文件。") : failure.message);
    }
  };
  const save = localize(button("", async () => {
    const { locks } = await command("lock-preset-read");
    downloadLockData(new Blob([exportMToolLocks(locks, kind)], { type: "application/json" }), name);
    return { keepOpen: true };
  }), "textContent", "保存锁定状态");
  const read = localize(node("button", ""), "textContent", "读取锁定状态");
  read.type = "button";
  read.onclick = () => file.click();
  return [save, read, localize(button("", async () => load((await lockPreset({ mtool: kind })).locks)), "textContent", "读取游戏附带的锁定文件"), file];
}

function jsonHighlighted(text) {
  const fragment = document.createDocumentFragment();
  const pattern = /"(?:\\[\s\S]|[^"\\])*"(\s*:)?|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b/g;
  let cursor = 0;
  for (const token of text.matchAll(pattern)) {
    fragment.append(text.slice(cursor, token.index));
    const suffix = token[1] || "";
    const value = suffix ? token[0].slice(0, -suffix.length) : token[0];
    const kind = suffix ? "key" : value[0] === '"' ? "string" : /^[\d-]/.test(value) ? "number" : "literal";
    fragment.append(node("span", value, `json-${kind}`), suffix);
    cursor = token.index + token[0].length;
  }
  fragment.append(text.slice(cursor));
  return fragment;
}

function renderJsonNodes(parent, object, path, navigate) {
  const keys = Object.keys(object);
  const add = (target, key) => {
    const value = object[key];
    const route = [...path, key];
    const heading = node("code", JSON.stringify(key), "json-key");
    const open = localize(node("button", ""), "textContent", "编辑");
    open.type = "button";
    localize(open, "aria-label", "编辑字段 {arg1}", { arg1: key });
    open.onclick = () => navigate(route);
    if (value && typeof value === "object") {
      const branch = node("details", "", "json-branch");
      const array = Array.isArray(value);
      const size = array ? value.length : Object.keys(value).length;
      const summary = node("summary");
      summary.append(heading, t(": {arg1} {arg2} 项 {arg3}", { arg1: array ? "[" : "{", arg2: size, arg3: array ? "]" : "}" }));
      const actions = node("div", "", "json-branch-body");
      actions.append(open);
      branch.append(summary, actions);
      branch.addEventListener("toggle", () => {
        if (branch.open && actions.childElementCount === 1) renderJsonNodes(actions, value, route, navigate);
      });
      target.append(branch);
    } else {
      const line = node("div", "", "json-leaf");
      const literal = node("code");
      const text = JSON.stringify(value);
      literal.append(jsonHighlighted(text.length > 240 ? `${text.slice(0, 237)}…${typeof value === "string" ? '"' : ""}` : text));
      line.append(heading, ": ", literal, open);
      target.append(line);
    }
  };
  const block = 100;
  if (keys.length <= block) {
    for (const key of keys) add(parent, key);
    return;
  }
  for (let start = 0; start < keys.length; start += block) {
    const range = node("details", "", "json-branch");
    const children = node("div", "", "json-branch-body");
    range.append(localize(node("summary", ""), "textContent", "{arg1}–{arg2} 项", { arg1: start + 1, arg2: Math.min(start + block, keys.length) }), children);
    range.addEventListener("toggle", () => {
      if (!range.open || children.childElementCount) return;
      for (const key of keys.slice(start, start + block)) add(children, key);
    });
    parent.append(range);
  }
}

async function renderGameDataEditor(version) {
  const part = document.createElement("select");
  localize(part, "aria-label", "要编辑的游戏数据");
  for (const [key, label] of [["contents", t("当前进度")], ["config", t("游戏配置")], ["global", t("读档索引")]]) {
    part.append(option(key, label));
  }
  const editor = document.createElement("textarea");
  editor.rows = 16;
  editor.spellcheck = false;
  editor.wrap = "off";
  localize(editor, "aria-label", "游戏数据 JSON");
  const sourceView = node("div", "", "tool-json-editor");
  const highlight = node("pre", "", "tool-json-highlight");
  highlight.setAttribute("aria-hidden", "true");
  sourceView.append(highlight, editor);
  const mode = document.createElement("select");
  localize(mode, "aria-label", "数据编辑方式");
  mode.append(localize(option("json", ""), "textContent", "JSON 文本"), localize(option("tree", ""), "textContent", "按结构编辑"));
  mode.value = "tree";
  const tree = node("div", "", "tool-list");
  let path = [];
  const history = [];
  const future = [];
  const status = node("p", "", "detail");
  status.setAttribute("role", "status");
  const load = localize(node("button", ""), "textContent", "刷新当前游戏数据");
  const apply = localize(node("button", ""), "textContent", "应用此部分");
  const applyAll = localize(node("button", ""), "textContent", "应用已修改部分");
  const drafts = {};
  const originals = {};
  let ready = false;
  let busy = false;
  const syncScroll = () => {
    highlight.scrollTop = editor.scrollTop;
    highlight.scrollLeft = editor.scrollLeft;
  };
  function paintJson() {
    const canHighlight = editor.value.length <= 512 * 1024;
    highlight.hidden = !canHighlight;
    sourceView.classList.toggle("tool-json-has-highlight", canHighlight);
    highlight.replaceChildren(...(canHighlight ? [jsonHighlighted(editor.value), "\n"] : []));
    syncScroll();
  }
  editor.onscroll = syncScroll;
  function updateControls() {
    load.disabled = busy;
    part.disabled = busy || !ready;
    mode.disabled = busy || !ready;
    editor.disabled = busy || !ready;
    apply.disabled = busy || !ready;
    applyAll.disabled = busy || !ready || !Object.keys(drafts).some(name => drafts[name] !== originals[name]);
  }
  function renderTree() {
    sourceView.hidden = mode.value === "tree";
    tree.hidden = mode.value !== "tree";
    if (!sourceView.hidden) paintJson();
    if (!ready || tree.hidden) return;
    tree.replaceChildren();
    const navigate = (label, action) => {
      const control = node("button", label);
      control.type = "button";
      control.onclick = () => {
        try { error(); action(); }
        catch (failure) { error(failure.message); }
      };
      return control;
    };
    const data = JSON.parse(drafts[part.value]);
    const at = (root, path) => path.reduce((value, key) =>
      value && typeof value === "object" && Object.hasOwn(value, key) ? value[key] : undefined, root);
    let value = at(data, path);
    if (value === undefined) { path = []; value = data; }
    const selectPath = target => { path = target; renderTree(); };
    const updateText = text => {
      drafts[part.value] = text;
      editor.value = text;
      updateControls();
      renderTree();
    };
    function changeData(mutated) {
      history.push(drafts[part.value]);
      while (history.length > 8 || (history.length > 1 && history.reduce((size, text) => size + text.length, 0) > 8 * 1024 * 1024)) {
        history.shift();
      }
      future.length = 0;
      updateText(JSON.stringify(mutated, null, 2));
    }
    function define(owner, key, newValue) {
      Object.defineProperty(owner, key, { value: newValue, writable: true, enumerable: true, configurable: true });
    }
    const back = navigate(t("返回上一级"), () => selectPath(path.slice(0, -1)));
    back.disabled = !path.length;
    const undo = navigate(t("撤销结构修改"), () => {
      future.push(drafts[part.value]);
      updateText(history.pop());
    });
    const redo = navigate(t("重做结构修改"), () => {
      history.push(drafts[part.value]);
      updateText(future.pop());
    });
    undo.disabled = !history.length;
    redo.disabled = !future.length;
    const search = input("", "text");
    search.maxLength = 100;
    const matches = node("div", "", "tool-list");
    const find = navigate(t("查找字段"), () => {
      const query = search.value.trim().toLowerCase();
      if (!query) throw new Error(t("请输入要查找的字段名或值。"));
      matches.replaceChildren();
      let visited = 0;
      function collect(value, route) {
        if (++visited > 20000 || matches.childElementCount >= 80) return;
        const object = value && typeof value === "object";
        if (route.length && (String(route.at(-1)).toLowerCase().includes(query) ||
            (!object && String(value).toLowerCase().includes(query)))) {
          matches.append(row(node("code", route.join(" › ")),
            navigate(t("转到字段"), () => selectPath(route))));
        }
        if (object && route.length < 32) {
          for (const key of Object.keys(value)) {
            if (visited >= 20000 || matches.childElementCount >= 80) break;
            collect(value[key], [...route, key]);
          }
        }
      }
      collect(data, []);
      if (!matches.childElementCount) matches.append(localize(node("p", "", "detail"), "textContent", "没有匹配的字段。"));
      if (visited >= 20000 || matches.childElementCount >= 80) matches.append(localize(node("p", "", "detail"), "textContent", "已达到本次搜索上限。"));
    });
    tree.append(row(back, node("code", path.join(" › ") || t("根节点")), undo, redo), row(localize(field("", search), "textContent", "搜索字段名或值"), find), matches);
    if (path.length) {
      tree.append(row(
        navigate(t("导出所选数据"), () => {
          const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
          const link = node("a");
          link.download = t("游戏数据.json");
          link.href = url;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }),
        navigate(t("复制所选字段"), () => {
          if (busy) return;
          const owner = at(data, path.slice(0, -1));
          const key = path.at(-1);
          const copy = JSON.parse(JSON.stringify(value));
          if (Array.isArray(owner)) owner.splice(Number(key) + 1, 0, copy);
          else {
            let copyKey = `${key}_copy`;
            for (let suffix = 2; Object.hasOwn(owner, copyKey); suffix++) copyKey = `${key}_copy${suffix}`;
            define(owner, copyKey, copy);
          }
          changeData(data);
        }),
        navigate(t("移除所选字段"), () => {
          if (busy) return;
          const owner = at(data, path.slice(0, -1));
          const key = path.at(-1);
          if (Array.isArray(owner)) owner.splice(Number(key), 1);
          else delete owner[key];
          path = path.slice(0, -1);
          changeData(data);
        })));
    }
    if (value && typeof value === "object") {
      const newField = node("details", "", "setting-group");
      const array = Array.isArray(value);
      const name = input("", "text");
      name.maxLength = 1024;
      const initial = input("null", "text");
      const create = navigate(array ? t("追加项目") : t("插入字段"), () => {
        if (busy) return;
        const next = JSON.parse(initial.value);
        if (array) value.push(next);
        else {
          if (Object.hasOwn(value, name.value)) throw new Error(t("该字段已存在。"));
          define(value, name.value, next);
        }
        changeData(data);
      });
      newField.append(node("summary", array ? t("添加数组项目") : t("添加对象字段")),
        row(...(array ? [] : [localize(field("", name), "textContent", "新字段名")]), localize(field("", initial), "textContent", "初始 JSON 值"), create));
      tree.append(newField);
      const nodes = node("section", "", "tool-json-tree");
      localize(nodes, "aria-label", "JSON 树");
      renderJsonNodes(nodes, value, path, selectPath);
      tree.append(nodes);
    } else {
      const draft = input(JSON.stringify(value), "text");
      const change = navigate(t("修改字段"), () => {
        if (!path.length || busy) return;
        const updated = JSON.parse(draft.value);
        const owner = at(data, path.slice(0, -1));
        define(owner, path.at(-1), updated);
        changeData(data);
      });
      tree.append(row(localize(field("", draft), "textContent", "字段 JSON 值"), change));
    }
  }
  function safeRenderTree() {
    try { renderTree(); }
    catch (failure) { error(failure.message); }
  }
  async function read() {
    busy = true;
    updateControls();
    error();
    try {
      const snapshot = await execute({ action: "raw-backup" });
      if (version !== generation) return;
      for (const name of ["contents", "config", "global"]) {
        const raw = snapshot[name];
        drafts[name] = raw.length <= 2 * 1024 * 1024 ? JSON.stringify(JSON.parse(raw), null, 2) : raw;
        originals[name] = drafts[name];
      }
      editor.value = drafts[part.value];
      status.textContent = snapshot.mapName ? t("已读取 {arg1} 的游戏数据。", { arg1: snapshot.mapName }) : t("已读取当前游戏数据。");
      ready = true;
      resetTree();
    } catch (failure) {
      if (version === generation) error(failure.message);
    } finally {
      busy = false;
      updateControls();
    }
  }
  function resetTree() {
    path = [];
    history.length = future.length = 0;
    safeRenderTree();
  }
  part.onchange = () => { editor.value = drafts[part.value]; resetTree(); };
  mode.onchange = safeRenderTree;
  editor.oninput = () => {
    drafts[part.value] = editor.value;
    paintJson();
    updateControls();
  };
  load.onclick = () => {
    if (!ready || confirm(t("重新读取当前游戏数据并替换编辑中的内容？"))) void read();
  };
  apply.onclick = async () => {
    const key = part.value;
    if (!confirm(t("将编辑后的数据应用到当前游戏？"))) return;
    busy = true;
    updateControls();
    try {
      error();
      const file = new File([editor.value], `${key}.json`, { type: "application/json" });
      await restoreRawBackup(file, key);
      originals[key] = drafts[key];
      if (version === generation) localize(status, "textContent", "已应用。");
    } catch (failure) {
      if (version === generation) error(failure.message);
    } finally {
      busy = false;
      updateControls();
    }
  };
  applyAll.onclick = async () => {
    const changed = Object.fromEntries(Object.entries(drafts).filter(([key, value]) => originals[key] !== value));
    if (!confirm(t("应用所有已修改的游戏数据？"))) return;
    busy = true;
    updateControls();
    try {
      error();
      await applyGameDataDraft(changed);
      Object.assign(originals, changed);
      if (version === generation) localize(status, "textContent", "已应用。");
    } catch (failure) {
      if (version === generation) error(failure.message);
    } finally {
      busy = false;
      updateControls();
    }
  };
  content.replaceChildren(row(localize(field("", part), "textContent", "要编辑的游戏数据"), localize(field("", mode), "textContent", "数据编辑方式"), load, apply, applyAll), sourceView, tree, status);
  await read();
}

async function refresh() {
  const version = ++generation;
  const kind = selectedTool;
  content.dataset.section = kind;
  searchWrap.hidden = ["overview", "actors", "maps", "mapEx", "translation", "interpreter", "worldEvents", "eventCommands",
    "console", "playBackups", "dataSearch", "dataSearchSession", "dataEdit", "filters", "mcenter", "dialogue", "gamepad"].includes(kind);
  if (searchWrap.hidden) updateToolbar();
  try {
    if (pendingValueWrites.size) await Promise.allSettled(pendingValueWrites);
    if (version !== generation) return;
    if (kind === "filters") {
      const { rows } = await command("render-filters");
      if (version !== generation) return;
      content.replaceChildren();
      if (!rows.length) content.append(localize(node("p", "", "detail"), "textContent", "当前场景没有可切换的滤镜。"));
      for (const filter of rows) {
        const enabled = checked(filter.enabled);
        enabled.onchange = async () => {
          enabled.disabled = true;
          try {
            error();
            await command("render-filter-toggle", "", { id: filter.id, value: enabled.checked });
          } catch (failure) {
            enabled.checked = !enabled.checked;
            error(failure.message);
          } finally { enabled.disabled = false; }
        };
        content.append(row(field(filter.name, enabled), node("span", filter.target, "detail")));
      }
      return;
    }
    if (kind === "dataEdit") return await renderGameDataEditor(version);
    if (kind === "dataSearch" || kind === "dataSearchSession") return await renderDataSearch(version);
    if (kind === "gamepad") {
      const devices = node("div", "", "tool-list");
      const editor = localize(node("section", "", "tool-gamepad-editor"), "textContent", "正在读取映射。");
      localize(editor, "aria-label", "键盘与手柄映射");
      function report() {
        let pads;
        try { pads = Array.from(navigator.getGamepads?.() ?? []).filter(pad => pad?.connected); }
        catch { pads = []; }
        devices.replaceChildren(...(pads.length ? pads.map(pad => row(node("b", pad.id || t("手柄 {arg1}", { arg1: pad.index + 1 })),
          localize(node("span", "", "detail"), "textContent", "{arg1} 个按键 · {arg2} 条轴", { arg1: pad.buttons.length, arg2: pad.axes.length }))) :
          [localize(node("p", "", "detail"), "textContent", "未检测到手柄。连接后按一次手柄按键可让浏览器识别。")]));
      }
      content.replaceChildren(editor, devices, row(localize(button("", () => { report(); return { keepOpen: true }; }), "textContent", "重新检测手柄")));
      report();
      await renderControls(editor);
      return;
    }
    if (kind === "eventCommands") {
      if (!selectedEventPage) return;
      const { mapId, event, page, execution, live, source } = selectedEventPage;
      const back = localize(node("button", ""), "textContent", "关闭解释器");
      back.type = "button";
      back.onclick = () => {
        tabLinks.get("eventCommands")?.remove();
        tabLinks.delete("eventCommands");
        selectedEventPage = undefined;
        selectTool(source);
      };
      const preview = live ? liveEventCommands(event, version) :
        eventPagePreview(mapId, event.id, event.pages, page, execution, true);
      preview.classList.add("tool-command-page");
      content.replaceChildren(row(bilingualName("b", event, `#${event.id} `), back), preview);
      return;
    }
    if (kind === "console") return await renderConsole(version);
    if (kind === "playBackups") return await renderPlayBackups(version);
    if (kind === "mcenter") {
      content.replaceChildren();
      mcenterTools(content, error, execute);
      return;
    }
    if (kind === "dialogue") {
      renderDialogueLog(version);
      return;
    }
    if (kind === "translation") {
      content.replaceChildren();
      await translationTools(content, error, execute);
      return;
    }
    if (kind === "worldEvents") {
      content.replaceChildren();
      const results = node("div", "", "tool-list");
      const keyword = input("", "text");
      keyword.maxLength = 100;
      let searchSequence = 0;
      async function searchWorld(query, cursor) {
        if (!query) { error(t("输入事件名称、地图名称或编号。")); return; }
        error();
        const request = ++searchSequence;
        const result = await findMapEvents(query, cursor);
        if (version !== generation || request !== searchSequence) return;
        const { labels } = await command("map-event-labels", "", { events: result.events });
        if (version !== generation || request !== searchSequence) return;
        results.replaceChildren();
        for (const [index, event] of result.events.entries()) {
          const label = labels[index] ?? event;
          const mapName = label.mapLabel ? bilingualText(label.mapLabel) : event.mapName;
          const entry = row(bilingualName("b", label, `#${event.id} `),
            node("span", `${mapName} · (${event.x}, ${event.y})`, "detail"),
            localize(button("", async () => {
              await command("transfer", "", { id: event.mapId, x: event.x, y: event.y });
              return { close: true };
            }), "textContent", "传送"));
          if (event.note) entry.append(node("p", event.note, "detail"));
          results.append(entry);
        }
        if (!result.events.length) results.append(localize(node("p", "", "detail"), "textContent", "本批地图没有匹配的事件。"));
        if (result.limited) results.append(localize(node("p", "", "detail"), "textContent", "部分地图数据无法读取。"));
        if (result.nextCursor) {
          const next = localize(node("button", ""), "textContent", "继续搜索");
          next.onclick = async () => {
            next.disabled = true;
            try { await searchWorld(query, result.nextCursor); }
            catch (failure) { error(failure.message); }
            finally { next.disabled = false; }
          };
          results.append(next);
        }
      }
      const searchButton = localize(node("button", ""), "textContent", "搜索全部地图");
      searchButton.onclick = async () => {
        searchButton.disabled = true;
        try { await searchWorld(keyword.value.trim()); }
        catch (failure) { error(failure.message); }
        finally { searchButton.disabled = false; }
      };
      keyword.onkeydown = event => { if (event.key === "Enter" && !event.isComposing) searchButton.click(); };
      content.append(row(localize(field("", keyword), "textContent", "事件名称或编号"), searchButton), results);
      return;
    }
    const data = await command("overview");
    if (version !== generation) return;
    const overviewOpen = {
      extra: get("tools-overview-extra")?.open === true,
      autosave: get("tools-autosave-options")?.open === true,
      locks: get("runtime-mtool-lock-files")?.open === true
    };
    content.replaceChildren();
    if (kind === "audio") {
      const { tracks } = await listAudio();
      if (version !== generation) return;
      if (data.previewBgm) content.append(row(node("span", data.previewBgm), localize(button("", () => command("audio-stop")), "textContent", "停止试听")));
      const filtered = tracks.filter(track => track.toLowerCase().includes(search.value.trim().toLowerCase()));
      if (!filtered.length) content.append(localize(node("p", "", "detail"), "textContent", "没有匹配的曲目。"));
      filtered.slice(0, 35).forEach(track => content.append(row(node("b", track),
        localize(button("", () => command("audio-play", "", { value: track })), "textContent", "试听"))));
      if (filtered.length > 35) content.append(localize(node("p", "", "detail"), "textContent", "请按名称进一步筛选。"));
      return;
    }
    if (kind === "overview") return overview(data, overviewOpen);
    if (!data.ready) {
      content.append(localize(node("p", "", "detail"), "textContent", "请先开始游戏或读档。"));
      return;
    }
    if (kind === "actors") return await renderActorBrowser(data, version);
    if (kind === "interpreter") {
      const { active } = await command("interpreter");
      if (version !== generation) return;
      if (!active.length) content.append(localize(node("p", "", "detail"), "textContent", "当前没有正在执行的事件。"));
      for (const item of active) {
        const section = node("section", undefined, "tool-entry");
        const source = { map: t("地图"), parallel: t("并行地图"), common: t("并行公共"), battle: t("战斗") }[item.source];
        const line = row(bilingualName("b", item, item.id ? `#${item.id} ` : ""),
          node("span", t("{arg1}{arg2} · 指令 {arg3} / {arg4}", { arg1: source, arg2: item.depth ? t(" · 子事件") : "", arg3: Math.min(item.index + 1, item.length), arg4: item.length })));
        const open = localize(node("button", ""), "textContent", "查看指令");
        open.type = "button";
        open.onclick = () => openEventPage(data.map, item, undefined, null, true);
        line.append(open);
        if (item.depth === 0 && item.source === "map") line.append(localize(button("", async () => {
          if (confirm(t("终止当前事件？尚未执行的指令会被跳过。"))) {
            await command("stop-interpreter", "", { id: item.id, index: item.index, token: item.token });
          }
        }), "textContent", "终止事件"));
        section.append(line);
        content.append(section);
      }
      return;
    }
    const pageActions = [];
    if (inventorySections.includes(kind)) {
      const only = checked(ownedOnly);
      only.onchange = () => { ownedOnly = only.checked; void refresh(); };
      pageActions.push(localize(field("", only), "textContent", "只显示已拥有"));
    }
    if (["skills", "states", "parameters", "classes"].includes(kind)) {
      const { rows } = await command("list", "actors", { all: true });
      if (version !== generation) return;
      if (!rows.length) { content.append(localize(node("p", ""), "textContent", "当前没有队伍角色。")); return; }
      const selector = document.createElement("select");
      rows.forEach(item => selector.append(option(item.id, item.name)));
      if (!rows.some(item => item.id === actorId)) actorId = rows[0].id;
      selector.value = actorId;
      selector.onchange = () => { actorId = Number(selector.value); void refresh(); };
      pageActions.push(localize(field("", selector), "textContent", "角色"));
      if (kind === "classes") {
        const keep = checked(keepClassExp);
        keep.onchange = () => { keepClassExp = keep.checked; };
        pageActions.push(localize(field("", keep), "textContent", "切换时保留当前经验"));
      }
    }
    const isMap = kind === "maps" || kind === "mapEx";
    const result = await command("list", isMap ? "maps" : kind, { query: isMap ? "" : search.value, actor: actorId, ownedOnly, all: true });
    if (version !== generation) return;
    if (Object.hasOwn(mtoolLockFiles, kind)) pageActions.push(...lockFiles(kind));
    if (isMap && result.rows.length) {
      const picker = document.createElement("select");
      localize(picker, "aria-label", "地图");
      let chosen = result.rows.find(entry => entry.id === selectedMapId) ??
        result.rows.find(entry => entry.id === data.map) ?? result.rows[0];
      picker.append(...result.rows.map(entry => option(entry.id, bilingualText(entry, `#${entry.id} `))));
      picker.value = String(chosen.id);
      const mapQuery = kind === "maps" ? input("", "text") : null;
      const workspace = node("div", "", "tool-map-pane");
      function displayMap() {
        selectedMapId = chosen.id;
        workspace.replaceChildren(drawRow(kind, chosen, data, false, mapQuery));
      }
      picker.onchange = () => {
        chosen = result.rows.find(entry => entry.id === Number(picker.value)) ?? chosen;
        if (mapQuery) mapQuery.value = "";
        displayMap();
      };
      const mapTop = row(localize(field("", picker), "textContent", "地图"));
      mapTop.classList.add("tool-map-picker");
      if (mapQuery) mapTop.append(localize(field("", mapQuery), "textContent", "搜索此地图事件"));
      if (kind === "maps") {
        const cache = node("details", "", "tool-map-controls");
        cache.append(localize(node("summary", ""), "textContent", "地图缓存"), renderMapCache());
        mapTop.append(cache);
      }
      content.append(mapTop, workspace);
      displayMap();
    } else if (valueSections.includes(kind) && result.rows.length) {
      if (["switches", "variables"].includes(kind) && result.rows.length >= 2) {
        const grid = node("div", "", "tool-value-columns");
        const midpoint = Math.ceil(result.rows.length / 2);
        grid.append(renderValueTable(kind, result.rows.slice(0, midpoint)),
          renderValueTable(kind, result.rows.slice(midpoint), t("{arg1}（续）", { arg1: t(sections[kind]) })));
        content.append(grid);
      } else {
        content.append(renderValueTable(kind, result.rows));
      }
    } else {
      content.append(...result.rows.map(item => drawRow(kind, item, data)));
    }
    updateToolbar(pageActions);
    if (result.total === 0) content.append(localize(node("p", "", "detail"), "textContent", "没有匹配的条目。"));
  } catch (failure) {
    if (version === generation) error(failure.message);
  }
}

function renderDialogueLog(version) {
  const list = node("div", "", "tool-dialogue-log");
  const auto = checked(true);
  const analysis = checked(false);
  const flagged = new Set();
  let latest = [];
  let revision = 0;
  let previous = "";
  let timer;
  const active = () => version === generation && dialog.open && list.isConnected;
  async function read() {
    clearTimeout(timer);
    if (!active()) return;
    const request = ++revision;
    try {
      const { rows } = await command("translation-log", "", { limit: 100 });
      if (!active() || request !== revision) return;
      latest = rows;
      const next = JSON.stringify(rows);
      if (next !== previous) {
        previous = next;
        list.replaceChildren(...rows.toReversed().map(entry => {
          const line = node("div", "", "tool-dialogue-line");
          const issue = checked(flagged.has(entry.text));
          issue.onchange = () => {
            if (issue.checked) flagged.add(entry.text);
            else flagged.delete(entry.text);
          };
          const phrases = node("div");
          phrases.append(node("p", entry.text), node("p", entry.translated, "detail"));
          if (analysis.checked) {
            const source = { dictionary: t("词表"), live: t("实时翻译"), missing: t("未匹配"), disabled: t("原文") }[entry.source] ?? entry.source;
            phrases.append(node("p", [source, entry.key, entry.suggestion && entry.suggestion !== entry.translated ?
              t("词表译文 {arg1}", { arg1: entry.suggestion }) : ""].filter(Boolean).join(" · "), "detail"));
          }
          line.append(phrases, localize(field("", issue), "textContent", "有误？"));
          return line;
        }));
        if (!rows.length) list.append(localize(node("p", "", "detail"), "textContent", "还没有对白记录。"));
        if (auto.checked) get("tools-body").scrollTop = get("tools-body").scrollHeight;
      }
    } catch (failure) {
      if (active() && request === revision) error(failure.message);
    } finally {
      if (active() && request === revision) timer = setTimeout(read, 700);
    }
  }
  const clear = localize(button("", async () => {
    ++revision;
    try { await command("translation-log-clear"); flagged.clear(); }
    finally { if (active()) void read(); }
    return { keepOpen: true };
  }), "textContent", "清除日志");
  analysis.onchange = () => { previous = ""; void read(); };
  const exportIssues = localize(button("", () => {
    const rows = latest.filter(entry => flagged.has(entry.text));
    if (!rows.length) throw new Error(t("请先标记有误的对白。"));
    downloadLockData(new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" }), "translation-issues.json");
    return { keepOpen: true };
  }), "textContent", "导出标记");
  updateToolbar([localize(field("", auto), "textContent", "自动滚动"), localize(field("", analysis), "textContent", "翻译来源"), exportIssues, clear]);
  content.replaceChildren(list);
  void read();
}

search.oninput = () => { void refresh(); };
get("tools-refresh").onclick = () => { error(); void refresh(); };
get("tools-close").onclick = () => dialog.close();
export function backupTitle(record) {
  const parts = [record.label, new Date(record.at).toLocaleString(currentLocale())];
  if (record.mapName) parts.push(record.mapName);
  if (Number.isSafeInteger(record.playtime) && record.playtime >= 0) {
    const { playtime } = record;
    const clock = [Math.floor(playtime / 3600), Math.floor(playtime / 60) % 60, playtime % 60]
      .map(value => String(value).padStart(2, "0")).join(":");
    parts.push(clock);
  }
  return parts.join(" · ");
}

export function openRuntimeTools(operation, renderTranslations, audioTracks, mapEvents, savedLocks, savedPlayOptions, savedAutoSave,
    readMToolFont, { backup, exportRaw, restoreRaw, applyGameData, linked, linkedEnabled, listBackups, readBackup,
      listMToolBackups: findMTool, selectMToolFolder: pickMTool, readMToolBackup: readMTool, renderCenter, configureControls,
      renderControls: mountControls, inspectSaves }) {
  execute = operation;
  translationTools = renderTranslations;
  mcenterTools = renderCenter;
  listAudio = audioTracks;
  findMapEvents = mapEvents;
  lockPreset = savedLocks;
  playPreset = savedPlayOptions;
  timedAutoSave = savedAutoSave;
  mtoolFont = readMToolFont;
  openControls = configureControls;
  renderControls = mountControls;
  openSaveInspector = inspectSaves;
  backupProgress = backup;
  changeLinkedBackup = linked;
  listPlayBackups = listBackups;
  readPlayBackup = readBackup;
  listMToolBackups = findMTool;
  selectMToolFolder = pickMTool;
  readMToolBackup = readMTool;
  linkedBackupEnabled = linkedEnabled;
  exportRawBackup = exportRaw;
  restoreRawBackup = restoreRaw;
  applyGameDataDraft = applyGameData;
  actorId = undefined;
  actorPanel = "";
  actorQuery = "";
  dataSearchId = undefined;
  pendingDataSearch = undefined;
  keepClassExp = true;
  ownedOnly = false;
  selectedMapId = undefined;
  selectedMapEvent = undefined;
  selectedEventPage = undefined;
  selectedInventory = new Map();
  for (const key of ["mapEx", "eventCommands", "playBackups", "dataSearchSession"]) {
    tabLinks.get(key)?.remove();
    tabLinks.delete(key);
  }
  pendingValueWrites = new Set();
  selectedTool = "overview";
  syncNavigation();
  searchWrap.hidden = true;
  updateToolbar();
  search.value = "";
  content.replaceChildren();
  error();
  dialog.showModal();
  revealSelectedTab();
  get("tools-body").scrollTop = 0;
  void refresh();
}
