import { createHash } from "node:crypto";
import { AppError } from "./files.js";

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
const metadata = {
  desc: "", lang: -1, slang: -1, transengine: "", public: 0,
  createdate: 0, updatedate: 0, ownername: "", ownerid: 0, downloadcnt: 0, permission: {}
};

function exportPatterns(rule) {
  const format = (pattern, flags) => `/${pattern}/${flags || "u"}`;
  const resemblesRegex = value => /^\/.+\/[a-z]*$/s.test(value);
  const original = rule.originalRegex ? format(rule.original, rule.originalFlags ?? "g") :
    resemblesRegex(rule.original) ? format(escapeRegex(rule.original), "u") : rule.original;
  const regexFind = rule.findRegex || !rule.first || resemblesRegex(rule.find);
  const find = rule.findRegex ? format(rule.find, rule.findFlags ?? "g") :
    regexFind ? format(escapeRegex(rule.find), rule.first ? "u" : "gu") : rule.find;
  const replacement = regexFind && !rule.findRegex ? rule.replacement.replaceAll("$", () => "$$") : rule.replacement;
  return [original, find, replacement];
}

export function exportMCenterBundle(bundle) {
  const included = new Set(bundle.objects.filter(entry => entry.type === "coll" || entry.type === "trs" ||
    (entry.type === "script" && typeof entry.code === "string")).map(entry => entry.id));
  if (!included.size) throw new AppError("mcenter-export");
  const objects = {};
  for (const entry of bundle.objects) {
    if (!included.has(entry.id)) continue;
    const data = entry.type === "coll" ? entry.children.filter(id => included.has(id)).map(Number) :
      entry.type === "trs" ? entry.rules.map(exportPatterns) : entry.code;
    objects[entry.id] = { ...metadata, id: Number(entry.id), type: entry.type, name: entry.name, gameengine: entry.gameEngine, data };
  }
  return { objects };
}

export function exportLocalMCenterRules(game, rules, owner) {
  if (!rules.length) throw new AppError("mcenter-export");
  const newId = category => {
    const digest = createHash("sha256").update(`${owner}:${game.id}:${category}`).digest();
    return 2 ** 52 + digest.readUIntBE(0, 6);
  };
  const parentId = newId("collection");
  const fixId = newId("translation-fix");
  const gameengine = `RPG Maker ${game.engine}`;
  const title = String(game.displayTitle || game.title || "").slice(0, 120);
  return {
    objects: {
      [parentId]: { ...metadata, id: parentId, name: title, type: "coll", gameengine, data: [fixId] },
      [fixId]: { ...metadata, id: fixId, name: `${title} · 翻译修正`, type: "trs", gameengine, data: rules.map(exportPatterns) }
    }
  };
}

export function composeMCenterBundle({ game, name, root, dependencies, localRules, owner, validate, parse, describe }) {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 120 || /\p{C}/u.test(name)) {
    throw new AppError("mcenter-collection");
  }
  const objects = {};
  const references = new Set();
  for (const record of dependencies) {
    const output = exportMCenterBundle(record.bundle).objects;
    Object.assign(objects, output);
    for (const id of describe(record.bundle).roots) {
      if (Object.hasOwn(output, id)) references.add(Number(id));
    }
  }
  if (localRules?.length) {
    const output = exportLocalMCenterRules(game, localRules, owner).objects;
    for (const entry of Object.values(output)) {
      if (entry.type !== "trs") continue;
      objects[entry.id] = entry;
      references.add(entry.id);
    }
  }
  if (!references.size) throw new AppError("mcenter-collection");
  const label = name.trim();
  objects[root] = { ...metadata, id: Number(root), name: label, type: "coll",
    gameengine: `RPG Maker ${game.engine}`, data: [...references] };
  return { ...parse(JSON.stringify(objects), game.engine, validate), root, name: label, local: true,
    components: { ids: dependencies.map(record => record.bundle.id), localRules: Boolean(localRules) } };
}
