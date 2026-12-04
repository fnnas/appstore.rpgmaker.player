import path from "node:path";
import { AppError } from "./files.js";
import { createDialogueTextTools } from "./public/dialogue-text.js";

const groups = {
  Actors: "角色", Classes: "职业", Skills: "技能", Items: "道具", Weapons: "武器",
  Armors: "防具", States: "状态", Enemies: "敌人", MapInfos: "地图"
};
const dialogue = createDialogueTextTools();
const isTerm = value => typeof value === "string" && value.length <= 96 && /\p{L}/u.test(value) && !/[\\\p{C}]/u.test(value);

export function normalizeTerms(input) {
  if (!Array.isArray(input) || input.length > 120) throw new AppError("translation-terms");
  const result = new Map();
  for (const item of input) {
    const { original, previous, replacement, aliases = [] } = item ?? {};
    if (!isTerm(original) || !isTerm(replacement) || (previous !== "" && !isTerm(previous)) ||
        !Array.isArray(aliases) || aliases.length > 7 || aliases.some(alias => !isTerm(alias))) {
      throw new AppError("translation-terms");
    }
    const key = original.trim();
    if (result.has(key)) throw new AppError("translation-terms");
    const oldNames = [...new Set(aliases.map(alias => alias.trim()))].filter(alias => alias !== previous.trim());
    result.set(key, { original: key, previous: previous.trim(), replacement: replacement.trim(),
      ...(oldNames.length ? { aliases: oldNames } : {}) });
  }
  return [...result.values()];
}

export async function extractGameTerms(game, scope) {
  const found = new Map();
  const decoder = new TextDecoder();
  for (const [file, group] of Object.entries(groups)) {
    const content = await scope.optional(path.join(game.root, "data", `${file}.json`), 8 * 1024 * 1024);
    if (!content) continue;
    let data;
    try { data = JSON.parse(decoder.decode(content)); }
    catch { continue; }
    if (!Array.isArray(data)) continue;
    for (const entry of data) {
      for (const name of [entry?.name, file === "Actors" ? entry?.nickname : null]) {
        if (typeof name !== "string" || name.length > 150) continue;
        const { body } = dialogue.split(name);
        if (!isTerm(body) || (!found.has(body) && found.size >= 2500)) continue;
        const tags = found.get(body) ?? new Set();
        tags.add(group);
        found.set(body, tags);
      }
    }
  }
  return [...found].map(([original, tags]) => ({ original, tags: [...tags] }));
}
