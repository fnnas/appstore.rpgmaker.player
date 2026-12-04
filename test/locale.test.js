import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { formatMessage, normalizeLocale, supportedLocales } from "../app/public/locale.js";

const directory = new URL("../app/public/locales/", import.meta.url);
const readCatalog = locale => JSON.parse(readFileSync(new URL(`${locale}.json`, directory), "utf8"));
const slots = text => [...text.matchAll(/\{[a-zA-Z]\w*\}/g)].map(match => match[0]).sort();

describe("interface locales", () => {
  test("normalizes system and browser tags to packaged locales", () => {
    expect(normalizeLocale("zh-Hant-CN")).toBe("zh-TW");
    expect(normalizeLocale("zh_HK")).toBe("zh-TW");
    expect(normalizeLocale("zh-Hans-TW")).toBe("zh-CN");
    expect(normalizeLocale("en_US")).toBe("en");
    expect(normalizeLocale("ko-KP")).toBe("ko-KR");
    expect(normalizeLocale("ja")).toBe("ja-JP");
    expect(normalizeLocale("nl-NL")).toBeUndefined();
    expect(normalizeLocale("???")).toBeUndefined();
  });

  test("interpolates without reprocessing user content and falls back to the source key", () => {
    expect(formatMessage({ "继续 {arg1}": "Resume {arg1}" }, "继续 {arg1}", { arg1: "{arg2} 雪" }))
      .toBe("Resume {arg2} 雪");
    expect(formatMessage({}, "继续 {arg1}", { arg1: 0 })).toBe("继续 0");
    expect(formatMessage({}, "toString")).toBe("toString");
  });

  test("all catalogs have the same keys, placeholders, and brand-neutral copy", () => {
    expect(readdirSync(directory).sort()).toEqual(supportedLocales.map(locale => `${locale}.json`).sort());
    const source = readCatalog("zh-CN");
    for (const locale of supportedLocales) {
      const catalog = readCatalog(locale);
      expect(Object.keys(catalog)).toEqual(Object.keys(source));
      for (const [key, value] of Object.entries(catalog)) {
        if (typeof value !== "string" || !value.trim() ||
          slots(key).join() !== slots(value).join() || /飞牛|飛牛|\b(?:fnnas|fygo|fnos)\b/i.test(value)) {
          throw new Error(`${locale}: invalid text for ${JSON.stringify(key)}`);
        }
      }
    }
  });
});
