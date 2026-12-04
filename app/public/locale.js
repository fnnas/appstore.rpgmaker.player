export const supportedLocales = ["de-DE", "en", "es-ES", "fr-FR", "it-IT", "ja-JP", "ko-KR", "ru-RU", "zh-CN", "zh-TW"];
const localesByLanguage = new Map(supportedLocales.map(locale => [locale.split("-")[0], locale]));

export function normalizeLocale(value) {
  if (typeof value !== "string") return;
  try {
    const { language, script, region } = new Intl.Locale(value.trim().replaceAll("_", "-"));
    if (language !== "zh") return localesByLanguage.get(language);
    if (script === "Hant") return "zh-TW";
    if (script === "Hans") return "zh-CN";
    return ["TW", "HK", "MO"].includes(region) ? "zh-TW" : "zh-CN";
  } catch { /* Ignore invalid language tags. */ }
}

export function formatMessage(catalog, key, values = {}) {
  const template = catalog && Object.hasOwn(catalog, key) ? catalog[key] : key;
  return template.replace(/\{([a-zA-Z]\w*)\}/g, (match, name) => Object.hasOwn(values, name) ? String(values[name]) : match);
}
