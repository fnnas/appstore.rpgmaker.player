import path from "node:path";
import { autoSavePolicy } from "./autosave.js";

async function readPreference(game, scope, parse) {
  for (const directory of new Set([game.wrapper, game.root])) {
    const bytes = await scope.optional(path.join(directory, "Tool", "fakeLocalStorage.json"), 256 * 1024);
    if (!bytes) continue;
    let data;
    try { data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
    catch { continue; }
    const result = parse(data);
    if (result !== null) return result;
  }
  return null;
}

export function readMToolAutoSave(game, scope) {
  const suffix = game.engine.toLowerCase();
  return readPreference(game, scope, data => {
    const disabled = data?.[`AutoSaveDisabled_${suffix}`];
    const interval = data?.[`AutoSaveInv_${suffix}`];
    if (!["0", "1"].includes(disabled) || typeof interval !== "string" || !/^\d{1,7}$/.test(interval)) return null;
    const settings = autoSavePolicy({ seconds: disabled === "1" ? 0 : Number(interval) / 1000, slot: 1 });
    return settings ? { seconds: settings.seconds } : null;
  });
}

export function readMToolFontOffset(game, scope) {
  return readPreference(game, scope, data => {
    const value = data?.mvFixFontSize;
    if (typeof value !== "string" || !/^-?\d{1,2}$/.test(value)) return null;
    const offset = Number(value);
    return offset >= -24 && offset <= 24 ? { offset } : null;
  });
}

export function fontFamilyName(value) {
  if (typeof value !== "string") return null;
  const family = value.trim().normalize("NFC");
  return /^[\p{L}\p{M}\p{N} _.-]{1,80}$/u.test(family) ? family : null;
}

export async function readMToolFontFamily(game, scope) {
  for (const directory of new Set([game.wrapper, game.root])) {
    const bytes = await scope.optional(path.join(directory, "Tool", "fixFontName"), 1024);
    if (!bytes) continue;
    try {
      const family = fontFamilyName(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      if (family) return family;
    } catch { continue; }
  }
  return null;
}
