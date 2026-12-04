import { createHash } from "node:crypto";
import path from "node:path";
import { AppError, inside } from "./files.js";

export const translationFileLimit = 24 * 1024 * 1024;
export const translationTextLimit = 16 * 1024 * 1024;

export function uploadedTranslationKey(source) {
  return createHash("sha256").update(`upload\0${JSON.stringify([source.name, source.entries])}`).digest("hex");
}

export function translationSourceKey(source) {
  if (!source) return null;
  if (source.kind === "upload") return source.key || uploadedTranslationKey(source);
  return createHash("sha256").update(`${source.kind}\0${source.path}`).digest("hex");
}

export function selectedTranslationEdits(saved) {
  if (!saved.source) return saved.entries;
  if (!saved.sourceEdits) return saved.entries;
  return saved.sourceEdits[translationSourceKey(saved.source)] || [];
}

export function replaceTranslationText(entries, query, find, replacement) {
  const needle = query.trim().toLowerCase();
  const changed = [];
  for (const [original, translation] of entries) {
    if (needle && !original.toLowerCase().includes(needle) && !translation.toLowerCase().includes(needle)) continue;
    if (!translation.includes(find)) continue;
    const next = translation.replaceAll(find, () => replacement);
    if (next.length > 4096) throw new AppError("translation-format", 413);
    if (next !== translation) changed.push([original, next, translation]);
  }
  return changed;
}

export function translationEntries(entries) {
  if (!Array.isArray(entries) || entries.length > 100000) throw new AppError("translation-format");
  const normalized = new Map();
  let size = 0;
  for (const pair of entries) {
    if (!Array.isArray(pair) || pair.length !== 2 ||
      pair.some(text => typeof text !== "string" || text.length > 4096) || !pair[0].trim()) {
      throw new AppError("translation-format");
    }
    size += Buffer.byteLength(pair[0]) + Buffer.byteLength(pair[1]);
    if (size > translationTextLimit) throw new AppError("translation-format", 413);
    normalized.set(pair[0].replace(/\r\n?/g, "\n"), pair[1]);
  }
  return [...normalized];
}

export function isMToolMetadata(key) {
  return typeof key === "string" && key.startsWith("MTool_Meta_DO_NOT_REMOVE");
}

export function importTranslationDocument(input) {
  if (!Array.isArray(input) || input.length > 100001) throw new AppError("translation-format");
  const entries = [];
  const metadata = [];
  for (const pair of input) {
    // The desktop exporter includes an empty identity entry in some MV documents.
    if (Array.isArray(pair) && pair.length === 2 && (isMToolMetadata(pair[0]) || (pair[0] === "" && pair[1] === ""))) {
      metadata.push(pair);
    }
    else entries.push(pair);
  }
  if (metadata.length) {
    let length;
    try { length = Buffer.byteLength(JSON.stringify(metadata)); }
    catch { throw new AppError("translation-format"); }
    if (length > translationFileLimit) throw new AppError("translation-format", 413);
  }
  return { entries: translationEntries(entries), ...(metadata.length ? { metadata } : {}) };
}

export async function readTranslationDocument(scope, file) {
  if (path.extname(file).toLowerCase() !== ".json") throw new AppError("translation-format");
  const bytes = await scope.read(file, translationFileLimit);
  let data;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new AppError("translation-format");
  }
  if (!data || typeof data !== "object") throw new AppError("translation-format");
  const entries = Array.isArray(data) ? data : Array.isArray(data.entries)
    ? [...Object.entries(data).filter(([key]) => isMToolMetadata(key)), ...data.entries]
    : Object.entries(data);
  return importTranslationDocument(entries);
}

export async function readTranslationSource(scope, file) {
  return (await readTranslationDocument(scope, file)).entries;
}

export async function findMToolTranslationSource(game, scope) {
  const roots = new Set([game.wrapper, game.root]);
  let foundMarker = false;
  for (const directory of roots) {
    for (const name of ["lastLoadedTrsFile", "lastloadedtrsfile"]) {
      const marker = path.join(directory, name);
      if (await scope.type(marker) !== "file") continue;
      foundMarker = true;
      const bytes = await scope.optional(marker, 8192);
      if (!bytes) continue;
      let relative;
      try {
        const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : "utf-8";
        relative = new TextDecoder(encoding, { fatal: true }).decode(bytes).trim();
      } catch { continue; }
      if (!/\.json$/i.test(relative) || /[\x00-\x1f]/.test(relative)) continue;
      const value = relative.replaceAll("\\", path.sep);
      // A copied Windows path must not be treated as a relative name on the NAS.
      if (path.win32.isAbsolute(relative) && !path.isAbsolute(value)) continue;
      const file = path.isAbsolute(value) ? path.normalize(value) : path.resolve(directory, value);
      if (path.relative(directory, file).includes(":") ||
          ![...roots].some(root => inside(root, file)) || await scope.type(file) !== "file") continue;
      return file;
    }
  }
  throw new AppError(foundMarker ? "mtool-source-unavailable" : "mtool-source-missing", 404);
}
