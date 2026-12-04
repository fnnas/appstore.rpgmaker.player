import path from "node:path";
import { deflateRawSync, deflateSync, inflateRawSync, inflateSync } from "node:zlib";
import LZString from "lz-string";
import { AppError } from "./files.js";
import { readMvSaveText } from "./mv-save.js";
import { isProgressSlot, isSaveSlot, maxProgressSlot } from "./save-slots.js";

export const nativeZipLimit = 37 * 1024 * 1024;

export function nativeSaveExtension(engine) {
  return engine === "MV" ? "rpgsave" : "rmmzsave";
}

export function nativeSaveBytes(engine, bytes) {
  if (engine !== "MZ") return bytes;
  try {
    // Desktop MZ reads pako's binary string from a UTF-8 file.
    inflateSync(bytes, { maxOutputLength: 16 * 1024 * 1024 });
    return Buffer.from(bytes.toString("latin1"), "utf8");
  } catch {
    return bytes;
  }
}

export function saveArchive(entries, compress = false) {
  const files = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;
  for (const [file, bytes] of entries) {
    const name = Buffer.from(file);
    const output = compress ? deflateRawSync(bytes) : bytes;
    const method = compress ? 8 : 0;
    const checksum = Bun.hash.crc32(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(output.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(name.length, 26);
    files.push(local, name, output);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(output.length, 20);
    central.writeUInt32LE(bytes.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    directory.push(central, name);
    offset += local.length + name.length + output.length;
    directorySize += central.length + name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, ...directory, end], offset + directorySize + end.length);
}

export function nativeSaveArchive(slots, engine) {
  // The save files are already compressed by the engine. Store them verbatim.
  return saveArchive(Object.entries(slots).map(([slot, data]) => [
    `save/${slot}.${nativeSaveExtension(engine)}`, nativeSaveBytes(engine, Buffer.from(data, "base64"))
  ]));
}

function zipDirectory(zip) {
  const earliest = Math.max(0, zip.length - 22 - 65535);
  for (let end = zip.length - 22; end >= earliest; end--) {
    if (zip.readUInt32LE(end) !== 0x06054b50 || end + 22 + zip.readUInt16LE(end + 20) !== zip.length) continue;
    const count = zip.readUInt16LE(end + 10);
    const length = zip.readUInt32LE(end + 12);
    const offset = zip.readUInt32LE(end + 16);
    if (zip.readUInt32LE(end + 4) !== 0 || zip.readUInt16LE(end + 8) !== count || !count || count > 4096 ||
        offset + length !== end) throw new AppError("native-save-zip");
    return { count, offset, end };
  }
  throw new AppError("native-save-zip");
}

function zipFile(zip, entry) {
  const { offset, limit, name, flags, method, size, compressedSize, checksum } = entry;
  if (offset + 30 > limit || zip.readUInt32LE(offset) !== 0x04034b50 ||
      zip.readUInt16LE(offset + 6) !== flags || zip.readUInt16LE(offset + 8) !== method) {
    throw new AppError("native-save-zip");
  }
  const nameStart = offset + 30;
  const nameEnd = nameStart + zip.readUInt16LE(offset + 26);
  const start = nameEnd + zip.readUInt16LE(offset + 28);
  if (nameEnd > limit || !zip.subarray(nameStart, nameEnd).equals(name) || start + compressedSize > limit) {
    throw new AppError("native-save-zip");
  }
  const source = zip.subarray(start, start + compressedSize);
  let bytes;
  try { bytes = method === 0 ? source : inflateRawSync(source, { maxOutputLength: size }); }
  catch { throw new AppError("native-save-zip"); }
  if (bytes.length !== size || Bun.hash.crc32(bytes) !== checksum) throw new AppError("native-save-zip");
  return bytes;
}

function importMzBytes(data, limit = 16 * 1024 * 1024) {
  // Normalize an on-disk UTF-8 binary string before applying the native slot limit.
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
    if (/[^\u0000-\u00ff]/u.test(text) || (text.charCodeAt(0) & 15) !== 8) return data;
    const raw = Buffer.from(text, "latin1");
    inflateSync(raw, { maxOutputLength: limit });
    return raw;
  } catch { return data; }
}

const jsonObject = value => value && typeof value === "object" && !Array.isArray(value);
const mzSnapshot = value => jsonObject(value?.system) && !Object.hasOwn(value.system, "@c") &&
  value.system["@"] === "Game_System" && value.party?.["@"] === "Game_Party" &&
  value.map?.["@"] === "Game_Map" && value.player?.["@"] === "Game_Player";
const mvSnapshot = value => jsonObject(value?.system) && Number.isSafeInteger(value.system["@c"]) &&
  value.system["@"] === "Game_System" && value.party?.["@"] === "Game_Party" &&
  value.map?.["@"] === "Game_Map" && value.player?.["@"] === "Game_Player";

function saveArray(value) {
  if (Array.isArray(value)) return value;
  return Array.isArray(value?.["@a"]) ? value["@a"] : [];
}

export function readNativeSaveJson(data, engine, slot) {
  const limit = (/^file\d+$/.test(slot) ? 16 : 2) * 1024 * 1024;
  try {
    const source = Buffer.from(data, "base64");
    const text = engine === "MV" ? readMvSaveText(source.toString("latin1"), limit) :
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
        .decode(inflateSync(importMzBytes(source, limit), { maxOutputLength: limit }));
    if (!text || Buffer.byteLength(text) > limit) return null;
    const value = JSON.parse(text.startsWith("\ufeff") ? text.slice(1) : text);
    return (slot === "global" ? Array.isArray(value) : jsonObject(value)) ? { text, value } : null;
  } catch {
    return null;
  }
}

export async function nativeSaveTitle(game, scope) {
  if (game.engine !== "MV") return game.title;
  const system = await scope.optional(path.join(game.root, "data", "System.json"), 8 * 1024 * 1024);
  try {
    const { gameTitle } = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(system));
    if (typeof gameTitle === "string") return gameTitle;
  } catch { /* The browser's MV title check requires the exact authored title. */ }
  throw new AppError("mtool-save-format");
}

export function nativeProgressInfo(saved, engine, title, timestamp = Date.now()) {
  if (!(engine === "MV" ? mvSnapshot(saved) : mzSnapshot(saved))) return null;
  const actors = saveArray(saved.actors?._data);
  const members = saveArray(saved.party._actors).slice(0, 12).flatMap(id => {
    const actor = Number.isSafeInteger(id) && id > 0 && actors[id];
    return jsonObject(actor) ? [actor] : [];
  });
  function imageList(name, index) {
    return members.map(actor => {
      const file = actor[name];
      const position = actor[index];
      return typeof file === "string" && /^[^/\\:\p{C}]{1,160}$/u.test(file) &&
        Number.isInteger(position) && position >= 0 && position <= 7 ? [file, position] : ["", 0];
    });
  }
  const frames = Number.isSafeInteger(saved.system._framesOnSave) ? Math.max(0, saved.system._framesOnSave) : 0;
  const seconds = Math.floor(frames / 60);
  const playtime = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(part => String(part).padStart(2, "0")).join(":");
  return { title, characters: imageList("_characterName", "_characterIndex"), faces: imageList("_faceName", "_faceIndex"),
    playtime, timestamp, ...(engine === "MV" ? { globalId: "RPGMV" } : {}) };
}

export function exportMToolSaveArchive(slots, engine, slot) {
  if (!["MV", "MZ"].includes(engine)) throw new AppError("mtool-save-engine");
  const mv = engine === "MV";
  if (!isProgressSlot(slot) || !isSaveSlot(slot, engine) || !Object.hasOwn(slots, slot)) {
    throw new AppError("mtool-save-file", 404);
  }
  function jsonEntry(key, validate) {
    const entry = readNativeSaveJson(slots[key], engine, key);
    if (!entry || (validate && !validate(entry.value))) throw new AppError("mtool-save-format");
    return Buffer.from(entry.text);
  }
  const entries = [
    ["Contents.json", jsonEntry(slot, mv ? mvSnapshot : mzSnapshot)],
    ["GlobalInfo.json", slots.global ? jsonEntry("global") : Buffer.from("[]")]
  ];
  if (slots.config) entries.push(["Config.json", jsonEntry("config")]);
  return saveArchive(entries, true);
}

function validatedRawBackup({ contents, global, config }, engine) {
  function jsonEntry(text, size, valid) {
    if (typeof text !== "string") throw new AppError("mtool-save-format");
    if (Buffer.byteLength(text) > size * 1024 * 1024) throw new AppError("save-size", 413);
    try {
      const value = JSON.parse(text);
      if (valid(value)) return { text, value };
    } catch { /* The running game did not provide usable JSON. */ }
    throw new AppError("mtool-save-format");
  }
  return {
    contents: jsonEntry(contents, 16, engine === "MV" ? mvSnapshot : mzSnapshot),
    globalInfo: jsonEntry(global, 2, Array.isArray),
    config: jsonEntry(config, 2, jsonObject)
  };
}

export function exportMToolRawBackup(input, engine) {
  const { contents, globalInfo, config } = validatedRawBackup(input, engine);
  return saveArchive([["Contents.json", contents], ["GlobalInfo.json", globalInfo], ["Config.json", config]]
    .map(([name, entry]) => [name, Buffer.from(entry.text)]), true);
}

export function* saveZipEntries(zip, allowedSize) {
  if (zip.length > nativeZipLimit) throw new AppError("save-size", 413);
  const directory = zipDirectory(zip);
  const names = new Set();
  let cursor = directory.offset;
  for (let index = 0; index < directory.count; index++) {
    if (cursor + 46 > directory.end || zip.readUInt32LE(cursor) !== 0x02014b50) throw new AppError("native-save-zip");
    const entryStart = cursor;
    const nameStart = entryStart + 46;
    const nameEnd = nameStart + zip.readUInt16LE(entryStart + 28);
    cursor = nameEnd + zip.readUInt16LE(entryStart + 30) + zip.readUInt16LE(entryStart + 32);
    if (cursor > directory.end || nameEnd === nameStart || zip.readUInt16LE(entryStart + 34) !== 0) {
      throw new AppError("native-save-zip");
    }
    const name = zip.subarray(nameStart, nameEnd);
    const relative = name.toString("utf8").replaceAll("\\", "/");
    const parts = relative.split("/");
    const leaf = parts.pop().toLowerCase();
    if (/[:\x00-\x1f]/.test(relative) || [...parts, leaf].some(part => part === "." || part === "..") ||
        parts.some(part => !part)) throw new AppError("native-save-zip");
    const size = zip.readUInt32LE(entryStart + 24);
    const entryLimit = allowedSize(leaf, relative, size);
    if (!entryLimit) continue;
    const flags = zip.readUInt16LE(entryStart + 8);
    const method = zip.readUInt16LE(entryStart + 10);
    if (names.has(leaf) || (flags & ~0x080e) || ![0, 8].includes(method) || !size) {
      throw new AppError("native-save-zip");
    }
    if (size > entryLimit) throw new AppError("save-size", 413);
    names.add(leaf);
    const contents = zipFile(zip, { offset: zip.readUInt32LE(entryStart + 42), limit: directory.offset, name, flags, method, size,
      compressedSize: zip.readUInt32LE(entryStart + 20), checksum: zip.readUInt32LE(entryStart + 16) });
    yield { leaf, relative, contents };
  }
  if (cursor !== directory.end) throw new AppError("native-save-zip");
}

export function readMToolRawComponent(bytes, engine, component, zipped) {
  const member = { contents: "contents.json", config: "config.json", global: "globalinfo.json" }[component];
  const limit = (component === "contents" ? 16 : 2) * 1024 * 1024;
  const valid = component === "contents" ? (engine === "MV" ? mvSnapshot : mzSnapshot) :
    component === "config" ? jsonObject : value => Array.isArray(value) && value.length <= maxProgressSlot + 1;
  let source = bytes;
  if (zipped) {
    source = [...saveZipEntries(bytes, name => name === member ? limit : 0)][0]?.contents;
    if (!source) throw new AppError("mtool-save-format");
  }
  if (source.length > limit) throw new AppError("save-size", 413);
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(source);
    if (valid(JSON.parse(text))) return text;
  } catch { /* A plain file can also be a native compressed save. */ }
  if (!zipped) {
    const native = readNativeSaveJson(source.toString("base64"), engine, component === "contents" ? "file1" : component);
    if (native && valid(native.value)) return native.text;
  }
  throw new AppError("mtool-save-format");
}

export function importNativeSaveArchive(zip, engine, slotLimit, totalLimit) {
  const extension = nativeSaveExtension(engine);
  const suffix = `.${extension}`;
  const result = [];
  let total = 0;
  const limit = slotLimit * (engine === "MZ" ? 2 : 1);
  for (const { leaf, contents } of saveZipEntries(zip, name =>
    name.endsWith(suffix) && isSaveSlot(name.slice(0, -suffix.length), engine) ? limit : 0)) {
    const bytes = engine === "MZ" ? importMzBytes(contents) : contents;
    const data = bytes.toString("base64");
    total += data.length;
    if (bytes.length > slotLimit || total > totalLimit) throw new AppError("save-size", 413);
    result.push({ name: leaf, data });
  }
  if (!result.length) throw new AppError("native-save-zip");
  return result;
}

export function readMToolRawBackup(zip, engine, required = true) {
  const sizes = { "contents.json": 16 * 1024 * 1024, "globalinfo.json": 2 * 1024 * 1024, "config.json": 2 * 1024 * 1024 };
  const files = new Map();
  for (const { leaf, contents } of saveZipEntries(zip, name => Object.hasOwn(sizes, name) ? sizes[name] : 0)) {
    files.set(leaf, contents);
  }
  if (!files.has("contents.json")) {
    if (required) throw new AppError("mtool-save-format");
    return null;
  }
  if (!["MV", "MZ"].includes(engine)) throw new AppError("mtool-save-engine");

  const utf8 = new TextDecoder("utf-8", { fatal: true });
  const parse = name => {
    if (!files.has(name)) return null;
    try {
      const text = utf8.decode(files.get(name));
      return { text, value: JSON.parse(text) };
    } catch { throw new AppError("mtool-save-format"); }
  };
  const contents = parse("contents.json");
  const config = parse("config.json");
  const globalInfo = parse("globalinfo.json");
  if (!(engine === "MV" ? mvSnapshot(contents.value) : mzSnapshot(contents.value)) ||
      (config && !jsonObject(config.value)) || (globalInfo && !Array.isArray(globalInfo.value))) {
    throw new AppError("mtool-save-format");
  }
  return { contents, config, globalInfo };
}

export async function importMToolSaveArchive(zip, game, scope, slotLimit, totalLimit) {
  const raw = readMToolRawBackup(zip, game.engine, false);
  if (!raw) return importNativeSaveArchive(zip, game.engine, slotLimit, totalLimit);
  return stageRawBackup(raw, game, scope, slotLimit, totalLimit);
}

export function importCurrentMToolBackup(input, game, scope, slotLimit, totalLimit) {
  return stageRawBackup(validatedRawBackup(input, game.engine), game, scope, slotLimit, totalLimit);
}

async function stageRawBackup(raw, game, scope, slotLimit, totalLimit) {
  const { contents, config } = raw;
  const mv = game.engine === "MV";
  // Contents.json represents one point in the running game. The source index may describe unrelated manual slots.
  const info = nativeProgressInfo(contents.value, game.engine, await nativeSaveTitle(game, scope));
  const slots = [[mv ? "file1" : "file0", contents.text], ["global", JSON.stringify(mv ? [null, info] : [info])]];
  if (config) slots.push(["config", config.text]);
  let total = 0;
  return slots.map(([slot, text]) => {
    const bytes = mv ? Buffer.from(LZString.compressToBase64(text), "ascii") : deflateSync(text, { level: 1 });
    const data = bytes.toString("base64");
    total += data.length;
    if (bytes.length > slotLimit || total > totalLimit) throw new AppError("save-size", 413);
    return { name: `${slot}.${nativeSaveExtension(game.engine)}`, data };
  });
}
