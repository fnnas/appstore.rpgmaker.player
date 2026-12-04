import { backupTitle, openRuntimeTools } from "./game-tools.js";
import { maxTouchControls, maxTouchProfiles, normalizeTouchLayout, positionTouchControl, touchActions, touchStickDirections } from "./touch-layout.js";
import { createDialogueTextTools } from "./dialogue-text.js";
import { createGamepadMapping } from "./gamepad-mapping.js";
import { matchingControlCodes, translateProtected } from "./translation-protection.js";
import { mcenterLanguages, mcenterSourceLanguages, mcenterProviders } from "./mcenter-filters.js";
import { translationLanguages } from "./translation-languages.js";

const PREFIX = "/app/appstore-rpgmaker-player";
const get = id => document.getElementById(id);
const statusText = get("status");
const libraries = get("library");
const player = get("player");
const originalToggle = get("translation-original");
const dialoguePanel = get("dialogue-panel");
const dialogueToggle = get("dialogue-toggle");
const dialogueLines = get("dialogue-lines");
const touchPanel = get("touch-controls");
const touchCustom = get("touch-custom");
const touchToggle = get("touch-toggle");
const touchPointers = new Map();
const touchSlots = ["上", "左", "下", "右", "冲刺", "取消", "确认"];
const sidebarGroup = ["myFiles", "otherShare", "external", "remote", "favorites", "team"];
let active;
let pendingAuthorization;
let libraryGames = [];
let lastPlayedId = null;
let libraryViewMode = "auto";
const selectedTags = new Set();
let access;

function notify(message = "") {
  statusText.textContent = message;
  statusText.hidden = !message;
}

const errors = {
  authorization: "没有读取权限。请授权游戏目录并检查文件权限。",
  "fnos-api": "无法连接飞牛文件授权服务。",
  login: "请登录飞牛后重新打开游戏库。",
  missing: "游戏文件或目录已移动或删除。",
  "save-conflict": "其他设备已更新存档，请返回游戏库重新打开。",
  backup: "找不到这份存档备份。",
  "backup-empty": "当前游戏没有可以备份的数据。",
  "backup-game-archived": "请重新登记游戏目录后恢复备份。",
  "backup-full": "备份已达 25 份，请先删除一份备份。",
  "backup-index": "备份或当前存档缺少可用的槽位信息。可以恢复整份备份。",
  "translation-format": "词表格式或文件大小不符合要求。",
  "mtool-source-missing": "游戏目录中没有可读取的 MTool 词表记录。",
  "mtool-source-unavailable": "无法找到记录中指向的游戏目录内词表。可以手动选择 JSON。",
  "mtool-library-format": "无法读取 MTool 游戏库记录，请检查 .gljson 或游戏库 ZIP。",
  "mtool-library-file": "找不到可读取的 MTool 记录或封面。",
  "mtool-library-match": "目标游戏已发生变化，请重新匹配 NAS 游戏目录。",
  "autosave-policy": "请选择有效的自动存档间隔和槽位。",
  "translation-source-changed": "翻译文件已更换，请重新打开翻译设置。",
  "translation-content-changed": "词表内容已更新，请重新预览。",
  "translation-rules": "请填写有效的翻译修正规则。最多可以保存 48 条。",
  "translation-rules-csv": "此规则无法用 MTool 的三个 CSV 字段无损表示。",
  "mcenter-format": "该文件的 MCenter 合集格式不正确，或超过 1 MiB。",
  "mcenter-file": "游戏目录中没有可读取的 CollData.json。",
  "mcenter-selection": "所选合集条目无效，请重新检查。",
  "mcenter-changed": "合集内容已更新，请重新打开面板后选择。",
  "mcenter-catalog": "无法连接 MTool Center 公开目录，请稍后重试。",
  "mcenter-catalog-file": "公开目录中找不到这项内容。",
  "mcenter-catalog-size": "该合集的大小或引用数量超过支持范围。",
  "mcenter-library-size": "已启用的合集、修正规则或脚本超过容量上限。",
  "mcenter-export": "当前没有可导出的合集条目或本地修正规则。",
  "mcenter-script": "请填写脚本名称和内容。脚本最大支持 96 KiB。",
  "mcenter-collection": "请填写合集名称，并选中至少一份已安装合集或本地修正规则。",
  "translation-busy": "翻译服务正忙，请稍后重试。",
  "translation-service": "翻译服务暂时不可用。",
  "translation-language": "所选服务不支持该翻译语言组合。",
  "translation-cache-changed": "翻译缓存已在其他操作中清除，请重新生成。",
  "translation-cache-full": "翻译缓存空间已满，请清除不再使用的语言缓存。",
  "translation-terms": "请填写不同的原文名词和有效译名。每份词表最多保存 120 项。",
  "library-view": "无法保存这个显示方式。",
  "save-size": "存档超过容量限制。",
  "save-format": "游戏提交了无法识别的存档。",
  "native-save-zip": "无法读取存档 ZIP，或其中没有匹配当前引擎的存档文件。",
  "mtool-save-file": "找不到可读取的 MTool 存档备份。",
  "mtool-backup-directory": "找不到可读取的已记住目录，请重新选择 MTool 备份目录。",
  "mtool-save-engine": "当前引擎暂不支持这项 MTool 存档操作。",
  "mtool-save-format": "此 MTool 存档备份的 JSON 结构无效，或与当前引擎不符。",
  "native-save-index": "导入进度时，请同时选择同一存档目录里的 global 文件。",
  "import-source": "找不到可导入的原存档。",
  font: "找不到已选的游戏字体。",
  "font-format": "无法读取该字体，请选择有效的 TTF 或 OTF 文件。",
  "font-family": "请输入有效的字体名称。",
  "font-size": "游戏字体不能超过 12 MiB。",
  "cover-format": "请选择有效的 PNG、JPEG 或 WebP 图片。",
  "cover-size": "游戏封面不能超过 6 MiB。",
  "library-metadata": "名称最多 120 个字符，备注最多 2000 个字符，最多可添加 12 个标签。",
  "file-manager": "请从飞牛桌面打开游戏库后使用文件管理器。",
  "control-format": "按键映射无效，最多可保存 64 项。",
  "control-profile-name": "请输入不重复的方案名称，最多 40 个字符。",
  "control-profiles-full": "最多可保存 20 个手柄映射方案。",
  "control-profiles-conflict": "映射方案已在其他窗口更新，请重新打开手柄页。",
  "touch-layout": "请检查位置、尺寸、透明度和死区设置，自定义布局可保存 1 至 16 个控件。",
  "touch-profile-name": "已有同名触屏布局，请更换名称。",
  "touch-profiles-full": "每款游戏最多保存 8 套触屏布局。",
  "touch-profiles-conflict": "触屏布局已在其他窗口更新，请重新打开游戏设置。",
  "lock-preset": "锁定方案无效。变量、开关和其他项目各最多 256 项。",
  "mtool-lock-format": "无法读取此类型的 MTool 锁定文件。",
  "mtool-lock-file": "游戏目录中没有相应的 MTool 锁定文件。",
  "play-preset": "游玩方案无效。",
  "too-large": "游戏资源超过 128 MiB。",
  game: "该游戏不在当前账号的游戏库中。",
  "listener-config": "请输入有效的监听 IP 地址和 1024 至 65535 之间的端口。",
  "listener-bind": "无法监听此地址和端口。请确认地址属于 NAS 且端口未被占用。",
  "listener-inactive": "端口监听当前未启用。",
  "listener-busy": "端口访问达到会话上限，请稍后重试。",
  internal: "游戏库遇到错误。请查看应用日志。"
};

async function api(route, body) {
  const response = await fetch(`${PREFIX}/api/${route}`, body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

const showError = error => notify(errors[error.message] || error.message);
function description(result) {
  switch (result.status) {
    case "unsupported": return `此游戏可能是 RPG Maker ${result.engine}，当前版本暂不支持运行。`;
    case "ambiguous": return `游戏包含多种 RPG Maker 版本标记（${result.engines.join("、")}），无法确定版本。`;
    case "incomplete": return `已识别为 RPG Maker ${result.engine}，但缺少可播放的网页入口或数据。`;
    case "archive": return result.split ? "发现分卷压缩包。请将所有分卷放在同一目录，从首个分卷解压后添加解压目录。"
      : "只发现压缩包。请先解压，再添加包含游戏文件的目录。";
    case "missing": return errors.missing;
    default: return "未能识别此目录中的 RPG Maker 游戏。";
  }
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function applyLibraryFilter() {
  const requireAll = get("game-tag-match").value === "all";
  const engine = get("game-engine-filter").value;
  const query = get("game-search").value.trim().toLowerCase();
  const matches = new Set(libraryGames.filter(game => {
    const tags = (game.tags || []).map(tag => tag.toLowerCase());
    const matchTag = !selectedTags.size || (requireAll ?
      [...selectedTags].every(tag => tags.includes(tag)) : tags.some(tag => selectedTags.has(tag)));
    const matchName = !query || [game.title, game.originalTitle, game.directory, game.engine, game.comment, ...(game.tags || [])]
      .some(text => text?.toLowerCase().includes(query));
    return matchTag && matchName && (!engine || game.engine === engine);
  }).map(game => game.id));
  for (const tile of libraries.querySelectorAll(".game")) tile.hidden = !matches.has(tile.dataset.gameId);
  const noResults = get("game-filter-empty");
  if (noResults) noResults.hidden = matches.size > 0;
  get("game-clear-filters").hidden = !query && !selectedTags.size && !engine;
  get("game-tag-filter").querySelector("summary").textContent = selectedTags.size ? `标签（${selectedTags.size}）` : "标签";
  get("game-count").textContent = matches.size === libraryGames.length ?
    `${matches.size} 款` : `${matches.size} / ${libraryGames.length} 款`;
}

function renderResumeGame() {
  const button = get("resume-game");
  const game = libraryGames.find(item => item.id === lastPlayedId);
  button.hidden = !game;
  button.textContent = game ? `继续上次游戏 · ${game.title}` : "继续上次游戏";
  button.title = button.textContent;
  button.onclick = game ? () => playGame(game).catch(showError) : null;
}

async function refreshLibrary() {
  const { games, lastPlayed, viewMode } = await api("library");
  lastPlayedId = lastPlayed ?? null;
  libraryViewMode = viewMode || "auto";
  get("game-view-mode").value = libraryViewMode;
  renderLibrary(games);
}

const formatPlayedAt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const playHistoryFields = record => ({
  ...(record.firstPlayedAt ? { firstPlayedAt: record.firstPlayedAt } : {}),
  ...(record.lastPlayedAt ? { lastPlayedAt: record.lastPlayedAt } : {})
});

function renderLibrary(games = libraryGames) {
  libraryGames = games;
  libraries.dataset.view = libraryViewMode;
  renderResumeGame();
  const filter = get("game-tag-filter");
  const tags = new Map(games.flatMap(game => (game.tags || []).map(tag => [tag.toLowerCase(), tag])));
  for (const selected of selectedTags) if (!tags.has(selected)) selectedTags.delete(selected);
  filter.hidden = !tags.size;
  const tagOptions = get("game-tag-options");
  tagOptions.replaceChildren();
  for (const [key, name] of [...tags].sort((a, b) => a[1].localeCompare(b[1]))) {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = selectedTags.has(key);
    input.onchange = () => {
      if (input.checked) selectedTags.add(key);
      else selectedTags.delete(key);
      applyLibraryFilter();
    };
    tagOptions.append(field(name, input));
  }
  get("library-filters").hidden = !games.length;
  const sort = get("game-sort").value;
  let list;
  if (sort === "recent") list = games.toReversed();
  else if (sort === "played") list = games.toSorted((a, b) =>
    (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0) || a.title.localeCompare(b.title));
  else list = games.toSorted((a, b) => sort === "name-desc" ? b.title.localeCompare(a.title) : a.title.localeCompare(b.title));
  libraries.replaceChildren();
  if (!list.length) {
    const empty = make("div", "empty");
    empty.append(make("h3", "", "暂无游戏"),
      make("p", "detail", "选择已有目录，或把游戏放入应用文件的 games 文件夹后扫描。"));
    libraries.append(empty);
    applyLibraryFilter();
    return;
  }
  for (const game of list) {
    const tile = make("article", "game");
    tile.dataset.gameId = game.id;
    const summary = make("div", "game-summary");
    const engine = make("div", "game-engine", game.engine);
    engine.dataset.engine = game.engine;
    if (libraryViewMode !== "list") {
      const cover = make("div", "game-cover");
      for (const layer of [1, 2]) {
        const image = make("img");
        image.alt = "";
        image.loading = "lazy";
        image.onload = () => tile.classList.add("has-cover");
        image.onerror = () => image.remove();
        image.src = `${PREFIX}/api/game/${game.id}/cover?layer=${layer}`;
        cover.append(image);
      }
      summary.append(cover);
    }
    const meta = make("div", "game-meta");
    const title = make("h3", "game-title", game.title);
    const detail = make("p", "detail game-directory", game.directory);
    title.title = game.title;
    detail.title = game.directory;
    meta.append(title, detail);
    if (game.tags?.length) {
      const labels = make("div", "game-tags");
      for (const tag of game.tags) labels.append(make("span", "", tag));
      meta.append(labels);
    }
    if (game.comment) {
      const comment = make("p", "detail game-comment", game.comment);
      comment.title = game.comment;
      meta.append(comment);
    }
    if (game.lastPlayedAt) meta.append(make("p", "detail game-directory", `最近游玩 · ${formatPlayedAt.format(game.lastPlayedAt)}`));
    summary.append(engine, meta);
    const actions = make("div", "actions");
    const play = make("button", "soft", "开始游戏");
    play.onclick = () => playGame(game).catch(showError);
    const gameSettings = make("button", "quiet", "游戏设置");
    gameSettings.onclick = () => openGameSettings(game).catch(showError);
    const dataTools = make("button", "quiet", "存档与翻译");
    dataTools.onclick = () => openDataTools(game).catch(showError);
    const remove = make("button", "quiet game-remove", "移除");
    remove.onclick = async () => {
      if (!confirm(`从游戏库移除「${game.title}」？`)) return;
      try {
        await api(`game/${game.id}/delete`, {});
        await refreshLibrary();
      } catch (error) { showError(error); }
    };
    actions.append(play, gameSettings, dataTools);
    if (access?.gateway && (window.parent !== window || /FNAppType\//.test(navigator.userAgent))) {
      actions.append(operation("打开目录", async () => {
        const { path } = await api(`game/${game.id}/location`);
        const sdk = await getSdk();
        if (sdk.isStandaloneWeb || typeof sdk.openFileManager !== "function") throw new Error("file-manager");
        await sdk.openFileManager(path);
      }, notify));
    }
    actions.append(remove);
    tile.append(summary, actions);
    libraries.append(tile);
  }
  const noResults = make("div", "empty", "没有匹配的游戏");
  noResults.id = "game-filter-empty";
  libraries.append(noResults);
  applyLibraryFilter();
}
get("game-view-mode").onchange = async event => {
  const picker = event.currentTarget;
  picker.disabled = true;
  try {
    ({ viewMode: libraryViewMode } = await api("library-settings", { viewMode: picker.value }));
    renderLibrary();
  } catch (error) {
    showError(error);
  } finally {
    picker.value = libraryViewMode;
    picker.disabled = false;
  }
};
get("game-search").oninput = applyLibraryFilter;
get("game-engine-filter").onchange = applyLibraryFilter;
get("game-tag-match").onchange = applyLibraryFilter;
get("game-sort").onchange = () => renderLibrary();
get("game-clear-filters").onclick = () => {
  get("game-search").value = "";
  get("game-engine-filter").value = "";
  selectedTags.clear();
  for (const checkbox of get("game-tag-options").querySelectorAll("input")) checkbox.checked = false;
  applyLibraryFilter();
};

function encodeBytes(bytes) {
  const view = new Uint8Array(bytes);
  const chunks = [];
  for (let start = 0; start < view.length; start += 32768) {
    chunks.push(String.fromCharCode(...view.subarray(start, start + 32768)));
  }
  return btoa(chunks.join(""));
}

async function openGameSettings(game) {
  const route = `game/${game.id}/settings`;
  const settings = await api(route);
  const { savePath, slots, resourceWhitelist, missingImageFallback, missingAudioFallback, fontName, fontFamily, controls, touchProfiles,
    customCover, coverFiles, displayTitle, tags, comment, preferLibraryTranslation } = settings;
  const dialog = get("game-settings");
  const message = get("game-settings-status");
  const input = get("game-whitelist");
  const fallback = get("game-missing-images");
  const audioFallback = get("game-missing-audio");
  const preferTranslation = get("game-prefer-library-translation");
  const save = get("game-settings-save");
  get("game-settings-title").textContent = game.title;
  get("game-save-path").value = savePath;
  get("game-saved-slots").textContent = slots.length ? slots.map(slot => slot === 0 ? "自动存档" : `存档 ${slot}`).join("、") : "暂无游戏进度存档";
  input.checked = resourceWhitelist;
  fallback.checked = missingImageFallback;
  audioFallback.checked = missingAudioFallback;
  preferTranslation.checked = preferLibraryTranslation;
  message.hidden = true;
  const fontInput = get("game-font-file");
  const upload = get("game-font-upload");
  const reset = get("game-font-reset");
  const close = get("game-settings-close");
  let currentFont = fontName;
  function updateFontControls(busy = false) {
    fontInput.disabled = busy;
    upload.disabled = busy || !fontInput.files.length;
    reset.disabled = busy || !currentFont;
    close.disabled = busy;
    save.disabled = busy;
    const label = get("game-font-current");
    label.textContent = currentFont ? `已启用 ${currentFont}` : "当前使用游戏自带字体";
    label.title = currentFont || "";
  }
  const changeFont = async action => {
    updateFontControls(true);
    message.hidden = true;
    try {
      const body = { action };
      if (action === "upload") {
        const file = fontInput.files[0];
        if (!file || !/\.(ttf|otf)$/i.test(file.name)) throw new Error("font-format");
        if (file.size > 12 * 1024 * 1024) throw new Error("font-size");
        const bytes = await file.arrayBuffer();
        try { await new FontFace("GameFontValidation", bytes).load(); }
        catch { throw new Error("font-format"); }
        body.name = file.name;
        body.data = encodeBytes(bytes);
      }
      currentFont = (await api(`game/${game.id}/font`, body)).fontName;
      fontInput.value = "";
    } catch (error) {
      message.hidden = false;
      message.textContent = errors[error.message] || error.message;
    } finally {
      updateFontControls();
    }
  };
  fontInput.value = "";
  fontInput.onchange = () => { message.hidden = true; updateFontControls(); };
  upload.onclick = () => changeFont("upload");
  reset.onclick = () => changeFont("reset");
  dialog.oncancel = event => { if (fontInput.disabled) event.preventDefault(); };
  updateFontControls();
  renderGameFontFamily(game, fontFamily);
  renderControlSettings(game, controls || []);
  renderTouchLayoutSettings(game, touchProfiles, controls || []);
  renderCoverSettings(game, customCover, coverFiles);
  renderLibraryMetadata(game, displayTitle, tags || [], comment || "", () => renderCoverSettings(game, true, coverFiles));
  save.onclick = async () => {
    updateFontControls(true);
    try {
      await api(route, { resourceWhitelist: input.checked, missingImageFallback: fallback.checked,
        missingAudioFallback: audioFallback.checked, preferLibraryTranslation: preferTranslation.checked });
      dialog.close();
    } catch (error) {
      message.hidden = false;
      message.textContent = errors[error.message] || error.message;
    } finally {
      updateFontControls();
    }
  };
  dialog.showModal();
}
get("game-settings-close").onclick = () => get("game-settings").close();

function renderGameFontFamily(game, family) {
  const route = `game/${game.id}/font`;
  const name = document.createElement("input");
  name.type = "text";
  name.maxLength = 80;
  name.value = family || "";
  const status = make("p", "detail");
  status.setAttribute("role", "status");
  const report = message => { status.textContent = message || ""; };
  const actions = make("div", "tool-row");
  actions.append(field("浏览器字体名称", name), operation("读取 MTool 字体名称", async () => {
    const { family } = await api(`${route}?mtool=family`);
    if (!family) throw new Error("游戏目录中没有可读取的 MTool 字体名称。");
    name.value = family;
    report("已填入 MTool 字体名称。");
  }, report), operation("保存字体名称", async () => {
    const result = await api(route, { action: "family", family: name.value.trim() || null });
    name.value = result.fontFamily || "";
    report("已保存，下次启动生效。");
  }, report));
  get("game-font-family-editor").replaceChildren(actions,
    make("p", "detail", "浏览器中可用的字体优先显示。已上传的字体排在前面。"), status);
}

function renderLibraryMetadata(game, displayTitle, tags, comment, coverApplied) {
  const panel = get("game-metadata-settings");
  panel.open = false;
  const title = document.createElement("input");
  title.type = "text";
  title.maxLength = 120;
  title.placeholder = game.originalTitle || game.title;
  title.value = displayTitle || "";
  const tagInput = document.createElement("textarea");
  tagInput.rows = 3;
  tagInput.maxLength = 300;
  tagInput.value = tags.join("\n");
  const note = document.createElement("textarea");
  note.rows = 4;
  note.maxLength = 2000;
  note.value = comment;
  const status = make("p", "detail");
  status.setAttribute("role", "status");
  const report = message => { status.textContent = message || ""; };
  const history = make("div");
  function showHistory(record) {
    const lines = [];
    if (record.firstPlayedAt) lines.push(make("p", "detail", `首次游玩 · ${formatPlayedAt.format(record.firstPlayedAt)}`));
    if (record.lastPlayedAt) lines.push(make("p", "detail", `最近游玩 · ${formatPlayedAt.format(record.lastPlayedAt)}`));
    history.replaceChildren(...lines);
  }
  let importedHistory = {};
  showHistory(game);
  const persist = operation("保存游戏资料", async () => {
    const updated = await api(`game/${game.id}/metadata`, {
      displayTitle: title.value, tags: tagInput.value.split(/[\r\n]+/).map(tag => tag.trim()).filter(Boolean), comment: note.value,
      ...importedHistory
    });
    title.value = updated.originalTitle ? updated.title : "";
    tagInput.value = updated.tags.join("\n");
    note.value = updated.comment || "";
    importedHistory = {};
    showHistory(updated);
    get("game-settings-title").textContent = updated.title;
    renderLibrary(libraryGames.map(item => item.id === updated.id ? updated : item));
    status.textContent = "已保存游戏资料。";
  }, report);
  const imported = renderMToolMetadata(game, record => {
    if (record.displayTitle) title.value = record.displayTitle;
    tagInput.value = record.tags.join("\n");
    if (record.comment) note.value = record.comment;
    importedHistory = playHistoryFields(record);
    showHistory({ ...game, ...importedHistory });
    report("已填入游戏资料。点击「保存游戏资料」应用。");
  }, coverApplied);
  get("game-metadata-editor").replaceChildren(field("显示名称", title), field("标签（每行一个）", tagInput),
    field("游戏备注", note), history, persist, status, imported);
}

function renderMToolMetadata(game, fillMetadata, coverApplied) {
  const base = `game/${game.id}/mtool-library`;
  const picker = document.createElement("select");
  const local = document.createElement("input");
  local.type = "file";
  local.accept = ".gljson,.zip";
  const localCover = document.createElement("input");
  localCover.type = "file";
  const listing = field("游戏附带的记录", picker);
  listing.hidden = true;
  const preview = make("img", "mtool-import-cover");
  preview.alt = "MTool 封面预览";
  preview.hidden = true;
  preview.onerror = () => { preview.hidden = true; };
  const coverCanvas = make("canvas", "mtool-import-cover");
  coverCanvas.setAttribute("role", "img");
  coverCanvas.setAttribute("aria-label", "MTool 封面预览");
  coverCanvas.hidden = true;
  const status = make("p", "detail");
  status.setAttribute("role", "status");
  const report = message => { status.textContent = message || ""; };
  const note = make("p", "detail mtool-record-comment");
  note.hidden = true;
  let records = [];
  let selected;
  let selectedTemplate;
  let selectedCover;
  function select(record, template = record?.id ? { kind: "bundled", id: record.id } : undefined, picture = null) {
    selected = record;
    selectedTemplate = template;
    selectedCover = picture?.file ?? null;
    if (record?.cover && (template?.kind === "nas" || template?.kind === "bundled")) {
      const query = template.kind === "nas" ? { "cover-file": template.path } : { cover: template.id };
      selectedCover = `${PREFIX}/api/${base}?${new URLSearchParams(query)}`;
    }
    preview.removeAttribute("src");
    preview.hidden = true;
    coverCanvas.hidden = true;
    report(record ? [record.displayTitle, record.directory, record.engine].filter(Boolean).join(" · ") : "");
    fill.disabled = !record || !(record.displayTitle || record.tags.length || record.comment);
    note.textContent = record?.comment || "";
    note.hidden = !record?.comment;
    importCover.hidden = !selectedCover;
    exportRecord.hidden = !template;
    if (picture) {
      const { bitmap } = picture;
      const scale = Math.min(1, 160 / Math.max(bitmap.width, bitmap.height));
      coverCanvas.width = Math.max(1, Math.round(bitmap.width * scale));
      coverCanvas.height = Math.max(1, Math.round(bitmap.height * scale));
      coverCanvas.getContext("2d").drawImage(bitmap, 0, 0, coverCanvas.width, coverCanvas.height);
      coverCanvas.hidden = false;
    } else if (selectedCover) {
      preview.src = selectedCover;
      preview.hidden = false;
    }
  }
  const fill = operation("填入游戏资料", () => fillMetadata(selected), report);
  const exportRecord = operation("导出已保存的游戏资料", async () => {
    const template = selectedTemplate;
    if (!template) return;
    const picture = selectedCover;
    const source = picture instanceof File ? { ...template,
      cover: { name: picture.name, data: encodeBytes(await picture.arrayBuffer()) } } : template;
    if (selectedTemplate !== template) return;
    const response = await fetch(`${PREFIX}/api/${base}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "export", source })
    });
    if (!response.ok) throw new Error((await response.json()).error);
    const name = /filename="([a-f0-9]{32}(?:\.gljson|-gameLib\.zip))"/i.exec(response.headers.get("content-disposition") || "")?.[1];
    if (!name) throw new Error("mtool-library-format");
    const data = await response.blob();
    if (selectedTemplate !== template) return;
    downloadData(data, name, data.type);
    report("已导出游戏资料。");
  }, report);
  const importCover = operation("使用 MTool 封面", async () => {
    const source = selectedCover;
    if (!source) return;
    let blob = source;
    if (typeof source === "string") {
      const response = await fetch(source);
      if (!response.ok) throw new Error("mtool-library-file");
      blob = await response.blob();
      try { (await createImageBitmap(blob)).close(); }
      catch { throw new Error("cover-format"); }
    }
    if (selectedCover !== source) return;
    await api(`game/${game.id}/cover`, { action: "upload", data: encodeBytes(await blob.arrayBuffer()) });
    coverApplied();
    renderLibrary();
    report("已使用 MTool 封面。");
  }, report);
  picker.onchange = () => select(records.find(record => record.id === picker.value));
  const buttons = make("div", "tool-row");
  buttons.append(operation("读取游戏附带的 MTool 游戏库", async () => {
    ({ records } = await api(base));
    listing.hidden = !records.length;
    picker.replaceChildren(new Option("选择记录", ""), ...records.map(record => new Option(
      [record.displayTitle || record.directory || record.id, record.match ? "匹配" : ""].filter(Boolean).join(" · "), record.id)));
    const match = records.filter(record => record.match);
    picker.value = match.length === 1 ? match[0].id : "";
    select(records.find(record => record.id === picker.value));
    if (!records.length) report("游戏目录中没有可读取的 MTool 游戏库记录。");
  }, report), field("MTool 游戏库文件", local), field("配套 _pic（可选）", localCover), operation("读取上传的记录", async () => {
    const file = local.files[0];
    if (!file) throw new Error("mtool-library-format");
    let template, record, picture;
    if (/\.zip$/i.test(file.name)) {
      if (file.size > 6 * 1024 * 1024 + 192 * 1024) throw new Error("mtool-library-format");
      const response = await fetch(`${PREFIX}/api/${base}`, {
        method: "POST", headers: { "Content-Type": "application/zip" }, body: file
      });
      if (!response.ok) throw new Error((await response.json()).error);
      const result = await response.json();
      ({ template, record } = result);
      if (result.picture) {
        const { name, type, data } = result.picture;
        const binary = atob(data);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < bytes.length; index++) bytes[index] = binary.charCodeAt(index);
        picture = new File([bytes], name, { type });
      }
    } else {
      if (file.size > 64 * 1024) throw new Error("mtool-library-format");
      template = { kind: "upload", name: file.name, text: await file.text() };
      ({ record } = await api(base, template));
      picture = localCover.files[0];
      if (picture && record.coverName?.toLowerCase() !== picture.name.toLowerCase()) throw new Error("mtool-library-file");
    }
    let bitmap;
    if (picture) {
      if (picture.size > 6 * 1024 * 1024) throw new Error("cover-size");
      try { bitmap = await createImageBitmap(picture); }
      catch { throw new Error("cover-format"); }
    }
    picker.value = "";
    try { select(record, template, bitmap ? { file: picture, bitmap } : null); }
    finally { bitmap?.close(); }
  }, report));
  if (access?.gateway) buttons.append(operation("从飞牛选 MTool 记录", async () => {
    const file = pickedPath(await nasPicker({ title: "选择 MTool 游戏库记录", directory: false, multiple: false,
      accept: [".gljson"], sidebarGroup }));
    if (!file) return;
    const template = { kind: "nas", path: file };
    const { record } = await api(base, template);
    picker.value = "";
    select(record, template);
  }, report));
  const actions = make("div", "tool-row");
  actions.append(fill, importCover, exportRecord);
  select(null);
  const panel = make("details", "setting-group translation-log");
  panel.append(make("summary", "", "导入 MTool 游戏资料"), buttons, listing, preview, coverCanvas, note, actions, status);
  return panel;
}

function openMToolLibraryImport() {
  const dialog = get("mtool-library-batch");
  const apply = get("mtool-batch-apply");
  const exportGames = get("mtool-batch-export");
  const close = get("mtool-batch-close");
  const source = document.createElement("input");
  source.type = "file";
  source.multiple = true;
  const status = make("p", "detail");
  status.setAttribute("role", "status");
  const report = message => { status.textContent = message || ""; };
  const rows = make("div", "mcenter-objects");
  const actions = make("div", "tool-row");
  const route = "mtool-library";
  const canonical = name => (name || "").normalize("NFC").toLowerCase();
  const targetGames = new Map(libraryGames.map(item => [item.id, item]));
  let records = [];
  let archive;
  let uploaded = [];
  let selected = new Map();
  let importCover = new Set();
  let generation = 0;
  let busy = false;

  function selectByName(record) {
    const engine = record.engine.replace(/^RPG Maker\s+/i, "").toUpperCase();
    const compatible = [...targetGames.values()].filter(game => !engine || engine === game.engine);
    const directory = canonical(record.directory);
    if (directory) {
      const matches = compatible.filter(game => canonical(game.directory) === directory);
      if (matches.length) return matches.length === 1 ? matches[0].id : "";
    }
    const original = canonical(record.originalTitle);
    const matches = original ? compatible.filter(game => canonical(game.originalTitle || game.title) === original) : [];
    return matches.length === 1 ? matches[0].id : "";
  }
  function updateApply() {
    const matches = [...selected].filter(([, id]) => id);
    apply.disabled = busy || !matches.length;
    exportGames.hidden = !archive && !records.some(record => record.exportable);
    exportGames.disabled = busy || !matches.length ||
      matches.some(([index, id]) => !records[index].exportable || targetGames.get(id)?.path);
  }
  function draw(suggest = false) {
    const chosen = new Set([...selected.values()].filter(Boolean));
    rows.replaceChildren();
    for (const [index, record] of records.entries()) {
      if (suggest && !selected.has(index)) {
        const match = selectByName(record);
        if (match && !chosen.has(match)) {
          selected.set(index, match);
          chosen.add(match);
        }
      }
      const picker = document.createElement("select");
      picker.append(new Option("跳过这条", ""));
      for (const game of targetGames.values()) {
        const label = [game.title, game.directory, game.engine].filter(Boolean).join(" · ");
        picker.append(new Option(game.path ? `${label}（新游戏）` : label, game.id));
      }
      picker.value = selected.get(index) || "";
      picker.onchange = () => {
        if (picker.value && [...selected].some(([row, id]) => row !== index && id === picker.value)) {
          picker.value = selected.get(index) || "";
          report("同一游戏只能匹配一份游戏库记录。");
          return;
        }
        selected.set(index, picker.value);
        report();
        updateApply();
      };
      const row = make("div", "tool-row");
      row.append(make("b", "", record.displayTitle || record.directory || record.name),
        make("span", "detail", [record.directory, ...record.tags].filter(Boolean).join(" · ")),
        field("匹配游戏", picker));
      if (record.cover) {
        const cover = document.createElement("input");
        cover.type = "checkbox";
        cover.checked = importCover.has(index);
        cover.onchange = () => { if (cover.checked) importCover.add(index); else importCover.delete(index); };
        row.append(field("导入附带封面", cover));
      }
      if (record.comment) row.append(make("p", "detail mtool-record-comment", record.comment));
      rows.append(row);
    }
    updateApply();
  }
  async function submitArchive(source, selection) {
    const form = new FormData();
    if (source.file) form.append("archive", source.file);
    else for (const file of source.files) form.append("file", file);
    if (selection) form.append("selection", JSON.stringify({ ...selection, digest: source.digest }));
    const response = await fetch(`${PREFIX}/api/${route}`, {
      method: "POST", headers: { "X-RPGMaker-Library-Archive": "1" }, body: form
    });
    if (!response.ok) throw new Error((await response.json()).error);
    return response;
  }
  async function readRecords(input, archiveSource) {
    const version = ++generation;
    let result;
    if (archiveSource?.file) {
      const response = await fetch(`${PREFIX}/api/${route}`, {
        method: "POST", headers: { "Content-Type": "application/zip" }, body: archiveSource.file
      });
      if (!response.ok) throw new Error((await response.json()).error);
      result = await response.json();
    } else if (archiveSource) result = await (await submitArchive(archiveSource)).json();
    else result = await api(route, input);
    if (version !== generation || !dialog.open) return;
    archive = archiveSource ? { ...archiveSource, digest: result.digest } : undefined;
    uploaded = input?.files || [];
    records = result.records;
    selected = new Map();
    importCover = new Set(records.flatMap((record, index) => record.cover ? [index] : []));
    draw(true);
    report(`已读取 ${records.length} 份记录${result.skipped ? `，跳过 ${result.skipped} 份` : ""}。`);
  }
  actions.append(field("MTool 游戏库记录", source), operation("读取游戏库文件", async () => {
    const files = [...source.files].filter(file => /\.(?:gljson|zip)$/i.test(file.name) || /^[a-f0-9]{32}_pic$/i.test(file.name));
    if (files.some(file => /\.zip$/i.test(file.name))) {
      if (files.length !== 1 || files[0].size > 36 * 1024 * 1024) throw new Error("mtool-library-format");
      await readRecords(undefined, { file: files[0] });
      return;
    }
    const records = files.filter(file => /\.gljson$/i.test(file.name));
    if (files.length !== records.length) {
      if (!records.length || records.length > 300 || files.length > 600 ||
        files.reduce((size, file) => size + file.size, 0) > 36 * 1024 * 1024) throw new Error("mtool-library-format");
      await readRecords(undefined, { files });
      return;
    }
    if (!files.length || files.length > 300 || files.some(file => file.size > 64 * 1024) ||
      files.reduce((size, file) => size + file.size, 0) > 8 * 1024 * 1024) throw new Error("mtool-library-format");
    await readRecords({ kind: "files", files: await Promise.all(files.map(async file => ({ name: file.name, text: await file.text() }))) });
  }, report), make("span", "detail", "可一并选择 .gljson 和配套的 _pic 文件，也可选择 ZIP。"));
  if (access?.gateway) actions.append(operation("从飞牛选游戏库目录", async () => {
    const directory = pickedPath(await directoryPicker());
    if (directory) await readRecords({ kind: "folder", path: directory });
  }, report), operation("匹配 NAS 游戏目录", async () => {
    if (!records.length) throw new Error("请先读取 MTool 游戏库。");
    const version = generation;
    const directory = pickedPath(await directoryPicker());
    if (!directory || version !== generation || !dialog.open) return;
    const result = await api(route, { kind: "targets", path: directory,
      directories: [...new Set(records.map(record => record.directory).filter(Boolean))] });
    if (version !== generation || !dialog.open) return;
    for (const game of result.games) if (!targetGames.has(game.id)) targetGames.set(game.id, game);
    draw(true);
    report(`找到 ${result.games.length} 个匹配的 MV / MZ 游戏目录。`);
  }, report));
  function setBusy(value) {
    busy = value;
    actions.inert = rows.inert = value;
    close.disabled = value;
    updateApply();
  }
  exportGames.onclick = async () => {
    if (exportGames.disabled) return;
    const selections = [...selected].filter(([, id]) => id).map(([index, id]) => {
      const record = records[index];
      if (archive) return { id, recordId: record.id };
      if (record.templatePath) return { id, source: { kind: "nas", path: record.templatePath } };
      return { id, source: { kind: "upload", ...uploaded[record.sourceIndex] } };
    });
    setBusy(true);
    try {
      const response = archive ? await submitArchive(archive, { kind: "export", selections }) :
        await fetch(`${PREFIX}/api/${route}`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "export", selections })
        });
      if (!response.ok) throw new Error((await response.json()).error);
      downloadData(await response.blob(), "MTool-gameLib.zip", "application/zip");
      report(`已导出 ${selections.length} 份游戏资料。`);
    } catch (failure) {
      report(errors[failure.message] || failure.message);
    } finally {
      setBusy(false);
    }
  };
  apply.onclick = async () => {
    if (busy) return;
    const selections = [...selected].filter(([, id]) => id).map(([index, id]) => {
      const record = records[index];
      const path = targetGames.get(id).path;
      if (archive) return { id, path, recordId: record.id, cover: importCover.has(index) };
      return { id, path, displayTitle: record.displayTitle, tags: record.tags,
        comment: record.comment, ...playHistoryFields(record),
        ...(importCover.has(index) ? { coverRecord: record.coverRecord } : {}) };
    });
    if (!selections.length) return;
    setBusy(true);
    try {
      const request = { kind: "apply", selections };
      const result = archive ? await (await submitArchive(archive, request)).json() : await api(route, request);
      await refreshLibrary();
      dialog.close();
      const covers = result.importedCovers !== undefined ? ` 导入 ${result.importedCovers} 张封面，跳过 ${result.skippedCovers} 张。` : "";
      notify(`已添加 ${result.added} 款游戏，更新 ${result.updated} 款游戏的资料。${covers}`);
    } catch (failure) {
      report(errors[failure.message] || failure.message);
    } finally {
      setBusy(false);
    }
  };
  close.onclick = () => dialog.close();
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  get("mtool-batch-content").replaceChildren(actions, status, rows);
  updateApply();
  dialog.showModal();
}
get("mtool-import").onclick = openMToolLibraryImport;
function renderCoverSettings(game, customCover, coverFiles = []) {
  get("game-cover-settings").open = false;
  const editor = get("game-cover-editor");
  const file = document.createElement("input");
  file.type = "file";
  file.accept = ".png,.jpg,.jpeg,.webp";
  const status = make("p", "detail");
  status.setAttribute("role", "status");
  const report = message => { status.textContent = message || ""; };
  const reset = make("button", "", "恢复默认封面");
  const upload = make("button", "", "上传封面");
  const select = make("button", "", "从游戏目录选图");
  function render(busy = false) {
    file.disabled = busy;
    reset.disabled = busy || !customCover;
    upload.disabled = busy || !file.files.length;
    select.disabled = busy;
  }
  async function change(action) {
    render(true);
    report();
    try {
      const body = { action };
      if (action === "upload") {
        const selected = file.files[0];
        if (!selected) throw new Error("cover-format");
        if (selected.size > 6 * 1024 * 1024) throw new Error("cover-size");
        try { (await createImageBitmap(selected)).close(); }
        catch { throw new Error("cover-format"); }
        body.data = encodeBytes(await selected.arrayBuffer());
      } else if (action === "select") {
        const { path } = await api(`game/${game.id}/location`);
        body.path = pickedPath(await nasPicker({ title: "从游戏目录选图", path, directory: false, multiple: false,
          accept: [".png", ".jpg", ".jpeg", ".webp", ...(game.engine === "MZ" ? [".png_"] : [".rpgmvp"])], sidebarGroup }));
        if (!body.path) return;
      }
      ({ customCover } = await api(`game/${game.id}/cover`, body));
      file.value = "";
      report(customCover ? "已保存自定义封面。" : "已恢复默认封面。");
      renderLibrary();
    } catch (failure) {
      report(errors[failure.message] || failure.message);
    } finally {
      render();
    }
  }
  file.onchange = () => render();
  reset.onclick = () => change("reset");
  upload.onclick = () => change("upload");
  select.onclick = () => change("select");
  report(customCover ? "当前使用自定义封面。" : coverFiles.length ? "当前使用游戏标题图。" : "未找到游戏标题图。");
  const actions = make("div", "tool-row");
  actions.append(upload);
  if (access?.gateway) actions.append(select);
  actions.append(reset);
  editor.replaceChildren(field("封面图片", file), make("p", "detail", "支持 PNG、JPEG 和 WebP，最大 6 MiB。"), actions, status);
  if (coverFiles.length) {
    const paths = document.createElement("textarea");
    paths.rows = coverFiles.length;
    paths.readOnly = true;
    paths.value = coverFiles.join("\n");
    editor.append(field("已提取的标题图", paths));
  }
  render();
}

function renderControlSettings(game, initial, editor = get("game-controls-editor"), profileSettings = null) {
  const inline = editor.id !== "game-controls-editor";
  const panel = inline ? null : get("game-controls");
  const dialog = inline ? get("runtime-tools") : get("game-settings");
  if (panel) panel.open = false;
  const gamepadMapping = createGamepadMapping();
  const padNames = ["下方键（A / ×）", "右侧键（B / ○）", "左侧键（X / □）", "上方键（Y / △）",
    "左肩键", "右肩键", "左扳机", "右扳机", "返回键", "开始键", "左摇杆按下", "右摇杆按下",
    "方向键上", "方向键下", "方向键左", "方向键右", "主页键"];
  const keyNames = { 8: "退格键", 13: "Enter", 16: "Shift", 17: "Ctrl", 18: "Alt", 27: "Esc", 32: "空格",
    33: "Page Up", 34: "Page Down", 37: "←", 38: "↑", 39: "→", 40: "↓" };
  const actionNames = { ok: "确认", escape: "取消 / 菜单", menu: "菜单", shift: "冲刺", pageup: "上一页",
    pagedown: "下一页", up: "上", down: "下", left: "左", right: "右", none: "禁用" };
  const shortcutNames = { speed: "切换 1× / 2×", through: "切换穿墙", encounters: "切换随机遇敌",
    dash: "切换始终冲刺", godMode: "切换无敌", stopShake: "切换画面震动" };
  function keyName(code) {
    if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90)) return String.fromCharCode(code);
    if (code >= 96 && code <= 105) return `数字小键盘 ${code - 96}`;
    return keyNames[code] || `键码 ${code}`;
  }
  const identity = binding => `${binding.device}:${binding.code}`;
  let bindings = new Map(initial.map(binding => [identity(binding), binding]));
  const list = make("div", "translation-entries");
  const status = make("p", "detail");
  status.setAttribute("role", "status");
  const keyboard = document.createElement("input");
  keyboard.type = "text";
  keyboard.readOnly = true;
  keyboard.placeholder = "聚焦后按键";
  let keyCode;
  keyboard.onkeydown = event => {
    if (event.key === "Tab" || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.keyCode >= 1 && event.keyCode <= 255) {
      keyCode = event.keyCode;
      keyboard.value = keyName(keyCode);
    }
  };
  const gamepad = document.createElement("select");
  const action = document.createElement("select");
  const shortcutKey = document.createElement("select");
  const shortcutAction = document.createElement("select");
  const touchSlot = document.createElement("select");
  const touchAction = document.createElement("select");
  function entry(control, value, label) {
    const option = make("option", "", label);
    option.value = value;
    control.append(option);
  }
  for (const [index, name] of padNames.entries()) entry(gamepad, `gamepad:${index}`, name);
  for (const [index, { label }] of gamepadMapping.directions.entries()) entry(gamepad, `gamepad-axis:${index}`, label);
  for (const [value, label] of Object.entries(actionNames)) entry(action, value, label);
  for (const [code, name] of touchSlots.entries()) entry(touchSlot, code, name);
  for (const [value, label] of Object.entries(actionNames)) entry(touchAction, value, label);
  for (let code = 65; code <= 90; code++) {
    if (code !== 71) entry(shortcutKey, code, `Alt+Shift+${keyName(code)}`);
  }
  for (const [value, label] of Object.entries(shortcutNames)) entry(shortcutAction, value, label);
  function render(changed = false) {
    list.replaceChildren();
    if (!bindings.size) list.append(make("p", "detail", "当前使用游戏默认映射。"));
    for (const [key, binding] of bindings) {
      const row = make("div", "tool-row");
      const name = binding.device === "shortcut" ? `Alt+Shift+${keyName(binding.code)}` :
        binding.device === "keyboard" ? `键盘 ${keyName(binding.code)}` :
        binding.device === "touch" ? `触屏 ${touchSlots[binding.code]}` : `手柄 ${binding.device === "gamepad-axis" ?
          gamepadMapping.directions[binding.code].label : padNames[binding.code]}`;
      const remove = make("button", "", "移除");
      remove.setAttribute("aria-label", `移除${name}的映射`);
      remove.onclick = () => { bindings.delete(key); render(true); };
      row.append(make("b", "", name), make("span", "detail", (binding.device === "shortcut" ? shortcutNames : actionNames)[binding.action]), remove);
      list.append(row);
    }
    if (changed) status.textContent = "映射有修改，保存后下次启动生效。";
  }
  const report = message => { status.textContent = message || ""; };
  function addBindings(entries) {
    const keys = new Set([...bindings.keys(), ...entries.map(identity)]);
    if (keys.size > 64) throw new Error("control-format");
    for (const binding of entries) bindings.set(identity(binding), binding);
    render(true);
  }
  function add(device, code, target = action.value) {
    if (code === undefined) throw new Error("请先按下要映射的键。");
    addBindings([{ device, code, action: target }]);
  }
  function pressedInputs(pads) {
    return Array.from(pads).flatMap(pad => {
      if (!pad?.connected || pad.mapping !== "standard") return [];
      const buttons = Array.from(pad.buttons).slice(0, padNames.length).flatMap(({ pressed, value }, code) =>
        pressed ? [{ device: "gamepad", code, strength: value || 1, pad: pad.index }] : []);
      const sticks = gamepadMapping.stickInputs(pad, 0.8).map(({ code, strength }) =>
        ({ device: "gamepad-axis", code, strength, pad: pad.index }));
      return [...buttons, ...sticks];
    });
  }
  let capture;
  let captureFrame = 0;
  const captureButton = make("button", "", "侦测手柄输入");
  const pairButton = make("button", "", "依次绑定四方向");
  const cancelCapture = make("button", "", "取消侦测");
  cancelCapture.hidden = true;
  function stopCapture(message) {
    cancelAnimationFrame(captureFrame);
    capture = null;
    cancelCapture.hidden = true;
    captureButton.disabled = false;
    pairButton.disabled = false;
    if (message) report(message);
  }
  function startCapture(pair) {
    const pads = gamepadMapping.read(navigator);
    if (!pads) {
      report("浏览器在此页面无法读取手柄。可用 HTTPS 打开游戏库，或在列表中手动选择。");
      return;
    }
    const directions = ["up", "down", "left", "right"];
    const inputId = input => `${input.pad}:${identity(input)}`;
    capture = { pair, prior: new Set(pressedInputs(pads).map(inputId)), steps: [], expires: performance.now() + 20000 };
    captureButton.disabled = pairButton.disabled = true;
    cancelCapture.hidden = false;
    const prompt = () => report(pair ? `请按或拨动${actionNames[directions[capture.steps.length]]}，然后松开。` : "请按下一个手柄按键或拨动摇杆。");
    prompt();
    function poll(now) {
      if (!capture) return;
      if (!dialog.open || panel?.open === false || !captureButton.isConnected) return stopCapture();
      if (now >= capture.expires) return stopCapture("手柄侦测已超时，可重新开始。");
      const current = gamepadMapping.read(navigator);
      if (!current) return stopCapture("无法读取手柄，可在列表中手动选择。");
      const pressed = pressedInputs(current).filter(input => capture.pad === undefined || capture.pad === input.pad);
      const fresh = pressed.filter(input => !capture.prior.has(inputId(input))).sort((a, b) => b.strength - a.strength);
      if (!pressed.length) capture.waitRelease = false;
      capture.prior = new Set(pressed.map(inputId));
      const input = fresh[0];
      if (input && !capture.waitRelease) {
        const { device, code } = input;
        if (!pair) {
          gamepad.value = identity(input);
          const label = gamepad.selectedOptions[0]?.textContent;
          return stopCapture(`已选中${label}，点击「添加手柄映射」应用到列表。`);
        }
        capture.pad = input.pad;
        capture.waitRelease = true;
        if (capture.steps.some(binding => identity(binding) === identity(input))) {
          report("该方向已使用，请松开并换一个输入。");
        } else {
          capture.steps.push({ device, code, action: directions[capture.steps.length] });
          if (capture.steps.length === directions.length) {
            const entries = capture.steps;
            stopCapture();
            try { addBindings(entries); }
            catch (error) { report(errors[error.message] || error.message); }
            return;
          }
          capture.expires = now + 20000;
          prompt();
        }
      }
      captureFrame = requestAnimationFrame(poll);
    }
    captureFrame = requestAnimationFrame(poll);
  }
  captureButton.onclick = () => startCapture(false);
  pairButton.onclick = () => startCapture(true);
  cancelCapture.onclick = () => stopCapture("已取消手柄侦测。");
  if (panel) {
    panel.ontoggle = () => { if (!panel.open) stopCapture(); };
    dialog.onclose = () => stopCapture();
  }
  const options = make("div", "tool-row");
  options.append(field("按键动作", action), field("键盘按键", keyboard), operation("添加键盘映射", () => add("keyboard", keyCode), report),
    field("标准手柄按键", gamepad), operation("添加手柄映射", () => {
      const [device, code] = gamepad.value.split(":");
      add(device, Number(code));
    }, report));
  const captureActions = make("div", "tool-row");
  captureActions.append(captureButton, pairButton, cancelCapture);
  const shortcuts = make("div", "tool-row");
  shortcuts.append(field("工具动作", shortcutAction), field("快捷键", shortcutKey),
    operation("添加工具快捷键", () => add("shortcut", Number(shortcutKey.value), shortcutAction.value), report));
  const touch = make("div", "tool-row");
  touch.append(field("触屏按钮", touchSlot), field("触屏动作", touchAction),
    operation("添加触屏映射", () => add("touch", Number(touchSlot.value), touchAction.value), report));
  const actions = make("div", "actions");
  const profilePanel = profileSettings ? make("section", "setting-group tool-control-presets") : null;
  let profileId = profileSettings?.activeId ?? null;
  const profileName = document.createElement("input");
  profileName.type = "text";
  profileName.maxLength = 40;
  const profiles = document.createElement("select");
  const profileCaption = make("span", "detail");
  const resetDraft = entries => {
    bindings = new Map(entries.map(binding => [identity(binding), binding]));
    render(true);
  };
  function displayProfiles(selected = profileId, updateName = true) {
    const { activeId, controls, profiles: saved } = profileSettings;
    profiles.replaceChildren(new Option("基础映射", ""), ...saved.map(item =>
      new Option(item.name + (item.id === activeId ? "（已启用）" : ""), item.id)));
    profiles.value = selected ?? "";
    const active = saved.find(item => item.id === activeId);
    profileCaption.textContent = `当前方案：${active?.name || (controls.length ? "基础映射" : "游戏默认映射")}`;
    if (updateName) profileName.value = saved.find(item => item.id === profileId)?.name ?? "";
  }
  async function saveProfile(action, input) {
    const result = await api(`game/${game.id}/controls`, { action, revision: profileSettings.revision, ...input });
    profileSettings = result.profiles;
    profileId = profileSettings.activeId;
    const active = profileSettings.profiles.find(item => item.id === profileId);
    resetDraft(active?.controls ?? profileSettings.controls);
    displayProfiles();
    report("已保存，映射下次启动时生效。");
  }
  if (profilePanel) {
    const presets = [
      { name: "Xbox", buttons: ["A", "B", "X", "Y"], confirm: 0, cancel: 1, menu: 3, dash: 2, theme: "xbox" },
      { name: "PlayStation", buttons: ["×", "○", "□", "△"], confirm: 0, cancel: 1, menu: 3, dash: 2, theme: "playstation" },
      { name: "Switch Pro", buttons: ["B", "A", "Y", "X"], confirm: 1, cancel: 0, menu: 3, dash: 2, theme: "switch" }
    ];
    const preset = document.createElement("select");
    preset.append(...presets.map((item, index) => new Option(item.name, index)));
    const diagram = make("div", "tool-pad-diagram");
    diagram.setAttribute("role", "group");
    function drawDiagram() {
      const model = presets[preset.selectedIndex];
      diagram.dataset.theme = model.theme;
      diagram.setAttribute("aria-label", `${model.name} 手柄按键示意图`);
      diagram.replaceChildren();
      const pad = (position, label, code, description = label) => {
        const control = make("button", "tool-pad-key", label);
        control.type = "button";
        control.classList.add(`tool-pad-${position}`);
        control.setAttribute("aria-label", description);
        control.onclick = () => { gamepad.value = `gamepad:${code}`; gamepad.focus(); };
        diagram.append(control);
      };
      const symbols = [["bottom", "下方"], ["right", "右方"], ["left", "左方"], ["top", "上方"]];
      symbols.forEach(([position, side], code) => {
        const role = code === model.confirm ? "确认" : code === model.cancel ? "取消" : code === model.menu ? "菜单" : "冲刺";
        pad(position, model.buttons[code], code, `${side}键 ${model.buttons[code]} ${role}`);
      });
      [["up", "↑", 12, "方向键上"], ["down", "↓", 13, "方向键下"], ["west", "←", 14, "方向键左"],
        ["east", "→", 15, "方向键右"], ["l1", "L", 4, "左肩键"], ["r1", "R", 5, "右肩键"]]
        .forEach(args => pad(...args));
      diagram.append(make("span", "tool-pad-stick tool-pad-stick-left"), make("span", "tool-pad-stick tool-pad-stick-right"));
    }
    preset.onchange = drawDiagram;
    drawDiagram();
    const presetActions = make("div", "tool-row");
    presetActions.append(field("手柄预设", preset), operation("载入预设", () => {
      const model = presets[preset.selectedIndex];
      const retained = [...bindings.values()].filter(binding => !["gamepad", "gamepad-axis"].includes(binding.device));
      const mapped = [
        [model.confirm, "ok"], [model.cancel, "escape"], [model.menu, "menu"], [model.dash, "shift"],
        [4, "pageup"], [5, "pagedown"], [12, "up"], [13, "down"], [14, "left"], [15, "right"]
      ].map(([code, action]) => ({ device: "gamepad", code, action }));
      const axes = gamepadMapping.directions.slice(0, 4).map(({ action }, code) => ({ device: "gamepad-axis", code, action }));
      if (retained.length + mapped.length + axes.length > 64) throw new Error("control-format");
      profileId = null;
      resetDraft([...retained, ...mapped, ...axes]);
      displayProfiles();
    }, report), operation("新建空白方案", () => {
      profileId = null;
      resetDraft([]);
      displayProfiles();
      profileName.focus();
    }, report));
    const profileActions = make("div", "tool-row");
    profileActions.append(field("已保存方案", profiles),
      operation("载入所选方案", () => {
        profileId = profiles.value || null;
        const profile = profileSettings.profiles.find(item => item.id === profileId);
        resetDraft(profile?.controls ?? profileSettings.controls);
        displayProfiles();
      }, report),
      operation("启用所选方案", () => saveProfile("activate", { id: profiles.value || null }), report),
      operation("删除所选方案", () => {
        if (profiles.value && confirm("删除所选手柄映射方案？")) return saveProfile("delete", { id: profiles.value });
      }, report));
    const saveActions = make("div", "tool-row");
    saveActions.append(field("方案名称", profileName),
      operation("保存自定义方案", () => saveProfile("save", {
        id: profileId, name: profileName.value, controls: [...bindings.values()]
      }), report), profileCaption);
    profilePanel.append(diagram, presetActions, profileActions, saveActions);
    displayProfiles();
  }
  actions.append(operation("保存映射", async () => {
    const controls = [...bindings.values()];
    if (profileSettings && profileId) {
      await saveProfile("save", { id: profileId, name: profileName.value, controls });
    } else if (profileSettings && profileSettings.activeId) {
      throw new Error("可填写方案名称并保存自定义方案。");
    } else {
      await api(`game/${game.id}/controls`, { controls });
      if (profileSettings) {
        profileSettings = (await api(`game/${game.id}/controls`)).profiles;
        displayProfiles(profileId, false);
      }
    }
    if (JSON.stringify(controls) === JSON.stringify([...bindings.values()])) report("已保存映射，下次启动生效。");
  }, report), operation("恢复默认映射", () => { bindings.clear(); render(true); }, report));
  editor.replaceChildren(...(profilePanel ? [profilePanel] : []), options, captureActions, shortcuts, touch, list, actions, status);
  render();
}

get("game-data-close").onclick = () => get("game-data-tools").close();

function operation(text, run, error) {
  const button = make("button", "", text);
  button.onclick = async () => {
    button.disabled = true;
    try { error(); await run(); }
    catch (failure) { error(errors[failure.message] || failure.message); }
    finally { button.disabled = false; }
  };
  return button;
}

function field(text, input) {
  const label = make("label", "field-label", text);
  label.append(input);
  return label;
}

function renderTouchLayoutSettings(game, savedProfiles, bindings) {
  get("game-touch-layout").open = false;
  const editor = get("game-touch-layout-editor");
  const fields = make("div");
  const preview = make("div", "touch-layout-preview");
  preview.setAttribute("aria-label", "触屏布局预览");
  const selection = document.createElement("select");
  const profilePicker = document.createElement("select");
  const profileName = document.createElement("input");
  profileName.maxLength = 40;
  const activeLabel = make("p", "detail");
  const status = make("p", "detail");
  status.setAttribute("role", "status");
  const report = message => { status.textContent = message || ""; };
  const mappings = new Map(bindings.filter(entry => entry.device === "touch").map(entry => [entry.code, entry.action]));
  const stick = () => ({ type: "stick", x: 4, y: 96, size: 112, opacity: 80, deadzone: 25, directions: 8 });
  const button = (action, x) => ({ type: "button", x, y: 96, size: 48, opacity: 80, action, label: "" });
  let profiles = savedProfiles || { revision: 0, activeId: null, profiles: [] };
  let profileId = profiles.activeId;
  let layout = [];
  let index = 0;
  const labelFor = control => control.type === "stick" ? "摇杆" : control.label || touchActions[control.action].at(-1);

  function refreshProfiles() {
    const active = profiles.profiles.find(profile => profile.id === profiles.activeId);
    profilePicker.replaceChildren(new Option("新建布局", ""), ...profiles.profiles.map(profile =>
      new Option(profile.name, profile.id)));
    profilePicker.value = profileId || "";
    activeLabel.textContent = `当前启用 · ${active?.name || "默认触屏按键"}`;
    const saved = profiles.profiles.some(profile => profile.id === profileId);
    duplicate.disabled = !layout.length || profiles.profiles.length >= maxTouchProfiles;
    remove.disabled = !saved;
    activate.disabled = !saved || profileId === profiles.activeId;
  }

  function loadProfile(id) {
    profileId = id;
    const selected = profiles.profiles.find(profile => profile.id === id);
    layout = selected?.layout.map(control => ({ ...control })) || [];
    profileName.value = selected?.name || "自定义布局";
    draw(0);
  }

  async function updateProfiles(action, id, data = {}) {
    const response = await api(`game/${game.id}/touch-layout`, { action, id, revision: profiles.revision, ...data });
    profiles = response.touchProfiles;
  }

  function draw(preferred = index) {
    index = layout.length ? Math.max(0, Math.min(preferred, layout.length - 1)) : -1;
    selection.replaceChildren();
    preview.replaceChildren();
    fields.replaceChildren();
    for (const [position, control] of layout.entries()) {
      const title = `${position + 1} · ${labelFor(control)}`;
      selection.append(new Option(title, String(position)));
      const marker = make("button", "touch-placed", labelFor(control));
      marker.setAttribute("aria-label", `编辑 ${title}`);
      marker.setAttribute("aria-pressed", String(position === index));
      positionTouchControl(marker, control, 0.45);
      marker.onclick = () => { draw(position); selection.focus(); };
      preview.append(marker);
    }
    selection.disabled = !layout.length;
    selection.value = String(index);
    addStick.disabled = addButton.disabled = layout.length >= maxTouchControls;
    persist.disabled = !layout.length;
    refreshProfiles();
    if (index < 0) {
      fields.append(make("p", "detail", "添加摇杆或按钮开始编辑。"));
      return;
    }
    const control = layout[index];
    function updatePreview() {
      const marker = preview.children[index];
      const title = `${index + 1} · ${labelFor(control)}`;
      marker.textContent = labelFor(control);
      selection.options[index].textContent = title;
      marker.setAttribute("aria-label", `编辑 ${title}`);
      positionTouchControl(marker, control, 0.45);
      report("");
    }
    function number(label, key, min, max) {
      const input = document.createElement("input");
      input.type = "number";
      input.min = min;
      input.max = max;
      input.value = control[key];
      input.oninput = () => {
        const value = input.valueAsNumber;
        if (!Number.isInteger(value) || value < min || value > max) return;
        control[key] = value;
        updatePreview();
      };
      input.onblur = () => { input.value = control[key]; };
      return field(label, input);
    }
    function select(label, key, options) {
      const input = document.createElement("select");
      for (const [value, name] of options) input.append(new Option(name, value));
      input.value = control[key];
      input.onchange = () => {
        control[key] = key === "directions" ? Number(input.value) : input.value;
        updatePreview();
      };
      return field(label, input);
    }
    const dimensions = make("div", "tool-row");
    dimensions.append(number("横向位置（%）", "x", 0, 100), number("纵向位置（%）", "y", 0, 100),
      number("尺寸（像素）", "size", 44, 168), number("透明度（%）", "opacity", 20, 100));
    fields.append(dimensions);
    function color(label, key, fallback) {
      const input = document.createElement("input");
      input.type = "color";
      input.value = control[key] || fallback;
      input.oninput = () => { control[key] = input.value; updatePreview(); };
      return field(label, input);
    }
    const behavior = make("div", "tool-row");
    behavior.append(color("背景颜色", "background", "#202838"),
      color("前景颜色", "foreground", control.type === "stick" ? "#8194bd" : "#ffffff"));
    if (control.type === "stick") {
      behavior.append(number("摇杆死区（%）", "deadzone", 5, 75),
        select("方向数", "directions", [[4, "四向"], [8, "八向"]]));
    } else {
      const label = document.createElement("input");
      label.maxLength = 12;
      label.value = control.label;
      label.oninput = () => { control.label = label.value; updatePreview(); };
      behavior.append(select("按钮动作", "action", Object.entries(touchActions).map(([key, labels]) => [key, labels.at(-1)])),
        field("按钮文字", label));
    }
    behavior.append(operation("移除选中控件", () => { layout.splice(index, 1); draw(); }, report));
    fields.append(behavior);
  }

  selection.onchange = () => draw(Number(selection.value));
  profilePicker.onchange = () => { report(""); loadProfile(profilePicker.value || null); };
  const addStick = operation("添加摇杆", () => {
    if (layout.length < maxTouchControls) { layout.push(stick()); draw(layout.length - 1); }
  }, report);
  const addButton = operation("添加按钮", () => {
    if (layout.length < maxTouchControls) { layout.push(button("ok", 96)); draw(layout.length - 1); }
  }, report);
  const preset = operation("载入摇杆布局", () => {
    const slots = [["shift", 61], ["escape", 80], ["ok", 99]];
    layout = [stick(), ...slots.flatMap(([action, x], slot) => {
      const mapped = mappings.get(slot + 4) || action;
      return Object.hasOwn(touchActions, mapped) ? [button(mapped, x)] : [];
    })];
    draw(0);
  }, report);
  const persist = operation("保存触屏布局", async () => {
    const normalized = normalizeTouchLayout(layout);
    if (!normalized) throw new Error("touch-layout");
    await updateProfiles("save", profileId, { layout: normalized, name: profileName.value });
    loadProfile(profiles.activeId);
    report("已保存布局，下次启动生效。");
  }, report);
  const reset = operation("恢复默认触屏布局", async () => {
    await updateProfiles("activate", null);
    refreshProfiles();
    report("已恢复默认布局，下次启动生效。");
  }, report);
  const duplicate = operation("复制布局", () => {
    if (!layout.length || profiles.profiles.length >= maxTouchProfiles) return;
    const name = profileName.value.trim() || "自定义布局";
    profileId = null;
    profileName.value = `${name.slice(0, 37)} 副本`;
    refreshProfiles();
  }, report);
  const activate = operation("启用选中布局", async () => {
    await updateProfiles("activate", profileId);
    refreshProfiles();
    report("已切换布局，下次启动生效。");
  }, report);
  const remove = operation("删除布局", async () => {
    if (!profileId || !confirm(`删除触屏布局「${profiles.profiles.find(profile => profile.id === profileId)?.name}」？`)) return;
    await updateProfiles("remove", profileId);
    loadProfile(profiles.activeId);
  }, report);
  const scheme = make("div", "tool-row");
  scheme.append(field("触屏布局方案", profilePicker), field("布局名称", profileName), duplicate, activate, remove);
  const controls = make("div", "tool-row");
  controls.append(addStick, addButton, preset);
  const footer = make("div", "tool-row");
  footer.append(persist, reset);
  editor.replaceChildren(activeLabel, scheme, controls, preview, field("选中控件", selection), fields, footer, status);
  loadProfile(profileId);
}

function downloadData(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadJson(value, name) {
  downloadData(JSON.stringify(value, null, 2), name, "application/json");
}

function renderTranslationLog(runtime, error, prepareEdit, createRule) {
  const log = make("details", "setting-group translation-log");
  const search = document.createElement("input");
  search.type = "text";
  search.maxLength = 150;
  const filter = document.createElement("select");
  const labels = { "": "全部", dictionary: "词表", live: "即时翻译", missing: "未命中", disabled: "翻译关闭" };
  for (const [value, label] of Object.entries(labels)) {
    const option = make("option", "", label);
    option.value = value;
    filter.append(option);
  }
  const results = make("div", "translation-entries");
  const count = make("p", "detail");
  count.setAttribute("role", "status");
  const previous = make("button", "", "上一页");
  const next = make("button", "", "下一页");
  let offset = 0;
  let sequence = 0;
  const paging = make("div", "actions");
  paging.hidden = true;
  paging.append(previous, next);
  async function load(start = 0) {
    const request = ++sequence;
    const { rows, total } = await runtime({ action: "translation-log", query: search.value, source: filter.value, offset: start });
    if (request !== sequence || !log.isConnected || !log.open) return;
    if (start && start >= total) return load(0);
    offset = start;
    count.textContent = total ? `${offset + 1}–${offset + rows.length} / ${total} 条` : "没有符合条件的记录。";
    results.replaceChildren();
    for (const { text, translated, source, key, suggestion } of rows) {
      const entry = make("div", "tool-entry");
      entry.append(make("b", "detail", labels[source]), make("p", "translation-original", text));
      if (translated !== text) entry.append(make("p", "translation-original", translated));
      const edit = make("button", "", source === "dictionary" ? "修订词条" : "加入词表");
      edit.onclick = () => {
        const { value, save } = prepareEdit(key, suggestion);
        const translation = document.createElement("textarea");
        translation.rows = 2;
        translation.maxLength = 4096;
        translation.value = value;
        const editor = make("div", "setting-group");
        const saved = make("p", "detail");
        saved.setAttribute("role", "status");
        const submit = operation("保存到词表", async () => {
          await save(translation.value);
          saved.textContent = "词表已更新。";
        }, error);
        editor.append(field("译文", translation), submit, saved);
        edit.replaceWith(editor);
        translation.focus();
      };
      entry.append(edit);
      if (translated !== text && suggestion) {
        const rule = make("button", "", "用此条创建修正");
        rule.onclick = () => {
          try { error(); createRule(key, suggestion); }
          catch (failure) { error(errors[failure.message] || failure.message); }
        };
        entry.append(rule);
      }
      results.append(entry);
    }
    paging.hidden = total <= 15;
    previous.disabled = !offset;
    next.disabled = offset + rows.length >= total;
  }
  const controls = make("div", "tool-row");
  controls.append(field("搜索记录", search), field("来源", filter),
    operation("刷新记录", () => load(), error),
    operation("清空记录", async () => { await runtime({ action: "translation-log-clear" }); await load(); }, error));
  const show = offset => load(offset).catch(failure => error(failure.message));
  previous.onclick = () => show(offset - 15);
  next.onclick = () => show(offset + 15);
  search.onkeydown = event => {
    if (event.key === "Enter" && !event.isComposing) show(0);
  };
  filter.onchange = () => show(0);
  log.ontoggle = () => { if (log.open) show(0); };
  log.append(make("summary", "", "翻译记录"), make("p", "detail", "记录当前游玩的对白、选项和说话人，最多保留 400 条。"),
    controls, count, results, paging);
  return log;
}

function renderTranslationRules(initial, save, preview, csv, error) {
  const panel = make("details", "setting-group translation-log");
  const list = make("div", "translation-entries");
  const status = make("p", "detail");
  status.setAttribute("role", "status");
  let rules = initial.map(rule => ({ ...rule }));
  function addDraft(original = "", find = "") {
    if (rules.length >= 48) throw new Error("translation-rules");
    if (original.length > 150 || find.length > 150) throw new Error("这条对白超过单个规则字段的长度，请手动填写要匹配的片段。");
    const rule = { original, find, replacement: "" };
    rules.push(rule);
    status.textContent = "";
    draw();
    panel.open = true;
    list.lastElementChild?.querySelectorAll("textarea")[2]?.focus();
  }
  function editField(rule, key, label) {
    const input = document.createElement("textarea");
    input.rows = 2;
    input.maxLength = 150;
    input.value = rule[key];
    input.oninput = () => { rule[key] = input.value; status.textContent = ""; };
    return field(label, input);
  }
  function regexOption(rule, key, label) {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = rule[key] === true;
    input.onchange = () => { rule[key] = input.checked; status.textContent = ""; };
    return field(label, input);
  }
  function draw() {
    list.replaceChildren();
    for (const [index, rule] of rules.entries()) {
      const item = make("div", "tool-entry");
      const up = make("button", "", "上移");
      up.disabled = index === 0;
      up.onclick = () => {
        [rules[index - 1], rules[index]] = [rules[index], rules[index - 1]];
        status.textContent = "";
        draw();
      };
      const remove = make("button", "", "移除此规则");
      remove.onclick = () => { rules.splice(index, 1); status.textContent = ""; draw(); };
      const actions = make("div", "tool-row");
      actions.append(regexOption(rule, "originalRegex", "原文用正则"), regexOption(rule, "findRegex", "译文用正则"), up, remove);
      item.append(editField(rule, "original", "原文包含（可选）"), editField(rule, "find", "查找译文"),
        editField(rule, "replacement", "替换为"), actions);
      list.append(item);
    }
    add.disabled = rules.length >= 48;
  }
  const add = make("button", "", "添加修正规则");
  add.onclick = () => addDraft();
  const persist = operation("保存修正规则", async () => {
    const pending = JSON.stringify(rules);
    await save(rules);
    if (JSON.stringify(rules) === pending) status.textContent = "已保存翻译修正规则。";
  }, error);
  const actions = make("div", "actions");
  actions.append(add, persist);
  const interchange = make("div", "tool-row");
  const file = document.createElement("input");
  file.type = "file";
  file.accept = ".csv,text/csv";
  interchange.append(field("MTool 规则 CSV", file),
    operation("导入 CSV", async () => {
      const selected = file.files[0];
      if (!selected || selected.size > 256 * 1024) throw new Error("translation-rules");
      let text;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(await selected.arrayBuffer()); }
      catch { throw new Error("请使用 UTF-8 编码的 CSV。"); }
      const { rules: imported } = await csv({ csvAction: "parse", csv: text });
      rules = imported;
      file.value = "";
      draw();
      status.textContent = `已加载 ${rules.length} 条规则。保存后生效。`;
    }, error),
    operation("导出 CSV", async () => {
      const result = await csv({ csvAction: "format", rules });
      downloadData(result.csv, "MTool-翻译修正规则.csv", "text/csv;charset=utf-8");
    }, error));
  const sample = make("details", "translation-log");
  const original = document.createElement("textarea");
  const translated = document.createElement("textarea");
  for (const input of [original, translated]) {
    input.rows = 2;
    input.maxLength = 4096;
  }
  const output = make("p", "translation-original translation-rule-result");
  output.setAttribute("role", "status");
  const includeMCenter = document.createElement("input");
  includeMCenter.type = "checkbox";
  const showSkipped = document.createElement("input");
  showSkipped.type = "checkbox";
  const details = make("details", "translation-log");
  const traceRows = make("div", "translation-entries");
  const traceSummary = make("p", "detail");
  const traceCopyText = document.createElement("textarea");
  traceCopyText.readOnly = true;
  traceCopyText.rows = 4;
  const traceCopyField = field("可复制的试算详情", traceCopyText);
  const traceCopyStatus = make("p", "detail");
  traceCopyStatus.setAttribute("role", "status");
  const statusLabels = {
    applied: "已替换", unchanged: "已命中，结果相同", "original-mismatch": "原文条件未命中",
    "translation-mismatch": "译文未命中", "too-long": "替换结果过长", error: "替换失败"
  };
  let traceSteps = [];
  const visibleSteps = () => traceSteps.filter(step => showSkipped.checked || step.status === "applied");
  const stepTitle = step => {
    const origin = step.stage === "mcenter" ? "MCenter" : "游戏库";
    return `${origin}第 ${step.index} 条 · ${statusLabels[step.status] || step.status}`;
  };
  const sourceScopes = { bundled: "游戏自带", game: "该游戏已安装", shared: "同引擎共享" };
  const sourceText = source => source && [
    sourceScopes[source.scope], source.bundleName, source.collectionName,
    `#${source.collectionId} 中第 ${source.index} 条可用规则`
  ].filter(Boolean).join(" · ");
  const patternText = (text, flags) => flags === null ? text : `/${text}/${flags}`;
  const ruleText = step => [
    step.original ? `原文条件 ${patternText(step.original, step.originalFlags)}` : null,
    `查找 ${patternText(step.find, step.findFlags)} → ${step.replacement || "（空）"}`
  ].filter(Boolean).join("\n");
  const copyTrace = operation("复制试算详情", async () => {
    traceCopyText.value = [traceSummary.textContent, `试算结果\n${output.textContent}`, ...visibleSteps().map(step => [
      stepTitle(step), sourceText(step.source), ruleText(step),
      step.before !== step.after ? `替换前\n${step.before}\n替换后\n${step.after}` : null
    ].filter(Boolean).join("\n"))].join("\n\n");
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(traceCopyText.value);
        traceCopyStatus.textContent = "已复制试算详情。";
        return;
      } catch { /* Fall back to a selectable field. */ }
    }
    traceCopyField.hidden = false;
    traceCopyText.focus();
    traceCopyText.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch { /* Selection remains available. */ }
    traceCopyStatus.textContent = copied ? "已复制试算详情。" : "已选中试算详情，可手动复制。";
  }, error);
  function drawTrace() {
    traceCopyField.hidden = true;
    traceCopyStatus.textContent = "";
    traceRows.replaceChildren();
    for (const step of visibleSteps()) {
      const entry = make("div", "tool-entry");
      entry.append(make("b", "", stepTitle(step)));
      if (step.source) entry.append(make("p", "detail", sourceText(step.source)));
      entry.append(make("p", "translation-original", ruleText(step)));
      if (step.before !== step.after) entry.append(make("p", "translation-original", step.before),
        make("p", "translation-original", step.after));
      traceRows.append(entry);
    }
    if (!traceRows.childElementCount) traceRows.append(make("p", "detail", "没有可显示的替换步骤。"));
  }
  showSkipped.onchange = drawTrace;
  details.hidden = true;
  details.append(make("summary", "", "逐条试算"), field("显示未替换的规则", showSkipped), traceSummary,
    copyTrace, traceCopyStatus, traceCopyField, traceRows);
  sample.append(make("summary", "", "试算规则"), field("测试原文", original), field("测试译文", translated),
    field("包含已启用的 MCenter 修正", includeMCenter),
    operation("查看修正结果", async () => {
      if (!translated.value) throw new Error("请输入待修正的译文。");
      const result = await preview(rules, original.value, translated.value, includeMCenter.checked);
      output.textContent = result.translated || "修正后为空。";
      traceSteps = result.steps;
      const applied = traceSteps.filter(step => step.status === "applied").length;
      traceSummary.textContent = `${traceSteps.length} 条规则中有 ${applied} 条替换了译文。耗时 ${result.elapsedMs} 毫秒。`;
      drawTrace();
      details.hidden = false;
    }, message => { output.textContent = ""; details.hidden = true; error(message); }), output, details);
  panel.append(make("summary", "", "运行时翻译修正"),
    make("p", "detail", "按顺序替换词表或即时翻译产出的译文。"), list, actions, interchange, sample, status);
  draw();
  return { panel, addDraft };
}

const translationCache = (game, profile, request) =>
  api(`game/${game.id}/translation-cache`, { ...profile, ...request });

async function connectGameTranslator(game, { provider, source, target }) {
  if (provider === "device") {
    if (typeof globalThis.Translator?.create !== "function") throw new Error("translation-service");
    const pair = { sourceLanguage: source, targetLanguage: target };
    if (await globalThis.Translator.availability?.(pair) === "unavailable") throw new Error("translation-language");
    const device = await globalThis.Translator.create(pair);
    return { translate: texts => Promise.all(texts.map(text => device.translate(text))), destroy: () => device.destroy() };
  }
  return { translate: async texts => (await api(`game/${game.id}/translate`, { source, target, texts })).translations, destroy() {} };
}

function createLiveTranslator(game, live, profile, cacheOnly = false) {
  let translator;
  let closed = false;
  return {
    profile, cacheOnly,
    async translate(texts) {
      const saved = await translationCache(game, profile, { action: "lookup", texts });
      const missing = texts.filter((_, index) => saved.translations[index] === null);
      if (cacheOnly || !missing.length || closed || live.used + missing.length > 600) return saved.translations;
      live.used += missing.length;
      try {
        translator ??= await connectGameTranslator(game, profile);
        if (closed) { translator.destroy(); return saved.translations; }
        const fresh = await translateProtected(missing, translator.translate);
        const entries = fresh.flatMap((text, index) => text ? [[missing[index], text]] : []);
        if (entries.length && !closed) {
          await translationCache(game, profile, { action: "store", generation: saved.generation, entries }).catch(() => {});
        }
        let next = 0;
        return saved.translations.map(text => text ?? fresh[next++]);
      } catch {
        return saved.translations;
      }
    },
    destroy() { closed = true; translator?.destroy(); }
  };
}

function renderTermEditor(load, getSettings, save, error) {
  const panel = make("details", "setting-group translation-log");
  const display = make("div", "translation-entries");
  const status = make("p", "detail");
  status.setAttribute("role", "status");
  const textInput = value => Object.assign(document.createElement("input"), { type: "text", maxLength: 96, value });
  const query = textInput("");
  const modified = document.createElement("input");
  modified.type = "checkbox";
  const category = document.createElement("select");
  const matchCount = make("span", "detail");
  const batchFind = textInput("");
  const batchReplace = textInput("");
  const original = textInput("");
  const previous = textInput("");
  const aliases = document.createElement("textarea");
  aliases.rows = 2;
  aliases.maxLength = 7 * 97 - 1;
  const replacement = textInput("");
  let candidates;
  let draft;
  let baseline;
  let sourceId;
  let page = 0;
  function filterTerms(dictionary) {
    const terms = new Map((candidates || []).map(term => [term.original, term]));
    for (const key of draft.keys()) if (!terms.has(key)) terms.set(key, { original: key, tags: ["自定义"] });
    const needle = query.value.trim().toLowerCase();
    return [...terms.values()].filter(term => {
      const edit = draft.get(term.original);
      return (!category.value || term.tags.includes(category.value)) && (!modified.checked || edit) && (!needle ||
        [term.original, dictionary.get(term.original), edit?.previous, edit?.replacement, ...(edit?.aliases || []), ...term.tags]
          .some(text => text?.toLowerCase().includes(needle)));
    });
  }
  function draw() {
    if (!draft) return;
    const previousCategory = category.value;
    const tags = new Set((candidates || []).flatMap(term => term.tags));
    const named = new Set((candidates || []).map(term => term.original));
    if ([...draft.keys()].some(key => !named.has(key))) tags.add("自定义");
    category.replaceChildren(new Option("全部分类", ""), ...[...tags].map(tag => new Option(tag, tag)));
    if (tags.has(previousCategory)) category.value = previousCategory;
    const dictionary = new Map(getSettings().entries);
    const matches = filterTerms(dictionary);
    matchCount.textContent = `匹配 ${matches.length} 个名词`;
    const pages = Math.max(1, Math.ceil(matches.length / 24));
    page = Math.min(page, pages - 1);
    display.replaceChildren();
    for (const term of matches.slice(page * 24, (page + 1) * 24)) {
      const edit = draft.get(term.original);
      const from = edit?.previous ?? dictionary.get(term.original) ?? "";
      const row = make("div", "tool-row");
      row.append(make("b", "", term.original), make("span", "detail", [...term.tags, edit?.replacement ?? from].filter(Boolean).join(" · ")),
        operation("修订", () => {
          original.value = term.original;
          previous.value = from;
          aliases.value = (edit?.aliases || []).join("\n");
          replacement.value = edit?.replacement || "";
          replacement.focus();
        }, error));
      if (edit) row.append(operation("恢复原译名", () => { draft.delete(term.original); draw(); }, error));
      display.append(row);
    }
    if (!matches.length) display.append(make("p", "detail", "没有匹配的名词。"));
    if (pages > 1) {
      const back = operation("上一页", () => { page--; draw(); }, error);
      const next = operation("下一页", () => { page++; draw(); }, error);
      back.disabled = page === 0;
      next.disabled = page + 1 === pages;
      const paging = make("div", "tool-row");
      paging.append(back, make("span", "detail", `${page + 1} / ${pages}`), next);
      display.append(paging);
    }
  }
  function reset() {
    sourceId = getSettings().sourceId || null;
    baseline = new Map((getSettings().terms || []).map(entry => [entry.original, entry]));
    draft = new Map(baseline);
    for (const input of [original, previous, aliases, replacement]) input.value = "";
    status.textContent = "";
    page = 0;
    draw();
  }
  function refresh() {
    const saved = new Map((getSettings().terms || []).map(entry => [entry.original, entry]));
    const same = draft.size === baseline.size && [...draft].every(([name, term]) => {
      const previous = baseline.get(name);
      return previous?.previous === term.previous && previous?.replacement === term.replacement &&
        JSON.stringify(previous?.aliases || []) === JSON.stringify(term.aliases || []);
    });
    if (same) {
      baseline = saved;
      draft = new Map(saved);
    }
    draw();
  }
  panel.ontoggle = async () => {
    if (!panel.open || candidates) return;
    status.textContent = "正在读取游戏名词。";
    try { ({ candidates } = await load()); draw(); }
    catch (failure) { error(errors[failure.message] || failure.message); }
    finally { status.textContent = ""; }
  };
  query.oninput = modified.onchange = category.onchange = () => { page = 0; draw(); };
  const toolbar = make("div", "tool-row");
  toolbar.append(field("搜索名词、译名或分类", query), field("名词分类", category), field("只看已修订", modified), matchCount);
  const batch = make("details", "translation-log setting-group");
  const batchActions = make("div", "tool-row");
  batchActions.append(field("查找现译名", batchFind), field("替换为", batchReplace),
    operation("替换筛选结果", () => {
      const needle = batchFind.value;
      if (!needle) throw new Error("请输入要查找的译名。");
      const dictionary = new Map(getSettings().entries);
      const changes = [];
      for (const term of filterTerms(dictionary)) {
        const edit = draft.get(term.original);
        const translation = edit?.replacement ?? dictionary.get(term.original) ?? "";
        const result = translation.replaceAll(needle, () => batchReplace.value).trim();
        if (result === translation) continue;
        if (result.length > 96 || !/\p{L}/u.test(result) || /[\\\p{C}]/u.test(result)) throw new Error("translation-terms");
        const previous = edit?.previous ?? dictionary.get(term.original) ?? "";
        changes.push({ ...edit, original: term.original, previous: previous.length <= 96 &&
          /\p{L}/u.test(previous) && !/[\\\p{C}]/u.test(previous) ? previous.trim() : "", replacement: result });
      }
      if (new Set([...draft.keys(), ...changes.map(change => change.original)]).size > 120) throw new Error("translation-terms");
      for (const change of changes) draft.set(change.original, change);
      status.textContent = `已更新 ${changes.length} 项待保存的名词修订。`;
      draw();
    }, error),
    operation("恢复筛选结果", () => {
      const matches = filterTerms(new Map(getSettings().entries));
      let changed = 0;
      for (const term of matches) if (draft.delete(term.original)) changed++;
      status.textContent = `已恢复 ${changed} 项名词的原译名，保存后生效。`;
      draw();
    }, error));
  batch.append(make("summary", "", "批量处理筛选结果"), batchActions);
  const editor = make("div", "tool-row");
  editor.append(field("名词原文", original), field("对白中的旧译名", previous), field("其他旧译名（每行一个）", aliases),
    field("统一译名", replacement),
    operation("加入修订", () => {
      const entry = { original: original.value.trim(), previous: previous.value.trim(), replacement: replacement.value.trim() };
      const oldNames = [...new Set(aliases.value.split("\n").map(value => value.trim())
        .filter(value => value && value !== entry.previous))];
      if (!entry.original || !entry.replacement || oldNames.length > 7 ||
          oldNames.some(value => value.length > 96 || !/\p{L}/u.test(value) || /[\\\p{C}]/u.test(value))) {
        throw new Error("translation-terms");
      }
      if (oldNames.length) entry.aliases = oldNames;
      draft.set(entry.original, entry);
      status.textContent = "待保存的修订已更新。";
      draw();
    }, error));
  const saveDraft = operation("保存名词修订", async () => {
    const expectedSource = sourceId;
    const submitted = draft;
    for (const controls of [display, batch, editor]) controls.inert = true;
    try {
      const saved = await save([...draft.values()], expectedSource, [...baseline.values()]);
      if (!saved || sourceId !== expectedSource || draft !== submitted) return;
      baseline = new Map(saved.map(entry => [entry.original, entry]));
      draft = new Map(baseline);
      status.textContent = `已保存 ${saved.length} 项名词修订。`;
      draw();
    } finally {
      for (const controls of [display, batch, editor]) controls.inert = false;
    }
  }, error);
  panel.append(make("summary", "", "名词修订"), toolbar, batch, display, editor, saveDraft, status);
  reset();
  return { panel, refresh, reset };
}

async function renderTranslations(game, parent, error, runtime, live) {
  const route = `game/${game.id}/translations`;
  const sourceRoute = `game/${game.id}/translation-source`;
  const box = make("div", "setting-group");
  parent.append(box);
  let settings = await api(route);
  const enabled = document.createElement("input");
  enabled.type = "checkbox";
  enabled.checked = settings.enabled;
  const enable = make("label", "switch-row", "启用游戏内翻译");
  enable.append(enabled);
  const details = make("p", "detail");
  const sourceDetails = make("p", "detail");
  let updateEditControls = () => {};
  const updateCount = () => {
    details.textContent = `已加载 ${settings.entries.length} 条词条。导出文件中每个原文对应一个译文。`;
    const source = settings.source;
    sourceDetails.textContent = source
      ? `当前文件：${source.name}${settings.sourceError ? ` · ${errors[settings.sourceError] || "暂时无法加载"}` : ""}`
      : "还未选择自动加载的翻译文件。";
    updateEditControls();
  };
  updateCount();
  const file = document.createElement("input");
  file.type = "file";
  file.accept = ".json,application/json";
  const dictionaryVersion = (value = settings) => ({
    sourceId: value.sourceId || null, sourceRevision: value.sourceRevision
  });
  const matchesDictionary = (version, value = settings) => {
    const current = dictionaryVersion(value);
    return version.sourceId === current.sourceId && version.sourceRevision === current.sourceRevision;
  };
  async function merge(entries, missingOnly = false, version = dictionaryVersion(), expected) {
    if (!matchesDictionary(version)) throw new Error("translation-source-changed");
    const reply = await api(route, { enabled: enabled.checked, entries, merge: true, missingOnly, ...version, expected });
    if (!matchesDictionary(version)) throw new Error("translation-source-changed");
    settings = { ...settings, enabled: reply.enabled, editCount: reply.total,
      entries: [...new Map([...settings.entries, ...reply.applied])] };
    updateCount();
    return reply;
  }
  async function extract() {
    const observed = runtime ? (await runtime({ action: "translation-extract" })).entries : [];
    const dictionary = new Map(settings.entries);
    const originals = new Set(observed.map(([text]) => text));
    let cursor;
    let limited = false;
    do {
      const page = await api(`game/${game.id}/text${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
      for (const text of page.texts) originals.add(text);
      cursor = page.nextCursor;
      limited ||= page.limited;
      details.textContent = cursor ? `已提取 ${originals.size} 条，正在读取剩余文本…` :
        `已提取 ${originals.size} 条文本${limited ? "，部分数据文件无法读取或超出大小限制" : ""}。`;
    } while (cursor);
    let texts = [...originals];
    if (runtime && (await runtime({ action: "mcenter-text-status" })).filters) {
      details.textContent = `正在处理 ${texts.length} 条提取文本。`;
      const transformed = new Set();
      for (let offset = 0; offset < texts.length; offset += 200) {
        const batch = await runtime({ action: "mcenter-text-filter", texts: texts.slice(offset, offset + 200) });
        for (const text of batch) if (text.trim()) transformed.add(text);
      }
      texts = [...transformed];
      details.textContent = `MCenter 文本提取脚本处理后得到 ${texts.length} 条词条。`;
    }
    return texts.map(text => [text, dictionary.get(text) || ""]);
  }
  const actions = make("div", "actions");
  const sourceActions = make("div", "actions");
  const gameFiles = document.createElement("select");
  const gameFilesBox = field("游戏目录中的 JSON", gameFiles);
  gameFilesBox.hidden = true;
  const selectGameFile = operation("设为翻译文件", () => selectSource({ kind: "nas", path: gameFiles.value }), error);
  selectGameFile.hidden = true;
  const clearSource = operation("取消选用", () => selectSource({ kind: "clear" }), error);
  clearSource.hidden = !settings.source;
  const reloadStatus = make("p", "detail");
  reloadStatus.setAttribute("role", "status");
  reloadStatus.hidden = true;
  const reloadSource = operation("重新读取词表", async () => {
    const current = settings;
    reloadStatus.hidden = true;
    const latest = await api(route);
    if (settings !== current || latest.sourceId !== current.sourceId) throw new Error("translation-source-changed");
    if (latest.sourceError) throw new Error(latest.sourceError);
    if (runtime) await runtime({ action: "translation-reload", settings: latest, refreshCurrent: true });
    if (settings !== current) return;
    if (enabled.checked === current.enabled) enabled.checked = latest.enabled;
    settings = latest;
    resetReplacement();
    termEditor.refresh();
    updateCount();
    if (!editor.hidden) showEntries();
    reloadStatus.textContent = "已重新读取词表。";
    reloadStatus.hidden = false;
  }, error);
  reloadSource.hidden = !settings.source;
  async function selectSource(data) {
    settings = await api(sourceRoute, data);
    enabled.checked = settings.enabled;
    clearSource.hidden = !settings.source;
    reloadSource.hidden = !settings.source;
    replaceUpload.hidden = settings.source?.kind !== "upload";
    reloadStatus.hidden = true;
    resetReplacement();
    const replacing = data.kind === "replace-upload";
    if (replacing) termEditor.refresh();
    else termEditor.reset();
    updateCount();
    if (runtime) await runtime({ action: "translation-reload", settings, ...(replacing ? { refreshCurrent: true } : {}) });
    if (!editor.hidden) showEntries();
  }
  sourceActions.append(operation("从游戏目录选", async () => {
    const { files } = await api(sourceRoute);
    if (!files.length) throw new Error("游戏目录中没有可选的 JSON 文件。");
    gameFiles.replaceChildren();
    for (const filename of files) {
      const option = make("option", "", filename.split(/[\\/]/).pop());
      option.value = filename;
      gameFiles.append(option);
    }
    if (settings.source?.path && files.includes(settings.source.path)) gameFiles.value = settings.source.path;
    gameFilesBox.hidden = false;
    selectGameFile.hidden = false;
  }, error), selectGameFile, operation("沿用 MTool 词表", () => selectSource({ kind: "mtool" }), error), reloadSource, clearSource);
  if (access?.gateway) sourceActions.append(operation("从飞牛选文件", async () => {
    const selected = pickedPath(await nasPicker({ title: "选择翻译 JSON", directory: false, multiple: false,
      accept: [".json"], sidebarGroup }));
    if (!selected) return;
    try {
      await selectSource({ kind: "nas", path: selected });
    } catch (failure) {
      if (failure.message !== "authorization") throw failure;
      const parentPath = selected.slice(0, selected.lastIndexOf("/"));
      error("请先授权翻译文件所在目录。");
      const folder = pickedPath(await directoryPicker(parentPath));
      if (folder) await selectSource({ kind: "nas", path: selected });
    }
  }, error));
  const editor = make("div", "setting-group");
  editor.hidden = true;
  const search = document.createElement("input");
  search.type = "text";
  search.maxLength = 150;
  const entriesBox = make("div", "translation-entries");
  const replacementPanel = make("details", "setting-group translation-log");
  const replacementBox = make("div", "translation-entries");
  const replacementStatus = make("p", "detail");
  replacementStatus.setAttribute("role", "status");
  function replacementInput() {
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = 150;
    return input;
  }
  const replacementQuery = replacementInput();
  const replacementFind = replacementInput();
  const replacementText = replacementInput();
  let replacementRequest;
  function resetReplacement() {
    replacementRequest = null;
    replacementBox.replaceChildren();
    replacementStatus.textContent = "";
    applyReplacement.disabled = true;
  }
  const applyReplacement = make("button", "", "应用批量替换");
  applyReplacement.disabled = true;
  applyReplacement.onclick = async () => {
    if (!replacementRequest) return;
    applyReplacement.disabled = true;
    const request = replacementRequest;
    try {
      const result = await api(`game/${game.id}/translation-replace`, { ...request, apply: true });
      const next = await api(route);
      if (matchesDictionary(request) && matchesDictionary(request, next)) {
        settings = next;
        enabled.checked = settings.enabled;
        updateCount();
        if (runtime) await runtime({ action: "translation-reload", settings });
        if (!editor.hidden) showEntries();
      }
      resetReplacement();
      replacementStatus.textContent = `已替换 ${result.count} 条译文。`;
    } catch (failure) {
      resetReplacement();
      error(errors[failure.message] || failure.message);
    }
  };
  const previewReplacement = operation("预览批量替换", async () => {
    resetReplacement();
    const request = { ...dictionaryVersion(), find: replacementFind.value,
      replacement: replacementText.value, query: replacementQuery.value, apply: false };
    if (!request.find) throw new Error("请输入要查找的译文。");
    const { count, token, preview } = await api(`game/${game.id}/translation-replace`, request);
    if (!matchesDictionary(request) || request.find !== replacementFind.value ||
        request.replacement !== replacementText.value || request.query !== replacementQuery.value) return;
    replacementStatus.textContent = `将替换 ${count} 条译文。`;
    for (const [original, translation] of preview) {
      const entry = make("div", "tool-entry");
      entry.append(make("p", "translation-original", original), make("p", "translation-original", translation));
      replacementBox.append(entry);
    }
    if (count) {
      replacementRequest = { ...request, token };
      applyReplacement.disabled = false;
    }
  }, error);
  for (const control of [replacementQuery, replacementFind, replacementText]) control.oninput = resetReplacement;
  const replacementControls = make("div", "tool-row");
  replacementControls.append(field("限定词条（可选）", replacementQuery), field("查找译文", replacementFind),
    field("替换为", replacementText), previewReplacement, applyReplacement);
  replacementPanel.append(make("summary", "", "批量替换译文"), replacementControls, replacementStatus, replacementBox);
  let editorPage = 0;
  function showEntries() {
    const query = search.value.trim().toLowerCase();
    const matching = settings.entries.filter(pair => !query || pair.some(text => text.toLowerCase().includes(query)));
    const pages = Math.max(1, Math.ceil(matching.length / 10));
    editorPage = Math.min(editorPage, pages - 1);
    entriesBox.replaceChildren();
    for (const [original, translation] of matching.slice(editorPage * 10, editorPage * 10 + 10)) {
      const input = document.createElement("textarea");
      input.rows = 2;
      input.maxLength = 4096;
      input.value = translation;
      const entry = make("div", "tool-entry");
      entry.append(make("p", "translation-original", original), field("译文", input), operation("保存此条", async () => {
        await merge([[original, input.value]]);
        if (runtime) await runtime({ action: "translation-reload", settings });
      }, error));
      entriesBox.append(entry);
    }
    if (!matching.length) entriesBox.append(make("p", "detail", "没有匹配的译文"));
    if (pages > 1) {
      const paging = make("div", "actions");
      const previous = operation("上一页", () => { editorPage--; showEntries(); }, error);
      previous.disabled = editorPage === 0;
      const next = operation("下一页", () => { editorPage++; showEntries(); }, error);
      next.disabled = editorPage + 1 === pages;
      paging.append(previous, make("span", "detail", `${editorPage + 1} / ${pages}`), next);
      entriesBox.append(paging);
    }
  }
  search.oninput = () => { editorPage = 0; showEntries(); };
  editor.append(field("搜索原文或译文", search), entriesBox);
  async function readUploadedDictionary() {
    const selected = file.files[0];
    if (!selected || selected.size > 24 * 1024 * 1024) throw new Error("translation-format");
    let raw;
    try { raw = JSON.parse(await selected.text()); }
    catch { throw new Error("translation-format"); }
    if (!raw || typeof raw !== "object") throw new Error("translation-format");
    const entries = Array.isArray(raw) ? raw : Array.isArray(raw.entries)
      ? [...Object.entries(raw).filter(([key]) => key.startsWith("MTool_Meta_DO_NOT_REMOVE")), ...raw.entries]
      : Object.entries(raw);
    return { name: selected.name, entries };
  }
  const replaceUpload = operation("更新当前上传词表", async () => {
    const current = settings;
    const next = await readUploadedDictionary();
    if (settings !== current) throw new Error("translation-source-changed");
    await selectSource({ kind: "replace-upload", ...next, sourceId: current.sourceId, revision: current.sourceRevision });
    file.value = "";
    reloadStatus.textContent = "已更新当前词表并保留本地修订。";
    reloadStatus.hidden = false;
  }, error);
  replaceUpload.hidden = settings.source?.kind !== "upload";
  actions.append(
    operation("保存设置", async () => {
      await merge([]);
      if (runtime) await runtime({ action: "translation-reload", settings });
    }, error),
    operation("导入词表", async () => {
      await selectSource({ kind: "upload", ...await readUploadedDictionary() });
      file.value = "";
    }, error),
    replaceUpload,
    operation("导出词表", async () => {
      const { entries, metadata } = await api(`${route}?export=dictionary`);
      downloadJson(Object.fromEntries([...metadata, ...entries]), "游戏翻译.json");
    }, error),
    operation("提取文本模板", async () => downloadJson(Object.fromEntries(await extract()), "游戏文本模板.json"), error),
    operation("逐条修订", () => { editor.hidden = !editor.hidden; if (!editor.hidden) showEntries(); }, error)
  );
  const mtoolExport = make("details", "setting-group translation-log");
  const mtoolExportActions = make("div", "tool-row");
  async function exportMTool(includeTranslations) {
    const [document, entries] = await Promise.all([api(`${route}?export=dictionary`), extract()]);
    const dictionary = new Map(document.entries);
    const texts = entries.filter(([text]) => !text.startsWith("MTool_Meta_DO_NOT_REMOVE"))
      .map(([text]) => [text, (includeTranslations && dictionary.get(text)) || text]);
    downloadJson(Object.fromEntries([...document.metadata, ...texts]), "ManualTransFile.json");
  }
  mtoolExportActions.append(operation("导出待译原文", () => exportMTool(false), error),
    operation("导出带译文的原文", () => exportMTool(true), error),
    operation("导出已应用修正的词表", async () => {
      const { metadata, entries } = await api(`${route}?export=applied`);
      downloadJson(Object.fromEntries([...metadata, ...entries]), "ManualTransFile.json");
    }, error));
  mtoolExport.append(make("summary", "", "导出 MTool 待译文件"), mtoolExportActions);
  const editActions = make("details", "setting-group translation-log");
  const editStatus = make("p", "detail");
  editStatus.setAttribute("role", "status");
  const clearEdits = make("button", "", "清空本地译文");
  const undoClear = make("button", "", "撤销清空");
  let editBusy = false;
  async function changeEdits(action) {
    editBusy = true;
    updateCount();
    try {
      error();
      const version = dictionaryVersion();
      const { changed } = await api(route, { action, ...version });
      const next = await api(route);
      if (!matchesDictionary(version) || !matchesDictionary(version, next)) return;
      settings = next;
      enabled.checked = settings.enabled;
      resetReplacement();
      if (!editor.hidden) showEntries();
      if (runtime) await runtime({ action: "translation-reload", settings });
      editStatus.textContent = action === "clear-edits" ? `已清空 ${changed} 条本地译文。` : `已恢复 ${changed} 条本地译文。`;
    } catch (failure) {
      error(errors[failure.message] || failure.message);
    } finally {
      editBusy = false;
      updateCount();
    }
  }
  clearEdits.onclick = () => {
    if (!confirm(`清空当前词表的 ${settings.editCount || 0} 条本地译文？可以撤销最近一次清空。`)) return;
    void changeEdits("clear-edits");
  };
  undoClear.onclick = () => { void changeEdits("undo-clear-edits"); };
  updateEditControls = () => {
    clearEdits.disabled = editBusy || !settings.editCount;
    undoClear.disabled = editBusy || !settings.undoClearCount;
  };
  updateEditControls();
  const editButtons = make("div", "tool-row");
  editButtons.append(clearEdits, undoClear);
  editActions.append(make("summary", "", "管理本地译文"), editButtons, editStatus);
  box.append(enable, sourceDetails, gameFilesBox, sourceActions, reloadStatus, details, field("翻译 JSON", file), actions, mtoolExport, editor,
    replacementPanel, editActions);
  const ruleEditor = renderTranslationRules(settings.rules || [], async rules => {
    const updates = await api(`game/${game.id}/translation-rules`, { rules });
    settings = { ...settings, rules: updates.rules };
    if (runtime) await runtime({ action: "translation-reload", settings });
  }, (rules, original, translated, includeMCenter) =>
    api(`game/${game.id}/translation-rules`, { rules, original, translated, preview: true, trace: true, includeMCenter }),
  payload => api(`game/${game.id}/translation-rules`, payload), error);
  const termPath = `game/${game.id}/translation-terms`;
  const termEditor = renderTermEditor(() => api(termPath), () => settings, async (terms, sourceId, expected) => {
    const version = { ...dictionaryVersion(), sourceId };
    if (!matchesDictionary(version)) throw new Error("translation-source-changed");
    const result = await api(termPath, { terms, expected, ...version });
    if (!matchesDictionary(version)) return;
    settings = { ...settings, terms: result.terms };
    if (runtime) await runtime({ action: "translation-reload", settings });
    return result.terms;
  }, error);
  box.append(ruleEditor.panel);
  if (!runtime) box.append(renderMCenter(game, error, async () => {
    const latest = await api(route);
    settings = { ...settings, mcenterRules: latest.mcenterRules || [], mcenterFilterIds: latest.mcenterFilterIds || [] };
  }));
  box.append(termEditor.panel);
  const deviceTranslation = typeof globalThis.Translator?.create === "function";
  const serviceTranslation = access?.translationService === true;
  if (runtime || deviceTranslation || serviceTranslation || settings.liveProfile) {
    const auto = make("div", "setting-group");
    auto.append(make("h3", "", "自动翻译"));
    if (!deviceTranslation && !serviceTranslation) {
      auto.append(make("p", "detail", "当前浏览器可使用已有缓存。新译文需要设备内翻译或已配置的 LibreTranslate 服务。"));
    }
    {
      function language(defaultValue, forSource = false) {
        const select = document.createElement("select");
        for (const [code, name] of translationLanguages) {
          const option = make("option", "", name);
          option.value = code;
          select.append(option);
        }
        if (forSource) select.append(new Option("自动检测", "auto"));
        select.value = defaultValue;
        return select;
      }
      const source = language(settings.liveProfile?.source || "ja", true);
      const target = language(settings.liveProfile?.target || "zh");
      source.setAttribute("aria-label", "原文语言");
      target.setAttribute("aria-label", "译文语言");
      const provider = document.createElement("select");
      for (const [name, label, available] of [["device", "浏览器设备内翻译", deviceTranslation],
        ["service", "LibreTranslate", serviceTranslation]]) {
        const entry = make("option", "", available ? label : `${label}（仅缓存）`);
        entry.value = name;
        provider.append(entry);
      }
      provider.value = settings.liveProfile?.provider || (deviceTranslation ? "device" : serviceTranslation ? "service" : "device");
      function syncSource() {
        const auto = source.querySelector('option[value="auto"]');
        auto.disabled = auto.hidden = provider.value !== "service";
        if (auto.disabled && source.value === "auto") source.value = "ja";
      }
      provider.addEventListener("change", syncSource);
      syncSource();
      const autoCache = document.createElement("input");
      autoCache.type = "checkbox";
      autoCache.checked = settings.liveProfile?.autoCache === true;
      const progress = make("p", "detail");
      progress.setAttribute("role", "status");
      const currentProfile = () => {
        if (source.value === target.value) throw new Error("原文语言与译文语言需不同");
        return { source: source.value, target: target.value, provider: provider.value };
      };
      const verifyPair = operation("检测语言组合", async () => {
        const profile = currentProfile();
        if (profile.provider === "device") {
          if (typeof globalThis.Translator?.availability !== "function") throw new Error("当前浏览器未提供语言检测接口。");
          const state = await globalThis.Translator.availability({ sourceLanguage: profile.source, targetLanguage: profile.target });
          if (state === "unavailable") throw new Error("translation-language");
          progress.textContent = state === "available" ? "所选语言组合可用。" : "所选语言组合可用，需要下载浏览器模型。";
        } else {
          const result = await api(`game/${game.id}/translate`, { action: "languages", source: profile.source, target: profile.target });
          if (!result.available) throw new Error("translation-language");
          progress.textContent = "所选语言组合可用。";
        }
      }, message => { progress.textContent = message || ""; });
      const sameProfile = (first, second) => first && second &&
        first.provider === second.provider && first.source === second.source && first.target === second.target;
      const cache = (profile, request) => translationCache(game, profile, request);
      const pause = make("button", "", "暂停翻译");
      pause.hidden = true;
      let pauseRequested = false;
      pause.onclick = () => { pauseRequested = true; pause.disabled = true; };
      const connectTranslator = (profile = currentProfile()) => connectGameTranslator(game, profile);
      const dialogue = createDialogueTextTools();
      const generateCache = operation("预生成翻译缓存", async () => {
        if (!pause.hidden) throw new Error("已有翻译任务正在运行");
        const profile = currentProfile();
        const version = dictionaryVersion();
        const dialog = box.closest("dialog");
        const waiting = () => !pauseRequested && box.isConnected && dialog?.open &&
          matchesDictionary(version);
        let translator;
        let checked = 0;
        pauseRequested = false;
        pause.disabled = false;
        pause.hidden = false;
        try {
          const entries = await extract();
          const dictionary = new Map(settings.entries);
          const texts = [...new Set(entries.flatMap(([text]) => {
            const body = dialogue.split(text).body;
            return !body || body.length > 4096 || !/\p{L}/u.test(body) ||
              dictionary.get(text) || dictionary.get(body) ? [] : [body];
          }))];
          for (let offset = 0; offset < texts.length && waiting(); offset += 100) {
            const batch = texts.slice(offset, offset + 100);
            const saved = await cache(profile, { action: "lookup", texts: batch });
            const todo = batch.filter((_, index) => saved.translations[index] === null);
            checked += batch.length - todo.length;
            const additions = [];
            try {
              for (let start = 0; start < todo.length && waiting(); start += 5) {
                translator ??= await connectTranslator(profile);
                const originals = todo.slice(start, start + 5);
                const translated = await translateProtected(originals, translator.translate);
                translated.forEach((text, index) => {
                  if (text) additions.push([originals[index], text]);
                });
                checked += originals.length;
              }
            } finally {
              if (additions.length) await cache(profile, { action: "store", generation: saved.generation, entries: additions });
            }
            progress.textContent = `已处理 ${checked} / ${texts.length} 条待译文本。`;
          }
          const { count } = await cache(profile, { action: "lookup", texts: [] });
          progress.textContent = `${checked < texts.length ? "已暂停" : "缓存生成完成"}，当前语言缓存 ${count} 条。`;
        } finally {
          pause.hidden = true;
          translator?.destroy();
        }
      }, error);
      const readCache = operation("查看缓存数量", async () => {
        const { count } = await cache(currentProfile(), { action: "lookup", texts: [] });
        progress.textContent = `当前语言缓存 ${count} 条。`;
      }, error);
      const clearCache = operation("清除当前缓存", async () => {
        const profile = currentProfile();
        if (!confirm("清除这个游戏当前翻译服务和语言组合的缓存？")) return;
        await cache(profile, { action: "clear" });
        if (sameProfile(profile, live?.translator?.profile)) await runtime({ action: "translation-live", enabled: true });
        progress.textContent = "已清除当前语言缓存。";
      }, error);
      const cacheActions = make("div", "actions");
      cacheActions.append(generateCache, readCache, clearCache, field("启动时自动使用缓存", autoCache),
        operation("保存翻译偏好", async () => {
          const { liveProfile } = await cache(currentProfile(), { action: "profile", autoCache: autoCache.checked });
          settings = { ...settings, liveProfile };
          progress.textContent = "已保存翻译偏好，下次启动生效。";
        }, error), operation("恢复默认翻译偏好", async () => {
          await translationCache(game, {}, { action: "reset-profile" });
          settings = { ...settings, liveProfile: null };
          source.value = "ja";
          target.value = "zh";
          provider.value = deviceTranslation ? "device" : serviceTranslation ? "service" : "device";
          syncSource();
          autoCache.checked = false;
          progress.textContent = "已恢复默认翻译偏好。";
        }, error));
      const retranslateQuery = document.createElement("input");
      retranslateQuery.type = "search";
      retranslateQuery.maxLength = 150;
      async function batchTranslate(retranslate = false) {
        if (!pause.hidden) throw new Error("已有翻译任务正在运行");
        const version = dictionaryVersion();
        const query = retranslateQuery.value.trim().toLowerCase();
        const previous = new Map();
        if (retranslate) {
          if (!query) throw new Error("请输入要重译的原文或译文关键词。");
          for (const [original, translation] of settings.entries) {
            if (translation && (original.toLowerCase().includes(query) || translation.toLowerCase().includes(query))) {
              previous.set(original, translation);
            }
          }
          if (!previous.size) throw new Error("没有匹配的已译词条。");
          if (!confirm(`重新翻译匹配的 ${previous.size} 条词条？生成的新译文将替换匹配项。`)) return;
        }
        pauseRequested = false;
        pause.disabled = false;
        pause.hidden = false;
        const dialog = box.closest("dialog");
        const waiting = () => !pauseRequested && box.isConnected && dialog?.open && matchesDictionary(version);
        let translator;
        let translatedCount = 0;
        let examined = 0;
        let pending = [];
        async function checkpoint() {
          if (!pending.length) return;
          const expected = retranslate ? pending.map(([text]) => [text, previous.get(text)]) : undefined;
          const reply = await merge(pending, !retranslate, version, expected);
          pending = [];
          translatedCount += reply.applied.length;
        }
        try {
          translator = await connectTranslator();
          const todo = retranslate ? [...previous.keys()] : (await extract()).filter(([, translation]) => !translation)
            .map(([text]) => text);
          enabled.checked = true;
          for (let i = 0; i < todo.length && waiting(); i += 5) {
            const texts = todo.slice(i, i + 5);
            const translations = await translateProtected(texts, translator.translate);
            translations.forEach((translation, index) => {
              if (translation && translation !== texts[index] && translation !== previous.get(texts[index])) {
                pending.push([texts[index], translation]);
              }
            });
            examined = i + texts.length;
            if (pending.length >= 100) await checkpoint();
            progress.textContent = `已处理 ${examined} / ${todo.length} 条，已保存 ${translatedCount} 条译文。`;
          }
          await checkpoint();
          if (runtime && box.isConnected && dialog?.open) await runtime({ action: "translation-reload", settings });
          if (!editor.hidden) showEntries();
          progress.textContent = `${examined < todo.length ? "已暂停" : "翻译结束"}，保存了 ${translatedCount} 条译文。`;
        } catch (failure) {
          if (!["translation-source-changed", "translation-content-changed"].includes(failure.message)) await checkpoint();
          throw failure;
        } finally {
          pause.hidden = true;
          translator?.destroy();
        }
      }
      const retranslate = make("div", "tool-row");
      retranslate.append(field("限定重译词条", retranslateQuery),
        operation("重译匹配词条", () => batchTranslate(true), error));
      auto.append(field("翻译服务", provider), field("原文语言", source), field("译文语言", target),
        verifyPair, operation("翻译未翻译文本", () => batchTranslate(), error), retranslate, cacheActions, pause, progress);
      if (live) {
        let stopCache;
        const toggle = operation(live.translator && !live.translator.cacheOnly ? "关闭即时翻译" : "开启即时翻译", async () => {
          if (live.translator && !live.translator.cacheOnly) {
            live.translator.destroy();
            live.translator = null;
            await runtime({ action: "translation-live", enabled: false });
          } else {
            const profile = currentProfile();
            const previous = live.translator;
            live.translator = createLiveTranslator(game, live, profile);
            try { await runtime({ action: "translation-live", enabled: true }); }
            catch (failure) { live.translator.destroy(); live.translator = previous; throw failure; }
            previous?.destroy();
          }
          toggle.textContent = live.translator ? "关闭即时翻译" : "开启即时翻译";
          if (stopCache) stopCache.hidden = !live.translator?.cacheOnly;
        }, error);
        auto.append(toggle);
        if (live.translator?.cacheOnly) {
          stopCache = operation("暂停本次缓存", async () => {
            if (live.translator?.cacheOnly) {
              live.translator.destroy();
              live.translator = null;
              await runtime({ action: "translation-live", enabled: false });
            }
            stopCache.hidden = true;
          }, error);
          auto.append(stopCache);
        }
      }
    }
    box.append(auto);
  }
  if (runtime && live?.bundled) {
    box.prepend(make("p", "detail", `当前使用游戏自带的 ${live.bundled} 翻译插件。游戏库翻译已暂停，可从游戏卡片管理词表。`));
  }
  if (runtime) box.append(renderTranslationLog(runtime, error, (key, suggestion) => {
    const version = dictionaryVersion();
    return {
      value: settings.entries.find(([original]) => original === key)?.[1] || suggestion,
      async save(translation) {
        await merge([[key, translation]], false, version);
        await runtime({ action: "translation-reload", settings });
        if (!editor.hidden) showEntries();
      }
    };
  }, ruleEditor.addDraft));
}

function renderMCenter(game, error, onChange, runtime) {
  const route = `game/${game.id}/mcenter`;
  const panel = make("details", "setting-group translation-log");
  const scopePicker = document.createElement("select");
  scopePicker.append(new Option("当前游戏", "game"), new Option(`账号共享 · ${game.engine}`, "shared"));
  const requestCenter = (body, id) => {
    const scope = scopePicker.value;
    if (body !== undefined) return api(route, { ...body, scope });
    const query = new URLSearchParams({ scope });
    if (id) query.set("id", id);
    return api(`${route}?${query}`);
  };
  const file = document.createElement("input");
  file.type = "file";
  file.accept = ".json,application/json";
  const state = make("p", "detail");
  state.setAttribute("role", "status");
  const gameBundleToggle = document.createElement("input");
  gameBundleToggle.type = "checkbox";
  gameBundleToggle.disabled = true;
  const gameBundleStatus = make("p", "detail");
  gameBundleStatus.setAttribute("role", "status");
  const gameBundleField = field("自动加载游戏自带的合集修正", gameBundleToggle);
  const items = make("div", "mcenter-objects");
  const picker = document.createElement("select");
  const pickerField = field("已安装合集", picker);
  const editor = make("details", "setting-group translation-log");
  const collectionEditor = make("details", "setting-group translation-log");
  const collectionName = document.createElement("input");
  const collectionLocal = document.createElement("input");
  const collectionItems = make("div", "mcenter-objects");
  const collectionStatus = make("p", "detail");
  collectionName.maxLength = 120;
  collectionLocal.type = "checkbox";
  collectionStatus.setAttribute("role", "status");
  const scriptName = document.createElement("input");
  const scriptBody = document.createElement("textarea");
  const scriptAuto = document.createElement("input");
  const scriptMode = document.createElement("select");
  scriptMode.append(new Option("游戏内脚本", "direct"), new Option("v8Eval 调用", "bridge"),
    new Option("存读档命令", "command"), new Option("文本提取处理", "text"),
    new Option("对白记录", "dialogue"), new Option("倍速设置", "speed"),
    new Option("已核对的 RPG Maker 插件", "plugin"), new Option("已核对的 RGSS／V8 脚本", "hybrid"),
    new Option("自动关闭联动保存", "disable-linked"), new Option("MCenter 按键配置系统", "keymapper"),
    new Option("MCenter 快速存读档与标签", "quick-save"));
  const scriptTiming = document.createElement("select");
  scriptTiming.append(new Option("游戏脚本加载后", "ready"), new Option("游戏脚本加载前", "preload"));
  const timingField = field("自动执行时机", scriptTiming);
  const editorStatus = make("p", "detail");
  editorStatus.setAttribute("role", "status");
  scriptName.maxLength = 120;
  scriptBody.rows = 9;
  scriptBody.maxLength = 96 * 1024;
  scriptBody.spellcheck = false;
  scriptAuto.type = "checkbox";
  const selected = new Set();
  const scripts = new Set();
  let bundle;
  let source;
  let initialized = false;
  let installed = [];
  let generation = 0;
  let editing;
  let viewed;
  let editorVersion = 0;
  let editorBusy = false;
  let editingCollection;
  const collectionDependencies = new Set();
  const report = message => { if (message) error(message); };
  function showGameBundle(info) {
    if (!info) return;
    gameBundleToggle.checked = info.enabled;
    gameBundleToggle.disabled = false;
    gameBundleStatus.textContent = info.sharedError ? "已启用的合集超过容量上限，本游戏仅应用自己的合集。" :
      info.updateAvailable ? "游戏自带的合集已更新。检查更新后可重新应用。" :
      info.sourceUnavailable ? "游戏自带的合集已暂停。请确认文件存在并且可读。" :
      info.error ? errors[info.error] || "游戏目录中的合集无法读取。" :
      info.installed ? "由当前游戏已安装的合集管理。" :
      info.name ? `${info.name} · ${info.activeRules} 条翻译修正` : "";
  }
  gameBundleToggle.onchange = async () => {
    const enabled = gameBundleToggle.checked;
    gameBundleToggle.disabled = true;
    try {
      const response = await requestCenter({ action: "game-bundle", enabled });
      showGameBundle(response.gameBundle);
      await onChange();
    } catch (failure) {
      gameBundleToggle.checked = !enabled;
      gameBundleToggle.disabled = false;
      report(errors[failure.message] || failure.message);
    }
  };
  function setEditorBusy(busy) {
    editorBusy = busy;
    scriptName.disabled = scriptBody.disabled = busy;
    scriptMode.disabled = busy || Boolean(viewed);
    updateTiming();
    saveScript.disabled = copyScript.disabled = busy;
  }
  function setEditor(mode, script, existing) {
    editing = mode === "edit" ? existing : undefined;
    viewed = mode === "view" ? script : undefined;
    scriptName.value = script?.name || "";
    scriptBody.value = script?.code || "";
    scriptAuto.checked = Boolean(script?.autoLoad);
    scriptMode.value = script?.mode || "direct";
    scriptTiming.value = script?.timing || "ready";
    updateTiming();
    const readOnly = mode === "view";
    scriptName.readOnly = scriptBody.readOnly = readOnly;
    setEditorBusy(false);
    saveScript.hidden = readOnly;
    copyScript.hidden = !readOnly;
    editorStatus.textContent = "";
    editor.open = true;
  }
  function copyBody(script) {
    return ["dialogue", "speed", "plugin", "hybrid", "disable-linked", "keymapper", "quick-save"].includes(script.mode) ? script.code :
      script.code.replace(/^[ \t]*\/\/[^\r\n]*(?:@Evalv8|@AutoLoad|@FnOSPreload)[^\r\n]*(?:\r\n?|\n|$)/i, "");
  }
  function updateTiming() {
    const command = ["command", "dialogue", "speed"].includes(scriptMode.value);
    if (command) scriptAuto.checked = false;
    scriptAuto.disabled = editorBusy || Boolean(viewed) || command || ["plugin", "hybrid", "disable-linked", "keymapper", "quick-save"].includes(scriptMode.value);
    scriptTiming.disabled = editorBusy || Boolean(viewed);
    timingField.hidden = !scriptAuto.checked || scriptMode.value !== "direct";
  }
  async function openScript(item, expected, edit = false) {
    const revision = ++editorVersion;
    editorStatus.textContent = "正在读取脚本。";
    editor.open = true;
    setEditorBusy(true);
    try {
      const script = await requestCenter({ action: "source", id: item.id, expected });
      if (revision !== editorVersion) return;
      if (edit) setEditor("edit", { ...script, code: copyBody(script) }, { expected, id: item.id });
      else setEditor("view", script);
    } catch (failure) {
      if (revision === editorVersion) {
        editorStatus.textContent = "";
        setEditorBusy(false);
      }
      throw failure;
    }
  }
  function drawCollectionItems() {
    collectionItems.replaceChildren();
    for (const entry of installed) {
      if (entry.id === editingCollection) continue;
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = collectionDependencies.has(entry.id);
      check.onchange = () => {
        if (check.checked) collectionDependencies.add(entry.id);
        else collectionDependencies.delete(entry.id);
      };
      collectionItems.append(field(entry.name, check));
    }
  }
  function openCollection(existing) {
    editingCollection = existing?.id;
    collectionName.value = existing?.name || "";
    collectionLocal.checked = Boolean(existing?.components?.localRules);
    collectionDependencies.clear();
    for (const id of existing?.components?.ids || []) collectionDependencies.add(id);
    collectionStatus.textContent = "";
    collectionEditor.open = true;
    drawCollectionItems();
    collectionName.focus();
  }
  function draw() {
    items.replaceChildren();
    gameBundleField.hidden = gameBundleStatus.hidden = scopePicker.value !== "game";
    inspectGame.hidden = scopePicker.value !== "game";
    picker.replaceChildren(...(source || !installed.length ? [new Option(source ? "当前预览" : "尚未安装", "")] : []),
      ...installed.map(entry => new Option(entry.name, entry.id)));
    picker.value = source ? "" : bundle?.id || "";
    pickerField.hidden = !installed.length;
    editCollection.hidden = !bundle?.components || Boolean(source);
    checkUpdate.hidden = !(bundle?.catalogId || bundle?.bundled) || Boolean(source);
    apply.disabled = !bundle;
    remove.hidden = !bundle || Boolean(source);
    exportBundle.hidden = !bundle || Boolean(source);
    keymapActions.hidden = Boolean(runtime || source) ||
      !bundle?.objects.some(item => item.scriptMode === "keymapper" && bundle.scripts?.includes(item.id));
    quickSaveActions.hidden = Boolean(runtime || source) ||
      !bundle?.objects.some(item => item.scriptMode === "quick-save" && bundle.scripts?.includes(item.id));
    if (!bundle) {
      state.textContent = "尚未选择合集。";
      return;
    }
    const skipped = bundle.objects.reduce((count, item) => count + (item.skipped || 0), 0);
    const unavailable = bundle.objects.filter(item => item.type === "script" && item.scriptStatus !== "game").length;
    const status = source ? (bundle.updatedFrom === bundle.id ? "已重新解析原合集，待应用" :
      bundle.updatedFrom ? "发现新版本，待应用" : "待导入") : `已启用 ${bundle.activeRules} 条翻译修正`;
    state.textContent = [bundle.name, status, scripts.size ? `已选择 ${scripts.size} 个游戏内脚本` : "",
      unavailable ? `${unavailable} 个脚本运行类型待适配` : "",
      skipped ? `${skipped} 条规则超出支持范围` : "", bundle.missing.length ? `缺失引用 ${bundle.missing.length} 项` : ""]
      .filter(Boolean).join(" · ");
    const roots = new Set(bundle.roots);
    for (const item of bundle.objects.toSorted((a, b) => Number(roots.has(b.id)) - Number(roots.has(a.id)))) {
      const row = make("div", "tool-row");
      const type = { coll: "合集", trs: "翻译修正", script: "脚本", other: "其他条目" }[item.type];
      const label = `${item.name || "未命名"} · #${item.id}`;
      const scriptDetail = item.scriptStatus === "game" ?
        (item.timing === "preload" ? "游戏脚本加载前运行" : item.autoLoad ? "下次启动运行" : "手动运行") :
        item.scriptStatus === "size" ? "大小超出支持范围" : item.scriptStatus === "target" ? "运行类型待适配" : "";
      const scriptLabels = { bridge: "v8Eval 调用", command: "存读档命令", text: "文本提取处理",
        dialogue: "对白记录", speed: "倍速设置", plugin: "RPG Maker 插件", hybrid: "RGSS／V8 脚本",
        "disable-linked": "联动保存设置", keymapper: "MCenter 按键配置系统", "quick-save": "MCenter 快速存读档与标签" };
      const text = make("span", "detail", [type, scriptLabels[item.scriptMode],
        item.gameEngine, item.children ? `引用 ${item.children.length} 项` : "",
        item.type === "trs" ? `${item.ruleCount} 条` : "", !item.compatible ? "引擎不匹配" : "", scriptDetail]
        .filter(Boolean).join(" · "));
      if (item.type === "coll" || (item.type === "trs" && item.compatible && item.ruleCount)) {
        const check = document.createElement("input");
        check.type = "checkbox";
        check.checked = selected.has(item.id);
        check.onchange = () => check.checked ? selected.add(item.id) : selected.delete(item.id);
        row.append(field(label, check));
      } else if (item.scriptStatus === "game") {
        const check = document.createElement("input");
        check.type = "checkbox";
        check.checked = scripts.has(item.id);
        check.onchange = () => {
          if (check.checked) scripts.add(item.id);
          else scripts.delete(item.id);
        };
        row.append(field(label, check));
        if (!source) {
          row.append(operation("查看脚本", () => openScript(item, bundle.id), report));
          if (bundle.local && !bundle.components) row.append(operation("编辑脚本", () => openScript(item, bundle.id, true), report));
        }
        if (runtime && !source && item.timing !== "preload" && bundle.scripts?.includes(item.id)) {
          row.append(operation("运行脚本", async () => {
            const { script, toolResult } = await requestCenter({ action: "run", id: item.id, expected: bundle.id });
            const result = toolResult ?? await runtime({ action: "mcenter-script", script });
            if (toolResult?.linked === false && active?.game.id === game.id) active.linkedBackup = false;
            const messages = Array.isArray(result.messages) ? result.messages.slice(0, 4).map(text => String(text).slice(0, 300)) : [];
            state.textContent = [`已运行脚本 · ${item.name || item.id}`, ...messages].join(" · ");
            if (result.close) panel.closest("dialog")?.close();
            if (result.openDialogue) showDialogue(true);
          }, report));
        }
      } else {
        row.append(make("b", "", label));
      }
      row.append(text);
      items.append(row);
    }
  }
  function update(next, pending, nextInstalled) {
    initialized = true;
    bundle = next;
    source = pending;
    if (nextInstalled) installed = nextInstalled;
    if (collectionEditor.open) drawCollectionItems();
    selected.clear();
    scripts.clear();
    for (const id of next?.scripts || []) scripts.add(id);
    for (const id of (pending && !next.updatedFrom ? next.roots : next?.selected || [])) {
      if (next.objects.some(item => item.id === id && (item.type === "coll" ||
          (item.type === "trs" && item.compatible && item.ruleCount)))) selected.add(id);
    }
    draw();
  }
  async function inspect(next) {
    const revision = ++generation;
    const result = await requestCenter({ action: "inspect", source: next });
    if (revision === generation) update(result.bundle, next);
  }
  picker.onchange = async () => {
    if (!picker.value) return;
    const revision = ++generation;
    try {
      const result = await requestCenter(undefined, picker.value);
      if (revision === generation) update(result.bundle, undefined, result.installed);
    } catch (failure) { report(errors[failure.message] || failure.message); }
  };
  const apply = operation("应用合集所选条目", async () => {
    if (!bundle) return;
    const revision = ++generation;
    const refreshGameStatus = bundle.bundled;
    const result = await requestCenter({ action: source ? "install" : "select", source, expected: bundle.id,
      selected: [...selected], scripts: [...scripts], updatedFrom: bundle.updatedFrom });
    if (revision === generation) update(result.bundle, undefined, result.installed);
    if (refreshGameStatus && revision === generation) {
      const fresh = await requestCenter();
      if (revision === generation) showGameBundle(fresh.gameBundle);
    }
    await onChange();
  }, report);
  const remove = operation("卸载 MCenter 合集", async () => {
    if (!bundle || source) return;
    const revision = ++generation;
    const result = await requestCenter({ action: "clear", expected: bundle.id });
    if (revision === generation) update(result.bundle, undefined, result.installed);
    await onChange();
  }, report);
  const checkUpdate = operation("检查合集更新", async () => {
    if (!(bundle?.catalogId || bundle?.bundled) || source) return;
    const revision = ++generation;
    const result = await requestCenter({ action: "check-update", expected: bundle.id });
    if (revision !== generation) return;
    if (result.bundle) update(result.bundle, result.bundle.bundled ? { kind: "game" }
      : { kind: "catalog", id: result.bundle.catalogId });
    else state.textContent = "目录中的合集与已安装版本相同。";
  }, report);
  const exportBundle = operation("导出选中合集", async () => {
    if (!bundle || source) return;
    const { objects } = await requestCenter({ action: "export", expected: bundle.id });
    downloadJson(objects, "CollData.json");
  }, report);
  const keymapFile = document.createElement("input");
  keymapFile.type = "file";
  keymapFile.accept = ".json,application/json";
  const keymapActions = make("div", "tool-row");
  keymapActions.append(field("MCenter 按键配置 JSON", keymapFile),
    operation("导入并替换按键配置", async () => {
      const file = keymapFile.files[0];
      if (!file) throw new Error("请选择要导入的按键配置。");
      if (file.size > 64 * 1024) throw new Error("按键配置不能超过 64 KiB。");
      await requestCenter({ action: "keymapper-write", data: await file.text() });
      keymapFile.value = "";
      state.textContent = "已导入 MCenter 按键配置，下次游玩生效。";
    }, report),
    operation("导出按键配置", async () => {
      const { data } = await requestCenter({ action: "keymapper-read" });
      if (data === null) throw new Error("当前游戏还没有保存的按键配置。");
      downloadJson(data, "keybinds_game.json");
    }, report));
  const quickSaveFile = document.createElement("input");
  quickSaveFile.type = "file";
  quickSaveFile.accept = ".json,application/json";
  quickSaveFile.multiple = true;
  const quickSaveActions = make("div", "tool-row");
  quickSaveActions.append(field("MCenter 快速存档文件", quickSaveFile),
    operation("导入槽位或标签", async () => {
      const files = [...quickSaveFile.files];
      if (!files.length || files.length > 2 || files.some(file => file.size > 256 * 1024 ||
        !/^(quickslot|tags)\.json$/i.test(file.name))) throw new Error("请选择 quickslot.json 或 tags.json。");
      if (!confirm("替换对应的快速槽位或标签？下次游玩生效。")) return;
      await requestCenter({ action: "quick-save-import",
        files: await Promise.all(files.map(async file => ({ name: file.name, text: await file.text() }))) });
      quickSaveFile.value = "";
      state.textContent = "已导入 MCenter 快速槽位或标签，下次游玩生效。";
    }, report));
  for (const [label, key, filename] of [["导出快速槽位", "QuickSaveSystem_slot", "quickslot.json"],
    ["导出槽位标签", "QuickSave_Tags", "tags.json"]]) {
    quickSaveActions.append(operation(label, async () => {
      const { data } = await requestCenter({ action: "quick-save-read" });
      if (!data[key]) throw new Error("当前游戏还没有保存此项设置。");
      downloadData(data[key], filename, "application/json");
    }, report));
  }
  const exportLocal = operation("将本地修正规则导出为合集", async () => {
    const { objects } = await requestCenter({ action: "export-local" });
    downloadJson(objects, "CollData.json");
  }, report);
  const newScript = operation("新建游戏内脚本", () => {
    editorVersion++;
    setEditor("create");
    scriptName.focus();
  }, report);
  const newCollection = operation("新建本地合集", () => openCollection(), report);
  const editCollection = operation("编辑本地合集", () => openCollection(bundle), report);
  const saveCollection = operation("保存本地合集", async () => {
    const result = await requestCenter({ action: "save-collection", expected: editingCollection, name: collectionName.value,
      dependencies: [...collectionDependencies], localRules: collectionLocal.checked });
    editingCollection = result.bundle.id;
    update(result.bundle, undefined, result.installed);
    collectionStatus.textContent = "已保存本地合集。";
    await onChange();
  }, report);
  collectionEditor.append(make("summary", "", "本地合集编辑器"), field("本地合集名称", collectionName),
    field("包含本地翻译修正", collectionLocal), collectionItems, saveCollection, collectionStatus);
  const copyScript = operation("复制为本地脚本", () => {
    if (!viewed) return;
    const sourceScript = viewed;
    setEditor("create", { ...sourceScript, name: `${sourceScript.name.slice(0, 115)} 副本`, code: copyBody(sourceScript) });
    scriptName.focus();
  }, report);
  const saveScript = operation("保存本地脚本", async () => {
    if (editorBusy) return;
    const revision = ++editorVersion;
    const request = { action: "save-script", ...editing, name: scriptName.value, body: scriptBody.value,
      autoLoad: scriptAuto.checked, mode: scriptMode.value, timing: timingField.hidden ? undefined : scriptTiming.value };
    editorStatus.textContent = "";
    setEditorBusy(true);
    try {
      const result = await requestCenter(request);
      if (revision !== editorVersion) return;
      update(result.bundle, undefined, result.installed);
      editing = { expected: result.bundle.id, id: result.bundle.roots[0] };
      editorStatus.textContent = "已保存到本地合集。";
      await onChange();
    } finally {
      if (revision === editorVersion) setEditorBusy(false);
    }
  }, report);
  scriptAuto.addEventListener("change", updateTiming);
  scriptMode.addEventListener("change", updateTiming);
  for (const input of [scriptName, scriptBody, scriptAuto, scriptMode, scriptTiming]) {
    input.addEventListener("input", () => { editorStatus.textContent = ""; });
  }
  const editorActions = make("div", "tool-row");
  editorActions.append(saveScript, copyScript);
  copyScript.hidden = true;
  editor.append(make("summary", "", "游戏内脚本编辑器"), field("脚本名称", scriptName),
    field("脚本运行方式", scriptMode), field("游戏启动时自动执行", scriptAuto), timingField,
    field("脚本源码", scriptBody), editorActions, editorStatus);
  const actions = make("div", "tool-row");
  const inspectGame = operation("读取游戏目录合集", () => inspect({ kind: "game" }), report);
  actions.append(field("MCenter 合集 JSON", file), operation("预览上传的合集", async () => {
    const input = file.files[0];
    if (!input || input.size > 1024 * 1024) throw new Error("mcenter-format");
    await inspect({ kind: "upload", name: input.name, text: await input.text() });
  }, report), inspectGame, apply, remove, checkUpdate, exportBundle, exportLocal,
  newScript, newCollection, editCollection);
  panel.append(make("summary", "", "MCenter 合集"), field("合集范围", scopePicker), gameBundleField, gameBundleStatus,
    pickerField, actions, renderMCenterCatalog(requestCenter, inspect, report),
    state, items, keymapActions, quickSaveActions, editor, collectionEditor);
  draw();
  function loadScope() {
    initialized = true;
    const revision = ++generation;
    void requestCenter().then(result => {
      if (revision === generation) {
        showGameBundle(result.gameBundle);
        update(result.bundle, undefined, result.installed);
      }
    }).catch(failure => {
      initialized = false;
      report(errors[failure.message] || failure.message);
    });
  }
  panel.ontoggle = () => { if (panel.open && !initialized) loadScope(); };
  scopePicker.onchange = () => {
    editorVersion++;
    editing = viewed = editingCollection = undefined;
    editor.open = collectionEditor.open = false;
    gameBundleToggle.disabled = true;
    gameBundleStatus.textContent = "";
    update(null, undefined, []);
    loadScope();
  };
  return panel;
}

function renderMCenterCatalog(requestCenter, inspect, error) {
  const panel = make("details", "setting-group translation-log");
  const name = document.createElement("input");
  name.maxLength = 100;
  const type = document.createElement("select");
  const names = { coll: "合集", trs: "翻译修正", script: "脚本" };
  type.append(new Option("全部", ""), ...Object.entries(names).map(([value, label]) => new Option(label, value)));
  const engineFilter = document.createElement("select");
  engineFilter.append(new Option("当前引擎", "current"), new Option("所有引擎及通用条目", "all"));
  const publicId = document.createElement("input");
  publicId.type = "text";
  publicId.inputMode = "numeric";
  publicId.maxLength = 16;
  const resultList = make("div", "mcenter-objects");
  const choice = values => {
    const input = document.createElement("select");
    input.append(new Option("全部", ""), ...values.map(([label, id]) => new Option(label, id)));
    return input;
  };
  const sourceLanguage = choice(mcenterSourceLanguages.map(id => [mcenterLanguages[id], id]));
  const targetLanguage = choice(mcenterLanguages.map((label, id) => [label, id]));
  const translationEngine = choice(mcenterProviders.map(value => [value, value]));
  const ownerName = document.createElement("input");
  ownerName.type = "search";
  ownerName.maxLength = 80;
  const ownerId = document.createElement("input");
  ownerId.type = "text";
  ownerId.inputMode = "numeric";
  ownerId.maxLength = 16;
  const status = make("p", "detail");
  status.setAttribute("role", "status");
  const paging = make("div", "tool-row");
  let criteria = null;
  let currentPage = 1;
  let pages = 1;
  let generation = 0;
  async function load(page) {
    const sequence = ++generation;
    const result = await requestCenter({ action: "search", ...criteria, page });
    if (sequence !== generation) return;
    currentPage = result.page;
    pages = Math.max(1, Math.ceil(result.total / result.pageSize));
    status.textContent = result.total ? `第 ${currentPage} / ${pages} 页` : "未找到公开条目。";
    resultList.replaceChildren();
    for (const item of result.items) {
      const row = make("div", "tool-row");
      const languages = [mcenterLanguages[item.sourceLanguage], mcenterLanguages[item.targetLanguage]].filter(Boolean).join(" → ");
      row.append(make("b", "", item.name || `#${item.id}`),
        make("span", "detail", [`#${item.id}`, names[item.type], item.gameEngine || "通用", item.owner,
          languages, item.translationEngine,
          item.compatible === false ? "引擎不匹配" : ""].filter(Boolean).join(" · ")),
        operation("预览公开条目", () => inspect({ kind: "catalog", id: item.id }), error));
      resultList.append(row);
    }
    paging.hidden = pages < 2;
    previous.disabled = currentPage <= 1;
    next.disabled = currentPage >= pages;
  }
  const search = operation("搜索公开条目", async () => {
    criteria = { name: name.value, type: type.value, allEngines: engineFilter.value === "all",
      sourceLanguage: sourceLanguage.value, targetLanguage: targetLanguage.value, translationEngine: translationEngine.value,
      ownerName: ownerName.value, ownerId: ownerId.value.trim() };
    await load(1);
  }, error);
  const previous = operation("上一页公开条目", () => currentPage > 1 ? load(currentPage - 1) : null, error);
  const next = operation("下一页公开条目", () => currentPage < pages ? load(currentPage + 1) : null, error);
  paging.append(previous, next);
  paging.hidden = true;
  const filters = make("div", "tool-row");
  filters.append(field("公开条目名称", name), field("公开条目类型", type), field("搜索范围", engineFilter), search);
  const more = make("details", "setting-group translation-log");
  const advanced = make("div", "tool-row");
  advanced.append(field("目录原文语言", sourceLanguage), field("目录译文语言", targetLanguage),
    field("目录翻译引擎", translationEngine), field("目录作者", ownerName), field("目录作者 ID", ownerId));
  more.append(make("summary", "", "更多目录筛选"), advanced);
  const direct = make("div", "tool-row");
  const previewById = operation("按 ID 预览", async () => {
    const id = publicId.value.trim();
    if (!/^[1-9]\d{0,15}$/.test(id) || !Number.isSafeInteger(Number(id))) throw new Error("mcenter-selection");
    await inspect({ kind: "catalog", id });
  }, error);
  direct.append(field("公开条目 ID", publicId), previewById);
  name.onkeydown = event => { if (event.key === "Enter") search.click(); };
  publicId.onkeydown = event => { if (event.key === "Enter") previewById.click(); };
  panel.append(make("summary", "", "MTool Center 公开目录"), filters, more, direct, status, resultList, paging);
  return panel;
}

function appendBackupRows(container, { backups, revision }, { read, write, refresh, error, game, canRestore = true }) {
  if (!backups.length) container.append(make("p", "detail", "暂无备份"));
  for (const item of backups) {
    const row = make("div", "tool-row");
    row.append(make("b", "", backupTitle(item)));
    if (canRestore) row.append(operation("恢复", async () => {
      if (!confirm(`恢复「${item.label}」？当前存档会先备份。`)) return;
      await write({ action: "restore", id: item.id, revision });
      await refresh();
    }, error));
    row.append(
      operation("下载", async () => downloadJson(await read(item.id), "RPG-Maker-存档备份.json"), error),
      operation("删除备份", async () => {
        if (!confirm(`删除「${item.label}」？`)) return;
        await write({ action: "remove", id: item.id });
        await refresh();
      }, error));
    container.append(row);
    const progress = item.members?.filter(key => /^file\d+$/.test(key)) || [];
    if (progress.length) {
      const slots = document.createElement("select");
      for (const key of progress) slots.append(new Option(key === "file0" ? "自动存档" : `存档 ${key.slice(4)}`, key));
      const details = make("details", "setting-group translation-log");
      details.append(make("summary", "", "导出备份为 MTool ZIP"), field("导出槽位", slots),
        operation("下载所选槽位", async () => {
          const slot = slots.value;
          const params = new URLSearchParams({ game: game.id, id: item.id, format: "mtool", slot });
          const response = await fetch(`${PREFIX}/api/backup-library?${params}`);
          if (!response.ok) throw new Error((await response.json()).error);
          downloadData(await response.blob(), `MTool-${game.engine}-${slot}.zip`, "application/zip");
        }, error));
      container.append(details);
    }
    if (!canRestore || !item.members?.length) continue;
    const picker = make("details", "setting-group translation-log");
    const choices = make("div", "actions");
    const members = item.members.map(key => {
      const check = document.createElement("input");
      check.type = "checkbox";
      const label = key === "config" ? "游戏设置" : key === "file0" ? "自动存档" : `存档 ${key.slice(4)}`;
      choices.append(field(label, check));
      return { key, check };
    });
    const restore = operation("恢复所选槽位", async () => {
      const selected = members.filter(({ check }) => check.checked).map(({ key }) => key);
      if (!selected.length || !confirm(`恢复「${item.label}」中选中的 ${selected.length} 项？当前存档会先备份。`)) return;
      await write({ action: "restore", id: item.id, revision, members: selected });
      await refresh();
    }, error);
    restore.disabled = true;
    choices.onchange = () => { restore.disabled = !members.some(({ check }) => check.checked); };
    picker.append(make("summary", "", "选择要恢复的槽位"), choices, restore);
    container.append(picker);
  }
}

function openBackupLibrary() {
  const dialog = get("backup-library-dialog");
  const content = get("backup-library-content");
  const filter = document.createElement("input");
  filter.type = "search";
  filter.maxLength = 120;
  const picker = document.createElement("select");
  const rows = make("div", "setting-group");
  const notice = make("p", "dialog-error");
  notice.hidden = true;
  notice.setAttribute("role", "status");
  const error = (text = "") => { notice.textContent = text; notice.hidden = !text; };
  let titles = [];
  let listRequest = 0;
  let selectionRequest = 0;
  const list = "backup-library";
  async function render(target) {
    const current = ++listRequest;
    const { games } = await api(list);
    if (!dialog.open || current !== listRequest) return;
    titles = games;
    await select(target);
  }
  async function select(preferred) {
    const current = ++selectionRequest;
    const needle = filter.value.trim().normalize("NFC").toLowerCase();
    const filtered = titles.filter(game => `${game.title} ${game.engine}`.normalize("NFC").toLowerCase().includes(needle));
    picker.replaceChildren(...filtered.map(game => new Option(
      `${game.title} · ${game.engine} · ${game.count} 份备份${game.registered ? "" : "（已移除）"}`, game.id)));
    if (filtered.some(game => game.id === preferred)) picker.value = preferred;
    const id = picker.value;
    rows.replaceChildren();
    if (!id) {
      rows.append(make("p", "detail", titles.length ? "没有匹配的游戏。" : "暂无游戏或存档备份。"));
      return;
    }
    const route = `${list}?${new URLSearchParams({ game: id })}`;
    const snapshot = await api(route);
    if (!dialog.open || current !== selectionRequest) return;
    if (snapshot.registered) {
      const name = document.createElement("input");
      name.maxLength = 80;
      const create = make("div", "tool-row");
      create.append(field("备份名称", name), operation("备份当前存档", async () => {
        await api(route, { action: "create", label: name.value });
        await render(id);
      }, error));
      rows.append(create);
    } else rows.append(make("p", "detail", "重新登记游戏目录后可恢复备份。"));
    appendBackupRows(rows, snapshot, {
      game: filtered.find(entry => entry.id === id),
      canRestore: snapshot.registered,
      read: backup => api(`${route}&id=${encodeURIComponent(backup)}`),
      write: data => api(route, data),
      refresh: () => render(id), error
    });
  }
  filter.oninput = () => { void select(picker.value).catch(failure => error(failure.message)); };
  picker.onchange = () => { error(); void select(picker.value).catch(failure => error(failure.message)); };
  const fields = make("div", "tool-row");
  fields.append(field("查找备份的游戏", filter), field("备份所属游戏", picker));
  content.replaceChildren(fields, rows, notice);
  dialog.showModal();
  void render().catch(failure => error(failure.message));
}
get("backup-library").onclick = openBackupLibrary;
get("backup-library-close").onclick = () => get("backup-library-dialog").close();

function mtoolArchiveLabel(item) {
  return item.recordedAt
    ? [item.recordedAt, item.mapName, item.playtime, item.linked ? "联动保存" : item.automatic ? "自动备份" : ""].filter(Boolean).join(" · ")
    : item.name;
}

function mtoolSaveImport(game, renderBackups, error) {
  const route = `game/${game.id}/mtool-saves`;
  const panel = make("details", "setting-group translation-log");
  const actions = make("div", "tool-row");
  const picker = document.createElement("select");
  const status = make("p", "detail");
  status.setAttribute("role", "status");
  const entry = field("MTool 存档备份", picker);
  entry.hidden = true;
  let directory = null;
  let sequence = 0;
  const stage = operation("导入 MTool 备份", async () => {
    if (!picker.value) return;
    await api(route, { action: "import", directory, id: picker.value });
    await renderBackups();
  }, error);
  stage.hidden = true;
  async function list(options = {}) {
    const request = ++sequence;
    const { archives, limited, directory: selected } = await api(route, { action: "list", ...options });
    if (request !== sequence || !panel.isConnected) return;
    directory = selected ?? null;
    picker.replaceChildren(...archives.map(item => {
      const option = new Option(mtoolArchiveLabel(item), item.id);
      option.title = item.name;
      return option;
    }));
    entry.hidden = stage.hidden = !archives.length;
    status.textContent = archives.length ? `找到 ${archives.length} 份备份。` : "没有找到 MV／MZ 存档 ZIP。";
    if (limited) status.textContent += "可选择更具体的备份目录查看其余文件。";
  }
  actions.append(operation("查找游戏附带的备份", () => list(), error),
    operation("打开已记住的目录", () => list({ saved: true }), error));
  if (access?.gateway) {
    const choose = operation("选择并记住备份目录", async () => {
      forget.disabled = true;
      try {
        const selected = pickedPath(await nasPicker({ title: "选择 MTool 存档备份目录", directory: true, multiple: false, sidebarGroup }));
        if (selected) await list({ directory: selected, remember: true });
      } finally {
        forget.disabled = false;
      }
    }, error);
    const forget = operation("忘记备份目录", async () => {
      choose.disabled = true;
      try {
        await api(route, { action: "forget-directory" });
        ++sequence;
        directory = null;
        entry.hidden = stage.hidden = true;
        status.textContent = "已忘记备份目录。";
      } finally {
        choose.disabled = false;
      }
    }, error);
    actions.append(choose, forget);
  }
  actions.append(entry, stage);
  panel.append(make("summary", "", "从 MTool 备份库导入"), actions, status);
  return panel;
}

function saveInspector(game, refreshBackups, error) {
  const route = `game/${game.id}/save-inspector`;
  const buttonRow = make("div", "tool-row");
  const result = make("div", "setting-group");
  const status = make("p", "detail");
  status.setAttribute("role", "status");
  const panel = make("details", "setting-group");
  const slots = document.createElement("select");
  slots.setAttribute("aria-label", "检查存档文件");
  const label = id => id === 0 ? "自动存档" : `存档 ${id}`;
  const download = operation("下载原始 JSON", async () => {
    const slot = slots.value;
    const response = await fetch(`${PREFIX}/api/${route}?slot=${encodeURIComponent(slot)}`);
    if (!response.ok) throw new Error((await response.json()).error);
    const filename = { global: "GlobalInfo", config: "Config" }[slot] || slot;
    downloadData(await response.text(), `${filename}.json`, "application/json");
  }, error);
  async function refreshSlots() {
    const { slots: names } = await api(route);
    const selected = slots.value;
    slots.replaceChildren(...names.map(key => new Option(key === "global" ? "读档索引 GlobalInfo" :
      key === "config" ? "游戏配置 Config" : label(Number(key.slice(4))), key)));
    if (names.includes(selected)) slots.value = selected;
    download.disabled = !names.length;
  }
  panel.ontoggle = () => {
    if (panel.open) refreshSlots().catch(failure => error(errors[failure.message] || failure.message));
  };
  async function preview(after = -1) {
    const report = await api(route, { action: "preview-index", after });
    status.textContent = "";
    result.replaceChildren();
    if (report.indexInvalid) result.append(make("p", "detail", "现有读档索引无法解析。"));
    for (const [title, ids] of [["补入", report.add], ["修正", report.update],
      ["移除失效条目", report.remove], ["无法识别", report.unreadable]]) {
      if (ids.length) {
        const compact = `${ids.slice(0, 24).map(label).join("、")}${ids.length > 24 ? ` 等 ${ids.length} 项` : ""}`;
        result.append(make("p", "detail", `${title} ${compact}`));
      }
    }
    const actions = make("div", "tool-row");
    if (report.add.length || report.update.length || report.remove.length) {
      actions.append(operation("确认修复存档索引", async () => {
        await api(route, { action: "repair-index", revision: report.revision, after });
        await Promise.all([refreshBackups(), refreshSlots()]);
        await preview(after);
        status.textContent = "已修复存档索引，并备份修复前的存档。";
      }, error));
    } else if (!report.unreadable.length) {
      status.textContent = "未发现需要修复的存档索引条目。";
    }
    // Use the original cursor after a repair so the user can continue past unreadable slots.
    if (report.next !== null) actions.append(operation("检查下一批存档", () => preview(report.next), error));
    result.append(actions);
  }
  download.disabled = true;
  buttonRow.append(field("检查存档文件", slots), download, operation("检查存档索引", () => preview(), error));
  panel.append(make("summary", "", "存档检查与修复"), buttonRow, result, status);
  return panel;
}

async function openDataTools(game, inspectIndex = false) {
  const dialog = get("game-data-tools");
  const content = get("game-data-content");
  const route = `game/${game.id}/backups`;
  get("game-data-tools-title").textContent = game.title;
  const message = make("p", "dialog-error");
  message.hidden = true;
  message.setAttribute("role", "status");
  const error = (text = "") => { message.textContent = text; message.hidden = !text; };
  const backups = make("div", "setting-group");
  const inspector = saveInspector(game, () => renderBackups(), error);
  inspector.open = inspectIndex;
  content.replaceChildren(backups, message);
  dialog.showModal();
  async function renderBackups() {
    const snapshot = await api(route);
    const auto = document.createElement("input");
    auto.type = "checkbox";
    auto.checked = snapshot.autoBackup;
    const autoRow = make("label", "switch-row", "自动备份旧进度");
    autoRow.append(auto);
    auto.onchange = async () => {
      auto.disabled = true;
      try {
        error();
        await api(route, { action: "policy", autoBackup: auto.checked });
      } catch (failure) {
        auto.checked = !auto.checked;
        error(errors[failure.message] || failure.message);
      } finally {
        auto.disabled = false;
      }
    };
    const linked = document.createElement("input");
    linked.type = "checkbox";
    linked.checked = snapshot.linked === true;
    const linkedRow = make("label", "switch-row", "每次保存后备份新进度");
    linkedRow.append(linked);
    linked.onchange = async () => {
      linked.disabled = true;
      try {
        error();
        const result = await api(route, { action: "linked-policy", linked: linked.checked });
        linked.checked = result.linked;
        if (result.forced) error("MCenter 脚本已关闭联动保存。");
      } catch (failure) {
        linked.checked = !linked.checked;
        error(errors[failure.message] || failure.message);
      } finally {
        linked.disabled = false;
      }
    };
    const label = document.createElement("input");
    label.type = "text";
    label.maxLength = 80;
    const create = make("div", "tool-row");
    create.append(field("备份名称", label), operation("备份当前存档", async () => {
      await api(route, { action: "create", label: label.value });
      await renderBackups();
    }, error));
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    const importRow = make("div", "setting-group");
    importRow.append(field("导入备份 JSON", input), operation("导入为新备份", async () => {
      if (!input.files[0] || input.files[0].size > 25 * 1024 * 1024) throw new Error("save-format");
      await api(route, { action: "import", backup: JSON.parse(await input.files[0].text()) });
      await renderBackups();
    }, error));
    const nativeRoute = `${PREFIX}/api/game/${game.id}/native-saves`;
    const extension = game.engine === "MV" ? ".rpgsave" : ".rmmzsave";
    const nativePicker = document.createElement("input");
    nativePicker.type = "file";
    nativePicker.multiple = true;
    nativePicker.accept = `${extension},.zip`;
    const native = make("div", "setting-group");
    async function downloadZip(url, name) {
      const response = await fetch(url);
      if (!response.ok) throw new Error((await response.json()).error);
      const download = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = download;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(download), 1000);
    }
    native.append(field(`原生存档 ${extension} 或 ZIP`, nativePicker),
      make("p", "detail", "选择存档 ZIP，或同时选择进度文件和同一目录里的 global 文件。导入后可从备份列表恢复。"),
      operation("导入原生存档为备份", async () => {
        const picked = [...nativePicker.files];
        if (picked.length === 1 && /\.zip$/i.test(picked[0].name)) {
          if (picked[0].size > 37 * 1024 * 1024) throw new Error("save-size");
          const response = await fetch(nativeRoute, { method: "POST", headers: { "Content-Type": "application/zip" }, body: picked[0] });
          if (!response.ok) throw new Error((await response.json()).error);
          await renderBackups();
          return;
        }
        if (!picked.length || picked.some(file => !file.name.endsWith(extension) || file.size > 2 * 1024 * 1024)) {
          throw new Error("save-format");
        }
        if (picked.reduce((total, file) => total + Math.ceil(file.size / 3) * 4, 0) > 24 * 1024 * 1024) {
          throw new Error("save-size");
        }
        const files = [];
        for (const file of picked) files.push({ name: file.name, data: encodeBytes(await file.arrayBuffer()) });
        await api(`game/${game.id}/native-saves`, { files });
        await renderBackups();
      }, error),
      operation("下载当前原生存档 ZIP", () => downloadZip(nativeRoute, `RPG-Maker-${game.engine}-save.zip`), error));
    const exportableSlots = snapshot.progressSlots?.filter(key => game.engine === "MZ" || key !== "file0") || [];
    if (exportableSlots.length) {
      const slot = document.createElement("select");
      for (const key of exportableSlots) {
        slot.append(new Option(key === "file0" ? "自动存档" : `存档 ${key.slice(4)}`, key));
      }
      const actions = make("div", "tool-row");
      actions.append(field("导出槽位", slot), operation("下载 MTool 备份 ZIP", () =>
        downloadZip(`${nativeRoute}?format=mtool&slot=${encodeURIComponent(slot.value)}`, `MTool-${game.engine}-${slot.value}.zip`), error));
      native.append(actions);
    }
    backups.replaceChildren(make("h3", "", "存档备份"), autoRow,
      make("p", "detail", "覆盖或删除进度前保留上一版，最多保留最近 5 份自动备份。"), create);
    backups.insertBefore(linkedRow, create);
    appendBackupRows(backups, snapshot, {
      game,
      read: backup => api(`${route}?id=${encodeURIComponent(backup)}`),
      write: data => api(route, data),
      refresh: renderBackups, error
    });
    backups.append(importRow, native, inspector, mtoolSaveImport(game, renderBackups, error));
  }
  await Promise.all([renderBackups(), renderTranslations(game, content, error)]).catch(failure => error(failure.message));
  if (inspectIndex && dialog.open && inspector.isConnected) {
    inspector.querySelector("summary").focus();
  }
}

let dialogueGeneration = 0;
let dialogueTimer;
let dialogueRows = [];

function drawDialogue() {
  const format = get("dialogue-format").value;
  const text = [...dialogueRows].reverse().map(({ text, translated }) => {
    if (format === "original") return text;
    if (format === "both" && translated !== text) return `${text}\n${translated}`;
    return translated;
  }).join("\n\n");
  if (dialogueLines.value === text || (document.activeElement === dialogueLines &&
      dialogueLines.selectionStart !== dialogueLines.selectionEnd)) return;
  const follow = dialogueLines.scrollTop + dialogueLines.clientHeight >= dialogueLines.scrollHeight - 8;
  dialogueLines.value = text;
  if (follow) dialogueLines.scrollTop = dialogueLines.scrollHeight;
}

function showDialogue(open) {
  const session = active;
  const version = ++dialogueGeneration;
  clearTimeout(dialogueTimer);
  dialoguePanel.hidden = !open;
  dialogueToggle.setAttribute("aria-expanded", String(open));
  if (!open || !session) return;
  get("dialogue-status").textContent = "";
  async function read() {
    try {
      const { rows } = await requestGameTool(session, { action: "translation-log", limit: 100 });
      if (dialogueGeneration !== version) return;
      dialogueRows = rows;
      drawDialogue();
    } catch (failure) {
      if (dialogueGeneration === version) get("dialogue-status").textContent = failure.message;
    } finally {
      if (dialogueGeneration === version) dialogueTimer = setTimeout(read, 500);
    }
  }
  void read();
}

dialogueToggle.onclick = () => {
  showDialogue(dialoguePanel.hidden);
  active?.frame.focus();
};
originalToggle.onclick = async () => {
  if (!active) return;
  const session = active;
  originalToggle.disabled = true;
  try {
    const { showOriginal } = await requestGameTool(session, { action: "translation-original",
      enabled: originalToggle.getAttribute("aria-pressed") !== "true" });
    if (active !== session) return;
    originalToggle.setAttribute("aria-pressed", String(showOriginal));
    originalToggle.textContent = showOriginal ? "恢复译文" : "显示原文";
    session.frame.focus();
  } catch (failure) {
    if (active === session) showError(failure);
  } finally {
    if (active === session) originalToggle.disabled = false;
  }
};
get("dialogue-close").onclick = () => { showDialogue(false); active?.frame.focus(); };
get("dialogue-format").onchange = drawDialogue;
get("dialogue-clear").onclick = async () => {
  if (!active) return;
  try {
    await requestGameTool(active, { action: "translation-log-clear" });
    dialogueRows = [];
    dialogueLines.value = "";
    if (!dialoguePanel.hidden) showDialogue(true);
  } catch (failure) { get("dialogue-status").textContent = failure.message; }
};
get("dialogue-copy").onclick = async () => {
  if (!dialogueLines.value) return;
  const result = get("dialogue-status");
  try {
    if (!navigator.clipboard?.writeText) throw new Error();
    await navigator.clipboard.writeText(dialogueLines.value);
    result.textContent = "已复制。";
  } catch {
    dialogueLines.focus();
    dialogueLines.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch { /* selection remains available */ }
    result.textContent = copied ? "已复制。" : "已选中文本，可手动复制。";
  }
};

function stop() {
  get("route-stop").hidden = true;
  get("performance-status").hidden = true;
  showTouchControls(false);
  touchToggle.disabled = true;
  showDialogue(false);
  dialogueToggle.disabled = true;
  originalToggle.disabled = true;
  originalToggle.setAttribute("aria-pressed", "false");
  originalToggle.textContent = "显示原文";
  dialogueRows = [];
  dialogueLines.value = "";
  active?.live.translator?.destroy();
  for (const call of active?.toolRequests.values() || []) call.reject(new Error("游戏已关闭"));
  active?.port.close();
  active = null;
  get("tools").disabled = true;
  player.replaceChildren();
  player.hidden = true;
  document.body.classList.remove("playing");
  get("library-view").hidden = false;
  get("player-actions").hidden = true;
  get("library-actions").hidden = false;
}

let lastTouchKeys = "";
function sendTouchControls(reset = false) {
  const keys = [...new Set([...touchPointers.values()].flat())].sort();
  const joined = keys.join(",");
  if (!reset && joined === lastTouchKeys) return;
  lastTouchKeys = joined;
  for (const button of touchPanel.querySelectorAll("button[data-touch-action]")) {
    button.toggleAttribute("data-held", keys.includes(button.dataset.touchAction));
  }
  active?.port.postMessage({ type: "touch-controls", keys, reset });
}

function resetTouchControls() {
  touchPointers.clear();
  for (const stick of touchCustom.querySelectorAll(".touch-stick")) {
    stick.style.removeProperty("--stick-x");
    stick.style.removeProperty("--stick-y");
  }
  sendTouchControls(true);
}

function showTouchControls(visible) {
  if (!visible) resetTouchControls();
  touchPanel.hidden = !visible;
  touchToggle.setAttribute("aria-expanded", String(visible));
}

touchToggle.onclick = () => {
  showTouchControls(touchPanel.hidden);
  active?.frame.focus();
};
function configureTouchControls(controls, layout) {
  const binding = new Map((controls || []).filter(entry => entry.device === "touch").map(entry => [entry.code, entry.action]));
  for (const button of touchPanel.querySelectorAll("button[data-key]")) {
    const action = binding.get(Number(button.dataset.slot)) || button.dataset.key;
    const labels = touchActions[action];
    button.dataset.touchAction = action;
    button.hidden = !labels;
    if (labels) {
      button.textContent = labels[0];
      button.setAttribute("aria-label", labels[1] || labels[0]);
    }
  }
  const custom = normalizeTouchLayout(layout);
  touchPanel.classList.toggle("custom-touch", Boolean(custom));
  touchCustom.hidden = !custom;
  for (const group of touchPanel.querySelectorAll(".touch-directions, .touch-actions")) group.hidden = Boolean(custom);
  touchCustom.replaceChildren();
  for (const [index, control] of (custom || []).entries()) {
    const node = make("button", "touch-placed");
    positionTouchControl(node, control);
    if (control.type === "stick") {
      node.classList.add("touch-stick");
      node.setAttribute("aria-label", `虚拟摇杆 ${index + 1}（可用方向键）`);
      node.append(make("span", "touch-stick-mark"));
      bindTouchStick(node, control, index);
    } else {
      const labels = touchActions[control.action];
      node.dataset.touchAction = control.action;
      node.textContent = control.label || labels[0];
      node.setAttribute("aria-label", control.label || labels.at(-1));
      bindTouchButton(node);
    }
    touchCustom.append(node);
  }
}
function bindTouchButton(button) {
  button.onpointerdown = event => {
    if (!active || event.button !== 0) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    touchPointers.set(event.pointerId, button.dataset.touchAction);
    sendTouchControls();
  };
  const release = event => { if (touchPointers.delete(event.pointerId)) sendTouchControls(); };
  button.onpointerup = release;
  button.onpointercancel = release;
  button.onlostpointercapture = release;
  button.onclick = event => {
    if (event.detail !== 0 || !active || !button.dataset.touchAction) return;
    touchPointers.set(-1, button.dataset.touchAction);
    sendTouchControls();
    touchPointers.delete(-1);
    sendTouchControls();
  };
}
function bindTouchStick(node, control, index) {
  let pointer = null;
  const keyboard = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
  const prefix = `stick:${index}:`;
  function move(event) {
    if (pointer !== event.pointerId || !touchPointers.has(pointer)) return;
    const bounds = node.getBoundingClientRect();
    const radius = Math.min(bounds.width, bounds.height) / 2;
    if (!radius) return;
    const x = (event.clientX - bounds.left - bounds.width / 2) / radius;
    const y = (event.clientY - bounds.top - bounds.height / 2) / radius;
    const length = Math.max(1, Math.hypot(x, y));
    node.style.setProperty("--stick-x", `${x * radius * 0.55 / length}px`);
    node.style.setProperty("--stick-y", `${y * radius * 0.55 / length}px`);
    touchPointers.set(pointer, touchStickDirections(x, y, control.deadzone, control.directions));
    sendTouchControls();
  }
  node.onpointerdown = event => {
    if (!active || (pointer !== null && touchPointers.has(pointer)) || event.button !== 0) return;
    event.preventDefault();
    pointer = event.pointerId;
    node.setPointerCapture(pointer);
    touchPointers.set(pointer, []);
    move(event);
  };
  node.onpointermove = move;
  const release = event => {
    if (pointer !== event.pointerId) return;
    touchPointers.delete(pointer);
    pointer = null;
    node.style.removeProperty("--stick-x");
    node.style.removeProperty("--stick-y");
    sendTouchControls();
  };
  node.onpointerup = node.onpointercancel = node.onlostpointercapture = release;
  node.onkeydown = event => {
    if (!active || !Object.hasOwn(keyboard, event.key)) return;
    const action = keyboard[event.key];
    event.preventDefault();
    if (control.directions === 4) {
      for (const key of touchPointers.keys()) if (String(key).startsWith(prefix)) touchPointers.delete(key);
    }
    touchPointers.set(prefix + event.key, action);
    sendTouchControls();
  };
  node.onkeyup = event => {
    if (!Object.hasOwn(keyboard, event.key)) return;
    event.preventDefault();
    touchPointers.delete(prefix + event.key);
    sendTouchControls();
  };
  node.onblur = () => {
    for (const key of touchPointers.keys()) if (String(key).startsWith(prefix)) touchPointers.delete(key);
    sendTouchControls();
  };
}
for (const button of touchPanel.querySelectorAll("button[data-key]")) bindTouchButton(button);
window.addEventListener("blur", resetTouchControls);
document.addEventListener("visibilitychange", () => { if (document.hidden) resetTouchControls(); });
get("tools").addEventListener("click", resetTouchControls);

async function playGame(game) {
  stop();
  notify("正在读取游戏…");
  const route = `game/${game.id}`;
  let snapshot = await api(`${route}/session`, {});
  if (snapshot.sources.length) {
    const dialog = get("import");
    dialog.returnValue = "";
    get("sources").replaceChildren();
    for (const [index, source] of snapshot.sources.entries()) {
      const label = make("label", "source");
      const radio = make("input");
      radio.type = "radio";
      radio.name = "source";
      radio.value = source.id;
      radio.checked = index === 0;
      label.append(radio, ` ${source.id === "web" ? "网页资源目录" : "部署目录"} · ${source.count} 个存档`);
      get("sources").append(label);
    }
    dialog.showModal();
    await new Promise(resolve => dialog.addEventListener("close", resolve, { once: true }));
    if (dialog.returnValue) {
      const source = dialog.returnValue === "skip" ? "skip" : dialog.querySelector("input:checked").value;
      snapshot = { ...snapshot, ...await api(`${route}/import`, { revision: snapshot.revision, source }) };
    }
  }
  let fontBytes;
  if (snapshot.fontName) {
    try {
      const response = await fetch(`${PREFIX}/api/${route}/font`, { signal: AbortSignal.timeout(15000) });
      if (response.ok) fontBytes = await response.arrayBuffer();
    } catch { /* start with the original font if the font is no longer available */ }
  }
  const frame = document.createElement("iframe");
  configureTouchControls(snapshot.controls, snapshot.touchLayout);
  frame.title = game.title;
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("allow", "fullscreen *; autoplay *; gamepad *");
  frame.referrerPolicy = "no-referrer";
  frame.src = `${PREFIX}/runner`;
  const channel = new MessageChannel();
  const session = {
    port: channel.port1, frame, game, pending: 0, toolSequence: 0, toolRequests: new Map(),
    linkedBackup: snapshot.linkedBackup === true,
    live: { translator: null, busy: false, used: 0 }
  };
  const savedProfile = snapshot.translations?.liveProfile;
  if (savedProfile?.autoCache) session.live.translator = createLiveTranslator(game, session.live, savedProfile, true);
  active = session;
  const ready = event => {
    if (active !== session || event.source !== frame.contentWindow || event.origin !== "null" ||
      event.data?.type !== "rpg-runner-ready") return;
    window.removeEventListener("message", ready);
    clearTimeout(timer);
    const transfers = fontBytes ? [channel.port2, fontBytes] : [channel.port2];
    frame.contentWindow.postMessage({ type: "rpg-start", engine: game.engine,
      entry: snapshot.entry, slots: snapshot.slots, revision: snapshot.revision, maxProgressSlot: snapshot.maxProgressSlot,
      translations: snapshot.translations, controls: snapshot.controls, timedAutoSave: snapshot.timedAutoSave,
      fontFamily: snapshot.fontFamily, fontBytes, missingImageFallback: snapshot.missingImageFallback,
      missingAudioFallback: snapshot.missingAudioFallback,
      preferLibraryTranslation: snapshot.preferLibraryTranslation,
      mcenterScripts: snapshot.mcenterScripts }, "*", transfers);
  };
  const timer = setTimeout(() => {
    window.removeEventListener("message", ready);
    if (active === session) notify("游戏页面未能启动。");
  }, 15000);
  window.addEventListener("message", ready);
  channel.port1.onmessage = async ({ data }) => {
    if (active !== session || !data || typeof data !== "object") return;
    if (data.type === "loaded") {
      dialogueToggle.disabled = false;
      session.live.bundled = ["JtJsonTranslationManager", "MToolTranslator"].includes(data.bundledTranslation)
        ? data.bundledTranslation : null;
      originalToggle.disabled = Boolean(session.live.bundled);
      const translation = snapshot.translations;
      const messages = [];
      if (session.live.bundled) messages.push(`游戏正在使用自带的 ${session.live.bundled} 插件，已暂停游戏库翻译。`);
      if (Array.isArray(data.skippedTranslationPlugins) && data.skippedTranslationPlugins.length) {
        const names = data.skippedTranslationPlugins.slice(0, 4).map(name => String(name).slice(0, 80));
        messages.push(`已跳过游戏自带翻译插件 ${names.join("、")}。`);
      }
      if (translation?.enabled && translation.sourceError) {
        messages.push(`翻译文件「${translation.source.name}」${errors[translation.sourceError] || "暂时无法加载"}`);
      }
      if (snapshot.fontName && !data.customFont) messages.push(`无法加载「${snapshot.fontName}」，已使用游戏原字体。`);
      if (Array.isArray(data.mcenterErrors)) {
        for (const item of data.mcenterErrors.slice(0, 3)) {
          messages.push(`MCenter 脚本「${String(item?.name || "").slice(0, 80)}」运行失败。${String(item?.message || "").slice(0, 150)}`);
        }
      }
      if (Array.isArray(data.mcenterNotices)) {
        for (const item of data.mcenterNotices.slice(0, 4)) {
          messages.push(`${String(item?.name || "MCenter").slice(0, 80)} · ${String(item?.message || "").slice(0, 300)}`);
        }
      }
      if (snapshot.mcenterDisableLinked && session.linkedBackup && !session.checkedMCenterLinked) {
        session.checkedMCenterLinked = true;
        try {
          const result = await api(`${route}/backups`, { action: "mcenter-linked" });
          if (active !== session) return;
          session.linkedBackup = result.linked;
          messages.push("MCenter 脚本已自动关闭联动保存。");
        } catch (failure) {
          if (active !== session) return;
          messages.push(errors[failure.message] || failure.message);
        }
      }
      notify(messages.join(" "));
      get("tools").disabled = false;
      touchToggle.disabled = false;
      frame.focus();
      if (!session.recordedLaunch) {
        session.recordedLaunch = true;
        void api(`${route}/played`, {}).then(({ lastPlayed, firstPlayedAt, lastPlayedAt }) => {
          if (!active || active === session) {
            lastPlayedId = lastPlayed;
            libraryGames = libraryGames.map(entry => entry.id === lastPlayed
              ? { ...entry, firstPlayedAt, lastPlayedAt } : entry);
            renderLibrary();
          }
        }).catch(() => {});
      }
      return;
    }
    if (data.type === "tools-open") {
      if (!get("tools").disabled && !document.querySelector("dialog[open]")) get("tools").click();
      return;
    }
    if (data.type === "route-notice") {
      notify(String(data.message || "").slice(0, 120));
      get("route-stop").hidden = data.active !== true;
      return;
    }
    if (data.type === "performance-notice") {
      const warning = get("performance-status");
      warning.hidden = !Number.isInteger(data.fps) || data.fps < 0 || data.fps >= 35;
      warning.textContent = warning.hidden ? "" : `加速时浏览器帧率降至 ${data.fps} FPS。可降低倍率或在「游戏工具 → 游玩」关闭提醒。`;
      return;
    }
    if (data.type === "tools-response") {
      const call = session.toolRequests.get(data.requestId);
      if (call) {
        if (data.error) call.reject(new Error(String(data.error).slice(0, 200)));
        else call.resolve(data.result);
      }
      return;
    }
    if (data.type === "error") {
      notify(errors[data.message] || String(data.message).slice(0, 350));
      return;
    }
    const respond = (result, transfers) => channel.port1.postMessage({ id: data.id, ...result }, transfers || []);
    if (!Number.isSafeInteger(data.id) ||
        !["asset", "save", "translate-live", "snapshot-auto", "mcenter-keymapper", "mcenter-quick-save"].includes(data.type)) return;
    if (session.pending >= 128) { respond({ error: "busy" }); return; }
    session.pending++;
    try {
      if (data.type === "asset") {
        if (typeof data.file !== "string" || data.file.length > 2048) throw new Error("asset-path");
        const params = new URLSearchParams({ file: data.file });
        if (data.prefetch === "map") params.set("prefetch", "map");
        const response = await fetch(`${PREFIX}/api/${route}/asset?${params}`);
        if (!response.ok) throw new Error((await response.json()).error);
        const bytes = await response.arrayBuffer();
        respond({ bytes, mime: response.headers.get("X-Game-Mime") || "application/octet-stream" }, [bytes]);
      } else if (data.type === "translate-live") {
        const { live } = session;
        if (!live.translator || live.busy || !Array.isArray(data.texts) || data.texts.length < 1 || data.texts.length > 5 ||
          data.texts.some(text => typeof text !== "string" || !text || text.length > 4096)) throw new Error("translation-busy");
        live.busy = true;
        try {
          const translated = await live.translator.translate(data.texts);
          respond({ translations: data.texts.map((text, index) => matchingControlCodes(text, translated[index]) ? translated[index] : text) });
        }
        finally { live.busy = false; }
      } else if (data.type === "mcenter-keymapper") {
        const writing = data.data !== undefined;
        if (writing && (typeof data.data !== "string" || data.data.length > 64 * 1024)) throw new Error("mcenter-script");
        respond(await api(`${route}/mcenter`, writing ? { action: "keymapper-write", data: data.data } : { action: "keymapper-read" }));
      } else if (data.type === "mcenter-quick-save") {
        const writing = data.key !== undefined;
        if (writing && (typeof data.key !== "string" || typeof data.value !== "string" || data.value.length > 256 * 1024)) {
          throw new Error("mcenter-script");
        }
        const action = writing ? { action: "quick-save-write", key: data.key, value: data.value } : { action: "quick-save-read" };
        respond(await api(`${route}/mcenter`, action));
      } else if (data.type === "snapshot-auto") {
        const { contents, global, config, mapName, playtime } = data;
        const result = await api(`${route}/save-inspector`, { action: "backup-timed", contents, global, config, mapName, playtime });
        respond({ backup: result.id, skipped: result.skipped === true });
      } else {
        const result = await api(`${route}/save`, { revision: data.revision, changes: data.changes });
        if (result.backupError) notify("当前存档已保存，有一份备份未完成。");
        respond({ revision: result.revision });
      }
    } catch (error) {
      respond({ error: error.message });
    } finally {
      session.pending--;
    }
  };
  get("library-view").hidden = true;
  get("playing-title").textContent = game.title;
  get("playing-title").title = game.title;
  get("library-actions").hidden = true;
  get("player-actions").hidden = false;
  player.hidden = false;
  document.body.classList.add("playing");
  const stage = make("div");
  stage.id = "game-stage";
  stage.append(frame, touchPanel);
  player.replaceChildren(stage, dialoguePanel);
}

function requestGameTool(session, request) {
  return new Promise((resolve, reject) => {
    if (active !== session) { reject(new Error("游戏已关闭")); return; }
    if (session.toolRequests.size >= 16) { reject(new Error("游戏正忙，请稍后重试")); return; }
    const requestId = ++session.toolSequence;
    const timer = setTimeout(() => finish(reject, new Error("游戏工具响应超时")),
      ["map-route", "map-arrivals"].includes(request.action) ? 35000 : 10000);
    function finish(callback, value) {
      clearTimeout(timer);
      session.toolRequests.delete(requestId);
      callback(value);
    }
    session.toolRequests.set(requestId, { resolve: value => finish(resolve, value), reject: error => finish(reject, error) });
    session.port.postMessage({ type: "tools-request", requestId, request });
  });
}

get("route-stop").onclick = async () => {
  const session = active;
  if (!session) return;
  try {
    await requestGameTool(session, { action: "map-route-stop" });
    session.frame.focus();
  } catch (failure) {
    showError(failure);
  }
};

get("tools").onclick = () => {
  const session = active;
  if (!session) return;
  const execute = request => requestGameTool(session, request);
  async function checkSaveComponent(file, component) {
    if (file.size > 37 * 1024 * 1024) throw new Error(errors["save-size"]);
    const query = new URLSearchParams({ action: "read-current", component });
    const response = await fetch(`${PREFIX}/api/game/${session.game.id}/save-inspector?${query}`, {
      method: "POST", headers: { "Content-Type": /\.zip$/i.test(file.name) ? "application/zip" : "application/octet-stream" }, body: file
    });
    if (!response.ok) {
      const { error } = await response.json();
      throw new Error(errors[error] || error);
    }
    return response.text();
  }
  let audio;
  openRuntimeTools(execute, (parent, error, runtime) => renderTranslations(session.game, parent, error, runtime, session.live),
    () => audio ||= api(`game/${session.game.id}/audio`).catch(failure => { audio = null; throw failure; }),
    (query, cursor) => {
      const params = new URLSearchParams({ query });
      if (cursor) params.set("cursor", cursor);
      return api(`game/${session.game.id}/map-events?${params}`);
    }, async payload => {
      const target = `game/${session.game.id}/lock-preset`;
      try {
        if (payload?.archive || payload?.exportArchive) {
          const importing = Boolean(payload.archive);
          const response = await fetch(`${PREFIX}/api/${target}?mtool=archive`, {
            method: "POST", headers: { "Content-Type": importing ? "application/zip" : "application/json" },
            body: importing ? payload.archive : JSON.stringify({ locks: payload.exportArchive })
          });
          if (!response.ok) throw new Error((await response.json()).error);
          return importing ? response.json() : response.blob();
        }
        return await api(`${target}${payload?.mtool ? `?mtool=${payload.mtool}` : ""}`, payload?.mtool ? undefined : payload);
      } catch (failure) {
        throw new Error(errors[failure.message] || failure.message);
      }
    }, payload => api(`game/${session.game.id}/play-preset`, payload).catch(failure => {
      throw new Error(errors[failure.message] || failure.message);
    }), payload => api(`game/${session.game.id}/timed-autosave`, payload).catch(failure => {
      throw new Error(errors[failure.message] || failure.message);
    }), () => api(`game/${session.game.id}/play-preset?mtool=font`).catch(failure => {
      throw new Error(errors[failure.message] || failure.message);
    }), {
      configureControls: async () => {
        await openGameSettings(session.game);
        const controls = get("game-controls");
        controls.open = true;
        controls.querySelector("summary").focus();
      },
      renderControls: async editor => {
        const { profiles } = await api(`game/${session.game.id}/controls`);
        const active = profiles.profiles.find(item => item.id === profiles.activeId);
        if (editor.isConnected) renderControlSettings(session.game, active?.controls ?? profiles.controls, editor, profiles);
      },
      inspectSaves: () => openDataTools(session.game, true),
      renderCenter: (parent, error, runtime) => {
        const center = renderMCenter(session.game, error, async () => {
          const settings = await api(`game/${session.game.id}/translations`);
          await runtime({ action: "translation-reload", settings });
        }, runtime);
        center.open = true;
        parent.append(center);
      },
      listBackups: () => api(`game/${session.game.id}/backups`),
      listMToolBackups: async options => {
        const { archives, limited, directory } = await api(`game/${session.game.id}/mtool-saves`, { action: "list", ...options });
        return { archives: archives.map(item => ({ id: item.id, name: item.name, label: mtoolArchiveLabel(item) })), limited, directory };
      },
      selectMToolFolder: access?.gateway ? async () => pickedPath(await nasPicker({
        title: "选择 MTool 存档备份目录", directory: true, multiple: false, sidebarGroup
      })) : null,
      readMToolBackup: async (directory, id) => {
        const response = await fetch(`${PREFIX}/api/game/${session.game.id}/mtool-saves`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "read-current", directory, id })
        });
        if (!response.ok) {
          const { error } = await response.json();
          throw new Error(errors[error] || error);
        }
        await execute({ action: "raw-load", contents: await response.text() });
        if (active === session) notify("已读取到当前游玩。");
        return { close: true };
      },
      readBackup: async (backup, slot) => {
        const query = new URLSearchParams({ backup, slot });
        const response = await fetch(`${PREFIX}/api/game/${session.game.id}/save-inspector?${query}`);
        if (!response.ok) {
          const { error } = await response.json();
          throw new Error(errors[error] || error);
        }
        await execute({ action: "raw-load", contents: await response.text() });
        if (active === session) notify("已读取到当前游玩。");
        return { close: true };
      },
      linkedEnabled: session.linkedBackup, linked: async value => {
      try {
        const result = await api(`game/${session.game.id}/backups`, { action: "linked-policy", linked: value });
        session.linkedBackup = result.linked;
        if (result.forced) notify("MCenter 脚本已关闭联动保存。");
        return result.linked;
      } catch (failure) {
        throw new Error(errors[failure.message] || failure.message);
      }
    }, backup: async () => {
      try {
        await api(`game/${session.game.id}/backups`, { action: "create", label: "游玩中备份" });
        if (active === session) notify("已备份最近写入的存档。");
      } catch (failure) {
        throw new Error(errors[failure.message] || failure.message);
      }
    }, exportRaw: async saveInLibrary => {
      const { contents, global, config, mapName, playtime } = await execute({ action: "raw-backup" });
      if (active !== session) return;
      if (saveInLibrary) {
        try { await api(`game/${session.game.id}/save-inspector`, { action: "backup-current", contents, global, config, mapName, playtime }); }
        catch (failure) { throw new Error(errors[failure.message] || failure.message); }
        if (active === session) notify("已将当前进度保存到存档备份库。");
        return;
      }
      const response = await fetch(`${PREFIX}/api/game/${session.game.id}/save-inspector`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "export-current", contents, global, config })
      });
      if (!response.ok) {
        const { error } = await response.json();
        throw new Error(errors[error] || error);
      }
      const now = new Date();
      const clock = [now.getHours(), now.getMinutes(), now.getSeconds()].map(n => String(n).padStart(2, "0")).join("_");
      const map = typeof mapName === "string" && mapName.replace(/[<>:"/\\|?*\p{C}]/gu, "").trim().slice(0, 60);
      const time = Number.isSafeInteger(playtime) && playtime >= 0 ? [
        [Math.floor(playtime / 3600), "h"], [Math.floor(playtime / 60) % 60, "m"], [playtime % 60, "s"]
      ].filter(([value, unit]) => value > 0 || (unit === "s" && playtime === 0)).map(([value, unit]) => `${value}${unit}`).join("") : "";
      const filename = [`${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${clock}`, map, time]
        .filter(Boolean).join("_");
      downloadData(await response.blob(), `${filename}.zip`, "application/zip");
    }, restoreRaw: async (file, component) => {
      const contents = await checkSaveComponent(file, component);
      if (component !== "contents") {
        const { count } = await execute({ action: "raw-metadata", component, contents });
        if (active === session) notify(component === "global" ? `已更新 ${count} 个现有槽位的读档条目。` : "已读取游戏配置。");
        return;
      }
      await execute({ action: "raw-load", contents });
      if (active === session) {
        get("runtime-tools").close();
        notify("已读取到当前游玩。");
      }
    }, applyGameData: async drafts => {
      const prepared = await Promise.all(Object.entries(drafts).map(async ([key, value]) =>
        [key, await checkSaveComponent(new File([value], `${key}.json`), key)]));
      const { contents, ...parts } = Object.fromEntries(prepared);
      if (contents) await execute({ action: "raw-load", contents, validateOnly: true });
      const hasMetadata = Object.keys(parts).length > 0;
      if (hasMetadata) await execute({ action: "raw-metadata-batch", parts });
      if (contents) {
        try { await execute({ action: "raw-load", contents }); }
        catch (failure) {
          if (hasMetadata) throw new Error(`已保存配置或索引。当前进度应用失败。${failure.message}`);
          throw failure;
        }
      }
      if (active === session && contents) {
        get("runtime-tools").close();
        notify("已应用选定的游戏数据。");
      }
    } });
};
get("runtime-tools").addEventListener("close", () => active?.frame.focus());
window.addEventListener("keydown", event => {
  if (!event.isTrusted || event.repeat || event.isComposing || !active || !event.altKey || !event.shiftKey || event.ctrlKey ||
    (event.code !== "KeyG" && event.key.toLowerCase() !== "g")) return;
  const dialog = get("runtime-tools");
  if (dialog.open) {
    event.preventDefault();
    dialog.close();
  } else if (!get("tools").disabled && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    get("tools").click();
  }
});

let sdkPromise;
function getSdk() {
  return sdkPromise ||= import("./trim-web-app.js").then(async ({ default: TrimApp }) => {
    const sdk = new TrimApp();
    await sdk.ready();
    return sdk;
  });
}
function directoryPicker(preferred) {
  return nasPicker({ title: "选择 RPG Maker 游戏目录", directory: true, multiple: false, sidebarGroup,
    ...(preferred ? { path: preferred } : {}) });
}
async function nasPicker(options) {
  const sdk = await getSdk();
  if (sdk.isWeb && !sdk.isStandaloneWeb) {
    return sdk.pickUserFile(options);
  }
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  const pending = new Promise(resolve => {
    if (pendingAuthorization) pendingAuthorization.resolve(null);
    pendingAuthorization = { state, resolve };
    setTimeout(() => {
      if (pendingAuthorization?.state === state) {
        pendingAuthorization = null;
        resolve(null);
      }
    }, 120000);
  });
  await sdk.openAppAuth("pickUserFile", {
    appName: "appstore.rpgmaker.player", redirectUri: `${PREFIX}/callback`, state, ...options
  }, { target: "_blank", features: "width=750,height=630" });
  return pending;
}

window.addEventListener("message", ({ origin, data, source }) => {
  if (origin !== location.origin || !source || source === window || data?.type !== "rpg-directory-authorized" ||
    !pendingAuthorization || data.result?.state !== pendingAuthorization.state) return;
  const { resolve } = pendingAuthorization;
  pendingAuthorization = null;
  resolve(data.result);
  source.close();
});

function pickedPath(value) {
  if (typeof value === "string" && value.startsWith("/")) return value;
  if (Array.isArray(value)) return value.map(pickedPath).find(Boolean);
  if (value && typeof value === "object" && !value.error) return pickedPath(value.path || value.paths || value.data || value.result);
}

async function addPath(file, autostart, grant = true) {
  const grantButton = get("grant");
  try {
    const result = await api("add", { path: file });
    grantButton.hidden = true;
    if (result.status !== "playable") { notify(description(result)); return; }
    await refreshLibrary();
    if (autostart) await playGame(result.game);
    else notify(`已将「${result.game.title}」加入游戏库。`);
  } catch (error) {
    if (error.message !== "authorization" || !grant) throw error;
    notify("请授权游戏所在目录后打开。");
    grantButton.hidden = false;
    grantButton.onclick = async () => {
      try {
        const folder = pickedPath(await directoryPicker(file.slice(0, file.lastIndexOf("/"))));
        if (folder) await addPath(file, autostart, false);
      } catch (grantError) { showError(grantError); }
    };
  }
}

get("back").onclick = () => { stop(); notify(); };
get("fullscreen").onclick = () => player.requestFullscreen().then(() => active?.frame.focus()).catch(showError);
get("add").onclick = async () => {
  try {
    const selected = pickedPath(await directoryPicker());
    if (selected) await addPath(selected, false, false);
  } catch (error) { showError(error); }
};
get("scan").onclick = async () => {
  try {
    notify("正在扫描游戏目录…");
    const { results, games } = await api("scan", {});
    renderLibrary(games);
    notify(results.length ? results.map(row => `${row.directory} · ${description(row)}`).join("\n") : "扫描完成。");
  } catch (error) { showError(error); }
};

function accessControls() {
  get("add").hidden = !access.gateway;
  get("settings").hidden = !access.isAdmin || !access.listener;
  get("direct").hidden = !access.gateway || !access.listener?.active;
}

get("settings").onclick = () => {
  const listener = access.listener;
  get("listener-enable").checked = listener.enabled;
  get("listener-address").value = listener.address;
  get("listener-port").value = listener.port;
  const message = get("listener-status");
  message.hidden = !listener.failure;
  message.textContent = listener.failure ? errors["listener-bind"] : "";
  get("access").showModal();
};
get("settings-close").onclick = () => get("access").close();
get("settings-save").onclick = async () => {
  const button = get("settings-save");
  const message = get("listener-status");
  button.disabled = true;
  try {
    access.listener = await api("listener", {
      enabled: get("listener-enable").checked,
      address: get("listener-address").value.trim(),
      port: Number(get("listener-port").value)
    });
    get("access").close();
    accessControls();
  } catch (error) {
    message.hidden = false;
    message.textContent = errors[error.message] || error.message;
  } finally {
    button.disabled = false;
  }
};
get("direct").onclick = async () => {
  const tab = window.open("about:blank", "_blank");
  if (!tab) { notify("请允许打开新标签页后重试。"); return; }
  // Drop the opening reference before navigating to the separate HTTP origin.
  tab.opener = null;
  try {
    const { ticket, listener } = await api("listener-ticket", {});
    const bind = listener.address;
    const host = bind === "0.0.0.0" || bind === "::" ? location.hostname : bind.includes(":") ? `[${bind}]` : bind;
    tab.location.replace(`http://${host}:${listener.port}${PREFIX}/#connect=${encodeURIComponent(ticket)}`);
  } catch (error) {
    tab.close();
    showError(error);
  }
};
try {
  const ticket = new URLSearchParams(location.hash.slice(1)).get("connect");
  if (ticket) {
    history.replaceState(null, "", location.pathname + location.search);
    await api("connect", { ticket });
  }
  access = await api("access");
  accessControls();
  await refreshLibrary();
  const opened = new URLSearchParams(location.search).get("path");
  if (access.gateway && location.pathname === `${PREFIX}/open` && opened) await addPath(opened, true);
} catch (error) { showError(error); }
