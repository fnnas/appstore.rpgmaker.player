import { Database } from "bun:sqlite";
import { stat } from "node:fs/promises";
import { AppError } from "./files.js";
import { supportsTranslationLanguage } from "./public/translation-languages.js";

const providers = new Set(["device", "service"]);
const isText = value => typeof value === "string" && value.length > 0 && value.length <= 4096;
const emptyGeneration = "0";

export function translationProfile({ provider, source, target, autoCache } = {}) {
  if (!providers.has(provider) || !supportsTranslationLanguage(source, provider === "service") ||
    !supportsTranslationLanguage(target) || source === target ||
    (autoCache !== undefined && typeof autoCache !== "boolean")) throw new AppError("translation-format");
  return { provider, source, target, autoCache: autoCache === true };
}

export function translationCacheRequest(body) {
  const { action, texts, entries, generation } = body;
  const { provider, source, target } = translationProfile(body);
  if (action === "lookup") {
    if (!Array.isArray(texts) || texts.length > 100 || !texts.every(isText)) throw new AppError("translation-format");
  } else if (action === "store") {
    if (typeof generation !== "string" || !/^(?:0|[0-9a-f-]{36})$/.test(generation) ||
      !Array.isArray(entries) || !entries.length || entries.length > 100 ||
      !entries.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(isText))) {
      throw new AppError("translation-format");
    }
  } else if (action !== "clear") {
    throw new AppError("request");
  }
  return { action, profile: `${provider}:${source}:${target}`, texts, entries, generation };
}

export async function useTranslationCache(file, request) {
  const { action, profile, texts, entries, generation } = request;
  const exists = await stat(file).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!exists && action === "lookup") {
    return { generation: emptyGeneration, count: 0, translations: texts.map(() => null) };
  }
  // Reuse free pages after clearing a profile. Limit the database to 32 MiB.
  const db = new Database(file, { create: true, strict: true });
  try {
    db.run("PRAGMA page_size = 4096");
    db.run("PRAGMA max_page_count = 8192");
    db.run(`CREATE TABLE IF NOT EXISTS profiles (
      profile TEXT PRIMARY KEY, generation TEXT NOT NULL
    ) WITHOUT ROWID`);
    db.run(`CREATE TABLE IF NOT EXISTS translations (
      profile TEXT NOT NULL, original TEXT NOT NULL, translated TEXT NOT NULL,
      PRIMARY KEY (profile, original)
    ) WITHOUT ROWID`);
    const generationQuery = db.query("SELECT generation FROM profiles WHERE profile = ?");
    const currentGeneration = () => generationQuery.get(profile)?.generation ?? emptyGeneration;
    if (action === "lookup") {
      const lookup = db.query("SELECT translated FROM translations WHERE profile = ? AND original = ?");
      const { count } = db.query("SELECT count(*) AS count FROM translations WHERE profile = ?").get(profile);
      return { generation: currentGeneration(), count, translations: texts.map(text => lookup.get(profile, text)?.translated ?? null) };
    }
    if (action === "clear") {
      const next = crypto.randomUUID();
      return db.transaction(() => {
        db.run("DELETE FROM translations WHERE profile = ?", [profile]);
        db.run("INSERT OR REPLACE INTO profiles VALUES (?, ?)", [profile, next]);
        return { generation: next, count: 0 };
      })();
    }
    return db.transaction(() => {
      if (generation !== currentGeneration()) throw new AppError("translation-cache-changed", 409);
      const insert = db.query("INSERT OR IGNORE INTO translations VALUES (?, ?, ?)");
      for (const [original, translated] of entries) insert.run(profile, original, translated);
      return { stored: true };
    })();
  } catch (error) {
    if (error.code === "SQLITE_FULL") throw new AppError("translation-cache-full", 413);
    throw error;
  } finally {
    db.close();
  }
}
