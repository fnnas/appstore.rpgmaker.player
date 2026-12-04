export const translationLanguages = [
  ["ja", "日语"], ["zh", "简体中文"], ["zh-Hant", "繁体中文"], ["en", "英语"], ["ko", "韩语"],
  ["ru", "俄语"], ["vi", "越南语"], ["es", "西班牙语"], ["pt", "葡萄牙语"], ["hi", "印地语"],
  ["hi-Latn", "印地语罗马字"], ["th", "泰语"], ["it", "意大利语"], ["de", "德语"], ["fr", "法语"],
  ["tr", "土耳其语"], ["hu", "匈牙利语"], ["ar", "阿拉伯语"], ["zh-HK", "繁体中文（香港）"],
  ["zh-TW", "繁体中文（台湾）"], ["id", "印度尼西亚语"], ["cs", "捷克语"], ["pl", "波兰语"], ["uk", "乌克兰语"]
];

const languageCodes = new Set(translationLanguages.map(([code]) => code));
export function supportsTranslationLanguage(code, auto = false) {
  return languageCodes.has(code) || (auto && code === "auto");
}
