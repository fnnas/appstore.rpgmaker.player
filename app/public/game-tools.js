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
  const link = node("button", key === "actors" ? "角色" : key === "dataSearch" ? "数据锁定" : sections[key]);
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
moreTools.append(option("", "更多工具"));
moreTools.options[0].disabled = true;
for (const [label, keys] of extraTools) {
  const options = document.createElement("optgroup");
  options.label = label;
  options.append(...keys.map(key => option(key, sections[key])));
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
  const start = node("button", "预缓存地图");
  const stop = node("button", "停止预缓存");
  const clear = node("button", "清除地图缓存");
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
      const progress = total ? `。已检查 ${checked} / ${total} 张${skipped ? `，跳过 ${skipped} 张` : ""}` : "";
      state.textContent = `当前会话已缓存 ${cached} 张地图${size}${progress}。`;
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
  const quickPanel = panel("常用", "quick");
  const quick = row();
  const autosave = row();
  const movement = panel("游戏开关", "switches");
  const scenesPanel = panel("场景", "scenes");
  const recoveryPanel = panel("修复", "recovery");
  const resourcePanel = panel("队伍数值锁定", "resources");
  const battle = panel("战斗", "battle");
  const raw = panel("存档与控制台", "raw");
  const speedPanel = panel("速度", "speed");
  const speedRows = node("div", "", "tool-overview-inline");
  speedPanel.append(speedRows);
  const display = panel("显示与输入", "display");
  const audio = panel("音频与滤镜", "audio");
  const state = panel("方案与锁定文件", "presets");
  const extra = node("details", "", "tool-overview-extra");
  extra.id = "tools-overview-extra";
  extra.open = overviewOpen.extra;
  extra.append(node("summary", "更多设置"), state);
  const currentEvent = node("button", "查看当前事件");
  currentEvent.type = "button";
  currentEvent.disabled = !data.ready;
  currentEvent.onclick = () => selectTool("interpreter");
  const openBackups = node("button", "打开存档备份库");
  openBackups.type = "button";
  openBackups.onclick = () => openToolTab("playBackups");
  quick.append(currentEvent);
  if (data.ready) {
    const gold = input(data.gold, "number", 0, data.maxGold);
    quick.prepend(field("金钱", gold), button("应用金钱", () => set("gold", gold)),
      button(data.goldLocked ? "解锁" : "锁定", () =>
        command("lock", "gold", { enabled: !data.goldLocked, value: gold.valueAsNumber })));
  }
  const inputSettings = node("button", "按键设定");
  inputSettings.type = "button";
  inputSettings.onclick = () => { void openControls().catch(failure => error(failure.message)); };
  const jump = (text, target) => {
    const control = node("button", text);
    control.type = "button";
    control.onclick = () => selectTool(target);
    return control;
  };
  const currentBackup = button("立即备份当前游玩进度", () => exportRawBackup(true));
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
  audio.append(row(jump("试听配乐", "audio"), jump("画面滤镜", "filters")));
  if (data.previewBgm) audio.append(row(node("span", data.previewBgm, "detail"), button("停止试听", () => command("audio-stop"))));
  const speed = document.createElement("select");
  [0.5, 1, 1.5, 2, 3, 4, 5].forEach(value => speed.append(option(value, `${value}×`)));
  speed.value = data.speed;
  speedRows.append(row(field("游戏速度", speed), button("应用", () => command("option", "speed", { value: Number(speed.value) }))));
  const experience = input(data.experienceRate, "number", 0, 100);
  experience.step = "any";
  speedRows.append(row(field("战斗经验倍率", experience), button("应用经验倍率", () =>
    command("option", "experienceRate", { value: experience.valueAsNumber }))));
  const boostKey = document.createElement("select");
  [["", "关闭"], ["Control", "Ctrl"], ["Shift", "Shift"]].forEach(([key, name]) => boostKey.append(option(key, name)));
  boostKey.value = data.boostKey;
  const boostSpeed = document.createElement("select");
  [2, 3, 4, 5].forEach(value => boostSpeed.append(option(value, `${value}×`)));
  boostSpeed.value = data.boostSpeed;
  speedRows.append(row(field("按住加速键", boostKey), field("加速倍率", boostSpeed), button("应用", () =>
    command("option", "boost", { key: boostKey.value, value: Number(boostSpeed.value) }))));
  const warnLowFps = checked(data.warnLowFps);
  warnLowFps.onchange = () => command("option", "warnLowFps", { value: warnLowFps.checked });
  speedRows.append(row(field("加速掉帧时提醒", warnLowFps), node("span",
    Number.isFinite(data.framesPerSecond) ? `浏览器帧率 ${data.framesPerSecond} FPS` : "正在测量浏览器帧率", "detail")));
  const animationMode = document.createElement("select");
  for (const [value, label] of [["normal", "正常播放"], ["fast", "加速时跳过"], ["always", "始终跳过"]]) {
    animationMode.append(option(value, label));
  }
  animationMode.value = data.animationMode;
  display.append(row(field("地图和战斗动画", animationMode), button("应用", () =>
    command("option", "animationMode", { value: animationMode.value }))));
  const font = input(data.fontScale, "number", 50, 175);
  const fontOffset = input(data.fontOffset, "number", -24, 24);
  const fontStatus = node("p", "", "detail");
  fontStatus.setAttribute("role", "status");
  const readFont = node("button", "读取 MTool 字号偏移");
  readFont.type = "button";
  readFont.onclick = async () => {
    readFont.disabled = true;
    try {
      const { mtool } = await mtoolFont();
      if (!mtool) throw new Error("游戏目录中没有可读取的 MTool 字号偏移。");
      fontOffset.value = mtool.offset;
      fontStatus.textContent = "已填入 MTool 的字号偏移。";
    } catch (failure) { fontStatus.textContent = failure.message; }
    finally { readFont.disabled = false; }
  };
  display.append(row(field("文字大小（%）", font), button("应用", () => command("option", "fontScale", { value: font.valueAsNumber }))),
    row(field("字号偏移", fontOffset),
      button("应用字号偏移", () => command("option", "fontOffset", { value: fontOffset.valueAsNumber })), readFont, inputSettings),
    fontStatus);
  state.append(row(button("保存游玩方案", async () => playPreset(await command("play-preset-read"))),
    button("恢复游玩方案", async () => {
      const { preset } = await playPreset();
      if (!preset) throw new Error("当前游戏没有已保存的游玩方案");
      await command("play-preset-apply", "", { preset });
    }), button("删除游玩方案", async () => {
      if (confirm("删除当前游戏保存的游玩方案？")) await playPreset({ preset: null });
    })));
  if (data.ready) {
    const rawFile = document.createElement("input");
    rawFile.type = "file";
    rawFile.accept = ".zip,.json,.txt,.bin,.rpgsave,.rmmzsave";
    const readRaw = (text, component, confirmation) => button(text, async () => {
      const file = rawFile.files[0];
      if (!file) throw new Error("请先选择存档或配置文件。");
      if (confirm(confirmation)) await restoreRawBackup(file, component);
    });
    raw.append(row(button("导出当前进度为 MTool ZIP", () => exportRawBackup(false)), field("存档或配置文件", rawFile)),
      row(readRaw("读取到当前游玩", "contents", "读取后会替换当前游玩进度。继续读取？"),
        readRaw("读取游戏配置", "config", "读取后会应用文件中的游戏配置。继续读取？"),
        readRaw("读取存档索引", "global", "读取后会更新当前存档的读档条目。继续读取？")));
  }
  raw.append(row(button("立即备份已有存档", backupProgress), button("检查和修复存档索引", async () => {
    await openSaveInspector();
    return { keepOpen: true };
  }), jump("游戏控制台", "console")));
  if (data.gallery?.supported) {
    display.append(row(button(data.gallery.enabled ? "恢复回想锁定" : "解锁本次回想浏览",
      () => command("gallery", "", { value: !data.gallery.enabled })),
    node("span", data.gallery.enabled ? "本次会话已解锁" : "仅本次游玩生效", "detail")));
  }
  if (!data.ready) {
    if (data.resourceRetry) {
      recoveryPanel.append(row(button("重试资源加载", () => command("retry-resource"))));
      quickPanel.after(recoveryPanel);
    }
    display.append(node("p", "开始游戏或读档后可修改进度。", "detail"));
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
  gameSwitches.append(optionToggle("through", "穿墙"), optionToggle("encounters", "随机遇敌"));
  for (const [key, label] of [["menu", "菜单"], ["save", "存档"], ["formation", "整队"]]) {
    if (typeof data.gameFlags?.[key] === "boolean") {
      gameSwitches.append(liveToggle(data.gameFlags[key], label, value => command("game-system-flag", key, { value })));
    }
  }
  if (typeof data.followersVisible === "boolean") {
    gameSwitches.append(liveToggle(data.followersVisible, "显示跟随者", value => command("followers", "", { value })));
  }
  for (const [key, label] of [["dash", "始终冲刺"], ["godMode", "无敌"], ["unlockEquip", "解锁装备"], ["unlockChoices", "解锁选项"]]) {
    gameSwitches.append(optionToggle(key, label));
  }
  movement.append(gameSwitches);
  const moveSpeed = document.createElement("select");
  ["游戏默认", "极慢", "很慢", "慢", "普通", "快", "很快"].forEach((name, value) => moveSpeed.append(option(value, name)));
  moveSpeed.value = data.moveSpeed;
  speedRows.append(row(field("移动速度", moveSpeed), button("应用移动速度", () =>
    command("option", "moveSpeed", { value: Number(moveSpeed.value) }))));
  const mapClick = document.createElement("select");
  for (const [value, text] of [["game", "游戏默认"], ["off", "关闭点击移动"], ["teleport", "点击传送"]]) {
    mapClick.append(option(value, text));
  }
  mapClick.value = data.mapClick;
  movement.append(row(field("地图点击", mapClick), button("应用点击设置", () =>
    command("option", "mapClick", { value: mapClick.value }))));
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
    const line = row(node("span", name, "tool-resource-name"), field(`锁定 ${name}`, enabled),
      field(`${name} 指定值`, amount), field(`${name} 使用最大值`, max));
    resources.append(line);
  }
  resources.append(row(button("应用队伍锁定", async () => {
    const values = {};
    for (const [key, { enabled, max, amount }] of choices) {
      if (!enabled.checked) continue;
      if (!max.checked && (!amount.checkValidity() || !Number.isSafeInteger(amount.valueAsNumber))) {
        throw new Error("请填写有效的锁定值。");
      }
      values[key] = max.checked ? "max" : amount.valueAsNumber;
    }
    await command("option", "resourceLocks", { value: values });
  })));
  resourcePanel.append(resources);
  const saveLocks = button("保存锁定方案", async () => lockPreset(await command("lock-preset-read")));
  saveLocks.disabled = !data.lockCount;
  state.append(row(node("span", `已锁定 ${data.lockCount} 项`, "detail"), saveLocks,
    button("恢复锁定方案", async () => {
      const { locks } = await lockPreset();
      if (!locks.length) throw new Error("当前游戏没有已保存的锁定方案");
      await command("lock-preset-apply", "", { locks });
    })));
  const portableLocks = node("details", "", "setting-group");
  portableLocks.id = "runtime-mtool-lock-files";
  portableLocks.open = overviewOpen.locks;
  portableLocks.append(node("summary", "MTool 锁定文件"), mtoolLockPair());
  state.append(portableLocks);
  battle.append(row(button("恢复队伍", () => command("heal")), optionToggle("oneHit", "一击击倒敌人")));
  display.append(row(optionToggle("stopShake", "停止画面震动")));
  if (!data.battle) {
    const scenes = { status: "状态", equip: "装备", skill: "技能", item: "物品", menu: "菜单",
      load: "读档", save: "存档", options: "游戏设置", debug: "调试" };
    scenesPanel.append(row(...Object.entries(scenes).map(([key, label]) => button(label, () => command("scene", key)))));
    const recovery = node("div", "", "tool-overview-recovery");
    recovery.id = "game-map-recovery";
    const repair = (text, action, confirmation) => button(text, () =>
      !confirmation || confirm(confirmation) ? command("recover-map", action) : undefined);
    recovery.append(row(
      repair("清除游戏图片", "pictures", "清除当前游戏图片？"),
      button("终止当前地图事件", async () => {
        const { active } = await command("interpreter");
        const event = active.find(item => item.source === "map" && item.depth === 0);
        if (!event) throw new Error("当前没有正在执行的地图事件。");
        if (!confirm(`终止「${event.name}」？尚未执行的指令会被跳过。`)) return { keepOpen: true };
        return command("stop-interpreter", "", { id: event.id, index: event.index, token: event.token });
      }),
      repair("结束强制移动", "forced-route", "结束当前地图的强制移动路线？"),
      repair("结束阻塞对话", "close-message", "结束当前对话、选项或输入？"),
      repair("关闭场景内所有窗口", "close-layer", "关闭当前游戏场景的全部窗口？"),
      repair("返回上一界面", "pop"),
      repair("返回地图", "return-map"),
      repair("返回标题", "title", "返回标题？当前未保存的进度会丢失。"),
      repair("恢复画面淡入", "fade")));
    const resume = repair("从地图错误恢复", "resume-error");
    resume.disabled = !data.mapFailure;
    const retry = button("重试资源加载", () => command("retry-resource"));
    retry.disabled = !data.resourceRetry;
    recovery.append(row(resume, retry, ...(data.mapFailure ? [node("span", data.mapFailure, "detail")] : [])));
    recoveryPanel.append(recovery);
  } else {
    scenesPanel.hidden = true;
    const closeWindows = button("关闭场景内所有窗口", () => {
      if (confirm("关闭当前战斗场景的全部窗口？")) return command("recover-map", "close-layer");
    });
    const retry = button("重试资源加载", () => command("retry-resource"));
    retry.disabled = !data.resourceRetry;
    recoveryPanel.append(row(closeWindows, retry));
  }
  if (data.resourceFallback) {
    recoveryPanel.append(row(
      liveToggle(data.resourceFallback.image, "缺图时用透明占位", value => command("resource-fallback", "missingImageFallback", { value })),
      liveToggle(data.resourceFallback.audio, "缺音频时用静音占位", value => command("resource-fallback", "missingAudioFallback", { value })),
      node("span", "本次游玩", "detail")));
  }
  const battleAction = (text, operation) => {
    const control = button(text, operation);
    control.disabled = !data.battleInput;
    return control;
  };
  battle.append(row(battleAction("战斗胜利", async () => {
    if (confirm("结束当前战斗并领取奖励？")) await command("battle", "", { value: "win" });
  }), battleAction("战斗失败", async () => {
    if (confirm("将当前战斗设为失败？部分游戏会返回标题画面。")) await command("battle", "", { value: "lose" });
  }), battleAction("退出战斗", () => command("battle", "", { value: "abort" })),
    battleAction("敌人 HP 设为 1", () => command("battle", "", { value: "enemies-one" })),
    battleAction("恢复敌人 HP", () => command("battle", "", { value: "enemies-full" })),
    battleAction("出战队伍 HP 设为 1", () => command("battle", "", { value: "party-one" })),
    battleAction("出战队伍 HP 清零", async () => {
      if (confirm("将出战队伍的 HP 清零？游戏可能会判定战斗失败。")) {
        await command("battle", "", { value: "party-zero" });
      }
    })));
  if (data.maxSlots > 0) {
    const slot = input(1, "number", 1, data.maxSlots);
    raw.append(row(field("存档槽位", slot), button("保存当前进度", async () => {
      if (confirm(`保存进度到存档 ${slot.value}？已有存档会被覆盖。`)) {
        await command("save", "", { value: slot.valueAsNumber });
      }
    })));
    const autoSlot = input(data.autoSaveSlot, "number", 1, data.maxSlots);
    const interval = input(data.autoSaveInterval || 180, "number", 30, 3600);
    const enabled = checked(data.autoSaveSeconds > 0);
    const target = document.createElement("select");
    target.append(option("slot", "写入存档槽"), option("backup", "存入备份库"));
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
        (!toBackup && (!Number.isInteger(slot) || slot < 1 || slot > data.maxSlots))) throw new Error("请选择有效的间隔及槽位。");
      if (seconds && !toBackup && !confirm(`自动保存会更新存档 ${slot}。启用？`)) return false;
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
    const readMTool = node("button", "读取 MTool 存档间隔");
    readMTool.type = "button";
    readMTool.onclick = async () => {
      readMTool.disabled = true;
      try {
        const { mtool } = await timedAutoSave();
        if (!mtool) throw new Error("游戏目录中没有可读取的 MTool 存档间隔。");
        interval.value = mtool.seconds;
        target.value = "backup";
        updateTarget();
        sourceStatus.textContent = "已填入 MTool 的间隔，目标为备份库。";
      } catch (failure) { sourceStatus.textContent = failure.message; }
      finally { readMTool.disabled = false; }
    };
    autosave.append(field("启用自动保存", enabled), field("自动保存间隔（秒）", interval),
      button("本次应用", () => applyAutoSave(false)), field("联动保存", linked));
    const advanced = node("details", "", "tool-overview-extra");
    advanced.id = "tools-autosave-options";
    advanced.open = overviewOpen.autosave;
    advanced.append(node("summary", "自动保存设置"), row(field("定时目标", target), field("指定槽位", autoSlot),
      button("记住定时存档", () => applyAutoSave(true)), readMTool), sourceStatus);
    quickPanel.append(advanced);
    if (data.autoSaveStatus) quickPanel.append(node("p", data.autoSaveStatus, "detail"));
  }
}

function describeRouteChange({ key, before, after }) {
  const captions = { switch: "开关", var: "变量", self: "独立开关", item: "道具", actor: "队伍角色",
    weapon: "武器", armor: "防具", "equipped-weapon": "已装备武器", "equipped-armor": "已装备防具", actorName: "角色名称",
    "learned-skill": "已学技能" };
  const describe = value => typeof value === "boolean" ? (value ? "开" : "关") : String(value).slice(0, 80);
  const [kind, ...ids] = key.split(":");
  const caption = kind === "gold" ? "金钱" : `${captions[kind] || kind} #${ids.join("/")}`;
  return `${caption} · ${describe(before)} → ${describe(after)}`;
}

const routeVehicleNames = { boat: "小船", ship: "大船", airship: "飞空艇" };

function appendRouteInstructions(container, { entrance, changes, additionalChanges, requirements, vehicleChanges = [] }) {
  if (entrance.checked) {
    const directions = ["下", "左", "右", "上"];
    const formatDirections = leg => leg.segments.map(segment => `向${directions[segment.direction]} ${segment.count} 格`)
      .join("、") + (leg.truncated ? "……" : "");
    const face = entrance.face === null ? "" : `，面向${directions[entrance.face]}`;
    const counter = entrance.counter ? " · 隔柜台交互" : "";
    const at = `站位 (${entrance.stand.join(", ")})${face}`;
    if (entrance.transport) {
      const vehicles = entrance.transport.vehicles.map(item => routeVehicleNames[item.kind]);
      container.append(node("p", `${at} · 乘坐${vehicles.join(" → ")}${counter}`, "detail"));
      for (const leg of entrance.transport.legs) {
        const vehicle = routeVehicleNames[leg.kind];
        const direction = leg.face === null ? "" : `，面向${directions[leg.face]}`;
        const coordinates = leg.at ? `在 (${leg.at.join(", ")})${direction}` : "";
        const instructions = {
          board: () => `${coordinates}乘坐${vehicle}`,
          leave: () => `${coordinates}离开${vehicle}，到 (${leg.to.join(", ")})`,
          walk: () => `步行 · ${formatDirections(leg)}`,
          ride: () => `乘${vehicle} · ${formatDirections(leg)}`
        };
        container.append(node("p", instructions[leg.action](), "detail"));
      }
    } else {
      container.append(node("p", `${at} · 步行 ${entrance.distance} 格${counter}`, "detail"));
      if (entrance.segments.length) container.append(node("p", formatDirections(entrance), "detail"));
    }
  }
  for (const requirement of requirements || []) container.append(node("p", `入口条件 ${describeRouteChange(requirement)}`, "detail"));
  if (!changes.length && !vehicleChanges.length) return;
  const details = node("details", "", "translation-log");
  details.append(node("summary", "预计状态变化"));
  for (const change of changes) details.append(node("p", describeRouteChange(change), "detail"));
  const describeLocation = location => location?.id
    ? `${location.name || `地图 #${location.id}`} (${location.x}, ${location.y})` : "未配置地图";
  for (const { kind, before, after } of vehicleChanges) {
    details.append(node("p", `${routeVehicleNames[kind]}位置 · ${describeLocation(before)} → ${describeLocation(after)}`, "detail"));
  }
  if (additionalChanges) details.append(node("p", `另有 ${additionalChanges} 项变化。`, "detail"));
  container.append(details);
}

function branchTargetText(target) {
  return `第 ${target.index + 1} 条 · ${target.summary || eventCommandNames[target.code] || "事件指令"}`;
}

function branchRouteText(arm) {
  if (arm.start) return `进入${branchTargetText(arm.start)}`;
  if (arm.code === 112) return "空循环体，返回循环开头";
  if (arm.after) return `无分支指令，继续${branchTargetText(arm.after)}`;
  if (arm.resumesParent) return "无分支指令，回到上一层分支流程";
  return Object.hasOwn(arm, "start") ? "无分支指令，继续到事件末尾" : "";
}

function appendBranchRoute(parent, arm) {
  const route = branchRouteText(arm);
  if (route) parent.append(node("span", route, "event-branch-route"));
  if (arm.destinations?.length) {
    parent.append(node("span", `分支内还有 ${arm.destinations.map(branchTargetText).join("、")}`, "event-branch-route"));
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
            block.append(node("p", `第 ${scope.index + 1} 条 ${eventCommandNames[scope.code]}（续）`, "detail"));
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
  page.setAttribute("aria-label", "事件页");
  for (let index = 1; index <= pageCount; index++) page.append(option(index, `第 ${index} 页`));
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
    body.replaceChildren(node("p", `共 ${length} 条指令`, "detail"));
    if (!collapsedByPage.has(pageNumber)) collapsedByPage.set(pageNumber, new Set());
    appendCommandList(body, commands, entry => {
      const card = node("div", "", "event-command");
      card.append(node("b", `${entry.index + 1}. ${eventCommandNames[entry.code] || "事件指令"}（${entry.code}）`));
      if (entry.summary) card.append(node("p", entry.summary, "detail"));
      if (entry.movement?.length) {
        const list = node("ol");
        for (const move of entry.movement) list.append(node("li", move));
        const movement = node("details", "", "event-movement");
        movement.append(node("summary", "移动路线"), list);
        if (entry.more) card.append(node("p", `还有 ${entry.more} 条动作。`, "detail"));
        card.append(movement);
      }
      if (entry.parameters && entry.parameters !== "[]") card.append(node("pre", entry.parameters));
      if (entry.translated) card.append(node("pre", entry.translated, "tool-command-translation"));
      if (execution) card.append(button(expanded ? "GoTo" : "从此指令运行", () => {
        const detail = execution === "remote" ? "事件会在当前地图执行。" : "此操作可能改变当前进度。";
        if (confirm(`从第 ${entry.index + 1} 条指令运行事件？${detail}`)) {
          return command(common ? "common-event-start" : "event-page-start", "",
            { id: eventId, mapId, page: pageNumber, index: entry.index });
        }
        return { keepOpen: true };
      }));
      return card;
    }, collapsedByPage.get(pageNumber));
    const navigation = row();
    for (const [label, target] of [["上一批指令", previous], ["下一批指令", next]]) {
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
  details.append(node("summary", common ? "查看公共事件指令" : "查看事件页指令"), page, body);
  details.open = expanded;
  return details;
}

function openEventPage(mapId, event, page, execution, live = false) {
  selectedEventPage = { mapId, event, page, execution, live, source: selectedTool };
  openToolTab("eventCommands");
  const tab = tabLinks.get("eventCommands");
  tab.textContent = bilingualText(event, "事件解释器 · ");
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
      for (const [label, target] of [["上一页", result.previous], ["当前指令", undefined], ["下一页", result.next]]) {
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
        card.append(node("b", `${entry.index + 1}. ${eventCommandNames[entry.code] || "事件指令"}（${entry.code}）`));
        if (entry.summary) card.append(node("p", entry.summary, "detail"));
        if (entry.movement?.length) {
          const movement = node("details", "", "event-movement");
          const steps = node("ol");
          for (const action of entry.movement) steps.append(node("li", action));
          movement.append(node("summary", "移动路线"), steps);
          if (entry.more) movement.append(node("p", `还有 ${entry.more} 条动作。`, "detail"));
          card.append(movement);
        }
        if (entry.parameters && entry.parameters !== "[]") {
          const parameters = node("pre", entry.parameters);
          if (entry.summary) {
            const raw = node("details");
            raw.append(node("summary", "原始参数"), parameters);
            card.append(raw);
          } else card.append(parameters);
        }
        if (entry.translated) card.append(node("pre", entry.translated, "tool-command-translation"));
        card.append(button("跳转执行此指令", () => {
          if (confirm(`将当前事件跳转到第 ${entry.index + 1} 条指令？`)) {
            return command("interpreter-jump", "", { token: item.token, expectedIndex: result.index, index: entry.index });
          }
          return { keepOpen: true };
        }));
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
  const state = condition.satisfied === null ? "状态未知" : condition.satisfied ? "满足" : "未满足";
  const value = condition.currentValue === undefined ? "" : ` · 当前 ${condition.currentValue}`;
  return `${condition.label}${value} · ${state}`;
}

function eventPageStatus(page) {
  if (page.current) return "正在使用";
  if (page.predicted) return "按当前数据将生效";
  if (page.satisfied === null) return "状态未知";
  return page.satisfied ? "满足条件" : "未满足条件";
}

function appendMapEvent(rows, event, mapId, locate, execution, interpret = false) {
  const state = event.erased ? "已擦除" : event.page > 0 ? `第 ${event.page} 页` : event.page === 0 ? "无生效事件页" : "";
  const line = row(bilingualName("b", event, `#${event.id} `),
    node("span", [`(${event.x}, ${event.y})`, state].filter(Boolean).join(" · "), "detail"));
  if (locate) line.append(button("填入坐标", locate));
  if (event.note) line.append(node("p", event.note, "detail"));
  rows.append(line);
  if (event.pages && interpret) {
    for (let page = 1; page <= event.pages; page++) {
      const open = node("button", "事件解释器");
      open.type = "button";
      open.onclick = () => openEventPage(mapId, event, page, event.erased ? null : execution);
      const info = event.pageConditions?.[page - 1];
      const caption = [`第 ${page} 页`, info?.trigger, info ? eventPageStatus(info) : null,
        `${event.pageLengths?.[page - 1] ?? 0} 条指令`].filter(Boolean).join(" · ");
      rows.append(row(node("span", caption, "detail"), open));
      if (info) {
        if (!info.conditions.length) rows.append(node("p", "无附加条件。", "detail"));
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
    const plan = node("button", "查询路线");
    plan.type = "button";
    plan.onclick = async () => {
      plan.disabled = true;
      route.hidden = false;
      route.replaceChildren(node("p", "正在查询传送路线。", "detail"));
      try {
        const { steps, alternatives, limited, walkToken, canFollow } = await command("map-route", "", { id: data.id });
        route.replaceChildren();
        const result = steps ?? alternatives;
        if (!result?.length) route.append(node("p", steps ? "已在目标地图。" : "当前条件下没有找到路线。", "detail"));
        if (!steps && alternatives) route.append(node("p", "满足所列条件后，可尝试以下路线。", "detail"));
        for (const step of result || []) {
          const trigger = ["确定键", "玩家接触", "事件接触"][step.trigger];
          const choices = step.choices.length ? ` · 选择「${step.choices.join(" → ")}」` : "";
          const position = `${step.fromName} (${step.x}, ${step.y})`;
          route.append(row(node("b", `${position} · ${step.eventName || `事件 #${step.eventId}`}`),
            node("span", `第 ${step.page} 页 · ${trigger}${choices} → ${step.toName} (${step.arrival.join(", ")})`, "detail")));
          if (step.landing) route.append(node("p", `传送坐标 (${step.landing.join(", ")})，事件走位后到 (${step.arrival.join(", ")})`, "detail"));
          appendRouteInstructions(route, step);
        }
        if (walkToken) {
          const label = steps[0].entrance.transport ? "乘载具到首个入口" : "步行到首个入口";
          route.append(button(label, () => command("map-route-walk", "", { token: walkToken })));
        }
        if (walkToken && canFollow && steps.length > 1) {
          route.append(button("跟随整条路线", () => command("map-route-walk", "", { token: walkToken, follow: true })));
        }
        if (limited) route.append(node("p", "部分地图或指令无法校验。", "detail"));
      } catch (failure) {
        route.replaceChildren(node("p", failure.message, "detail"));
      } finally { plan.disabled = false; }
    };
    const x = input(data.id === info.map ? info.x : 0, "number", 0);
    const y = input(data.id === info.map ? info.y : 0, "number", 0);
    if (kind === "maps") {
      const split = splitTool("地图事件详情");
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
          split.detail.append(row(button("传送至事件", () =>
            command("transfer", "", { id: data.id, x: event.x, y: event.y }))));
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
        if (!total) rows.append(node("p", "没有匹配的地图事件。", "detail"));
        if (selected) select(selected);
        else split.detail.replaceChildren(node("p", "从左侧选择事件。", "detail"));
      }
      query.oninput = () => load().catch(failure => error(failure.message));
      if (!mapQuery) split.list.append(field("搜索此地图事件", query));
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
    const show = node("button", kind === "maps" ? "打开事件迷你地图" : "地图事件列表");
    show.type = "button";
    show.onclick = () => kind === "maps" ? openToolTab("mapEx") : selectTool("maps");
    const mapHeader = row(name, field("X", x), field("Y", y), show, plan,
      button(info.through ? "关闭穿墙" : "开启穿墙", () => command("option", "through", { value: !info.through })),
      button("传送", () =>
        command("transfer", "", { id: data.id, x: x.valueAsNumber, y: y.valueAsNumber })));
    if (kind === "maps" && data.id === info.map && !info.battle) {
      for (const [type, label] of [["switch", "切换地图条件开关"], ["self", "切换地图独立开关"]]) {
        mapHeader.append(button(label, () => {
          if (confirm(`切换「${data.name}」事件引用的全部${type === "self" ? "独立开关" : "条件开关"}？`)) {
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
    const inspect = node("button", "查看条件");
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
          const caption = [`第 ${page.page} 页`, page.trigger, eventPageStatus(page)].filter(Boolean).join(" · ");
          details.append(node("b", caption));
          for (const condition of page.conditions) {
            const description = node("span", eventConditionText(condition), "detail");
            if (condition.toggle) details.append(row(description, button(`切换 ${condition.label}`, () =>
              toggle(condition.toggle.kind, condition.toggle.key))));
            else details.append(description);
          }
          if (!inMapDetail) details.append(eventPagePreview(info.map, data.id, pages.length, page.page, "local"));
          if (page.satisfied === false && page.conditions.some(condition => condition.satisfied === false)) {
            details.append(row(button(`满足第 ${page.page} 页条件`, async () => {
              if (!confirm(`调整「${data.name}」第 ${page.page} 页的未满足条件？`)) return;
              const result = await command("event-satisfy-page", "", { id: data.id, mapId: info.map, page: page.page });
              if (!result.satisfied) throw new Error("事件页仍有未满足的条件");
            })));
          }
        }
        const setAll = value => async () => {
          if (confirm(`将此事件的独立开关 A–D ${value ? "全部开启" : "全部关闭"}？`)) {
            await command("event-self-switches", "", { id: data.id, mapId: info.map, value });
          }
        };
        const toggleActions = row();
        if (pages.some(page => page.conditions.some(condition => condition.toggle?.kind === "switch"))) {
          toggleActions.append(button("切换引用的条件开关", () => toggle("switch")));
        }
        if (pages.some(page => page.conditions.some(condition => condition.toggle?.kind === "self"))) {
          toggleActions.append(button("切换引用的独立开关", () => toggle("self")));
        }
        if (toggleActions.childElementCount) details.append(toggleActions);
        details.append(row(button("开启 A–D", setAll(true)), button("关闭 A–D", setAll(false))));
        details.hidden = false;
      } catch (failure) { error(failure.message); }
      finally { inspect.disabled = false; }
    };
    if (inMapDetail) entry.append(row(inspect));
    else {
      entry.append(row(name, node("span", `(${data.x}, ${data.y})`), inspect,
        button("传送", () => command("event-transfer", "", { id: data.id, mapId: info.map }))));
      if (data.note) entry.append(node("p", data.note, "detail"));
    }
    entry.append(details);
    return entry;
  }
  if (kind === "commonEvents") {
    const open = node("button", "事件解释器");
    open.type = "button";
    open.onclick = () => openEventPage(info.map, { ...data, pages: 1 }, 1, "common");
    const entry = row(open, name, node("span", `${data.length} 条指令`, "detail"), button("运行", async () => {
      if (confirm(`运行 ${data.name}？公共事件可能改变游戏进度。`)) await command("common-event", "", { id: data.id });
    }));
    entry.classList.add("tool-common-row");
    return entry;
  }
  if (kind === "formation") {
    if (!data.value) return row(name, button("加入", () => command("set", kind, { id: data.id, value: true })));
    const position = input(data.position, "number", 1);
    return row(name, field("顺序", position), button("应用", () => set(kind, position, { id: data.id })),
      button("离队", () => command("set", kind, { id: data.id, value: false })));
  }
  if (kind === "classes") {
    return row(name, data.active ? node("span", "当前职业", "detail") :
      button("切换", () => command("set", kind, { id: data.id, actor: actorId, keepExp: keepClassExp })));
  }
  if (kind === "parameters") {
    const value = input(data.value, "number", data.min, data.max);
    const values = row(name, field("当前值", value),
      button("设置当前值", () => set(kind, value, { id: data.id, actor: actorId })));
    if (data.bonus !== null) {
      const bonus = input(data.bonus, "number", -1000000, 1000000);
      values.append(field("加算值", bonus), button("设置加算值",
        () => set(kind, bonus, { id: data.id, actor: actorId, field: "bonus" })));
    }
    return values;
  }
  if (kind === "states") {
    const change = button(data.value ? "移除状态" : "添加状态",
      () => command("set", kind, { id: data.id, actor: actorId, value: !data.value }));
    const battleOnly = data.battleOnly && !info.battle;
    if (battleOnly && !data.value) change.disabled = true;
    return row(name, node("span", data.value ? "已添加" : "未添加", "detail"),
      ...(data.battleOnly ? [node("span", "仅限战斗", "detail")] : []), change);
  }
  if (kind === "skills") {
    const learned = checked(data.value);
    return row(name, field("当前值", learned), button("应用", () => set(kind, learned, { id: data.id, actor: actorId })));
  }
  return row(name);
}

function renderValueTable(kind, entries, title = sections[kind]) {
  const executeRow = execute;
  const writes = pendingValueWrites;
  const rowCommand = (action, values) => executeRow({ action, section: kind, ...values });
  const table = node("table", "", "tool-value-table");
  table.setAttribute("aria-label", title);
  const head = table.createTHead().insertRow();
  const inventory = inventorySections.includes(kind);
  const split = inventory ? splitTool("所选物品详情") : null;
  const choices = new Map();
  let activeChoice;
  const binary = kind === "switches" || kind === "selfSwitches";
  for (const label of ["锁定", "名称", binary ? "开" : inventory ? "数量" : "值"]) {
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
      valueCell.append(node("span", "复杂值", "detail"));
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
        if (!value.checkValidity() || !Number.isSafeInteger(value.valueAsNumber)) throw new Error("请输入有效的整数。");
        return value.valueAsNumber;
      }
      if (!complex) return value.value;
      let next;
      try { next = copyLockVariable(JSON.parse(value.value)); }
      catch { throw new Error("请输入有效的 JSON。"); }
      if (next === undefined) throw new Error("变量的数据类型或大小超出支持范围。");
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
    value.setAttribute("aria-label", complex ? "当前值 JSON" : "当前值");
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
      value.title = complex ? "Ctrl+Enter 保存，Esc 撤销本次编辑" : "回车保存，Esc 撤销本次编辑";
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
      lock.setAttribute("aria-label", `锁定 #${data.id} ${data.name}`);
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
      editor.append(bilingualName("h3", data, namePrefix), node("p", data.description || "没有说明。", "detail"), field("数量", value));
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
          const max = node("button", "最大数量");
          max.type = "button";
          max.onclick = () => setAmount(data.max);
          options.append(max);
        }
      }
      if (inventory) editor.append(options);
      else {
        quick.append(node("summary", "快捷数值"), options);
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
  else split.detail.append(node("p", "从左侧选择条目。", "detail"));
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
            if (!valid) throw new Error("请输入有效的角色数值。");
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
  for (const [key, label] of [["name", "角色名"], ["nickname", "昵称"]]) {
    const control = input(member[key], "text");
    control.maxLength = 100;
    addField(key, label, control);
  }
  addField("profile", "描述");
  if (classes.length) {
    const career = document.createElement("select");
        career.append(...classes.map(entry => option(entry.id, bilingualText(entry, `${entry.id} · `))));
    career.disabled = info.battle;
    addField("classId", "职业", career);
  } else addField("className", "职业");
  for (const [key, label, max] of [["level", "等级", "maxLevel"], ["exp", "经验", "nextExp"],
    ["hp", "HP", "maxHp"], ["mp", "MP", "maxMp"], ["tp", "TP", "maxTp"]]) {
    addField(key, label, input(member[key], "number", key === "level" ? 1 : 0), max);
  }
  return { form, update };
}

async function renderActorBrowser(info, version) {
  const { workspace, list, detail } = splitTool("角色详情");
  workspace.classList.add("tool-actor-browser");
  const query = input(actorQuery, "search");
  query.placeholder = "搜索角色";
  query.setAttribute("aria-label", "搜索角色");
  const entries = node("div", "", "tool-actor-roster");
  const heading = node("div", "", "tool-actor-list-heading");
  heading.append(node("span", "在队伍中"), query);
  list.append(heading, entries);
  let request = 0;
  let searchRequest = 0;
  const updateRow = (pick, checkbox, id, name) => {
    pick.textContent = `#${id}${name ? ` ${name}` : ""}`;
    checkbox.setAttribute("aria-label", `${pick.textContent} 在队伍中`);
  };
  async function select(id) {
    const current = ++request;
    actorId = id;
    for (const pick of list.querySelectorAll(".tool-pick")) pick.setAttribute("aria-pressed", String(Number(pick.dataset.id) === id));
    detail.replaceChildren(node("p", "正在读取角色。", "detail"));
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
      const toggle = node("button", "属性");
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
        table.setAttribute("aria-label", "角色属性");
        const header = table.createTHead().insertRow();
        for (const label of ["名称", "当前值", "加值", "快捷调整"]) {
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
                if (!valid) throw new Error("请输入有效的整数。");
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
          value.setAttribute("aria-label", bonus ? `${entry.name} 加值` : `${entry.name} 当前值`);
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
        const open = node("button", sections[kind]);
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
    if (!total) entries.append(node("p", "没有匹配的角色。", "detail"));
  }
  detail.append(node("p", "选择角色后即可编辑。", "detail"));
  content.append(workspace);
  query.oninput = () => { actorQuery = query.value; void load().catch(failure => error(failure.message)); };
  await Promise.all([load(), ...(actorId === undefined ? [] : [select(actorId)])]);
}

function openActorOverlay(workspace, kind, id, info, trigger) {
  const overlay = node("dialog", "", "tool-actor-overlay");
  overlay.setAttribute("aria-label", sections[kind]);
  const query = input("", "search");
  const owned = checked(false);
  const close = node("button", "关闭");
  close.type = "button";
  close.onclick = () => overlay.close();
  const results = node("div", "", "tool-actor-entries");
  const notice = node("p", "", "detail");
  notice.setAttribute("role", "status");
  overlay.append(row(field("搜索", query), field("只显示已拥有", owned), close), notice, results);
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
        const label = `${bilingualText(entry, `${entry.id}. `)}${kind === "states" && entry.battleOnly ? "（仅限战斗）" : ""}`;
        results.append(row(field(label, active), ...(entry.description ? [node("span", entry.description, "detail")] : [])));
      }
      if (!total) results.append(node("p", "没有匹配的条目。", "detail"));
    } catch (failure) { if (request === sequence && overlay.open) notice.textContent = failure.message; }
  }
  query.oninput = owned.onchange = () => { void load(); };
  void load();
}

function renderMap(container, map, x, y, id) {
  const viewport = node("div", "", "map-viewport");
  viewport.tabIndex = 0;
  viewport.setAttribute("aria-label", "地图预览，可以滚动查看");
  const target = document.createElement("canvas");
  const scale = Math.min(640 / map.width, 420 / map.height);
  target.width = Math.max(1, Math.round(map.width * scale));
  target.height = Math.max(1, Math.round(map.height * scale));
  target.setAttribute("aria-label", "点击地图格子查看事件");
  const ctx = target.getContext("2d");
  const tileEvents = node("section", "", "tool-list");
  tileEvents.setAttribute("aria-label", "所选区块事件");
  const inspector = node("aside", "", "map-inspector");
  inspector.hidden = true;
  const closeInspector = node("button", "关闭区块");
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
      error("请输入地图范围内的整数坐标。");
      return;
    }
    error();
    inspectedPoint = point;
    const request = ++inspection;
    const label = `区块 (${point.x}, ${point.y})`;
    const status = node("p", `${label} · 正在读取事件`, "detail");
    status.setAttribute("role", "status");
    inspector.hidden = false;
    tileEvents.replaceChildren(status);
    try {
      const { events, total } = await command("map-event-list", "", { id, ...point, offset, includeConditions: true });
      if (request !== inspection || !target.isConnected) return;
      status.textContent = total ? `${label} · ${total} 个事件` : `${label} · 没有事件`;
      for (const event of events) appendMapEvent(tileEvents, event, id, null, map.position ? "local" : "remote", true);
      const navigation = row();
      for (const [title, next] of [["上一页", offset - 30], ["下一页", offset + 30]]) {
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
  const inspectPoint = node("button", "查看坐标事件");
  inspectPoint.type = "button";
  inspectPoint.onclick = () => inspectTile();
  controls.append(inspectPoint);
  if (map.drawTiles) {
    const toggleTiles = node("button", "显示地图图块");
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
  if (map.passable) controls.append(field("显示通行标记", showPassage));
  const routes = node("div", "", "tool-list");
  routes.hidden = true;
  let transferListOpen = false;
  function visibleTransfers() {
    return map.transfers.routes.filter(route =>
      (!activeOnly.checked || route.active) && (showTransfers.checked || (showHidden.checked && route.hidden)));
  }
  if (map.transfers?.routes.length || map.transfers?.limited) {
    const transferList = node("button", "传送点列表");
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
    controls.append(field("显示传送点", showTransfers), field("仅显示生效页", activeOnly));
    if (map.transfers.routes.some(route => route.hidden)) controls.append(field("可能的隐藏入口", showHidden));
    function showRoutes() {
      routes.hidden = !transferListOpen && !showTransfers.checked && !showHidden.checked;
      transferList.setAttribute("aria-expanded", String(!routes.hidden));
      routes.replaceChildren(node("p", "绿色是当前事件页，黄色是未生效的事件页。", "detail"));
      const entries = showTransfers.checked || showHidden.checked ? visibleTransfers() :
        map.transfers.routes.filter(route => !activeOnly.checked || route.active);
      for (const route of entries) {
        const dest = route.destination;
        const refs = route.variableIds;
        const destination = dest ? `前往 ${dest.name || `地图 #${dest.mapId}`} (${dest.x}, ${dest.y})` : "";
        const variableNote = refs ? `地图/X/Y 变量 #${refs.join(" / #")}` : "";
        const state = route.active ? "当前事件页" : "未生效";
        const locate = node("button", "选中入口坐标");
        locate.onclick = () => {
          x.value = route.x;
          y.value = route.y;
          draw();
        };
        const entry = row(node("b", `${route.name || `事件 #${route.id}`} · 第 ${route.page} 页 · (${route.x}, ${route.y})`),
          node("span", [destination, variableNote].filter(Boolean).join(" · "), "detail"),
          node("span", state, "detail"), locate);
        if (dest || refs) entry.append(button("前往目标", async () => {
          if (refs) await command("transfer-variables", "", { variableIds: refs });
          else await command("transfer", "", { id: dest.mapId, x: dest.x, y: dest.y });
          return { close: true };
        }));
        routes.append(entry);
        for (const requirement of route.requirements) routes.append(node("p", describeRouteChange(requirement), "detail"));
      }
      if (map.transfers.limited) routes.append(node("p", "地图事件较多，已显示能读取的前一批入口。", "detail"));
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
    const update = node("button", "刷新位置");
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
    controls.append(update, field("自动刷新位置", live), field("跟随玩家", followPlayer));
  }
  const arrivalList = node("div", "", "tool-list");
  const arrivalRows = node("div", "", "tool-list");
  const arrivalStatus = node("p", "", "detail");
  arrivalStatus.setAttribute("role", "status");
  const scanArrivals = node("button", "查找传送落点");
  let arrivalOffset = 0;
  let arrivalLimited = false;
  const arrivalKeys = new Set();
  function selectPoint(label, px, py) {
    const locate = node("button", label);
    locate.type = "button";
    locate.onclick = () => { x.value = px; y.value = py; draw(); };
    return locate;
  }
  if (map.start) arrivalRows.append(row(node("b", `新游戏起点 (${map.start.join(", ")})`),
    selectPoint("选中起点坐标", ...map.start)));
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
        const pageName = arrival.active ? "当前事件页" : "未生效页";
        const variables = arrival.variableIds ? " · 按查询时的变量计算" : "";
        arrivalRows.append(row(node("b", `落点 ${point}`), node("span",
          `${arrival.mapName} (${arrival.x}, ${arrival.y}) · ${arrival.name || `事件 #${arrival.id}`} 第 ${arrival.page} 页`,
          "detail"), node("span", `${pageName}${variables}`, "detail"),
        selectPoint("选中落点坐标", arrival.targetX, arrival.targetY)));
      }
      const status = arrivalOffset === null ? "已查完" : `已查询 ${arrivalOffset} 张地图`;
      arrivalStatus.textContent = `${status}，找到 ${arrivals.length} 条传送落点。${arrivalLimited ? "部分地图或事件无法完整读取。" : ""}`;
      scanArrivals.hidden = arrivalOffset === null;
      scanArrivals.textContent = "继续查找";
      draw();
    } catch (failure) { error(failure.message); }
    finally { scanArrivals.disabled = false; }
  };
  showArrivals.onchange = () => {
    arrivalList.hidden = !showArrivals.checked;
    draw();
  };
  controls.append(field("显示落点与起点", showArrivals));
  arrivalList.hidden = true;
  arrivalList.append(node("p", "紫框是传送落点，粉色方块是新游戏起点。", "detail"), arrivalRows, scanArrivals, arrivalStatus);
  const legend = "黄色是地图事件，蓝色是当前位置，白框是传送目标。";
  const passageLegend = map.passable ? " 红色区块不可通行，红线标记被挡住的方向。" : " 当前地图没有通行标记。";
  const workspace = node("div", "", "map-workspace");
  const mapView = node("div", "", "map-view");
  const menu = node("details", "", "tool-map-controls");
  menu.append(node("summary", "地图控制"), controls);
  mapView.append(viewport, row(node("span", legend + passageLegend, "detail"), field("缩放", zoom)));
  inspector.append(row(node("b", "区块事件"), closeInspector), tileEvents);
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
  const run = node("button", "运行游戏脚本");
  const read = node("button", "刷新控制台");
  const clear = node("button", "清空控制台");
  async function update(action) {
    for (const button of [run, read, clear]) button.disabled = true;
    try {
      error();
      const { rows } = await execute({ action, source: source.value });
      if (generation !== version) return;
      const names = { input: ">", result: "←", error: "错误", warn: "警告" };
      output.value = rows.map(({ level, text }) => `${names[level] || "日志"} ${text}`).join("\n");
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
  content.replaceChildren(field("游戏 JavaScript", source), row(run, read, clear), field("控制台输出", output),
    node("p", "命令在当前游戏页面运行，日志随本次游玩结束而清除。", "detail"));
  await update("game-console-log");
}

async function renderPlayBackups(version) {
  const { backups } = await listPlayBackups();
  if (version !== generation) return;
  const rows = backups.filter(item => item.members.some(key => /^file\d+$/.test(key)));
  content.replaceChildren(node("p", "读取备份会替换当前游玩的进度。", "detail"));
  if (!rows.length) {
    content.append(node("p", "还没有可读取的进度备份。", "detail"));
  }
  for (const record of rows) {
    const slot = document.createElement("select");
    for (const key of record.members.filter(key => /^file\d+$/.test(key))) {
      slot.append(option(key, key === "file0" ? "自动存档" : `存档 ${key.slice(4)}`));
    }
    content.append(row(node("b", backupTitle(record)), field("备份槽位", slot),
      button("读取备份到当前游玩", () => {
        if (confirm("读取所选备份？当前游玩进度会被替换。")) return readPlayBackup(record.id, slot.value);
      })));
  }
  const archive = document.createElement("select");
  archive.setAttribute("aria-label", "MTool 备份文件");
  const archiveRow = row(field("MTool 备份文件", archive));
  archiveRow.hidden = true;
  const status = node("p", "", "detail");
  status.setAttribute("role", "status");
  let folder = null;
  let sequence = 0;
  const read = button("读取 MTool 备份到当前游玩", () => {
    if (archive.value && confirm("读取所选 MTool 备份？当前游玩进度会被替换。")) {
      return readMToolBackup(folder, archive.value);
    }
  });
  archiveRow.append(read);
  async function lookup(options = {}) {
    const request = ++sequence;
    archiveRow.hidden = true;
    status.textContent = "正在读取 MTool 备份…";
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
      status.textContent = archives.length ? `找到 ${archives.length} 份 MTool 备份。` : "没有找到 MTool 备份 ZIP。";
      if (limited) status.textContent += "可选择更具体的备份目录。";
    } catch (failure) {
      if (version === generation && request === sequence) status.textContent = failure.message;
    }
  }
  const controls = row();
  const attached = node("button", "查找游戏附带的 MTool 备份");
  attached.onclick = () => lookup();
  const remembered = node("button", "打开已记住的目录");
  remembered.onclick = () => lookup({ saved: true });
  controls.append(attached, remembered);
  if (selectMToolFolder) {
    const choose = node("button", "选择并记住备份目录");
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
  for (const [value, label] of [["match", "匹配当前搜索值"], ["changed", "值已变化"], ["unchanged", "值未变化"],
    ["greater", "数值增加"], ["less", "数值减少"]]) mode.append(option(value, label));
  const results = node("div", "", "tool-list");
  const summary = node("p", "", "detail");
  summary.setAttribute("role", "status");
  const selected = document.createElement("select");
  selected.setAttribute("aria-label", "当前数据搜索");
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
  const back = control("撤销上次筛选", () => search("data-search-back", true));
  const close = control("关闭搜索页", async () => {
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
      option(id, `搜索 ${id + 1}${label ? ` · ${label.slice(0, 60)}` : ""}`)));
    selected.value = String(searchId);
    view = locksOnly ? "data-search-locks" : "data-search-page";
    const tab = tabLinks.get("dataSearchSession");
    if (!locksOnly && tab) tab.textContent = `搜索 ${searchId + 1}`;
    back.hidden = !data.canBack || view === "data-search-locks";
    summary.textContent = `${view === "data-search-locks" ? "已锁定" : "匹配"} ${data.total} 项${data.limited ? "，搜索范围已达上限" : ""}`;
    results.replaceChildren();
    for (const item of data.rows) {
      const value = item.type === "boolean" ? checked(item.value) : input(item.value, item.type === "number" ? "number" : "text");
      if (item.type === "number") value.step = "any";
      if (item.type === "string") value.maxLength = 1000;
      const write = locked => execute({ action: "data-search-set", searchId, id: item.id, locked,
        value: item.type === "boolean" ? value.checked : item.type === "number" ? value.valueAsNumber : value.value });
      const actions = row(node("code", item.path.join(" › ")), field("值", value),
        control("应用", async () => { await write(item.locked || undefined); await search(); }),
        control(item.locked ? "解除锁定" : "锁定", async () => { await write(!item.locked); await search(); }));
      results.append(actions);
    }
    if (page || (page + 1) * 40 < data.total) {
      const backPage = control("上一页", () => { page--; return search(); });
      const nextPage = control("下一页", () => { page++; return search(); });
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
  const newSearch = control("打开新的搜索", () => {
    pendingDataSearch = "data-search-new";
    openToolTab("dataSearchSession");
  });
  const resume = control("继续已有搜索", () => openToolTab("dataSearchSession"));
  if (locksOnly) {
    content.replaceChildren(row(newSearch, resume), summary, results);
    await search();
    return;
  }
  content.replaceChildren(row(field("当前数据搜索", selected), newSearch, close),
    row(field("搜索游戏中的值", query), field("全匹配", exact), field("包含插件全局数据", plugins),
      control("开始新搜索", () => search("data-search-start", true))),
    row(field("筛选已有结果", mode), control("继续筛选", () => search("data-search-refine", true)), back,
      control("查看已锁定的数据", () => selectTool("dataSearch"))), summary, results);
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
  const labels = { variables: "变量", switches: "开关" };
  function load({ sections, locks }) {
    const counts = sections.map(section => `${locks.filter(entry => entry.section === section).length} 项${labels[section]}`);
    if (confirm(`应用 ${counts.join("、")}锁定？将替换这些类别中现有的锁定。`)) {
      return command("lock-preset-apply", "", { sections, locks });
    }
  }
  return row(field("MTool 变量和开关锁定文件", files),
    button("一并导入 MTool 锁定", async () => {
      const picked = [...files.files];
      if (picked.some(file => /\.zip$/i.test(file.name))) {
        if (picked.length !== 1 || picked[0].size > 2 * mtoolLockLimit + 64 * 1024) throw new Error("请选择一份 MTool 锁定 ZIP。");
        await load(await lockPreset({ archive: picked[0] }));
        return;
      }
      if (!picked.length || picked.length > 2) throw new Error("请选择 varLock.json 或 swLock.json。");
      const sections = [];
      const locks = [];
      for (const file of picked) {
        const section = Object.keys(mtoolLockFiles).find(kind => mtoolLockFiles[kind].toLowerCase() === file.name.toLowerCase());
        if (!section || sections.includes(section) || file.size > mtoolLockLimit) throw new Error("请选择 varLock.json 或 swLock.json。");
        try { locks.push(...importMToolLocks(await file.text(), section)); }
        catch { throw new Error(`无法读取 ${file.name}。`); }
        sections.push(section);
      }
      await load({ sections, locks });
    }),
    button("读取附带的 MTool 锁定", async () => load(await lockPreset({ mtool: "pair" }))),
    button("导出 MTool 锁定 ZIP", async () => {
      const { locks } = await command("lock-preset-read");
      const portable = locks.filter(lock => Object.hasOwn(mtoolLockFiles, lock.section));
      downloadLockData(await lockPreset({ exportArchive: portable }), "MTool-locks.zip");
    }));
}

function lockFiles(kind) {
  const file = document.createElement("input");
  file.type = "file";
  file.accept = ".json,application/json";
  file.hidden = true;
  const name = mtoolLockFiles[kind];
  file.setAttribute("aria-label", name);
  const load = locks => {
    if (confirm(`应用 ${locks.length} 项 MTool 锁定？此类现有锁定将被替换。`)) {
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
      if (generation === version) error(failure.message === "mtool-lock-format" ? "无法读取此类型的 MTool 锁定文件。" : failure.message);
    }
  };
  const save = button("保存锁定状态", async () => {
    const { locks } = await command("lock-preset-read");
    downloadLockData(new Blob([exportMToolLocks(locks, kind)], { type: "application/json" }), name);
    return { keepOpen: true };
  });
  const read = node("button", "读取锁定状态");
  read.type = "button";
  read.onclick = () => file.click();
  return [save, read, button("读取游戏附带的锁定文件", async () => load((await lockPreset({ mtool: kind })).locks)), file];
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
    const open = node("button", "编辑");
    open.type = "button";
    open.setAttribute("aria-label", `编辑字段 ${key}`);
    open.onclick = () => navigate(route);
    if (value && typeof value === "object") {
      const branch = node("details", "", "json-branch");
      const array = Array.isArray(value);
      const size = array ? value.length : Object.keys(value).length;
      const summary = node("summary");
      summary.append(heading, `: ${array ? "[" : "{"} ${size} 项 ${array ? "]" : "}"}`);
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
    range.append(node("summary", `${start + 1}–${Math.min(start + block, keys.length)} 项`), children);
    range.addEventListener("toggle", () => {
      if (!range.open || children.childElementCount) return;
      for (const key of keys.slice(start, start + block)) add(children, key);
    });
    parent.append(range);
  }
}

async function renderGameDataEditor(version) {
  const part = document.createElement("select");
  part.setAttribute("aria-label", "要编辑的游戏数据");
  for (const [key, label] of [["contents", "当前进度"], ["config", "游戏配置"], ["global", "读档索引"]]) {
    part.append(option(key, label));
  }
  const editor = document.createElement("textarea");
  editor.rows = 16;
  editor.spellcheck = false;
  editor.wrap = "off";
  editor.setAttribute("aria-label", "游戏数据 JSON");
  const sourceView = node("div", "", "tool-json-editor");
  const highlight = node("pre", "", "tool-json-highlight");
  highlight.setAttribute("aria-hidden", "true");
  sourceView.append(highlight, editor);
  const mode = document.createElement("select");
  mode.setAttribute("aria-label", "数据编辑方式");
  mode.append(option("json", "JSON 文本"), option("tree", "按结构编辑"));
  mode.value = "tree";
  const tree = node("div", "", "tool-list");
  let path = [];
  const history = [];
  const future = [];
  const status = node("p", "", "detail");
  status.setAttribute("role", "status");
  const load = node("button", "刷新当前游戏数据");
  const apply = node("button", "应用此部分");
  const applyAll = node("button", "应用已修改部分");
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
    const back = navigate("返回上一级", () => selectPath(path.slice(0, -1)));
    back.disabled = !path.length;
    const undo = navigate("撤销结构修改", () => {
      future.push(drafts[part.value]);
      updateText(history.pop());
    });
    const redo = navigate("重做结构修改", () => {
      history.push(drafts[part.value]);
      updateText(future.pop());
    });
    undo.disabled = !history.length;
    redo.disabled = !future.length;
    const search = input("", "text");
    search.maxLength = 100;
    const matches = node("div", "", "tool-list");
    const find = navigate("查找字段", () => {
      const query = search.value.trim().toLowerCase();
      if (!query) throw new Error("请输入要查找的字段名或值。");
      matches.replaceChildren();
      let visited = 0;
      function collect(value, route) {
        if (++visited > 20000 || matches.childElementCount >= 80) return;
        const object = value && typeof value === "object";
        if (route.length && (String(route.at(-1)).toLowerCase().includes(query) ||
            (!object && String(value).toLowerCase().includes(query)))) {
          matches.append(row(node("code", route.join(" › ")),
            navigate("转到字段", () => selectPath(route))));
        }
        if (object && route.length < 32) {
          for (const key of Object.keys(value)) {
            if (visited >= 20000 || matches.childElementCount >= 80) break;
            collect(value[key], [...route, key]);
          }
        }
      }
      collect(data, []);
      if (!matches.childElementCount) matches.append(node("p", "没有匹配的字段。", "detail"));
      if (visited >= 20000 || matches.childElementCount >= 80) matches.append(node("p", "已达到本次搜索上限。", "detail"));
    });
    tree.append(row(back, node("code", path.join(" › ") || "根节点"), undo, redo), row(field("搜索字段名或值", search), find), matches);
    if (path.length) {
      tree.append(row(
        navigate("导出所选数据", () => {
          const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
          const link = node("a");
          link.download = "游戏数据.json";
          link.href = url;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }),
        navigate("复制所选字段", () => {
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
        navigate("移除所选字段", () => {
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
      const create = navigate(array ? "追加项目" : "插入字段", () => {
        if (busy) return;
        const next = JSON.parse(initial.value);
        if (array) value.push(next);
        else {
          if (Object.hasOwn(value, name.value)) throw new Error("该字段已存在。");
          define(value, name.value, next);
        }
        changeData(data);
      });
      newField.append(node("summary", array ? "添加数组项目" : "添加对象字段"),
        row(...(array ? [] : [field("新字段名", name)]), field("初始 JSON 值", initial), create));
      tree.append(newField);
      const nodes = node("section", "", "tool-json-tree");
      nodes.setAttribute("aria-label", "JSON 树");
      renderJsonNodes(nodes, value, path, selectPath);
      tree.append(nodes);
    } else {
      const draft = input(JSON.stringify(value), "text");
      const change = navigate("修改字段", () => {
        if (!path.length || busy) return;
        const updated = JSON.parse(draft.value);
        const owner = at(data, path.slice(0, -1));
        define(owner, path.at(-1), updated);
        changeData(data);
      });
      tree.append(row(field("字段 JSON 值", draft), change));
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
      status.textContent = snapshot.mapName ? `已读取 ${snapshot.mapName} 的游戏数据。` : "已读取当前游戏数据。";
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
    if (!ready || confirm("重新读取当前游戏数据并替换编辑中的内容？")) void read();
  };
  apply.onclick = async () => {
    const key = part.value;
    if (!confirm("将编辑后的数据应用到当前游戏？")) return;
    busy = true;
    updateControls();
    try {
      error();
      const file = new File([editor.value], `${key}.json`, { type: "application/json" });
      await restoreRawBackup(file, key);
      originals[key] = drafts[key];
      if (version === generation) status.textContent = "已应用。";
    } catch (failure) {
      if (version === generation) error(failure.message);
    } finally {
      busy = false;
      updateControls();
    }
  };
  applyAll.onclick = async () => {
    const changed = Object.fromEntries(Object.entries(drafts).filter(([key, value]) => originals[key] !== value));
    if (!confirm("应用所有已修改的游戏数据？")) return;
    busy = true;
    updateControls();
    try {
      error();
      await applyGameDataDraft(changed);
      Object.assign(originals, changed);
      if (version === generation) status.textContent = "已应用。";
    } catch (failure) {
      if (version === generation) error(failure.message);
    } finally {
      busy = false;
      updateControls();
    }
  };
  content.replaceChildren(row(field("要编辑的游戏数据", part), field("数据编辑方式", mode), load, apply, applyAll), sourceView, tree, status);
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
      if (!rows.length) content.append(node("p", "当前场景没有可切换的滤镜。", "detail"));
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
      const editor = node("section", "正在读取映射。", "tool-gamepad-editor");
      editor.setAttribute("aria-label", "键盘与手柄映射");
      function report() {
        let pads;
        try { pads = Array.from(navigator.getGamepads?.() ?? []).filter(pad => pad?.connected); }
        catch { pads = []; }
        devices.replaceChildren(...(pads.length ? pads.map(pad => row(node("b", pad.id || `手柄 ${pad.index + 1}`),
          node("span", `${pad.buttons.length} 个按键 · ${pad.axes.length} 条轴`, "detail"))) :
          [node("p", "未检测到手柄。连接后按一次手柄按键可让浏览器识别。", "detail")]));
      }
      content.replaceChildren(editor, devices, row(button("重新检测手柄", () => { report(); return { keepOpen: true }; })));
      report();
      await renderControls(editor);
      return;
    }
    if (kind === "eventCommands") {
      if (!selectedEventPage) return;
      const { mapId, event, page, execution, live, source } = selectedEventPage;
      const back = node("button", "关闭解释器");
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
        if (!query) { error("输入事件名称、地图名称或编号。"); return; }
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
            button("传送", async () => {
              await command("transfer", "", { id: event.mapId, x: event.x, y: event.y });
              return { close: true };
            }));
          if (event.note) entry.append(node("p", event.note, "detail"));
          results.append(entry);
        }
        if (!result.events.length) results.append(node("p", "本批地图没有匹配的事件。", "detail"));
        if (result.limited) results.append(node("p", "部分地图数据无法读取。", "detail"));
        if (result.nextCursor) {
          const next = node("button", "继续搜索");
          next.onclick = async () => {
            next.disabled = true;
            try { await searchWorld(query, result.nextCursor); }
            catch (failure) { error(failure.message); }
            finally { next.disabled = false; }
          };
          results.append(next);
        }
      }
      const searchButton = node("button", "搜索全部地图");
      searchButton.onclick = async () => {
        searchButton.disabled = true;
        try { await searchWorld(keyword.value.trim()); }
        catch (failure) { error(failure.message); }
        finally { searchButton.disabled = false; }
      };
      keyword.onkeydown = event => { if (event.key === "Enter" && !event.isComposing) searchButton.click(); };
      content.append(row(field("事件名称或编号", keyword), searchButton), results);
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
      if (data.previewBgm) content.append(row(node("span", data.previewBgm), button("停止试听", () => command("audio-stop"))));
      const filtered = tracks.filter(track => track.toLowerCase().includes(search.value.trim().toLowerCase()));
      if (!filtered.length) content.append(node("p", "没有匹配的曲目。", "detail"));
      filtered.slice(0, 35).forEach(track => content.append(row(node("b", track),
        button("试听", () => command("audio-play", "", { value: track })))));
      if (filtered.length > 35) content.append(node("p", "请按名称进一步筛选。", "detail"));
      return;
    }
    if (kind === "overview") return overview(data, overviewOpen);
    if (!data.ready) {
      content.append(node("p", "请先开始游戏或读档。", "detail"));
      return;
    }
    if (kind === "actors") return await renderActorBrowser(data, version);
    if (kind === "interpreter") {
      const { active } = await command("interpreter");
      if (version !== generation) return;
      if (!active.length) content.append(node("p", "当前没有正在执行的事件。", "detail"));
      for (const item of active) {
        const section = node("section", undefined, "tool-entry");
        const source = { map: "地图", parallel: "并行地图", common: "并行公共", battle: "战斗" }[item.source];
        const line = row(bilingualName("b", item, item.id ? `#${item.id} ` : ""),
          node("span", `${source}${item.depth ? " · 子事件" : ""} · 指令 ${Math.min(item.index + 1, item.length)} / ${item.length}`));
        const open = node("button", "查看指令");
        open.type = "button";
        open.onclick = () => openEventPage(data.map, item, undefined, null, true);
        line.append(open);
        if (item.depth === 0 && item.source === "map") line.append(button("终止事件", async () => {
          if (confirm("终止当前事件？尚未执行的指令会被跳过。")) {
            await command("stop-interpreter", "", { id: item.id, index: item.index, token: item.token });
          }
        }));
        section.append(line);
        content.append(section);
      }
      return;
    }
    const pageActions = [];
    if (inventorySections.includes(kind)) {
      const only = checked(ownedOnly);
      only.onchange = () => { ownedOnly = only.checked; void refresh(); };
      pageActions.push(field("只显示已拥有", only));
    }
    if (["skills", "states", "parameters", "classes"].includes(kind)) {
      const { rows } = await command("list", "actors", { all: true });
      if (version !== generation) return;
      if (!rows.length) { content.append(node("p", "当前没有队伍角色。")); return; }
      const selector = document.createElement("select");
      rows.forEach(item => selector.append(option(item.id, item.name)));
      if (!rows.some(item => item.id === actorId)) actorId = rows[0].id;
      selector.value = actorId;
      selector.onchange = () => { actorId = Number(selector.value); void refresh(); };
      pageActions.push(field("角色", selector));
      if (kind === "classes") {
        const keep = checked(keepClassExp);
        keep.onchange = () => { keepClassExp = keep.checked; };
        pageActions.push(field("切换时保留当前经验", keep));
      }
    }
    const isMap = kind === "maps" || kind === "mapEx";
    const result = await command("list", isMap ? "maps" : kind, { query: isMap ? "" : search.value, actor: actorId, ownedOnly, all: true });
    if (version !== generation) return;
    if (Object.hasOwn(mtoolLockFiles, kind)) pageActions.push(...lockFiles(kind));
    if (isMap && result.rows.length) {
      const picker = document.createElement("select");
      picker.setAttribute("aria-label", "地图");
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
      const mapTop = row(field("地图", picker));
      mapTop.classList.add("tool-map-picker");
      if (mapQuery) mapTop.append(field("搜索此地图事件", mapQuery));
      if (kind === "maps") {
        const cache = node("details", "", "tool-map-controls");
        cache.append(node("summary", "地图缓存"), renderMapCache());
        mapTop.append(cache);
      }
      content.append(mapTop, workspace);
      displayMap();
    } else if (valueSections.includes(kind) && result.rows.length) {
      if (["switches", "variables"].includes(kind) && result.rows.length >= 2) {
        const grid = node("div", "", "tool-value-columns");
        const midpoint = Math.ceil(result.rows.length / 2);
        grid.append(renderValueTable(kind, result.rows.slice(0, midpoint)),
          renderValueTable(kind, result.rows.slice(midpoint), `${sections[kind]}（续）`));
        content.append(grid);
      } else {
        content.append(renderValueTable(kind, result.rows));
      }
    } else {
      content.append(...result.rows.map(item => drawRow(kind, item, data)));
    }
    updateToolbar(pageActions);
    if (result.total === 0) content.append(node("p", "没有匹配的条目。", "detail"));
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
            const source = { dictionary: "词表", live: "实时翻译", missing: "未匹配", disabled: "原文" }[entry.source] ?? entry.source;
            phrases.append(node("p", [source, entry.key, entry.suggestion && entry.suggestion !== entry.translated ?
              `词表译文 ${entry.suggestion}` : ""].filter(Boolean).join(" · "), "detail"));
          }
          line.append(phrases, field("有误？", issue));
          return line;
        }));
        if (!rows.length) list.append(node("p", "还没有对白记录。", "detail"));
        if (auto.checked) get("tools-body").scrollTop = get("tools-body").scrollHeight;
      }
    } catch (failure) {
      if (active() && request === revision) error(failure.message);
    } finally {
      if (active() && request === revision) timer = setTimeout(read, 700);
    }
  }
  const clear = button("清除日志", async () => {
    ++revision;
    try { await command("translation-log-clear"); flagged.clear(); }
    finally { if (active()) void read(); }
    return { keepOpen: true };
  });
  analysis.onchange = () => { previous = ""; void read(); };
  const exportIssues = button("导出标记", () => {
    const rows = latest.filter(entry => flagged.has(entry.text));
    if (!rows.length) throw new Error("请先标记有误的对白。");
    downloadLockData(new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" }), "translation-issues.json");
    return { keepOpen: true };
  });
  updateToolbar([field("自动滚动", auto), field("翻译来源", analysis), exportIssues, clear]);
  content.replaceChildren(list);
  void read();
}

search.oninput = () => { void refresh(); };
get("tools-refresh").onclick = () => { error(); void refresh(); };
get("tools-close").onclick = () => dialog.close();
export function backupTitle(record) {
  const parts = [record.label, new Date(record.at).toLocaleString()];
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
