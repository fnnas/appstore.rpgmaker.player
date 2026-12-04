import path from "node:path";
import { createHash } from "node:crypto";
import { inside, relativeAsset } from "./files.js";

export const OPEN_TYPES = ["html", "htm", "exe", "rpgproject", "rmmzproject", "rxproj", "rvproj", "rvproj2"];
const text = new TextDecoder("utf-8");
const PROJECT = new Map([
  ["rpgproject", "MV"], ["rmmzproject", "MZ"], ["rxproj", "XP"], ["rvproj", "VX"], ["rvproj2", "VX Ace"]
]);
const LEGACY = new Map([["rgssad", "XP"], ["rgss2a", "VX"], ["rgss3a", "VX Ace"]]);
const CORE = { MV: "rpg_core.js", MZ: "rmmz_core.js" };
const ext = name => path.extname(name).slice(1).toLowerCase();
function archiveKind(name) {
  if (/\.(?:7z|zip|rar)\.\d{3,}$|\.part\d+\.rar$|\.[rz]\d{2,3}$/i.test(name)) return "split";
  if (/\.(?:7z|zip|rar|tgz|tar(?:\.(?:gz|xz|bz2))?)$/i.test(name)) return "single";
  return null;
}
const editionMarkers = source => Object.entries({
  MZ: /\brmmz_(?:core|managers|objects|scenes)\.js\b/,
  MV: /\brpg_(?:core|managers|objects|scenes)\.js\b/
}).filter(([, pattern]) => pattern.test(source)).map(([engine]) => engine);

function localMain(value) {
  if (typeof value !== "string" || /^[\s/]|^[\w+.-]+:/.test(value)) return null;
  try {
    const main = decodeURIComponent(value.split(/[?#]/, 1)[0]).replace(/^\.\//, "");
    return ["html", "htm"].includes(ext(main)) ? relativeAsset(main) : null;
  } catch {
    return null;
  }
}

async function probe(scope, entry, boundary) {
  const key = (file, bytes) => scope.optional(file, bytes);
  const html = await key(entry, 1024 * 1024);
  if (!html) return null;
  const htmlText = text.decode(html);
  const seen = new Set(editionMarkers(htmlText));
  const entryDir = path.dirname(entry);
  const baseHref = /<base\b[^>]*\bhref\s*=\s*["']([^"']+)["']/i.exec(htmlText)?.[1];
  let scriptBase = entryDir;
  if (baseHref && !/^[\w+.-]+:|^[\\/]/.test(baseHref)) {
    const candidate = path.resolve(entryDir, baseHref.endsWith("/") ? baseHref : path.dirname(baseHref));
    if (inside(boundary, candidate)) scriptBase = candidate;
  }
  const roots = [scriptBase];
  for (const match of htmlText.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    const src = match[1].split(/[?#]/, 1)[0];
    if (/^[\w+.-]+:|^[\\/]/.test(src)) continue;
    const script = path.resolve(scriptBase, src);
    if (!inside(boundary, script)) continue;
    const isEngineScript = /(?:^|\/)js\/(?:r(?:pg|mmz)_|main\.js)/i.test(src);
    if (isEngineScript) {
      const root = path.dirname(path.dirname(script));
      if (!roots.includes(root)) roots.push(root);
    }
    if (path.basename(script) === "main.js") {
      const main = await key(script, 512 * 1024);
      if (main) for (const engine of editionMarkers(text.decode(main))) seen.add(engine);
    }
  }
  if (seen.size > 1) return { engines: [...seen] };
  let engine = [...seen][0];
  for (const root of roots) {
    const core = [];
    for (const [edition, filename] of Object.entries(CORE)) {
      if (await scope.type(path.join(root, "js", filename)) === "file") core.push(edition);
    }
    if (!engine && core.length > 1) return { engines: core };
    const version = engine ? (core.includes(engine) ? engine : null) : core.length === 1 ? core[0] : null;
    if (!version) continue;
    const data = await key(path.join(root, "data", "System.json"), 8 * 1024 * 1024);
    if (!data) { engine ??= version; continue; }
    try {
      const system = JSON.parse(text.decode(data));
      if (!system || typeof system.gameTitle !== "string") continue;
      return { engine: version, root, entry, title: system.gameTitle.trim().slice(0, 160) };
    } catch {
      engine ??= version;
    }
  }
  return engine ? { engine } : null;
}

export async function recognize(input, scope) {
  const inputKind = await scope.type(input);
  if (!inputKind) return { status: "missing" };
  const file = inputKind === "file" ? input : null;
  const archive = file && archiveKind(file);
  if (archive) return { status: "archive", split: archive === "split" };
  if (file && !OPEN_TYPES.includes(ext(file))) return { status: "unknown" };
  const direct = file ? path.dirname(file) : input;
  const candidates = [];
  const add = (entry, wrapper) => {
    if (!candidates.some(item => item.entry === entry)) candidates.push({ entry, wrapper });
  };
  // A right-click from inside a custom web directory can find a wrapper's manifest.
  for (let base = direct, depth = 0; depth < (file ? 8 : 1); depth++, base = path.dirname(base)) {
    if (!scope.contains(base)) break;
    const manifest = await scope.optional(path.join(base, "package.json"), 256 * 1024);
    if (manifest) {
      try {
        const entryName = localMain(JSON.parse(text.decode(manifest).replace(/^\uFEFF/, ""))?.main);
        if (entryName) {
          const entry = path.join(base, entryName);
          if (depth === 0 || entry === file || inside(path.dirname(entry), file)) add(entry, base);
        }
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    if (base === path.dirname(base)) break;
  }
  if (file && ["html", "htm"].includes(ext(file))) add(file, direct);
  add(path.join(direct, "index.html"), direct);
  add(path.join(direct, "www", "index.html"), direct);
  const seen = new Set();
  for (const { entry, wrapper } of candidates) {
    const found = await probe(scope, entry, wrapper);
    if (found?.entry) {
      if (file && ["html", "htm"].includes(ext(file)) && file !== entry) continue;
      const id = createHash("sha256").update(`${found.engine}\0${found.root}`).digest("hex").slice(0, 32);
      return { status: "playable", game: { ...found, wrapper, id, title: found.title || path.basename(wrapper) } };
    }
    if (found?.engine) seen.add(found.engine);
    for (const engine of found?.engines || []) seen.add(engine);
  }
  const entries = await scope.list(direct);
  const names = new Set(entries.filter(entry => entry.isFile()).map(entry => entry.name.toLowerCase()));
  for (const name of names) {
    const engine = PROJECT.get(ext(name)) || LEGACY.get(ext(name));
    if (engine) seen.add(engine);
  }
  for (const [suffix, edition] of [["rxdata", "XP"], ["rvdata", "VX"], ["rvdata2", "VX Ace"]]) {
    if (await scope.type(path.join(direct, "Data", `System.${suffix}`)) === "file") seen.add(edition);
  }
  if (names.has("rpg_rt.ldb") && names.has("rpg_rt.lmt")) seen.add("2000/2003");
  const ini = await scope.optional(path.join(direct, "Game.ini"), 64 * 1024);
  const rgss = ini && /^\s*Library\s*=\s*(?:.*[\\/])?RGSS([123])\d+[^\r\n]*\.dll\s*$/im.exec(text.decode(ini));
  if (rgss) seen.add({ 1: "XP", 2: "VX", 3: "VX Ace" }[rgss[1]]);
  if (seen.size > 1) return { status: "ambiguous", engines: [...seen] };
  if (!seen.size) {
    if (!file) {
      const contents = entries.filter(entry => !entry.name.startsWith(".") &&
        !(entry.isFile() && /\.(?:nfo|txt|md|url|sfv|sha256|sha512)$/i.test(entry.name)));
      const archives = contents.map(entry => entry.isFile() ? archiveKind(entry.name) : null);
      if (archives.length && archives.every(Boolean)) return { status: "archive", split: archives.includes("split") };
    }
    return { status: "unknown" };
  }
  const [engine] = seen;
  return { status: engine in CORE ? "incomplete" : "unsupported", engine };
}
