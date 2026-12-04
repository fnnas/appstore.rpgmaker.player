import { lstat, mkdir, open, readFile, readdir, rename, unlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import LZString from "lz-string";
import { RE2JS } from "re2js";
import { AppError } from "./files.js";
import { autoSavePolicy } from "./autosave.js";
import { isProgressSlot, isSaveSlot, maxProgressSlot } from "./save-slots.js";
import { fontFamilyName } from "./mtool-preferences.js";
import { coverLimit, coverType } from "./cover.js";
import { isMvSave, readMvSave } from "./mv-save.js";
import { nativeProgressInfo, nativeSaveExtension, nativeSaveTitle, readNativeSaveJson } from "./native-saves.js";
import { maxMCenterBundles, mcenterCatalogId, resolveMCenterLibrary, selectMCenter, selectMCenterScripts } from "./mcenter.js";
import { libraryHistory } from "./mtool-library.js";
import { createPlayPresetValidator } from "./play-preset.js";
import { replaceTranslationText, selectedTranslationEdits, translationEntries, translationSourceKey, translationTextLimit,
  uploadedTranslationKey } from "./translation-file.js";
import { translationProfile, useTranslationCache } from "./translation-cache.js";
import { normalizeTerms } from "./translation-terms.js";
import { createTranslationRules } from "./translation-rules.js";
import { maxTouchProfiles, normalizeTouchLayout } from "./public/touch-layout.js";
import { copyLockVariable, lockPresetFits } from "./public/mtool-locks.js";

export const MAX_SLOT = 2 * 1024 * 1024;
export const MAX_SAVE = 24 * 1024 * 1024;
const MAX_FONT = 12 * 1024 * 1024;
const idPattern = /^[0-9a-f]{32}$/;
const manualBackupPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const automaticBackupPattern = /^auto-\d{16}$/;
const timedBackupPattern = /^timed-\d{16}-[0-9a-f]{32}$/;
const linkedBackupPattern = /^linked-\d{16}$/;
const isAutomaticBackup = id => automaticBackupPattern.test(id) || timedBackupPattern.test(id) || linkedBackupPattern.test(id);
const backupId = id => isAutomaticBackup(id) || manualBackupPattern.test(id);
const automaticBackupLimit = 5;
const decoder = new TextDecoder("utf-8", { fatal: true });
const controlActions = new Set(["ok", "escape", "menu", "shift", "pageup", "pagedown", "up", "down", "left", "right", "none"]);
const shortcutActions = new Set(["through", "encounters", "dash", "godMode", "stopShake", "speed"]);
const validatePlayPreset = createPlayPresetValidator();
const { validate: validateTranslationRules } = createTranslationRules(pattern => RE2JS.compile(pattern));

function timedBackupFingerprint(slots, engine) {
  const slot = engine === "MV" ? "file1" : "file0";
  const progress = slots[slot] && readNativeSaveJson(slots[slot], engine, slot)?.value;
  const config = slots.config ? readNativeSaveJson(slots.config, engine, "config") : null;
  if (!progress?.system || (slots.config && !config)) return null;

  // Both engines change these fields during capture, even when the game is idle.
  const { _saveCount, _framesOnSave, _sceneFramesOnSave, ...system } = progress.system;
  for (const field of ["_bgmOnSave", "_bgsOnSave"]) {
    if (system[field] && typeof system[field] === "object" && !Array.isArray(system[field])) {
      const { pos, ...sound } = system[field];
      system[field] = sound;
    }
  }
  return createHash("sha256").update(JSON.stringify([{ ...progress, system }, config?.value ?? null])).digest("hex");
}

function backupContext(data) {
  const mapName = typeof data?.mapName === "string"
    ? Array.from(data.mapName.replace(/\p{C}/gu, "").trim()).slice(0, 120).join("") : "";
  const playtime = data?.playtime;
  return { ...(mapName ? { mapName } : {}), ...(Number.isSafeInteger(playtime) && playtime >= 0 ? { playtime } : {}) };
}

function requireTranslationSource(source, sourceId, sourceRevision) {
  if (sourceId !== translationSourceKey(source) ||
      (sourceRevision !== undefined && sourceRevision !== (source?.revision ?? null))) {
    throw new AppError("translation-source-changed", 409);
  }
}

function libraryMetadata(data) {
  if (typeof data.displayTitle !== "string" || data.displayTitle.length > 120 || /\p{C}/u.test(data.displayTitle) ||
      !Array.isArray(data.tags) || data.tags.length > 12 ||
      !data.tags.every(tag => typeof tag === "string" && tag.trim() && tag.length <= 24 && !/\p{C}/u.test(tag))) {
    throw new AppError("library-metadata");
  }
  const displayTitle = data.displayTitle.trim().normalize("NFC");
  const tags = [...new Map(data.tags.map(tag => {
    const name = tag.trim().normalize("NFC");
    return [name.toLowerCase(), name];
  })).values()];
  let comment;
  if (data.comment !== undefined) {
    if (typeof data.comment !== "string" || data.comment.length > 2000 || /\p{C}/u.test(data.comment.replace(/[\r\n\t]/g, ""))) {
      throw new AppError("library-metadata");
    }
    comment = data.comment.replace(/\r\n?/g, "\n").trim();
  }
  return { displayTitle, tags, comment, ...libraryHistory(data.firstPlayedAt, data.lastPlayedAt) };
}

function mergeLibraryHistory(game, history) {
  if (history.firstPlayedAt) game.firstPlayedAt = Math.min(game.firstPlayedAt ?? history.firstPlayedAt, history.firstPlayedAt);
  if (history.lastPlayedAt) game.lastPlayedAt = Math.max(game.lastPlayedAt ?? history.lastPlayedAt, history.lastPlayedAt);
}

function readMzSave(raw) {
  const variants = [raw];
  try {
    const asText = decoder.decode(raw);
    if ([...asText].every(character => character.charCodeAt(0) < 256)) {
      variants.push(Buffer.from(asText, "latin1"));
    }
  } catch { /* some versions write a byte array directly */ }
  for (const bytes of variants) {
    try {
      return JSON.parse(inflateSync(bytes, { maxOutputLength: 16 * 1024 * 1024 }).toString("utf8"));
    } catch { /* check other representation */ }
  }
}

function compressed(raw, engine) {
  if (!raw?.length || raw.length > MAX_SLOT) return false;
  if (engine === "MV") return /^[A-Za-z0-9+/]+={0,3}$/.test(raw.toString("latin1"));
  return readMzSave(raw) !== undefined;
}

function readSaveIndex(base64, engine) {
  if (!base64) return [];
  const bytes = Buffer.from(validateSlot("global", base64, engine), "base64");
  const data = engine === "MV" ? readMvSave(bytes.toString("latin1")) : readMzSave(bytes);
  if (!Array.isArray(data)) throw new AppError("backup-index");
  return data;
}

async function planSaveIndex(snapshot, game, scope, after) {
  const { slots, revision } = snapshot;
  const { engine } = game;
  const stored = slots.global ? readNativeSaveJson(slots.global, engine, "global")?.value : [];
  const indexInvalid = !stored;
  const index = [];
  const add = [], update = [], remove = [], unreadable = [];
  const keys = Object.keys(slots).filter(key => isProgressSlot(key) && isSaveSlot(key, engine));
  const entries = new Set(keys);
  const first = engine === "MV" ? 1 : 0;
  for (const [id, row] of (stored || []).entries()) {
    if (row === null) continue;
    if (id < first || id > maxProgressSlot || !entries.has(`file${id}`)) remove.push(id);
    else if (row && typeof row === "object" && !Array.isArray(row)) index[id] = row;
  }
  const title = keys.length ? await nativeSaveTitle(game, scope) : game.title;
  // Bound recovery work for a large collection of unindexed saves.
  let attempts = 0;
  let next = null;
  let hasMore = false;
  for (const key of keys.sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))) {
    const id = Number(key.slice(4));
    if (id <= after) continue;
    const previous = index[id];
    if (previous && (engine !== "MV" || (previous.title === title &&
        typeof previous.globalId === "string" && previous.globalId))) continue;
    if (attempts === 24) { hasMore = true; break; }
    attempts++;
    next = id;
    const save = readNativeSaveJson(slots[key], engine, key);
    const info = save && nativeProgressInfo(save.value, engine, title);
    if (info) {
      if (previous) {
        const globalId = typeof previous.globalId === "string" && previous.globalId ? previous.globalId : info.globalId;
        index[id] = { ...info, ...previous, title, globalId };
        update.push(id);
      } else {
        index[id] = info;
        add.push(id);
      }
    } else {
      unreadable.push(id);
    }
  }
  return { index, report: { revision, indexInvalid, add, update, remove, unreadable, after, next: hasMore ? next : null } };
}

function encodeSaveIndex(index, engine) {
  const json = JSON.stringify(index);
  const raw = engine === "MV" ? Buffer.from(LZString.compressToBase64(json)) : deflateSync(json, { level: 1 });
  return validateSlot("global", raw.toString("base64"), engine);
}

function restoreSelectedSlots(current, backup, selected, engine) {
  if (!Array.isArray(selected) || !selected.length || selected.length > 1010 || new Set(selected).size !== selected.length ||
      selected.some(key => typeof key !== "string" || key === "global" || !isSaveSlot(key, engine) || !Object.hasOwn(backup, key))) {
    throw new AppError("save-format");
  }
  const slots = { ...current };
  const progress = selected.filter(isProgressSlot);
  if (progress.length) {
    const index = readSaveIndex(current.global, engine);
    const sourceIndex = readSaveIndex(backup.global, engine);
    for (const key of progress) {
      const slot = Number(key.slice(4));
      if (!sourceIndex[slot] || typeof sourceIndex[slot] !== "object" || Array.isArray(sourceIndex[slot])) {
        throw new AppError("backup-index");
      }
      index[slot] = sourceIndex[slot];
    }
    slots.global = encodeSaveIndex(index, engine);
  }
  for (const key of selected) slots[key] = validateSlot(key, backup[key], engine);
  if (Object.values(slots).reduce((bytes, value) => bytes + value.length, 0) > MAX_SAVE) throw new AppError("save-size", 413);
  return slots;
}

function validateSlot(key, base64, engine) {
  if (!isSaveSlot(key, engine) || typeof base64 !== "string" || base64.length > Math.ceil(MAX_SLOT / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new AppError("save-format");
  const raw = Buffer.from(base64, "base64");
  if (raw.toString("base64") !== base64 || !compressed(raw, engine)) throw new AppError("save-format");
  return base64;
}

function validateFont(name, data) {
  if (typeof name !== "string" || !/^.{1,160}\.(ttf|otf)$/iu.test(name) ||
      /[\\/\p{C}]/u.test(name) || typeof data !== "string") throw new AppError("font-format");
  if (data.length > Math.ceil(MAX_FONT / 3) * 4) throw new AppError("font-size", 413);
  const bytes = Buffer.from(data, "base64");
  if (bytes.length < 12 || bytes.toString("base64") !== data) throw new AppError("font-format");
  const signature = bytes.readUInt32BE(0);
  const tables = bytes.readUInt16BE(4);
  const headerSize = 12 + tables * 16;
  if (![0x4f54544f, 0x00010000].includes(signature) || tables < 1 || headerSize > bytes.length) {
    throw new AppError("font-format");
  }
  for (let entry = 12; entry < headerSize; entry += 16) {
    const offset = bytes.readUInt32BE(entry + 8);
    const length = bytes.readUInt32BE(entry + 12);
    if (offset < headerSize || offset + length > bytes.length) throw new AppError("font-format");
  }
  return { name, data };
}

function validateControls(entries) {
  if (!Array.isArray(entries) || entries.length > 64) throw new AppError("control-format");
  const seen = new Set();
  return entries.map(binding => {
    if (!binding || typeof binding !== "object") throw new AppError("control-format");
    const { device, code, action } = binding;
    if (!Number.isSafeInteger(code)) throw new AppError("control-format");
    const shortcut = device === "shortcut" && code >= 65 && code <= 90 && code !== 71 && shortcutActions.has(action);
    const gamepad = device === "gamepad" && code >= 0 && code <= 16;
    const gamepadAxis = device === "gamepad-axis" && code >= 0 && code < 8;
    const keyboard = device === "keyboard" && code >= 1 && code <= 255;
    const touch = device === "touch" && code >= 0 && code <= 6;
    if (!shortcut && (!(gamepad || gamepadAxis || keyboard || touch) || !controlActions.has(action))) throw new AppError("control-format");
    const key = `${device}:${code}`;
    if (seen.has(key)) throw new AppError("control-format");
    seen.add(key);
    return { device, code, action };
  });
}

function validateLockPreset(entries) {
  if (!lockPresetFits(entries)) throw new AppError("lock-preset");
  const seen = new Set();
  return entries.map(entry => {
    const { section, id, value } = entry;
    if (!["gold", "variables", "switches", "items", "weapons", "armors"].includes(section) ||
        !Number.isSafeInteger(id) || (section === "gold" ? id !== 0 : id < 1 || id > 999999)) {
      throw new AppError("lock-preset");
    }
    const key = `${section}:${id}`;
    if (seen.has(key)) throw new AppError("lock-preset");
    const copied = section === "variables" ? copyLockVariable(value) : value;
    const valid = section === "variables" ? copied !== undefined : section === "switches" ?
      typeof copied === "boolean" : Number.isSafeInteger(copied) && copied >= 0;
    if (!valid) throw new AppError("lock-preset");
    seen.add(key);
    return { section, id, value: copied };
  });
}

export async function findNativeSaves(game, scope) {
  const ext = nativeSaveExtension(game.engine);
  const sources = [];
  for (const [id, base] of [["web", game.root], ["wrapper", game.wrapper]]) {
    if (id === "wrapper" && game.root === game.wrapper) continue;
    const dir = path.join(base, "save");
    const entries = await scope.list(dir);
    const slots = {};
    let size = 0;
    for (const file of entries) {
      if (!file.isFile() || path.extname(file.name) !== `.${ext}`) continue;
      const key = path.basename(file.name, `.${ext}`);
      if (!isSaveSlot(key, game.engine)) continue;
      const bytes = await scope.optional(path.join(dir, file.name), MAX_SLOT);
      if (!compressed(bytes, game.engine) || (game.engine === "MV" && !isMvSave(bytes.toString("latin1")))) continue;
      slots[key] = bytes.toString("base64");
      size += slots[key].length;
      if (size > MAX_SAVE) throw new AppError("save-size", 413);
    }
    if (Object.keys(slots).some(key => key.startsWith("file"))) sources.push({ id, slots });
  }
  return sources;
}

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return fallback;
  }
}

export async function writeJson(file, data) {
  return writeStateFile(file, JSON.stringify(data));
}

async function writeStateFile(file, data) {
  const dir = path.dirname(file);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = path.join(dir, `.${crypto.randomUUID()}.tmp`);
  const handle = await open(temp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, file);
    if (process.platform === "linux") {
      const directory = await open(dir);
      try { await directory.sync(); } finally { await directory.close(); }
    }
  } finally {
    await unlink(temp).catch(error => { if (error.code !== "ENOENT") throw error; });
  }
}

export function createStore(root) {
  const busy = new Map();
  function serialized(file, task) {
    const done = (busy.get(file) || Promise.resolve()).then(task);
    const tail = done.catch(() => {});
    busy.set(file, tail);
    void tail.then(() => { if (busy.get(file) === tail) busy.delete(file); });
    return done;
  }
  const user = uid => path.join(root, "users", String(uid));
  const library = uid => path.join(user(uid), "library.json");
  const librarySettings = uid => path.join(user(uid), "library-settings.json");
  const lastPlayedFile = uid => path.join(user(uid), "last-played.json");
  const saveRoot = uid => path.join(user(uid), "saves");
  const coverRoot = uid => path.join(user(uid), "covers");
  const saveIndex = uid => path.join(user(uid), "save-folders.json");
  const empty = () => ({ revision: 0, slots: {}, importSkipped: false });

  async function exists(file) {
    try { return await lstat(file); }
    catch (error) { if (error.code !== "ENOENT") throw error; return null; }
  }

  async function saveLocation(uid, game, folders, index) {
    if (!idPattern.test(game.id)) throw new AppError("game", 404);
    const dir = saveRoot(uid);
    let name = folders[game.id];
    if (!name) {
      const title = Array.from(game.title.normalize("NFC").replace(/[<>:"/\\|?*\p{C}]/gu, " ")
        .replace(/\s+/g, " ").replace(/^\.+|[. ]+$/g, "").trim()).slice(0, 48).join("") || "RPG Maker 游戏";
      const stem = `${title} [${game.engine === "MZ" ? "MZ" : "MV"}]`;
      const occupied = new Set(Object.values(folders).map(value => value.normalize("NFC").toLowerCase()));
      name = stem;
      for (let suffix = 2; occupied.has(name.toLowerCase()) || await exists(path.join(dir, name)); suffix++) {
        name = `${stem} (${suffix})`;
      }
      folders[game.id] = name;
      await writeJson(index, folders);
    }
    if (typeof name !== "string" || name.startsWith(".") || /[\\/]/.test(name)) throw new AppError("save-format");
    return path.join(dir, name, "state.json");
  }

  async function useSave(uid, game, task, create = true) {
    const index = saveIndex(uid);
    return serialized(index, async () => {
      const folders = await readJson(index, {});
      const file = !create && !folders[game.id] ? null : await saveLocation(uid, game, folders, index);
      return task(file);
    });
  }

  function backupFile(file, id) {
    if (typeof id !== "string" || !backupId(id)) {
      throw new AppError("backup", 404);
    }
    return path.join(path.dirname(file), "backups", `${id}.json`);
  }

  async function backupNames(file) {
    const dir = path.join(path.dirname(file), "backups");
    const files = await readdir(dir, { withFileTypes: true }).catch(error => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    return files.filter(file => file.isFile() && file.name.endsWith(".json")).map(file => file.name.slice(0, -5)).filter(backupId);
  }

  const backupPolicyFile = file => path.join(path.dirname(file), "backup-policy.json");
  const readBackupPolicy = file => readJson(backupPolicyFile(file), { autoBackup: false });
  const fontFile = file => path.join(path.dirname(file), "font.json");
  const fontFamilyFile = file => path.join(path.dirname(file), "font-family.json");
  const controlsFile = file => path.join(path.dirname(file), "controls.json");
  async function readControlProfiles(file) {
    const saved = await readJson(controlsFile(file), []);
    return Array.isArray(saved) ? { revision: 0, activeId: null, controls: saved, profiles: [] } : saved;
  }
  const activeControls = settings => settings.profiles.find(profile => profile.id === settings.activeId)?.controls ?? settings.controls;
  const mcenterKeymapFile = file => path.join(path.dirname(file), "mcenter-keybinds.json");
  const mcenterQuickSaveFile = file => path.join(path.dirname(file), "mcenter-quick-save.json");
  const touchLayoutFile = file => path.join(path.dirname(file), "touch-layout.json");
  async function readTouchProfiles(file) {
    const saved = await readJson(touchLayoutFile(file), null);
    if (Array.isArray(saved)) {
      const layout = normalizeTouchLayout(saved);
      if (layout) return { revision: 0, activeId: "legacy", profiles: [{ id: "legacy", name: "自定义布局", layout }] };
    }
    return saved && !Array.isArray(saved) ? saved : { revision: 0, activeId: null, profiles: [] };
  }
  const activeTouchLayout = data => data.profiles.find(profile => profile.id === data.activeId)?.layout || null;
  const coverFile = file => path.join(path.dirname(file), "cover.json");
  const titleImageDir = (uid, file) => path.join(coverRoot(uid), path.basename(path.dirname(file)));
  const lockPresetFile = file => path.join(path.dirname(file), "lock-preset.json");
  const playPresetFile = file => path.join(path.dirname(file), "play-preset.json");
  const autoSaveFile = file => path.join(path.dirname(file), "timed-autosave.json");
  const mtoolBackupDirectoryFile = file => path.join(path.dirname(file), "mtool-backup-directory.json");
  const translationRulesFile = file => path.join(path.dirname(file), "translation-rules.json");
  const translationProfileFile = file => path.join(path.dirname(file), "translation-profile.json");
  const translationTermsFile = file => path.join(path.dirname(file), "translation-terms.json");
  const mcenterFile = file => path.join(path.dirname(file), "mcenter.json");
  const mcenterSettingsFile = file => path.join(path.dirname(file), "mcenter-settings.json");
  async function useMCenter(uid, game, scope, task, create = true) {
    if (scope === "shared") {
      const engine = game.engine === "MZ" ? "mz" : "mv";
      const target = path.join(user(uid), `mcenter-${engine}.json`);
      return serialized(target, () => task(target));
    }
    return useSave(uid, game, file => task(file ? mcenterFile(file) : null), create);
  }
  async function readMCenterLibrary(target) {
    const saved = target ? await readJson(target, null) : null;
    if (!saved) return [];
    return Array.isArray(saved) ? saved : [saved];
  }

  async function createBackup(file, snapshot, label, context) {
    if ((await backupNames(file)).filter(id => manualBackupPattern.test(id)).length >= 25) {
      throw new AppError("backup-full", 409);
    }
    const id = crypto.randomUUID();
    await writeJson(backupFile(file, id), { id, label, at: new Date().toISOString(), snapshot, ...backupContext(context) });
    return id;
  }

  async function saveAutomaticBackup(file, snapshot) {
    // A retry of the same save should update its existing backup, not create duplicates.
    const id = `auto-${String(snapshot.revision).padStart(16, "0")}`;
    await writeJson(backupFile(file, id), { id, label: "自动备份", at: new Date().toISOString(), snapshot });
  }

  async function pruneAutomaticBackups(file, pattern = automaticBackupPattern) {
    const ids = (await backupNames(file)).filter(id => pattern.test(id)).sort().reverse();
    for (const id of ids.slice(automaticBackupLimit)) await unlink(backupFile(file, id));
  }

  function backupGameFromState(id, registered, folders) {
    if (typeof id !== "string" || !idPattern.test(id)) return null;
    const game = registered[id];
    if (game) return { game, registered: true };
    const folder = folders[id];
    const match = typeof folder === "string" && !folder.startsWith(".") && !/[\\/]/.test(folder) &&
      /^(.*?) \[(MV|MZ)\](?: \(\d+\))?$/.exec(folder);
    if (!match) return null;
    return { game: { id, title: match[1], engine: match[2] }, registered: false };
  }

  return {
    list: uid => readJson(library(uid), {}),
    async backupGame(uid, id) {
      const [registered, folders] = await Promise.all([readJson(library(uid), {}), readJson(saveIndex(uid), {})]);
      return backupGameFromState(id, registered, folders);
    },
    async backupLibrary(uid) {
      const [registered, folders] = await Promise.all([readJson(library(uid), {}), readJson(saveIndex(uid), {})]);
      const entries = [];
      for (const id of new Set([...Object.keys(registered), ...Object.keys(folders)])) {
        const target = backupGameFromState(id, registered, folders);
        if (!target) continue;
        const { game, registered: active } = target;
        const file = folders[id] ? await saveLocation(uid, game, folders, saveIndex(uid)) : null;
        const count = file ? (await backupNames(file)).length : 0;
        if (active || count) entries.push({ id, title: game.displayTitle || game.title, engine: game.engine, registered: active, count });
      }
      return entries.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
    },
    async register(uid, game) {
      const file = library(uid);
      return serialized(file, async () => {
        const entries = await readJson(file, {});
        const old = entries[game.id];
        const next = old && old.entry === game.entry && old.wrapper !== old.root && game.wrapper === game.root
          ? { ...game, wrapper: old.wrapper } : game;
        if (old?.resourceWhitelist === false) next.resourceWhitelist = false;
        if (old?.missingImageFallback === true) next.missingImageFallback = true;
        if (old?.missingAudioFallback === true) next.missingAudioFallback = true;
        if (old?.preferLibraryTranslation === true) next.preferLibraryTranslation = true;
        if (old?.displayTitle) next.displayTitle = old.displayTitle;
        if (old?.tags?.length) next.tags = old.tags;
        if (old?.comment) next.comment = old.comment;
        if (old) mergeLibraryHistory(next, old);
        entries[game.id] = next;
        if (JSON.stringify(old) !== JSON.stringify(next)) await writeJson(file, entries);
      });
    },
    async remove(uid, id) {
      if (!idPattern.test(id)) throw new AppError("game", 404);
      const file = library(uid);
      return serialized(file, async () => {
        const entries = await readJson(file, {});
        if (Object.hasOwn(entries, id)) {
          delete entries[id];
          await writeJson(file, entries);
        }
      });
    },
    async setResourceSettings(uid, id, { resourceWhitelist, missingImageFallback, missingAudioFallback, preferLibraryTranslation }) {
      if (!idPattern.test(id) || typeof resourceWhitelist !== "boolean" ||
          [missingImageFallback, missingAudioFallback, preferLibraryTranslation].some(value => value !== undefined && typeof value !== "boolean")) {
        throw new AppError("request");
      }
      const file = library(uid);
      return serialized(file, async () => {
        const entries = await readJson(file, {});
        if (!entries[id]) throw new AppError("game", 404);
        if (resourceWhitelist) delete entries[id].resourceWhitelist;
        else entries[id].resourceWhitelist = false;
        if (missingImageFallback === true) entries[id].missingImageFallback = true;
        else if (missingImageFallback === false) delete entries[id].missingImageFallback;
        if (missingAudioFallback === true) entries[id].missingAudioFallback = true;
        else if (missingAudioFallback === false) delete entries[id].missingAudioFallback;
        if (preferLibraryTranslation === true) entries[id].preferLibraryTranslation = true;
        else if (preferLibraryTranslation === false) delete entries[id].preferLibraryTranslation;
        await writeJson(file, entries);
        return { resourceWhitelist, missingImageFallback: entries[id].missingImageFallback === true,
          missingAudioFallback: entries[id].missingAudioFallback === true,
          ...(preferLibraryTranslation !== undefined ? { preferLibraryTranslation } : {}) };
      });
    },
    async setLibraryMetadata(uid, id, data) {
      if (!idPattern.test(id)) throw new AppError("library-metadata");
      const { displayTitle, tags, comment, ...history } = libraryMetadata(data);
      const file = library(uid);
      return serialized(file, async () => {
        const entries = await readJson(file, {});
        const game = entries[id];
        if (!game) throw new AppError("game", 404);
        if (displayTitle) game.displayTitle = displayTitle;
        else delete game.displayTitle;
        if (tags.length) game.tags = tags;
        else delete game.tags;
        if (comment) game.comment = comment;
        else if (comment !== undefined) delete game.comment;
        mergeLibraryHistory(game, history);
        await writeJson(file, entries);
        return game;
      });
    },
    async importLibraryMetadata(uid, selections) {
      const prepared = selections.map(selection => ({ id: selection.id, game: selection.game, ...libraryMetadata(selection) }));
      const file = library(uid);
      return serialized(file, async () => {
        const entries = await readJson(file, {});
        let added = 0;
        for (const item of prepared) {
          if (!entries[item.id]) {
            if (!item.game) throw new AppError("game", 404);
            entries[item.id] = item.game;
            added++;
          }
          const target = entries[item.id];
          if (item.displayTitle) target.displayTitle = item.displayTitle;
          if (item.tags.length) target.tags = [...new Map([...(target.tags || []), ...item.tags]
            .map(tag => [tag.toLowerCase(), tag])).values()].slice(0, 12);
          if (item.comment && !target.comment) target.comment = item.comment;
          mergeLibraryHistory(target, item);
        }
        await writeJson(file, entries);
        return { added, updated: prepared.length - added };
      });
    },
    read: (uid, game) => useSave(uid, game, file => readJson(file, empty())),
    mtoolBackupDirectory: (uid, game) => useSave(uid, game, file =>
      file ? readJson(mtoolBackupDirectoryFile(file), null) : null, false),
    saveMToolBackupDirectory: (uid, game, directory) => useSave(uid, game, async file => {
      if (!file) return;
      const target = mtoolBackupDirectoryFile(file);
      if (directory === null) {
        await unlink(target).catch(error => { if (error.code !== "ENOENT") throw error; });
      } else {
        await writeJson(target, directory);
      }
    }, directory !== null),
    linkedBackup: (uid, game) => useSave(uid, game, async file => file ? (await readBackupPolicy(file)).linked === true : false, false),
    timedAutoSave: (uid, game) => useSave(uid, game, async file =>
      file ? autoSavePolicy(await readJson(autoSaveFile(file), null)) : null, false),
    saveTimedAutoSave: (uid, game, input) => useSave(uid, game, async file => {
      const policy = autoSavePolicy(input);
      if (!policy) throw new AppError("autosave-policy");
      await writeJson(autoSaveFile(file), policy);
      return policy;
    }),
    controls: (uid, game) => useSave(uid, game, async file => activeControls(await readControlProfiles(file))),
    controlProfiles: (uid, game) => useSave(uid, game, readControlProfiles),
    async lastPlayed(uid, entries) {
      const id = await readJson(lastPlayedFile(uid), null);
      if (typeof id === "string" && idPattern.test(id) && Object.hasOwn(entries, id)) return id;
      const latest = Object.values(entries).filter(game => game.lastPlayedAt).sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)[0];
      return latest?.id ?? null;
    },
    markPlayed(uid, id) {
      const file = library(uid);
      return serialized(file, async () => {
        const entries = await readJson(file, {});
        if (!idPattern.test(id) || !Object.hasOwn(entries, id)) throw new AppError("game", 404);
        const game = entries[id];
        const now = Date.now();
        mergeLibraryHistory(game, { firstPlayedAt: now, lastPlayedAt: now });
        await writeJson(file, entries);
        const target = lastPlayedFile(uid);
        if (await readJson(target, null) !== id) await writeJson(target, id);
        return { lastPlayed: id, firstPlayedAt: game.firstPlayedAt, lastPlayedAt: game.lastPlayedAt };
      });
    },
    touchProfiles: (uid, game) => useSave(uid, game, readTouchProfiles),
    touchLayout: (uid, game) => useSave(uid, game, async file => activeTouchLayout(await readTouchProfiles(file))),
    setTouchLayout(uid, game, input) {
      const layout = input === null ? null : normalizeTouchLayout(input);
      if (!layout && input !== null) throw new AppError("touch-layout");
      return useSave(uid, game, async file => {
        const current = await readTouchProfiles(file);
        if (layout) {
          const profile = current.profiles.find(item => item.id === current.activeId);
          if (profile) profile.layout = layout;
          else {
            if (current.profiles.length >= maxTouchProfiles) throw new AppError("touch-profiles-full");
            current.activeId = crypto.randomUUID();
            current.profiles.push({ id: current.activeId, name: "自定义布局", layout });
          }
        } else current.activeId = null;
        current.revision++;
        await writeJson(touchLayoutFile(file), current);
        return layout;
      });
    },
    updateTouchProfiles(uid, game, request) {
      return useSave(uid, game, async file => {
        const current = await readTouchProfiles(file);
        const { action, revision, id } = request;
        if (revision !== current.revision) throw new AppError("touch-profiles-conflict", 409);
        const index = current.profiles.findIndex(profile => profile.id === id);
        if (id !== null && index < 0) throw new AppError("touch-layout");
        if (action === "save") {
          const name = typeof request.name === "string" ? request.name.trim().normalize("NFC") : "";
          const layout = normalizeTouchLayout(request.layout);
          if (!name || name.length > 40 || /\p{C}/u.test(name) || !layout) throw new AppError("touch-layout");
          if (current.profiles.some(profile => profile.id !== id && profile.name.toLowerCase() === name.toLowerCase())) {
            throw new AppError("touch-profile-name");
          }
          if (id === null && current.profiles.length >= maxTouchProfiles) throw new AppError("touch-profiles-full");
          const saved = { id: id ?? crypto.randomUUID(), name, layout };
          if (index < 0) current.profiles.push(saved);
          else current.profiles[index] = saved;
          current.activeId = saved.id;
        } else if (action === "activate") {
          current.activeId = id;
        } else if (action === "remove" && index >= 0) {
          current.profiles.splice(index, 1);
          if (current.activeId === id) current.activeId = null;
        } else throw new AppError("touch-layout");
        current.revision++;
        await writeJson(touchLayoutFile(file), current);
        return current;
      });
    },
    translationRules: (uid, game) => useSave(uid, game, file => readJson(translationRulesFile(file), [])),
    mcenter: (uid, game, scope = "game") => useMCenter(uid, game, scope, readMCenterLibrary, false),
    mcenterGameEnabled: (uid, game) => useSave(uid, game, async file => {
      return !file || (await readJson(mcenterSettingsFile(file), {})).gameBundle !== false;
    }, false),
    setMCenterGameEnabled(uid, game, enabled) {
      if (typeof enabled !== "boolean") throw new AppError("mcenter-selection");
      return useSave(uid, game, async file => {
        await writeJson(mcenterSettingsFile(file), { gameBundle: enabled });
      });
    },
    installMCenter(uid, game, bundle, selected, scripts = [], replacing, sourceVersion, scope = "game") {
      selectMCenter(bundle, selected);
      selectMCenterScripts(bundle, scripts);
      return useMCenter(uid, game, scope, async target => {
        const current = await readMCenterLibrary(target);
        if (sourceVersion !== undefined && !current.some(entry => entry.bundle.id === sourceVersion &&
          ((bundle.sourceKind === "game" && entry.bundle.sourceKind === "game") ||
            (mcenterCatalogId(entry.bundle) && mcenterCatalogId(entry.bundle) === mcenterCatalogId(bundle))))) {
          throw new AppError("mcenter-changed", 409);
        }
        if (replacing && !current.some(entry => entry.bundle.id === replacing && entry.bundle.local &&
            entry.bundle.root === bundle.root)) throw new AppError("mcenter-changed", 409);
        if (replacing) {
          const previous = current.find(entry => entry.bundle.id === replacing);
          const enabled = new Set(bundle.objects.filter(object => object.scriptStatus === "game").map(object => object.id));
          scripts = (previous.scripts || []).filter(id => enabled.has(id));
          selected = previous.selected.filter(id => bundle.objects.some(object => object.id === id));
        }
        const records = current.filter(entry => entry.bundle.id !== bundle.id &&
          !(bundle.sourceKind === "game" && entry.bundle.sourceKind === "game") &&
          !(bundle.root && bundle.root === entry.bundle.root));
        records.push({ bundle, selected, scripts });
        if (records.length > maxMCenterBundles) throw new AppError("mcenter-library-size", 413);
        resolveMCenterLibrary(records);
        await writeJson(target, records);
        return records;
      });
    },
    updateMCenter(uid, game, expected, selected, scripts, scope = "game") {
      return useMCenter(uid, game, scope, async target => {
        const records = await readMCenterLibrary(target);
        const index = records.findIndex(entry => entry.bundle.id === expected);
        if (index < 0) throw new AppError("mcenter-changed", 409);
        if (selected === null) {
          records.splice(index, 1);
        } else {
          const current = records[index];
          selectMCenter(current.bundle, selected);
          if (scripts !== undefined) {
            selectMCenterScripts(current.bundle, scripts);
            current.scripts = scripts;
          }
          current.selected = selected;
        }
        resolveMCenterLibrary(records);
        if (records.length) await writeJson(target, records);
        else await unlink(target);
        return records;
      });
    },
    setTranslationRules(uid, game, rules) {
      const normalized = validateTranslationRules(rules);
      if (!normalized) throw new AppError("translation-rules");
      return useSave(uid, game, async file => {
        await writeJson(translationRulesFile(file), normalized);
        return normalized;
      });
    },
    translationTerms: (uid, game, sourceId) => useSave(uid, game, async file =>
      (await readJson(translationTermsFile(file), {}))[sourceId || "default"] || []),
    setTranslationTerms: (uid, game, input, sourceId, sourceRevision, expected) => useSave(uid, game, async file => {
      let terms = normalizeTerms(input);
      const settings = await readJson(path.join(path.dirname(file), "translations.json"), {});
      requireTranslationSource(settings.source, sourceId, sourceRevision);
      const target = translationTermsFile(file);
      const saved = await readJson(target, {});
      const key = sourceId || "default";
      if (expected !== undefined) {
        const byName = values => new Map(values.map(entry => [entry.original, entry]));
        const original = byName(normalizeTerms(expected));
        const submitted = byName(terms);
        const current = byName(saved[key] || []);
        const same = (a, b) => a?.previous === b?.previous && a?.replacement === b?.replacement &&
          JSON.stringify(a?.aliases ?? []) === JSON.stringify(b?.aliases ?? []);
        for (const name of new Set([...original.keys(), ...submitted.keys()])) {
          const before = original.get(name);
          const after = submitted.get(name);
          if (same(before, after)) continue;
          const latest = current.get(name);
          if (!same(before, latest) && !same(after, latest)) throw new AppError("translation-content-changed", 409);
          if (after) current.set(name, after);
          else current.delete(name);
        }
        terms = normalizeTerms([...current.values()]);
      }
      if (!terms.length) delete saved[key];
      else {
        if (!Object.hasOwn(saved, key) && Object.keys(saved).length >= 32) throw new AppError("translation-terms", 413);
        saved[key] = terms;
      }
      await writeJson(target, saved);
      return terms;
    }),
    translationCache: (uid, game, request) => useSave(uid, game, async file => {
      const dir = path.dirname(file);
      if (request.action !== "lookup") await mkdir(dir, { recursive: true, mode: 0o700 });
      return useTranslationCache(path.join(dir, "translation-cache.sqlite"), request);
    }),
    translationProfile: (uid, game) => useSave(uid, game, file => readJson(translationProfileFile(file), null)),
    setTranslationProfile: (uid, game, data) => useSave(uid, game, async file => {
      if (data === null) {
        await unlink(translationProfileFile(file)).catch(error => { if (error.code !== "ENOENT") throw error; });
        return null;
      }
      const profile = translationProfile(data);
      await writeJson(translationProfileFile(file), profile);
      return profile;
    }),
    cover: (uid, game) => useSave(uid, game, file => file ? readJson(coverFile(file), null) : null, false),
    storeTitleImage: (uid, game, layer, image) => useSave(uid, game, async file => {
      if (!file) return null;
      const target = path.join(titleImageDir(uid, file), `title${layer}.png`);
      if (!image) {
        await unlink(target).catch(error => { if (error.code !== "ENOENT") throw error; });
        return null;
      }
      const current = await readFile(target).catch(error => {
        if (error.code !== "ENOENT") throw error;
        return null;
      });
      if (current?.equals(image)) return current;
      await writeStateFile(target, image);
      return image;
    }, Boolean(image)),
    setCover: (uid, game, options) => useSave(uid, game, async file => {
      if (options.action === "reset") {
        await unlink(coverFile(file)).catch(error => { if (error.code !== "ENOENT") throw error; });
        return false;
      }
      const { action, data } = options;
      if (action !== "upload" || typeof data !== "string") throw new AppError("cover-format");
      if (data.length > Math.ceil(coverLimit / 3) * 4) throw new AppError("cover-size", 413);
      const bytes = Buffer.from(data, "base64");
      if (bytes.toString("base64") !== data || !coverType(bytes)) throw new AppError("cover-format");
      if (options.keepExisting && await exists(coverFile(file))) return false;
      await writeJson(coverFile(file), { data });
      return true;
    }),
    lockPreset: (uid, game) => useSave(uid, game, file => readJson(lockPresetFile(file), [])),
    playPreset: (uid, game) => useSave(uid, game, file => readJson(playPresetFile(file), null)),
    setPlayPreset(uid, game, data) {
      if (data === null) {
        return useSave(uid, game, async file => {
          await unlink(playPresetFile(file)).catch(error => { if (error.code !== "ENOENT") throw error; });
          return null;
        });
      }
      const preset = validatePlayPreset(data);
      if (!preset) throw new AppError("play-preset");
      return useSave(uid, game, async file => {
        await writeJson(playPresetFile(file), preset);
        return preset;
      });
    },
    setLockPreset(uid, game, entries) {
      const locks = validateLockPreset(entries);
      return useSave(uid, game, async file => {
        await writeJson(lockPresetFile(file), locks);
        return locks;
      });
    },
    setControls: (uid, game, entries) => {
      const bindings = validateControls(entries);
      return useSave(uid, game, async file => {
        const settings = await readControlProfiles(file);
        const profile = settings.profiles.find(item => item.id === settings.activeId);
        if (profile) profile.controls = bindings;
        else settings.controls = bindings;
        settings.revision++;
        await writeJson(controlsFile(file), settings);
        return bindings;
      });
    },
    updateControlProfiles: (uid, game, request) => useSave(uid, game, async file => {
      const { action, id, revision } = request;
      const settings = await readControlProfiles(file);
      if (revision !== settings.revision) throw new AppError("control-profiles-conflict", 409);
      const profile = settings.profiles.find(item => item.id === id);
      if (action === "save") {
        const name = typeof request.name === "string" ? request.name.trim().normalize("NFC") : "";
        if (!name || name.length > 40 || /[\p{C}]/u.test(name)) throw new AppError("control-profile-name");
        if (settings.profiles.some(item => item.id !== id && item.name.toLowerCase() === name.toLowerCase())) {
          throw new AppError("control-profile-name");
        }
        const controls = validateControls(request.controls);
        if (id !== null && !profile) throw new AppError("control-format");
        if (profile) Object.assign(profile, { name, controls });
        else {
          if (settings.profiles.length >= 20) throw new AppError("control-profiles-full");
          settings.profiles.push({ id: crypto.randomUUID(), name, controls });
        }
        settings.activeId = profile?.id ?? settings.profiles.at(-1).id;
      } else if (action === "activate" && (profile || id === null)) {
        settings.activeId = id;
      } else if (action === "delete" && profile) {
        settings.profiles = settings.profiles.filter(item => item.id !== id);
        if (settings.activeId === id) settings.activeId = null;
      } else throw new AppError("control-format");
      settings.revision++;
      await writeJson(controlsFile(file), settings);
      return settings;
    }),
    mcenterKeymap: (uid, game) => useSave(uid, game, file => file ? readJson(mcenterKeymapFile(file), null) : null, false),
    setMCenterKeymap: (uid, game, data) => useSave(uid, game, async file => {
      await writeJson(mcenterKeymapFile(file), data);
    }),
    mcenterQuickSave: (uid, game) => useSave(uid, game, file => file ? readJson(mcenterQuickSaveFile(file), {}) : {}, false),
    setMCenterQuickSave: (uid, game, changes) => useSave(uid, game, async file => {
      const data = await readJson(mcenterQuickSaveFile(file), {});
      await writeJson(mcenterQuickSaveFile(file), { ...data, ...changes });
    }),
    font: (uid, game) => useSave(uid, game, file => readJson(fontFile(file), null)),
    fontFamily: (uid, game) => useSave(uid, game, async file =>
      file ? fontFamilyName(await readJson(fontFamilyFile(file), null)) : null, false),
    saveFontFamily: (uid, game, value) => useSave(uid, game, async file => {
      if (value === null) {
        await unlink(fontFamilyFile(file)).catch(error => { if (error.code !== "ENOENT") throw error; });
        return null;
      }
      const family = fontFamilyName(value);
      if (!family) throw new AppError("font-family");
      await writeJson(fontFamilyFile(file), family);
      return family;
    }),
    setFont: (uid, game, options) => {
      const font = options.action === "upload" ? validateFont(options.name, options.data) : null;
      if (!font && options.action !== "reset") throw new AppError("request");
      return useSave(uid, game, async file => {
        if (font) await writeJson(fontFile(file), font);
        else await unlink(fontFile(file)).catch(error => { if (error.code !== "ENOENT") throw error; });
        return font?.name || null;
      });
    },
    info: (uid, game) => useSave(uid, game, async file => {
      const saved = await readJson(file, empty());
      const coverDir = titleImageDir(uid, file);
      const coverFiles = [];
      for (const name of ["title1.png", "title2.png"]) {
        const target = path.join(coverDir, name);
        if ((await exists(target))?.isFile()) coverFiles.push(target);
      }
      return {
        savePath: path.dirname(file),
        coverFiles,
        slots: Object.keys(saved.slots).filter(key => /^file\d+$/.test(key)).map(key => Number(key.slice(4))).sort((a, b) => a - b)
      };
    }),
    async librarySettings(uid) {
      const saved = await readJson(librarySettings(uid), {});
      return { viewMode: ["auto", "cover", "list"].includes(saved.viewMode) ? saved.viewMode : "auto" };
    },
    setLibraryView(uid, viewMode) {
      if (!["auto", "cover", "list"].includes(viewMode)) throw new AppError("library-view");
      const file = librarySettings(uid);
      return serialized(file, async () => {
        const current = await readJson(file, {});
        if (current.viewMode !== viewMode) await writeJson(file, { ...current, viewMode });
        return { viewMode };
      });
    },
    listBackups: (uid, game) => useSave(uid, game, async file => {
      if (!file) return { backups: [], revision: 0, autoBackup: false };
      const snapshot = await readJson(file, empty());
      const { autoBackup, linked } = await readBackupPolicy(file);
      const backups = [];
      for (const id of await backupNames(file)) {
        const automatic = isAutomaticBackup(id);
        const record = await readJson(backupFile(file, id), {});
        const { id: backupId, label, at, snapshot } = record;
        if (backupId === id) {
          const members = Object.keys(snapshot?.slots || {}).filter(key =>
            key === "config" || (key !== "global" && isSaveSlot(key, game.engine)));
          backups.push({ id, label, at, automatic, members, ...backupContext(record) });
        }
      }
      backups.sort((first, second) => second.at.localeCompare(first.at) || second.id.localeCompare(first.id));
      const progressSlots = Object.keys(snapshot.slots).filter(isProgressSlot)
        .sort((first, second) => Number(first.slice(4)) - Number(second.slice(4)));
      return { backups, revision: snapshot.revision, autoBackup,
        ...(linked ? { linked: true } : {}), ...(progressSlots.length ? { progressSlots } : {}) };
    }, false),
    setBackupPolicy: (uid, game, autoBackup) => useSave(uid, game, async file => {
      if (typeof autoBackup !== "boolean") throw new AppError("request");
      await writeJson(backupPolicyFile(file), { ...await readBackupPolicy(file), autoBackup });
      return { autoBackup };
    }),
    setLinkedBackup: (uid, game, linked) => useSave(uid, game, async file => {
      if (typeof linked !== "boolean") throw new AppError("request");
      await writeJson(backupPolicyFile(file), { ...await readBackupPolicy(file), linked });
      return { linked };
    }),
    inspectSaveIndex: (uid, game, scope, after) => useSave(uid, game, async file => {
      const snapshot = file ? await readJson(file, empty()) : empty();
      return (await planSaveIndex(snapshot, game, scope, after)).report;
    }, false),
    repairSaveIndex: (uid, game, scope, revision, after) => useSave(uid, game, async file => {
      const snapshot = file ? await readJson(file, empty()) : empty();
      if (revision !== snapshot.revision) throw new AppError("save-conflict", 409);
      const { index, report } = await planSaveIndex(snapshot, game, scope, after);
      if (!report.add.length && !report.update.length && !report.remove.length) return report;
      const slots = { ...snapshot.slots, global: encodeSaveIndex(index, game.engine) };
      if (Object.values(slots).reduce((bytes, value) => bytes + value.length, 0) > MAX_SAVE) throw new AppError("save-size", 413);
      const backup = await createBackup(file, snapshot, "修复存档索引前备份");
      await writeJson(file, { ...snapshot, slots, revision: revision + 1 });
      return { ...report, revision: revision + 1, backup };
    }, false),
    createBackup: (uid, game, label) => useSave(uid, game, async file => {
      if (typeof label !== "string" || label.length > 80) throw new AppError("request");
      const snapshot = await readJson(file, empty());
      if (!Object.keys(snapshot.slots).length) throw new AppError("backup-empty", 409);
      return createBackup(file, snapshot, label.trim() || "手动备份");
    }),
    downloadBackup: (uid, game, id) => useSave(uid, game, async file => {
      if (!file) throw new AppError("backup", 404);
      const record = await readJson(backupFile(file, id), null);
      if (!record) throw new AppError("backup", 404);
      return { format: "rpgmaker-game-library-backup", game: game.id, engine: game.engine, ...record };
    }, false),
    importBackup: (uid, game, data) => useSave(uid, game, async file => {
      if (data.format !== "rpgmaker-game-library-backup" || data.engine !== game.engine || data.game !== game.id ||
        typeof data.label !== "string" || data.label.length > 80 || typeof data.snapshot?.importSkipped !== "boolean" ||
        !data.snapshot?.slots || typeof data.snapshot.slots !== "object" || Array.isArray(data.snapshot.slots)) {
        throw new AppError("save-format");
      }
      const slots = {};
      let size = 0;
      for (const [key, dataValue] of Object.entries(data.snapshot.slots)) {
        slots[key] = validateSlot(key, dataValue, game.engine);
        size += dataValue.length;
        if (size > MAX_SAVE) throw new AppError("save-size", 413);
      }
      if (!size) throw new AppError("backup-empty", 409);
      return createBackup(file, { slots, importSkipped: data.snapshot.importSkipped }, data.label || "导入的备份", data);
    }),
    importNativeBackup: (uid, game, files, label = "导入的原生存档", timed = false, context) => useSave(uid, game, async file => {
      if (!Array.isArray(files) || !files.length || files.length > maxProgressSlot + 3) throw new AppError("save-format");
      const extension = `.${nativeSaveExtension(game.engine)}`;
      const slots = {};
      let size = 0;
      for (const item of files) {
        if (typeof item?.name !== "string" || !item.name.endsWith(extension)) throw new AppError("save-format");
        const slot = item.name.slice(0, -extension.length);
        if (Object.hasOwn(slots, slot)) throw new AppError("save-format");
        slots[slot] = validateSlot(slot, item.data, game.engine);
        if (game.engine === "MV" && !isMvSave(Buffer.from(item.data, "base64").toString("latin1"))) {
          throw new AppError("save-format");
        }
        size += item.data.length;
        if (size > MAX_SAVE) throw new AppError("save-size", 413);
      }
      const progress = Object.keys(slots).filter(isProgressSlot);
      if (progress.length && !slots.global) throw new AppError("native-save-index");
      if (!progress.length && !slots.config) throw new AppError("backup-empty", 409);
      const selections = slots.config ? [...progress, "config"] : progress;
      const restored = restoreSelectedSlots({}, slots, selections, game.engine);
      const snapshot = { slots: restored, importSkipped: true };
      if (!timed) return createBackup(file, snapshot, label, context);
      const fingerprint = timedBackupFingerprint(restored, game.engine);
      const previous = (await backupNames(file)).filter(candidate => timedBackupPattern.test(candidate)).sort().reverse();
      if (fingerprint && previous.length) {
        const latest = await readJson(backupFile(file, previous[0]), null).catch(error => {
          if (error instanceof SyntaxError) return null;
          throw error;
        });
        const lastFingerprint = latest?.fingerprint ??
          (latest?.snapshot?.slots ? timedBackupFingerprint(latest.snapshot.slots, game.engine) : null);
        if (lastFingerprint === fingerprint) return { id: latest.id, skipped: true };
      }
      const latestTime = previous.length ? Number(previous[0].slice(6, 22)) : 0;
      const now = new Date(Math.max(Date.now(), latestTime + 1));
      const id = `timed-${String(now.getTime()).padStart(16, "0")}-${crypto.randomUUID().replaceAll("-", "")}`;
      await writeJson(backupFile(file, id), {
        id, label, at: now.toISOString(), snapshot, ...backupContext(context), ...(fingerprint ? { fingerprint } : {})
      });
      for (const expired of previous.slice(automaticBackupLimit - 1)) await unlink(backupFile(file, expired));
      return { id, skipped: false };
    }),
    removeBackup: (uid, game, id) => useSave(uid, game, async file => {
      if (!file) throw new AppError("backup", 404);
      await unlink(backupFile(file, id)).catch(error => {
        if (error.code === "ENOENT") throw new AppError("backup", 404);
        throw error;
      });
    }, false),
    restoreBackup: (uid, game, id, revision, selected) => useSave(uid, game, async file => {
      const previous = await readJson(backupFile(file, id), null);
      if (!previous) throw new AppError("backup", 404);
      const current = await readJson(file, empty());
      if (revision !== current.revision) throw new AppError("save-conflict", 409);
      const restored = selected === undefined ? previous.snapshot : {
        ...current,
        slots: restoreSelectedSlots(current.slots, previous.snapshot.slots, selected, game.engine)
      };
      if (Object.keys(current.slots).length) await createBackup(file, current, "恢复前备份");
      await writeJson(file, { ...restored, revision: revision + 1 });
    }),
    translations: (uid, game) => useSave(uid, game, file =>
      readJson(path.join(path.dirname(file), "translations.json"), { enabled: false, entries: [] })),
    selectTranslationSource: (uid, game, source, replacement) => useSave(uid, game, async file => {
      const dictionary = path.join(path.dirname(file), "translations.json");
      const current = await readJson(dictionary, { enabled: false, entries: [] });
      const sourceId = translationSourceKey(current.source);
      if (replacement && (current.source?.kind !== "upload" || sourceId !== replacement.sourceId ||
          (current.source.revision ?? null) !== replacement.revision)) throw new AppError("translation-source-changed", 409);
      const sourceEdits = { ...current.sourceEdits };
      if (current.source && !current.sourceEdits && current.entries.length) {
        sourceEdits[sourceId] = current.entries;
      }
      if (source?.kind === "upload") {
        const contentKey = uploadedTranslationKey(source);
        const aliases = new Map(Object.entries(current.uploadAliases || {}));
        const key = replacement ? sourceId : aliases.get(contentKey) || contentKey;
        if (replacement && contentKey !== key && !aliases.has(contentKey)) {
          const terms = await readJson(translationTermsFile(file), {});
          if (!Object.hasOwn(sourceEdits, contentKey) && !Object.hasOwn(terms, contentKey)) {
            if (aliases.size >= 256) aliases.delete(aliases.keys().next().value);
            aliases.set(contentKey, key);
          }
        }
        if (aliases.size) current.uploadAliases = Object.fromEntries(aliases);
        source = { ...source, key, revision: crypto.randomUUID() };
      }
      await writeJson(dictionary, { ...current, enabled: source && !replacement ? true : current.enabled, source, sourceEdits });
    }),
    setTranslations: (uid, game, data, readBase) => useSave(uid, game, async file => {
      if (typeof data.enabled !== "boolean") throw new AppError("translation-format");
      const dictionary = path.join(path.dirname(file), "translations.json");
      const current = await readJson(dictionary, { enabled: false, entries: [] });
      if (Object.hasOwn(data, "sourceId") || data.sourceRevision !== undefined) {
        requireTranslationSource(current.source, data.sourceId, data.sourceRevision);
      }
      const incoming = translationEntries(data.entries);
      if (data.expected !== undefined) {
        if (!data.merge || data.missingOnly || !readBase || !Object.hasOwn(data, "sourceId")) {
          throw new AppError("translation-format");
        }
        const expected = new Map(translationEntries(data.expected));
        const active = new Map([...(current.source ? await readBase(current.source) : []), ...selectedTranslationEdits(current)]);
        if (incoming.length !== expected.size || incoming.some(([key]) => !expected.has(key))) {
          throw new AppError("translation-format");
        }
        if (incoming.some(([key]) => expected.get(key) !== active.get(key))) throw new AppError("translation-content-changed", 409);
      }
      const entries = new Map(data.merge ? selectedTranslationEdits(current) : undefined);
      const applied = [];
      for (const pair of incoming) {
        if (data.missingOnly && entries.get(pair[0])) continue;
        entries.set(pair[0], pair[1]);
        applied.push(pair);
      }
      if (entries.size > 100000) throw new AppError("translation-format", 413);
      if ([...entries].reduce((bytes, pair) => bytes + Buffer.byteLength(pair[0]) + Buffer.byteLength(pair[1]), 0) >
        translationTextLimit) throw new AppError("translation-format", 413);
      const edits = [...entries];
      const result = { ...current, enabled: data.enabled };
      if (current.source) result.sourceEdits = { ...current.sourceEdits, [translationSourceKey(current.source)]: edits };
      else result.entries = edits;
      await writeJson(dictionary, result);
      return data.merge ? { enabled: result.enabled, applied, total: entries.size } :
        { enabled: result.enabled, entries: edits };
    }),
    clearTranslationEdits: (uid, game, { sourceId, sourceRevision, restore }) => useSave(uid, game, async file => {
      if (typeof restore !== "boolean") throw new AppError("translation-format");
      const dictionary = path.join(path.dirname(file), "translations.json");
      const current = await readJson(dictionary, { enabled: false, entries: [] });
      requireTranslationSource(current.source, sourceId, sourceRevision);
      const previous = selectedTranslationEdits(current);
      if (!restore && !previous.length) return { changed: 0 };
      let next = [];
      let changed = previous.length;
      if (restore) {
        const snapshot = current.clearedEdits;
        if (!snapshot || snapshot.sourceId !== sourceId) throw new AppError("translation-source-changed", 409);
        const existing = new Map(previous);
        const missing = snapshot.entries.filter(([key]) => !existing.has(key));
        next = translationEntries([...previous, ...missing]);
        changed = missing.length;
        delete current.clearedEdits;
      } else {
        current.clearedEdits = { sourceId, entries: previous };
      }
      if (current.source) current.sourceEdits = { ...current.sourceEdits, [sourceId]: next };
      else current.entries = next;
      await writeJson(dictionary, current);
      return { changed };
    }),
    replaceTranslationText: (uid, game, data, readBase) => useSave(uid, game, async file => {
      const { find, replacement, query, sourceId, apply } = data;
      if (typeof find !== "string" || !find || find.length > 150 || typeof replacement !== "string" ||
          replacement.length > 150 || typeof query !== "string" || query.length > 150 || typeof apply !== "boolean") {
        throw new AppError("translation-format");
      }
      const dictionary = path.join(path.dirname(file), "translations.json");
      const current = await readJson(dictionary, { enabled: false, entries: [] });
      requireTranslationSource(current.source, sourceId, data.sourceRevision);
      const base = current.source ? await readBase(current.source) : [];
      const saved = new Map(selectedTranslationEdits(current));
      const entries = new Map([...base, ...saved]);
      const changes = replaceTranslationText(entries, query, find, replacement);
      const token = createHash("sha256").update(JSON.stringify(changes)).digest("hex");
      if (!apply) return { count: changes.length, token, preview: changes.slice(0, 6).map(([original, next]) => [original, next]) };
      if (data.token !== token) throw new AppError("translation-content-changed", 409);
      if (!changes.length) return { count: 0 };
      for (const [original, translation] of changes) saved.set(original, translation);
      const edits = translationEntries([...saved]);
      if (current.source) current.sourceEdits = { ...current.sourceEdits, [sourceId]: edits };
      else current.entries = edits;
      await writeJson(dictionary, current);
      return { count: changes.length };
    }),
    async commit(uid, game, revision, changes, { fromImport = false, skip = false } = {}) {
      if (!Number.isSafeInteger(revision) || revision < 0 || !changes || typeof changes !== "object" || Array.isArray(changes)) {
        throw new AppError("save-format");
      }
      return useSave(uid, game, async file => {
        const current = await readJson(file, empty());
        if (revision !== current.revision || (fromImport && Object.keys(current.slots).some(key => key.startsWith("file")))) {
          throw new AppError("save-conflict", 409);
        }
        const slots = { ...current.slots };
        for (const [key, value] of Object.entries(changes)) {
          if (!isSaveSlot(key, game.engine)) throw new AppError("save-format");
          if (value === null) delete slots[key];
          else slots[key] = validateSlot(key, value, game.engine);
        }
        const bytes = Object.values(slots).reduce((sum, slot) => sum + slot.length, 0);
        if (bytes > MAX_SAVE) throw new AppError("save-size", 413);
        const next = { revision: revision + 1, slots, importSkipped: current.importSkipped || skip };
        let automatic = false;
        let backupError = false;
        if (Object.keys(current.slots).some(isProgressSlot) &&
          Object.keys(changes).some(key => isProgressSlot(key) && current.slots[key] !== slots[key])) {
          try {
            if ((await readBackupPolicy(file)).autoBackup) {
              await saveAutomaticBackup(file, current);
              automatic = true;
            }
          } catch {
            backupError = true;
          }
        }
        await writeJson(file, next);
        if (automatic) {
          try { await pruneAutomaticBackups(file); }
          catch { backupError = true; }
        }
        const saved = Object.keys(changes).filter(key => isProgressSlot(key) && slots[key] && current.slots[key] !== slots[key]);
        if (!fromImport && saved.length) {
          try {
            if ((await readBackupPolicy(file)).linked) {
              const selected = slots.config ? [...saved, "config"] : saved;
              const snapshot = { ...next, slots: restoreSelectedSlots({}, slots, selected, game.engine) };
              const id = `linked-${String(next.revision).padStart(16, "0")}`;
              await writeJson(backupFile(file, id), { id, label: "联动保存", at: new Date().toISOString(), snapshot });
              await pruneAutomaticBackups(file, linkedBackupPattern);
            }
          } catch {
            backupError = true;
          }
        }
        return backupError ? { ...next, backupError } : next;
      });
    }
  };
}
