import { AppError } from "./files.js";
import { supportsTranslationLanguage } from "./public/translation-languages.js";

export function createTranslator(config, fetcher = fetch) {
  if (!config?.url) return null;
  const endpoint = new URL(config.url);
  if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password ||
    endpoint.hash || endpoint.search || !endpoint.pathname.endsWith("/translate")) {
    throw new Error("LibreTranslate URL must point to an HTTP(S) /translate endpoint");
  }
  const running = new Set();
  // Accept codes already supported by the translate endpoint for existing clients.
  const language = /^[a-z]{2,3}(?:-[A-Za-z]{2,8})?$/;
  function checkPair(source, target) {
    if ((source !== "auto" && (typeof source !== "string" || !language.test(source))) ||
      typeof target !== "string" || !language.test(target) || source === target) throw new AppError("translation-format");
  }
  const translate = async (uid, { source, target, texts }) => {
    checkPair(source, target);
    if (!Array.isArray(texts) || !texts.length || texts.length > 20 ||
      texts.some(text => typeof text !== "string" || !text || text.length > 4096) ||
      texts.reduce((sum, text) => sum + text.length, 0) > 24000) throw new AppError("translation-format");
    if (running.has(uid) || running.size >= 4) throw new AppError("translation-busy", 429);
    running.add(uid);
    try {
      const response = await fetcher(endpoint, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(45000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ q: texts, source, target, format: "text", api_key: config.apiKey || undefined })
      });
      if (!response.ok) throw new Error();
      const { translatedText } = await response.json();
      if (!Array.isArray(translatedText) || translatedText.length !== texts.length ||
        translatedText.some(text => typeof text !== "string" || text.length > 4096)) throw new Error();
      return translatedText;
    } catch {
      throw new AppError("translation-service", 502);
    } finally {
      running.delete(uid);
    }
  };
  const languages = new URL(endpoint);
  languages.pathname = endpoint.pathname.slice(0, -"translate".length) + "languages";
  let cached;
  translate.checkLanguages = async ({ source, target }) => {
    if (!supportsTranslationLanguage(source, true) || !supportsTranslationLanguage(target) || source === target) {
      throw new AppError("translation-format");
    }
    if (!cached || cached.expires <= Date.now()) {
      try {
        const response = await fetcher(languages, { redirect: "error", signal: AbortSignal.timeout(8000),
          headers: { "Accept": "application/json" } });
        if (!response.ok || !response.body || Number(response.headers.get("content-length")) > 256 * 1024) throw new Error();
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let text = "";
        let size = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > 256 * 1024) {
              await reader.cancel();
              throw new Error();
            }
            text += decoder.decode(value, { stream: true });
          }
        } finally { reader.releaseLock(); }
        const data = JSON.parse(text + decoder.decode());
        if (!Array.isArray(data) || data.length > 256 || !data.every(item =>
          typeof item?.code === "string" && (item.targets === undefined || Array.isArray(item.targets)))) throw new Error();
        cached = { entries: data, expires: Date.now() + 5 * 60_000 };
      } catch { throw new AppError("translation-service", 502); }
    }
    const entries = cached.entries;
    const supportsTarget = entry => Array.isArray(entry.targets)
      ? entry.targets.includes(target) : entries.some(item => item.code === target);
    return { available: source === "auto" ? entries.some(entry => entry.code !== target && supportsTarget(entry)) :
      entries.some(entry => entry.code === source && supportsTarget(entry)) };
  };
  return translate;
}
