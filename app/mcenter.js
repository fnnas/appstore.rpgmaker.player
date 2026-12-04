import { createHash } from "node:crypto";
import { AppError } from "./files.js";
import { ruleFromMToolRow } from "./translation-rules-csv.js";

export const maxMCenterBytes = 1024 * 1024;
export const maxMCenterRules = 2048;
export const maxMCenterScripts = 12;
export const maxMCenterBundles = 12;
export const maxMCenterScriptBytes = 96 * 1024;
const maxScriptBytes = 256 * 1024;
const maxObjects = 300;
// Public MTool scripts #661 and #10665 open the desktop dialogue window.
const dialogueScriptDigests = new Set([
  "25c69678630f44e361e4a731ad4bff8ea9981af6348f39ec9425f5eca65967a3",
  "cb4fd24beaa0bf552bfd2ca7f9f2506d7432102213713db6fb477b1954df2058"
]);
// Public MTool script #44775 changes the desktop speed control to 5×.
const speedScriptDigest = "5f5c83ab0010de67a6a44f177b82830e41e3b29922ef205057d1ed4bf814fb58";
// These original slot scripts try both RGSS and V8, in spite of different headers.
const hybridScriptDigests = new Set([
  "77462d27e0e18a890000da93369477f291974f5139a35da322e7c6d9bbf10c53", // #234
  "0e5631cd84c5161ac7e34827608787d2c537f83e5dbc54932d93463e947af8ae", // #32705
  "bce943300e057b6b5839d7119db6567343262c06db507bb8d6dd7b9823e7e2e7" // #23932
]);
const disableLinkedScriptDigest = "8de9cacbd77ac1278c92f81e28da58bf2b2c9ebab5f61a8e270a2517ea7dee35"; // #47124
// #44737 declares @Evalv8 but its outer code uses the tool's v8Eval bridge.
const dialogueBridgeDigest = "07b2531f9d326bca04dc8e5a0a70f4ef2abb5708d27f0ee08d9a448817ec7f60";
const keyMapperScriptDigest = "a44f2599cb8d20278a91f187d30e30106b93d1eb375ec9337b9662263497c73a"; // #45915
const quickSaveScriptDigest = "0fe9ddeb3f4763d0b543827dd1c5a6d155fc8ca108212c64ad0129a02f493a64"; // #42381
// These public entries contain game plugins inside the desktop script template.
const pluginScripts = new Map([
  ["fa18047b4e852c601d2ca8e7becf15b93d6f64678be5a2467a96e9dbb50e3cca", "MessageHide"], // #33828
  ["f9b414d5c5e29ee39cdc376b6ac32fdbb410008f2df2e34187df3aa6a8742eda", "CustomKeyboardMapping"], // #34419
  ["0e7f413d8ecf995325d53ab50a17b4866a169579bdc5d2210617107a5e7b0164", "ZERO_TextSpeed"] // #33032
]);
const objectId = value => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const id = String(value);
  return /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id)) ? id : null;
};
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

function scriptHeaderTokens(code) {
  const lines = code.trimStart().split(/\r\n?|\n/, 66);
  const first = /^\/\/([^\r\n]*)$/.exec(lines[0])?.[1] || "";
  if (first.trim().toLowerCase() !== "==userscript==") {
    return new Set((first.match(/@[A-Za-z0-9_]+/g) || []).map(token => token.toLowerCase()));
  }
  const tokens = new Set();
  for (const line of lines.slice(1)) {
    const comment = /^[ \t]*\/\/(.*)$/.exec(line)?.[1]?.trim();
    if (comment === undefined) break;
    if (comment.toLowerCase() === "==/userscript==") return tokens;
    const token = /^(@[A-Za-z0-9_]+)(?=\s|$)/.exec(comment)?.[1];
    if (token) tokens.add(token.toLowerCase());
  }
  return new Set();
}

export const mcenterEngineMatches = (gameEngine, engine) => {
  const tag = gameEngine.trim();
  return tag === "" || tag === `RPG Maker ${engine}` || /^RPG Maker (?:MV\s*\/\s*MZ|MZ\s*\/\s*MV)$/.test(tag);
};

export function mcenterQuickSavePreference(key, value) {
  if (!["QuickSaveSystem_slot", "QuickSave_Tags", "STWS"].includes(key) ||
      typeof value !== "string" || Buffer.byteLength(value) > 256 * 1024) throw new AppError("mcenter-script");
  let parsed;
  try { parsed = JSON.parse(value.replace(/^\uFEFF/, "")); }
  catch { throw new AppError("mcenter-script"); }
  const slotValid = id => Number.isSafeInteger(id) && id >= 1 && id <= 1000;
  if (key === "QuickSaveSystem_slot" && slotValid(parsed)) return String(parsed);
  if (key === "STWS" && Number.isFinite(parsed?.w) && parsed.w >= 300 && parsed.w <= 1000 &&
      Number.isFinite(parsed?.h) && parsed.h >= 250 && parsed.h <= 800) return JSON.stringify({ w: parsed.w, h: parsed.h });
  if (key === "QuickSave_Tags" && Array.isArray(parsed?.tags) && parsed.tags.length <= 1000) {
    const ids = new Set();
    const tags = [];
    for (const tag of parsed.tags) {
      const star = tag?.star ?? 0;
      if (!slotValid(tag?.savefileId) || typeof tag.id !== "string" || !tag.id.length || tag.id.length > 64 ||
          ids.has(tag.id) || typeof tag.name !== "string" || !tag.name.trim() || tag.name.length > 160 ||
          !Number.isSafeInteger(star) || star < 0 || star > 5) throw new AppError("mcenter-script");
      ids.add(tag.id);
      tags.push({ id: tag.id, name: tag.name, savefileId: tag.savefileId, star });
    }
    return JSON.stringify({ tags });
  }
  throw new AppError("mcenter-script");
}

export function parseMCenter(text, engine, validate) {
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > maxMCenterBytes) throw new AppError("mcenter-format");
  let data;
  try { data = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { throw new AppError("mcenter-format"); }
  if (!isObject(data)) throw new AppError("mcenter-format");
  const entries = Object.entries(data);
  if (!entries.length || entries.length > maxObjects) throw new AppError("mcenter-format");
  let ruleBudget = maxMCenterRules;
  let scriptBudget = maxScriptBytes;
  const objects = [];
  for (const [id, entry] of entries) {
    if (!objectId(id) || !isObject(entry) || (entry.id !== undefined && objectId(entry.id) !== id) ||
        typeof entry.type !== "string") throw new AppError("mcenter-format");
    const type = ["coll", "trs", "script"].includes(entry.type) ? entry.type : "other";
    const name = typeof entry.name === "string" ? entry.name.slice(0, 150) : "";
    const gameEngine = typeof entry.gameengine === "string" ? entry.gameengine.slice(0, 160) : "";
    const compatible = mcenterEngineMatches(gameEngine, engine);
    const inspected = { id, type, name, gameEngine, compatible };
    if (type === "script") {
      const code = typeof entry.data === "string" ? entry.data.replace(/^\uFEFF/, "") : "";
      const bytes = Buffer.byteLength(code, "utf8");
      const tokens = scriptHeaderTokens(code);
      const direct = tokens.has("@evalv8");
      const digest = bytes <= maxMCenterScriptBytes ? createHash("sha256")
        .update(code.replace(/\r\n?/g, "\n").trim()).digest("hex") : null;
      const dialogue = direct && dialogueScriptDigests.has(digest);
      const speed = !direct && digest === speedScriptDigest;
      const plugin = !direct && pluginScripts.get(digest);
      const hybrid = hybridScriptDigests.has(digest);
      const disableLinked = !direct && digest === disableLinkedScriptDigest;
      const keyMapper = direct && digest === keyMapperScriptDigest;
      const quickSave = direct && digest === quickSaveScriptDigest;
      const uncommented = direct ? "" : code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/[^\r\n]*/gm, "");
      const bridge = digest === dialogueBridgeDigest || (!direct && /\bv8Eval\s*\(/.test(uncommented));
      const command = !direct && /^\s*tEnv\.MVClass\.MvMain\.instance\.pushScene\(\s*(['"])Scene_(Save|Load)\1\s*\)\s*;?\s*$/.exec(uncommented);
      const filter = !direct && !bridge && !command &&
        /\btEnv\.(?:Impl\.Translate\.instance\.getStrings|procTrsStrings)\s*=\s*(?:async\s+)?function\b/.test(uncommented);
      const preload = tokens.has("@apppreload") || tokens.has("@fnospreload");
      inspected.autoLoad = disableLinked || (!command && !dialogue && !speed && (tokens.has("@autoload") || preload));
      if (!compatible) inspected.scriptStatus = "engine";
      else if ((!direct && !bridge && !command && !filter && !speed && !plugin && !hybrid && !disableLinked) ||
        (preload && !direct) || (tokens.has("@beforetranslation") && !filter) ||
        (tokens.has("@globalautoload") && !disableLinked) || tokens.has("@evalrgss")) inspected.scriptStatus = "target";
      else if (!bytes || bytes > maxMCenterScriptBytes || bytes > scriptBudget) inspected.scriptStatus = "size";
      else {
        inspected.scriptStatus = "game";
        if (dialogue) inspected.scriptMode = "dialogue";
        if (speed) inspected.scriptMode = "speed";
        if (bridge) inspected.scriptMode = "bridge";
        if (hybrid) inspected.scriptMode = "hybrid";
        if (disableLinked) inspected.scriptMode = "disable-linked";
        if (keyMapper) inspected.scriptMode = "keymapper";
        if (quickSave) inspected.scriptMode = "quick-save";
        if (filter) inspected.scriptMode = "text";
        if (plugin) {
          inspected.scriptMode = "plugin";
          inspected.plugin = plugin;
        }
        if (command) {
          inspected.scriptMode = "command";
          inspected.scene = command[2].toLowerCase();
        }
        if (preload) inspected.timing = "preload";
        inspected.code = code;
        scriptBudget -= bytes;
      }
    } else if (type === "coll") {
      if (!Array.isArray(entry.data) || entry.data.length > maxObjects) throw new AppError("mcenter-format");
      inspected.children = [];
      for (const ref of entry.data) {
        if (ref === -1 || ref === "-1") continue;
        const child = objectId(ref);
        if (!child) throw new AppError("mcenter-format");
        inspected.children.push(child);
      }
    } else if (type === "trs") {
      const rules = [];
      let skipped = 0;
      const rows = Array.isArray(entry.data) ? entry.data : isObject(entry.data)
        ? Object.entries(entry.data).map(([find, replacement]) => ["", find, replacement]) : [];
      for (const row of rows) {
        if (Array.isArray(row) && row.length === 3 && row.every(value => value === "")) continue;
        if (ruleBudget <= 0) {
          skipped++;
          continue;
        }
        const parsed = ruleFromMToolRow(row);
        const normalized = parsed && validate([{ ...parsed, first: true }]);
        if (!normalized) { skipped++; continue; }
        rules.push(normalized[0]);
        ruleBudget--;
      }
      inspected.rules = rules;
      inspected.skipped = skipped;
    }
    objects.push(inspected);
  }
  return { id: createHash("sha256").update(text).digest("hex"), objects };
}

const compareRules = (a, b) => b.replacement.length - a.replacement.length || a.replacement.localeCompare(b.replacement);

export function selectMCenter(bundle, selected) {
  if (!Array.isArray(selected) || selected.length > maxObjects || new Set(selected).size !== selected.length) {
    throw new AppError("mcenter-selection");
  }
  const objects = new Map(bundle.objects.map(entry => [entry.id, entry]));
  if (!selected.every(id => typeof id === "string" && objects.has(id))) throw new AppError("mcenter-selection");
  const rules = [];
  const fixes = [];
  const visited = new Set();
  const missing = new Set();
  function visit(id) {
    if (visited.has(id)) return;
    visited.add(id);
    const object = objects.get(id);
    if (!object) { missing.add(id); return; }
    if (object.type === "coll") {
      for (const child of object.children) visit(child);
    } else if (object.type === "trs" && object.compatible) {
      fixes.push(object);
      rules.push(...object.rules);
    }
  }
  for (const id of selected) visit(id);
  rules.sort(compareRules);
  return { rules, fixes, missing: [...missing] };
}

export function selectMCenterScripts(bundle, selected) {
  if (!Array.isArray(selected) || selected.length > maxMCenterScripts || new Set(selected).size !== selected.length) {
    throw new AppError("mcenter-selection");
  }
  return selected.map(id => {
    const script = bundle.objects.find(object => object.id === id && object.type === "script");
    if (!script || script.scriptStatus !== "game" || typeof script.code !== "string") throw new AppError("mcenter-selection");
    return { id: script.id, name: script.name, code: script.code, autoLoad: script.autoLoad,
      ...(script.scriptMode ? { mode: script.scriptMode } : {}), ...(script.timing ? { timing: script.timing } : {}),
      ...(script.scene ? { scene: script.scene } : {}), ...(script.plugin ? { plugin: script.plugin } : {}) };
  });
}

export function describeMCenter(bundle, selected = [], scripts = []) {
  const { rules, missing } = selectMCenter(bundle, selected);
  const children = new Set(bundle.objects.flatMap(object => object.children || []));
  const roots = bundle.root ? [bundle.root] : bundle.objects.filter(object => !children.has(object.id)).map(object => object.id);
  return { id: bundle.id, name: bundle.name, local: bundle.local === true, components: bundle.components,
    catalogId: mcenterCatalogId(bundle), ...(bundle.sourceKind === "game" ? { bundled: true } : {}),
    selected, scripts, roots, missing, activeRules: rules.length,
    objects: bundle.objects.map(({ rules, code, ...object }) => rules ? { ...object, ruleCount: rules.length } : object) };
}

export function mcenterCatalogId(bundle) {
  if (!bundle || bundle.local || !bundle.root) return null;
  return bundle.sourceKind === "catalog" || bundle.sourceKind === undefined ? bundle.root : null;
}

export function describeMCenterUpdate(record, updated) {
  const previous = new Map(record.bundle.objects.map(item => [item.id, item]));
  const current = new Map(updated.objects.map(item => [item.id, item]));
  const selected = record.selected.filter(id => current.get(id)?.type === previous.get(id)?.type && current.has(id));
  const scripts = (record.scripts || []).filter(id => {
    const next = current.get(id);
    const last = previous.get(id);
    return next?.scriptStatus === "game" && next.code === last?.code &&
      next.autoLoad === last.autoLoad && next.scriptMode === last.scriptMode && next.timing === last.timing;
  });
  return { ...describeMCenter(updated, selected, scripts), updatedFrom: record.bundle.id };
}
export function createLocalMCenterScript(input, id, engine, validate) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const preload = input.timing === "preload";
  if (!name || name.length > 120 || /\p{C}/u.test(name) || typeof input.body !== "string" ||
      !input.body.trim() || Buffer.byteLength(input.body, "utf8") > maxMCenterScriptBytes - 30 ||
      typeof input.autoLoad !== "boolean" || ![undefined, "direct", "bridge", "command", "text", "dialogue", "speed", "plugin", "hybrid", "disable-linked", "keymapper", "quick-save"].includes(input.mode) ||
      (["command", "dialogue", "speed"].includes(input.mode) && input.autoLoad) || ![undefined, "ready", "preload"].includes(input.timing) ||
      (preload && (!input.autoLoad || (input.mode && input.mode !== "direct")))) {
    throw new AppError("mcenter-script");
  }
  const direct = !input.mode || input.mode === "direct";
  const header = `//${direct ? "@Evalv8" : ""}${preload ? " @AppPreload" : input.autoLoad ? " @AutoLoad" : ""}`;
  const source = { [id]: { id: Number(id), type: "script", name, gameengine: `RPG Maker ${engine}`,
    data: ["command", "dialogue", "speed", "plugin", "hybrid", "disable-linked", "keymapper", "quick-save"].includes(input.mode) ? input.body : `${header}\n${input.body}` } };
  const bundle = parseMCenter(JSON.stringify(source), engine, validate);
  if (bundle.objects[0].scriptStatus !== "game" ||
      (["command", "text", "dialogue", "speed", "plugin", "hybrid", "disable-linked", "keymapper", "quick-save"].includes(input.mode) && bundle.objects[0].scriptMode !== input.mode)) {
    throw new AppError("mcenter-script");
  }
  return { ...bundle, root: id, name, local: true };
}

export function resolveMCenterLibrary(records, withRuleSources = false) {
  const fixes = new Map();
  const scripts = new Map();
  for (const { bundle, selected, scripts: selectedScripts, scope } of records) {
    for (const fix of selectMCenter(bundle, selected).fixes) {
      fixes.set(fix.id, { fix, bundleName: bundle.name, scope });
    }
    for (const script of selectMCenterScripts(bundle, selectedScripts || [])) scripts.set(script.id, script);
  }
  const entries = [...fixes.values()].flatMap(({ fix, bundleName, scope }) => fix.rules.map((rule, index) => ({
    rule,
    source: withRuleSources ? { bundleName, scope, collectionId: fix.id, collectionName: fix.name, index: index + 1 } : null
  })));
  const size = [...scripts.values()].reduce((total, script) => total + Buffer.byteLength(script.code, "utf8"), 0);
  if (entries.length > maxMCenterRules || scripts.size > maxMCenterScripts || size > maxScriptBytes) {
    throw new AppError("mcenter-library-size", 413);
  }
  entries.sort((a, b) => compareRules(a.rule, b.rule));
  return { rules: entries.map(entry => entry.rule), scripts: [...scripts.values()],
    ...(withRuleSources ? { ruleSources: entries.map(entry => entry.source) } : {}) };
}

export function describeMCenterLibrary(records, currentId) {
  const current = currentId ? records.find(record => record.bundle.id === currentId) : records.at(-1);
  return {
    bundle: current ? describeMCenter(current.bundle, current.selected, current.scripts) : null,
    installed: records.map(({ bundle }) => ({ id: bundle.id, name: bundle.name }))
  };
}
