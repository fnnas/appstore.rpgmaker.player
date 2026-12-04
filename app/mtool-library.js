import path from "node:path";
import { coverLimit, coverType } from "./cover.js";
import { AppError } from "./files.js";
import { nativeZipLimit, saveArchive, saveZipEntries } from "./native-saves.js";

export const mtoolRecordLimit = 64 * 1024;
export const mtoolLibraryArchiveLimit = coverLimit + mtoolRecordLimit + 128 * 1024;
export const mtoolBatchArchiveLimit = nativeZipLimit - 1024 * 1024;
export const maxMToolLibraryRecords = 300;
const recordName = /^[a-f0-9]{32}\.gljson$/i;

function title(value) {
  if (typeof value !== "string") return "";
  return value.replace(/\p{C}/gu, "").trim().normalize("NFC").slice(0, 120).replace(/[\uD800-\uDBFF]$/u, "");
}

export function libraryHistory(first, last) {
  const upcoming = Date.now() + 24 * 60 * 60 * 1000;
  const valid = value => Number.isSafeInteger(value) && value >= 1000000000000 && value <= upcoming;
  return {
    ...(valid(first) && (!valid(last) || first <= last) ? { firstPlayedAt: first } : {}),
    ...(valid(last) ? { lastPlayedAt: last } : {})
  };
}

function parseRecordDocument(text) {
  if (typeof text !== "string" || Buffer.byteLength(text) > mtoolRecordLimit) throw new AppError("mtool-library-format");
  let document;
  try { document = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { throw new AppError("mtool-library-format"); }
  const record = document?.libConf;
  if (!record || typeof record !== "object" || Array.isArray(record)) throw new AppError("mtool-library-format");
  return document;
}

export function parseMToolLibraryRecord(text, fileName) {
  return describeMToolLibraryRecord(parseRecordDocument(text).libConf, fileName);
}

export function describeMToolLibraryTemplate(text, fileName) {
  const { libConf } = parseRecordDocument(text);
  return { ...describeMToolLibraryRecord(libConf, fileName), exportable: Boolean(templateKey(libConf, fileName)) };
}

function describeMToolLibraryRecord(record, fileName) {
  const originalTitle = title(record.title);
  const displayTitle = title(record.titleUser) || title(record.titleTrs) || originalTitle;
  const parts = typeof record.path === "string" ? record.path.split(/[\\/]/).filter(Boolean) : [];
  const directory = title(/\.(?:exe|html?|rpgproject|rmmzproject)$/i.test(parts.at(-1)) ? parts.at(-2) : parts.at(-1));
  const tags = new Map();
  if (Array.isArray(record.tags)) for (const entry of record.tags) {
    if (typeof entry !== "string") continue;
    const name = title(entry);
    if (!name || name.length > 24) continue;
    tags.set(name.toLowerCase(), name);
    if (tags.size === 12) break;
  }
  const key = typeof fileName === "string" && recordName.test(fileName) ? fileName.slice(0, -".gljson".length) : null;
  const cover = key && typeof record.pic === "string" &&
    record.pic.replaceAll("\\", "/").toLowerCase() === `../gamelib/${key.toLowerCase()}_pic` ? `${key}_pic` : null;
  const comment = typeof record.comment === "string" ? record.comment.replace(/\r\n?/g, "\n")
    .replace(/\p{C}/gu, character => "\n\t".includes(character) ? character : "")
    .trim().slice(0, 2000).replace(/[\uD800-\uDBFF]$/u, "") : "";
  return { originalTitle, displayTitle, directory, engine: title(record.engine), tags: [...tags.values()], cover,
    ...(comment ? { comment } : {}), ...libraryHistory(record.added, record.lastLaunchInLib) };
}

export function mtoolLibraryDirectories(game) {
  return [...new Set([game.wrapper, game.root])].map(directory => path.join(directory, "Tool", "gameLib"));
}

export async function readMToolLibraryRecord(scope, file) {
  const text = await readMToolLibraryText(scope, file);
  return text === null ? null : parseMToolLibraryRecord(text, path.basename(file));
}

export async function readMToolLibraryText(scope, file) {
  const bytes = await scope.optional(file, mtoolRecordLimit);
  if (!bytes) return null;
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new AppError("mtool-library-format"); }
}

export async function readMToolLibraryCover(scope, file, record) {
  if (!record?.cover) return null;
  const bytes = await scope.optional(path.join(path.dirname(file), record.cover), coverLimit);
  const type = bytes && coverType(bytes);
  return type ? { bytes, type } : null;
}

function templateKey(record, fileName) {
  if (typeof fileName !== "string" || !recordName.test(fileName)) return null;
  const key = fileName.slice(0, -".gljson".length);
  return typeof record.libConfKey === "string" && key.toLowerCase() === record.libConfKey.toLowerCase() &&
    typeof record.path === "string" && record.path.trim() ? key : null;
}

function updateMToolLibraryRecord(text, fileName, game, customCover) {
  const document = parseRecordDocument(text);
  const record = document.libConf;
  const key = templateKey(record, fileName);
  if (!key) throw new AppError("mtool-library-format");
  record.titleUser = game.displayTitle || "";
  record.tags = game.tags || [];
  record.comment = game.comment || "";
  const original = libraryHistory(record.added, record.lastLaunchInLib);
  const saved = libraryHistory(game.firstPlayedAt, game.lastPlayedAt);
  if (saved.firstPlayedAt) record.added = Math.min(original.firstPlayedAt ?? saved.firstPlayedAt, saved.firstPlayedAt);
  if (saved.lastPlayedAt) record.lastLaunchInLib = Math.max(original.lastPlayedAt ?? saved.lastPlayedAt, saved.lastPlayedAt);
  const cover = customCover && coverType(customCover) ? customCover : null;
  if (cover) record.pic = `../gameLib/${key}_pic`;
  const output = Buffer.from(JSON.stringify(document, null, 2));
  if (output.length > mtoolRecordLimit) throw new AppError("mtool-library-format", 413);
  return { key, output, cover };
}

export function exportMToolLibraryRecord(text, fileName, game, customCover) {
  const { key, output, cover } = updateMToolLibraryRecord(text, fileName, game, customCover);
  if (!cover) return { filename: fileName, body: output, type: "application/json" };
  return { filename: `${key}-gameLib.zip`, type: "application/zip", body: saveArchive([
    [`gameLib/${fileName}`, output], [`gameLib/${key}_pic`, cover]
  ], true) };
}

export async function exportMToolLibraryBatch(items) {
  const members = [];
  const keys = new Set();
  let total = 0;
  for await (const { template, game, picture } of items) {
    if (!template) throw new AppError("mtool-library-format");
    const { name, text } = template;
    const { key, output, cover } = updateMToolLibraryRecord(text, name, game, picture);
    if (keys.has(key.toLowerCase())) throw new AppError("mtool-library-format");
    keys.add(key.toLowerCase());
    total += output.length + (cover?.length || 0);
    if (total > 64 * 1024 * 1024) throw new AppError("mtool-library-format", 413);
    members.push([`gameLib/${name}`, output]);
    if (cover) members.push([`gameLib/${key}_pic`, cover]);
  }
  const zip = saveArchive(members, true);
  if (zip.length > mtoolBatchArchiveLimit) throw new AppError("mtool-library-format", 413);
  return zip;
}

export async function packMToolLibraryFiles(files) {
  if (files.length > maxMToolLibraryRecords * 2) throw new AppError("mtool-library-format", 413);
  const entries = [];
  const names = new Set();
  let records = 0;
  let size = 22;
  for (const file of files) {
    if (!(file instanceof Blob) || typeof file.name !== "string") throw new AppError("mtool-library-format");
    const isRecord = /^[^/\\\p{C}]{1,240}\.gljson$/iu.test(file.name);
    if (!isRecord && !/^[a-f0-9]{32}_pic$/i.test(file.name)) throw new AppError("mtool-library-format");
    if (isRecord && ++records > maxMToolLibraryRecords) throw new AppError("mtool-library-format", 413);
    const name = file.name.toLowerCase();
    if (names.has(name)) throw new AppError("mtool-library-format");
    names.add(name);
    size += file.size + 76 + 2 * Buffer.byteLength(file.name);
    if (size > mtoolBatchArchiveLimit || file.size > (isRecord ? mtoolRecordLimit : coverLimit)) {
      throw new AppError("mtool-library-format", 413);
    }
    entries.push([file.name, file]);
  }
  if (!records) throw new AppError("mtool-library-format");
  return saveArchive(await Promise.all(entries.map(async ([name, file]) => [name, Buffer.from(await file.arrayBuffer())])));
}

export function readMToolLibraryArchive(zip) {
  if (zip.length > mtoolLibraryArchiveLimit) throw new AppError("mtool-library-format", 413);
  const kinds = new Set();
  function memberLimit(name) {
    const kind = recordName.test(name) ? "record" : /^[a-f0-9]{32}_pic$/i.test(name) ? "cover" : null;
    if (!kind) return 0;
    if (kinds.has(kind)) throw new AppError("mtool-library-format");
    kinds.add(kind);
    return kind === "record" ? mtoolRecordLimit : coverLimit;
  }
  let members;
  try { members = [...saveZipEntries(zip, memberLimit)]; }
  catch (error) {
    if (!(error instanceof AppError)) throw error;
    throw new AppError("mtool-library-format", error.status || 400);
  }
  const document = members.find(member => recordName.test(member.leaf));
  if (!document) throw new AppError("mtool-library-format");
  const name = path.posix.basename(document.relative);
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(document.contents); }
  catch { throw new AppError("mtool-library-format"); }
  const record = parseMToolLibraryRecord(text, name);
  const image = members.find(member => member !== document);
  let picture;
  if (image) {
    const type = coverType(image.contents);
    if (!type || image.leaf !== record.cover?.toLowerCase() ||
        path.posix.dirname(image.relative) !== path.posix.dirname(document.relative)) throw new AppError("cover-format");
    picture = { name: path.posix.basename(image.relative), type, data: image.contents.toString("base64") };
  }
  return { template: { kind: "upload", name, text }, record: { ...record, cover: Boolean(picture) }, picture };
}

export function readMToolLibraryBatchArchive(zip, wantedCovers, wantedTemplates) {
  if (zip.length > mtoolBatchArchiveLimit) throw new AppError("mtool-library-format", 413);
  let total = 0;
  let count = 0;
  let skipped = 0;
  const records = [];
  const templates = new Map();
  const pictures = new Map();
  const expectedCovers = new Map();
  function budget(size, limit) {
    total += size;
    if (total > 64 * 1024 * 1024) throw new AppError("mtool-library-format", 413);
    return limit;
  }
  try {
    for (const { leaf, relative, contents } of saveZipEntries(zip, (name, entry, size) => {
      if (!/^[^/\\\p{C}]{1,240}\.gljson$/iu.test(name)) return 0;
      if (++count > maxMToolLibraryRecords) throw new AppError("mtool-library-format", 413);
      return budget(size, mtoolRecordLimit);
    })) {
      const name = path.posix.basename(relative);
      let record, text, document;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(contents);
        document = parseRecordDocument(text);
        record = describeMToolLibraryRecord(document.libConf, name);
      } catch (error) {
        if (error.code !== "mtool-library-format" && !(error instanceof TypeError)) throw error;
        skipped++;
        continue;
      }
      if (!(record.displayTitle || record.directory || record.tags.length || record.comment)) {
        skipped++;
        continue;
      }
      const exportable = Boolean(templateKey(document.libConf, name));
      const entry = { ...record, id: leaf, name, cover: false, exportable };
      if (exportable && wantedTemplates?.has(leaf)) templates.set(leaf, { name, text });
      if (record.cover && (!wantedCovers || wantedCovers.has(leaf))) {
        const companion = path.posix.join(path.posix.dirname(relative), record.cover).toLowerCase();
        expectedCovers.set(companion, entry);
      }
      records.push(entry);
    }
    if (!count) throw new AppError("mtool-library-format");
    if (expectedCovers.size) {
      for (const { relative, contents } of saveZipEntries(zip, (name, entry, size) =>
        expectedCovers.has(entry.toLowerCase()) ? budget(size, coverLimit) : 0)) {
        const record = expectedCovers.get(relative.toLowerCase());
        if (!coverType(contents)) continue;
        record.cover = true;
        if (wantedCovers) pictures.set(record.id, contents);
      }
    }
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    throw new AppError("mtool-library-format", error.status || 400);
  }
  return { records, skipped, pictures, templates };
}

export function rankMToolLibraryRecord(game, record) {
  const same = (left, right) => left && right && left.normalize("NFC").toLowerCase() === right.normalize("NFC").toLowerCase();
  let rank = 0;
  if (same(path.basename(game.wrapper), record.directory)) rank += 2;
  if (same(game.title, record.originalTitle)) rank += 1;
  return rank;
}

export function bundledMToolRecordFile(game, id) {
  const match = typeof id === "string" && /^([01])-([a-f0-9]{32}\.gljson)$/i.exec(id);
  const directory = match && mtoolLibraryDirectories(game)[Number(match[1])];
  if (!directory) throw new AppError("mtool-library-file", 404);
  return path.join(directory, match[2]);
}

export async function listMToolLibraryRecords(game, scope) {
  const results = [];
  for (const [index, directory] of mtoolLibraryDirectories(game).entries()) {
    const files = (await scope.list(directory)).filter(entry => entry.isFile() && recordName.test(entry.name)).slice(0, maxMToolLibraryRecords);
    for (const file of files) {
      let record;
      try { record = await readMToolLibraryRecord(scope, path.join(directory, file.name)); }
      catch (error) {
        if (error.code !== "mtool-library-format") throw error;
        continue;
      }
      if (!record || !(record.displayTitle || record.tags.length || record.cover || record.comment)) continue;
      const rank = rankMToolLibraryRecord(game, record);
      results.push({ ...record, cover: Boolean(record.cover), id: `${index}-${file.name}`, match: Boolean(rank), rank });
    }
  }
  return results.sort((a, b) => b.rank - a.rank || a.displayTitle.localeCompare(b.displayTitle))
    .map(({ rank, ...record }) => record);
}

export async function readMToolLibraryFolder(directory, scope) {
  const folders = [directory, path.join(directory, "gameLib"), path.join(directory, "Tool", "gameLib")];
  const records = [];
  let skipped = 0;
  for (const folder of folders) {
    const files = (await scope.list(folder)).filter(entry => entry.isFile() && /\.gljson$/i.test(entry.name))
      .slice(0, maxMToolLibraryRecords - records.length - skipped);
    for (const file of files) {
      try {
        const location = path.join(folder, file.name);
        const text = await readMToolLibraryText(scope, location);
        const record = text === null ? null : describeMToolLibraryTemplate(text, file.name);
        if (record?.directory || record?.displayTitle || record?.tags.length || record?.comment) {
          const cover = Boolean(record.cover && await scope.type(path.join(folder, record.cover)) === "file");
          records.push({ ...record, name: file.name, cover,
            ...(record.exportable ? { templatePath: location } : {}), ...(cover ? { coverRecord: location } : {}) });
        } else skipped++;
      } catch (error) {
        if (error.code !== "mtool-library-format") throw error;
        skipped++;
      }
    }
  }
  return { records, skipped };
}
