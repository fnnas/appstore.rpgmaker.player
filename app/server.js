import path from "node:path";
import { chmod, lstat, mkdir, realpath } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { RE2JS } from "re2js";
import { absolute, AppError, inside, relativeAsset } from "./files.js";
import { chosenGameCover, coverLimit, coverType, gameTitleImages } from "./cover.js";
import { exportMToolLockArchive, mtoolLockArchiveLimit, readMToolLockArchive } from "./mtool-lock-archive.js";
import { readMToolAutoSave, readMToolFontFamily, readMToolFontOffset } from "./mtool-preferences.js";
import { createLockVariableTools, importMToolLocks, lockPresetFits, mtoolLockFiles, mtoolLockLimit } from "./public/mtool-locks.js";
import { listMToolSaves, readMToolSave } from "./mtool-saves.js";
import { platformFileApi, gatewayUser, shareLocation, userScope } from "./platform.js";
import { createGalleryControls } from "./gallery.js";
import { createGameDataSearch } from "./game-data-search.js";
import { createGamepadMapping } from "./public/gamepad-mapping.js";
import { extractGameText } from "./game-text.js";
import { searchMapEvents } from "./game-map-events.js";
import { createListener } from "./listener.js";
import { createLocalMCenterScript, describeMCenter, describeMCenterLibrary, describeMCenterUpdate, maxMCenterBytes, maxMCenterRules,
  mcenterCatalogId, mcenterQuickSavePreference, parseMCenter, resolveMCenterLibrary, selectMCenterScripts } from "./mcenter.js";
import { createMCenterCatalog } from "./mcenter-catalog.js";
import { createMCenterTextFilters } from "./mcenter-text.js";
import { bundledMToolRecordFile, describeMToolLibraryTemplate, exportMToolLibraryBatch, exportMToolLibraryRecord, libraryHistory, listMToolLibraryRecords, maxMToolLibraryRecords,
  mtoolBatchArchiveLimit, mtoolLibraryArchiveLimit, packMToolLibraryFiles, parseMToolLibraryRecord, readMToolLibraryArchive,
  readMToolLibraryBatchArchive, readMToolLibraryCover, readMToolLibraryFolder, readMToolLibraryRecord,
  readMToolLibraryText } from "./mtool-library.js";
import { composeMCenterBundle, exportLocalMCenterRules, exportMCenterBundle } from "./mcenter-export.js";
import { createPlayPresetValidator } from "./play-preset.js";
import { recognize } from "./recognize.js";
import { createStore, findNativeSaves, MAX_SAVE, MAX_SLOT, readJson } from "./state.js";
import { isSaveSlot, maxProgressSlot } from "./save-slots.js";
import { createTranslator } from "./translator.js";
import { translationCacheRequest } from "./translation-cache.js";
import { extractGameTerms } from "./translation-terms.js";
import { createDialogueTextTools } from "./public/dialogue-text.js";
import { formatMessage, supportedLocales } from "./public/locale.js";
import { createMapImageTools } from "./map-image.js";
import { createMapCache } from "./map-cache.js";
import { createMapRoutePlanner } from "./map-route.js";
import { createPluginDialogueTools } from "./plugin-dialogue.js";
import { exportMToolRawBackup, exportMToolSaveArchive, importCurrentMToolBackup, importMToolSaveArchive, nativeSaveArchive, nativeZipLimit,
  readMToolRawComponent, readNativeSaveJson } from "./native-saves.js";
import { findMToolTranslationSource, importTranslationDocument, isMToolMetadata, readTranslationDocument, readTranslationSource,
  selectedTranslationEdits, translationEntries, translationSourceKey } from "./translation-file.js";
import { createTranslationCorrections, createTranslationRules } from "./translation-rules.js";
import { exportRulesCsv, importRulesCsv } from "./translation-rules-csv.js";

export const PREFIX = "/app/appstore-rpgmaker-player";
const PUBLIC = fileURLToPath(new URL("./public/", import.meta.url));
const rulePreview = createTranslationRules(pattern => RE2JS.compile(pattern));
const dialogueText = createDialogueTextTools();
const TYPE = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8", json: "application/json", png: "image/png", jpg: "image/jpeg",
  jpeg: "image/jpeg", svg: "image/svg+xml", avif: "image/avif", bmp: "image/bmp", webp: "image/webp",
  gif: "image/gif", ogg: "audio/ogg", m4a: "audio/mp4", wav: "audio/wav", mp3: "audio/mpeg",
  webm: "video/webm", mp4: "video/mp4", ttf: "font/ttf", otf: "font/otf", woff: "font/woff",
  woff2: "font/woff2", wasm: "application/wasm", csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8"
};
const EXTRA_ASSETS = new Set(["png_", "ogg_", "m4a_", "rpgmvp", "rpgmvo", "rpgmvm", "efkefc", "efk", "bin", "txt", "mjs", "opus", "flac"]);
const idPattern = /^[a-f0-9]{32}$/;
const security = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff"
};
const shellPolicy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "connect-src 'self'", "img-src 'self'",
  `frame-src 'self'`, "frame-ancestors 'self'", "form-action 'none'", "base-uri 'none'"
].join("; ");

function json(data, status = 200) {
  return Response.json(data, { status, headers: security });
}

function attachResponse(bytes, type) {
  return new Response(bytes, {
    headers: { ...security, "Content-Type": "application/octet-stream", "Content-Disposition": "attachment",
      "Content-Security-Policy": "default-src 'none'; sandbox", "X-Game-Mime": type }
  });
}

function requireRequestType(request, type) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if ((fetchSite && fetchSite !== "same-origin") ||
      request.headers.get("content-type")?.split(";")[0].toLowerCase() !== type) {
    throw new AppError("request", 403);
  }
}

async function requestBody(request, limit, code) {
  if (Number(request.headers.get("content-length")) > limit) throw new AppError(code, 413);
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        throw new AppError(code, 413);
      }
      if (value.byteLength) chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

async function payload(request, limit = MAX_SAVE + 65536) {
  requireRequestType(request, "application/json");
  const bytes = await requestBody(request, limit, "request");
  try {
    const result = JSON.parse(new TextDecoder().decode(bytes));
    if (!result || Array.isArray(result) || typeof result !== "object") throw new Error("expected object");
    return result;
  } catch {
    throw new AppError("request");
  }
}

const view = game => ({ id: game.id, title: game.displayTitle || game.title, engine: game.engine, directory: path.basename(game.wrapper),
  ...(game.displayTitle ? { originalTitle: game.title } : {}), tags: game.tags || [],
  ...(game.comment ? { comment: game.comment } : {}), ...libraryHistory(game.firstPlayedAt, game.lastPlayedAt) });

function gameBase(game) {
  return inside(game.root, game.entry) ? game.root : game.wrapper;
}

export function createHandler({
  api, games, state, publicDir = PUBLIC, access = () => null, gateway = true, store = createStore(state), translator = null,
  catalog = createMCenterCatalog()
}) {
  const runner = Bun.file(path.join(publicDir, "runner.js"));
  const runtimeTools = Bun.file(path.join(publicDir, "runtime-tools.js"));
  const regexEngine = Bun.file(new URL("./index.umd.js", import.meta.resolve("re2js")));
  async function scoped(uid, game) {
    const scope = userScope(api, uid, games, state);
    await scope.requireRead(game.root);
    await scope.requireRead(game.entry);
    return scope;
  }
  async function loadMToolLibraryTemplate(game, scope, source) {
    if (source?.kind === "upload") return { name: source.name, text: source.text };
    if (source?.kind !== "bundled" && source?.kind !== "nas") throw new AppError("request");
    const file = source.kind === "bundled" ? bundledMToolRecordFile(game, source.id) : absolute(source.path);
    if (!/\.gljson$/i.test(file)) throw new AppError("mtool-library-format");
    const text = await readMToolLibraryText(scope, file);
    if (text === null) throw new AppError("mtool-library-file", 404);
    return { file, name: path.basename(file), text };
  }
  async function extractGameCovers(uid, game, scope) {
    for await (const { number, image } of gameTitleImages(game, scope)) {
      await store.storeTitleImage(uid, game, number, image);
    }
  }
  async function translations(uid, game, scope, records, resolved) {
    const saved = await store.translations(uid, game);
    const rules = await store.translationRules(uid, game);
    const sourceId = translationSourceKey(saved.source);
    const terms = await store.translationTerms(uid, game, sourceId);
    const profile = await store.translationProfile(uid, game);
    const mcenter = records ?? await store.mcenter(uid, game);
    const { runtime } = resolved ?? await resolveGameMCenter(uid, game, scope, mcenter);
    const additions = mcenter.length || runtime.rules.length ? { mcenterRules: runtime.rules } : {};
    const editCount = selectedTranslationEdits(saved).length;
    if (editCount) additions.editCount = editCount;
    if (saved.clearedEdits?.sourceId === sourceId && Array.isArray(saved.clearedEdits.entries) && saved.clearedEdits.entries.length) {
      additions.undoClearCount = saved.clearedEdits.entries.length;
    }
    if (profile) additions.liveProfile = profile;
    const filterIds = runtime.scripts.filter(script => script.mode === "text").map(script => script.id);
    if (filterIds.length) additions.mcenterFilterIds = filterIds;
    if (!saved.source) return { enabled: saved.enabled, entries: saved.entries, rules, ...(terms.length ? { terms } : {}), ...additions };
    const { kind, path: location, name } = saved.source;
    let base = [];
    let sourceError;
    try {
      base = kind === "nas" ? await readTranslationSource(scope, location) : saved.source.entries;
    } catch (error) {
      sourceError = error.code || "translation-format";
    }
    return { enabled: saved.enabled, source: { kind, path: location, name }, sourceId, sourceError, rules,
      ...(kind === "upload" ? { sourceRevision: saved.source.revision ?? null } : {}), ...(terms.length ? { terms } : {}),
      ...additions,
      entries: [...new Map([...base, ...selectedTranslationEdits(saved)])] };
  }
  async function loadMCenter(source, game, scope) {
    if (source?.kind === "catalog") {
      const downloaded = await catalog.download(source.id);
      return { ...parseMCenter(downloaded.text, game.engine, rulePreview.validate),
        name: downloaded.name, root: downloaded.root, sourceKind: "catalog" };
    }
    if (source?.kind === "upload") {
      const name = source.name;
      if (typeof name !== "string" || !/^[^\\/\x00-\x1f]{1,235}\.json$/i.test(name)) throw new AppError("mcenter-format");
      return { ...parseMCenter(source.text, game.engine, rulePreview.validate), name };
    }
    if (source?.kind !== "game") throw new AppError("mcenter-format");
    const name = "CollData.json";
    for (const directory of new Set([game.root, game.wrapper])) {
      const file = path.join(directory, name);
      if (await scope.type(file) !== "file") continue;
      const bytes = await scope.read(file, maxMCenterBytes);
      let text;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch { throw new AppError("mcenter-format"); }
      return { ...parseMCenter(text, game.engine, rulePreview.validate), name, sourceKind: "game" };
    }
    throw new AppError("mcenter-file", 404);
  }
  async function resolveGameMCenter(uid, game, scope, records, withRuleSources = false) {
    const shared = await store.mcenter(uid, game, "shared");
    const enabled = await store.mcenterGameEnabled(uid, game);
    const status = { enabled, activeRules: 0 };
    const pinned = records.some(record => record.bundle.sourceKind === "game");
    let bundle;
    if (enabled || pinned) {
      try { bundle = await loadMCenter({ kind: "game" }, game, scope); }
      catch (error) {
        if (error.code !== "mcenter-file") status.error = error.code || "mcenter-format";
      }
    }
    const tagged = (records, location) => withRuleSources ? records.map(record => ({ ...record, scope: location })) : records;
    const matching = records.filter(record => record.bundle.sourceKind !== "game" || record.bundle.id === bundle?.id);
    const activeGameRecords = tagged(matching, "game");
    let active = [...tagged(shared, "shared"), ...activeGameRecords];
    let installed;
    try { installed = resolveMCenterLibrary(active, withRuleSources); }
    catch (error) {
      if (error.code !== "mcenter-library-size") throw error;
      active = activeGameRecords;
      installed = resolveMCenterLibrary(active, withRuleSources);
      status.sharedError = error.code;
    }
    if (bundle) status.name = bundle.name;
    if (pinned) {
      status.installed = activeGameRecords.some(record => record.bundle.sourceKind === "game");
      if (!status.installed) {
        if (bundle) status.updateAvailable = true;
        else status.sourceUnavailable = true;
      }
      return { runtime: installed, status };
    }
    if (!enabled || !bundle) return { runtime: installed, status };
    if (active.some(record => record.bundle.id === bundle.id)) {
      status.installed = true;
      return { runtime: installed, status };
    }
    const summary = describeMCenter(bundle);
    const roots = summary.roots.length ? summary.roots : bundle.objects.map(entry => entry.id);
    const { activeRules } = describeMCenter(bundle, roots);
    if (!activeRules) return { runtime: installed, status };
    try {
      // Installed choices take precedence when an object ID also exists in the directory.
      const bundled = { bundle, selected: roots, scripts: [], scope: "bundled" };
      const runtime = resolveMCenterLibrary([bundled, ...active], withRuleSources);
      status.activeRules = activeRules;
      return { runtime, status };
    } catch (error) {
      if (error.code !== "mcenter-library-size") throw error;
      status.error = error.code;
      return { runtime: installed, status };
    }
  }
  async function hasMCenterLinkedPolicy(uid, game) {
    const records = await store.mcenter(uid, game);
    const shared = await store.mcenter(uid, game, "shared");
    if (![...records, ...shared].some(record => record.scripts?.length)) return false;
    const scope = userScope(api, uid, games, state);
    const { runtime } = await resolveGameMCenter(uid, game, scope, records);
    return runtime.scripts.some(script => script.mode === "disable-linked" && script.autoLoad);
  }

  async function serve(request) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(`${PREFIX}/`) && url.pathname !== PREFIX) throw new AppError("route", 404);
    const route = url.pathname.slice(PREFIX.length) || "/";
    const { method } = request;
    if (gateway && method === "GET" && route === "/health") return new Response(null, { status: 204, headers: security });
    const listener = access();
    if (!gateway && method === "POST" && route === "/api/connect") {
      const cookie = listener.redeem((await payload(request)).ticket);
      return Response.json({}, { headers: { ...security, "Set-Cookie": cookie } });
    }
    const localeAsset = supportedLocales.find(locale => route === `/locales/${locale}.json`);
    const publicShell = !gateway && method === "GET" && (localeAsset || ["/", "/open", "/style.css", "/shell.js", "/game-tools.js", "/gamepad-mapping.js", "/touch-layout.js", "/mtool-locks.js",
      "/dialogue-text.js", "/translation-protection.js", "/translation-languages.js", "/mcenter-filters.js", "/icon.png",
      "/locale.js", "/ui-language.js"].includes(route));
    const uid = gateway ? gatewayUser(request.headers) : publicShell ? null : listener.identity(request);
    const isAdmin = gateway && request.headers.get("x-trim-isadmin") === "true";
    if (method === "GET" && route === "/api/access") {
      return json({ gateway, isAdmin, listener: listener?.inspect(), translationService: Boolean(translator) });
    }
    if (gateway && listener && method === "POST" && route === "/api/listener") {
      if (!isAdmin) throw new AppError("authorization", 403);
      return json(await listener.update(await payload(request)));
    }
    if (gateway && listener && method === "POST" && route === "/api/listener-ticket") {
      await payload(request);
      return json({ ticket: listener.ticket(uid), listener: listener.inspect() });
    }
    if (method === "GET" && route === "/runner") {
      const nonce = crypto.randomUUID().replaceAll("-", "");
      const csp = [
        "sandbox allow-scripts", "default-src 'none'",
        `script-src 'nonce-${nonce}' blob: 'unsafe-eval'`,
        "style-src 'unsafe-inline' blob:", "connect-src blob: data:", "media-src blob: data:",
        "img-src blob: data:", "font-src blob: data:", "frame-src 'none'", "frame-ancestors 'self'",
        "worker-src blob:", "object-src 'none'", "form-action 'none'", "base-uri 'none'"
      ].join("; ");
      const body = `${await regexEngine.text()}\n(() => {\nconst maxMCenterRules = ${maxMCenterRules};\n${formatMessage.toString()}\n${createDialogueTextTools.toString()}\n${createPluginDialogueTools.toString()}\n${createMapImageTools.toString()}\n${createMapCache.toString()}\n${createMapRoutePlanner.toString()}\n${createGalleryControls.toString()}\n${createGameDataSearch.toString()}\n${createGamepadMapping.toString()}\n${createLockVariableTools.toString()}\n${lockPresetFits.toString()}\n${createMCenterTextFilters.toString()}\n${createPlayPresetValidator.toString()}\n${createTranslationRules.toString()}\n${createTranslationCorrections.toString()}\n${await runtimeTools.text()}\n${await runner.text()}\n})();`
        .replaceAll(/<\/script/gi, "<\\/script");
      return new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><script nonce="${nonce}">${body}</script></body></html>`, {
        headers: { ...security, "Content-Type": TYPE.html, "Content-Security-Policy": csp }
      });
    }
    const staticFiles = {
      "/": "index.html", "/open": "index.html", "/callback": "callback.html", "/callback.js": "callback.js",
      "/shell.js": "shell.js", "/game-tools.js": "game-tools.js", "/gamepad-mapping.js": "gamepad-mapping.js", "/touch-layout.js": "touch-layout.js", "/style.css": "style.css", "/trim-web-app.js": "trim-web-app.js",
      "/icon.png": "../ui/images/icon_64.png", "/dialogue-text.js": "dialogue-text.js",
      "/translation-protection.js": "translation-protection.js", "/translation-languages.js": "translation-languages.js",
      "/mcenter-filters.js": "mcenter-filters.js", "/mtool-locks.js": "mtool-locks.js",
      "/locale.js": "locale.js", "/ui-language.js": "ui-language.js"
    };
    const staticFile = localeAsset ? `locales/${localeAsset}.json` : Object.hasOwn(staticFiles, route) ? staticFiles[route] : null;
    if (method === "GET" && staticFile) {
      const file = Bun.file(path.join(publicDir, staticFile));
      if (!await file.exists()) throw new AppError("route", 404);
      return new Response(file, {
        headers: { ...security, "Content-Type": TYPE[path.extname(staticFile).slice(1)], "Content-Security-Policy": shellPolicy }
      });
    }
    if (method === "GET" && route === "/api/library") {
      const entries = await store.list(uid);
      return json({ games: Object.values(entries).map(view), lastPlayed: await store.lastPlayed(uid, entries),
        ...await store.librarySettings(uid) });
    }
    if (method === "POST" && route === "/api/library-settings") {
      return json(await store.setLibraryView(uid, (await payload(request)).viewMode));
    }
    if (route === "/api/backup-library") {
      const gameId = url.searchParams.get("game");
      if (method === "GET" && !gameId) return json({ games: await store.backupLibrary(uid) });
      const target = await store.backupGame(uid, gameId);
      if (!target) throw new AppError("game", 404);
      const { game, registered } = target;
      const id = url.searchParams.get("id");
      if (method === "GET") {
        if (id && url.searchParams.get("format") === "mtool") {
          const slot = url.searchParams.get("slot");
          const backup = await store.downloadBackup(uid, game, id);
          const zip = exportMToolSaveArchive(backup.snapshot.slots, game.engine, slot);
          return new Response(zip, { headers: { ...security, "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename="MTool-${game.engine}-${slot}.zip"` } });
        }
        return id ? json(await store.downloadBackup(uid, game, id)) : json({ ...await store.listBackups(uid, game), registered });
      }
      if (method === "POST") {
        const body = await payload(request);
        if (body.action === "remove") await store.removeBackup(uid, game, body.id);
        else {
          if (!registered) throw new AppError("backup-game-archived", 409);
          if (body.action === "restore") await store.restoreBackup(uid, game, body.id, body.revision, body.members);
          else if (body.action === "create") return json({ id: await store.createBackup(uid, game, body.label) });
          else throw new AppError("request");
        }
        return json({});
      }
      throw new AppError("route", 404);
    }
    if (method === "POST" && route === "/api/mtool-library") {
      const contentType = request.headers.get("content-type");
      const format = contentType?.split(";")[0].toLowerCase();
      function preview(zip) {
        const { records, skipped } = readMToolLibraryBatchArchive(zip);
        return json({ records, skipped, digest: createHash("sha256").update(zip).digest("hex") });
      }
      if (format === "application/zip") {
        requireRequestType(request, "application/zip");
        return preview(await requestBody(request, mtoolBatchArchiveLimit, "mtool-library-format"));
      }
      let body, zip;
      if (format === "multipart/form-data") {
        requireRequestType(request, format);
        if (request.headers.get("x-rpgmaker-library-archive") !== "1") throw new AppError("request", 403);
        const bytes = await requestBody(request, nativeZipLimit, "mtool-library-format");
        try {
          const form = await new Response(bytes, { headers: { "Content-Type": contentType } }).formData();
          const archives = form.getAll("archive");
          const files = form.getAll("file");
          const selections = form.getAll("selection");
          if (archives.length > 1 || (archives.length && files.length)) throw new Error();
          if (files.length) {
            zip = await packMToolLibraryFiles(files);
            if (!selections.length) return preview(zip);
          } else {
            if (!(archives[0] instanceof Blob) || archives[0].size > mtoolBatchArchiveLimit) throw new Error();
            zip = Buffer.from(await archives[0].arrayBuffer());
          }
          if (selections.length !== 1 || typeof selections[0] !== "string") throw new Error();
          body = JSON.parse(selections[0]);
          if (body?.kind !== "apply" && body?.kind !== "export") throw new Error();
        } catch (error) {
          if (error instanceof AppError) throw error;
          throw new AppError("mtool-library-format");
        }
      } else body = await payload(request);
      const scope = userScope(api, uid, games, state);
      if (body.kind === "folder") {
        const directory = absolute(body.path);
        await scope.requireRead(directory);
        return json(await readMToolLibraryFolder(directory, scope));
      }
      if (body.kind === "files") {
        if (!Array.isArray(body.files) || body.files.length > maxMToolLibraryRecords) throw new AppError("mtool-library-format");
        const records = [];
        let skipped = 0;
        for (const [sourceIndex, file] of body.files.entries()) {
          if (typeof file?.name !== "string" || !/^[^/\\\p{C}]{1,240}\.gljson$/iu.test(file.name)) {
            skipped++;
            continue;
          }
          try {
            const record = describeMToolLibraryTemplate(file.text, file.name);
            if (record.directory || record.displayTitle || record.tags.length || record.comment) {
              records.push({ ...record, name: file.name, cover: false, sourceIndex });
            }
            else skipped++;
          } catch (error) {
            if (error.code !== "mtool-library-format") throw error;
            skipped++;
          }
        }
        return json({ records, skipped });
      }
      if (body.kind === "targets") {
        if (!Array.isArray(body.directories) || body.directories.length > maxMToolLibraryRecords ||
          !body.directories.every(name => typeof name === "string" && name.length <= 120)) throw new AppError("request");
        const directory = absolute(body.path);
        await scope.requireRead(directory);
        const expected = new Set(body.directories.map(name => name.normalize("NFC").toLowerCase()));
        const names = (await scope.list(directory)).filter(entry => entry.isDirectory() &&
          expected.has(entry.name.normalize("NFC").toLowerCase())).slice(0, maxMToolLibraryRecords);
        const candidates = names.map(entry => path.join(directory, entry.name));
        if (expected.has(path.basename(directory).normalize("NFC").toLowerCase())) candidates.unshift(directory);
        const gamesFound = new Map();
        for (const candidate of candidates) {
          const result = await recognize(candidate, scope);
          if (result.status === "playable") gamesFound.set(result.game.id, { ...view(result.game), path: candidate });
        }
        return json({ games: [...gamesFound.values()] });
      }
      if (body.kind === "apply" || body.kind === "export") {
        const exporting = body.kind === "export";
        if (!Array.isArray(body.selections) || !body.selections.length || body.selections.length > maxMToolLibraryRecords ||
          !body.selections.every(item => typeof item?.id === "string" && idPattern.test(item.id)) ||
          new Set(body.selections.map(item => item.id)).size !== body.selections.length) throw new AppError("library-metadata");
        let archiveRecords, pictures, templates;
        if (zip) {
          if (body.digest !== createHash("sha256").update(zip).digest("hex")) throw new AppError("mtool-library-match", 409);
          const recordIds = body.selections.map(item => item.recordId);
          if (!recordIds.every(id => typeof id === "string" && id.length <= 240) ||
              new Set(recordIds).size !== recordIds.length) throw new AppError("mtool-library-format");
          const covers = new Set(exporting ? recordIds : body.selections.filter(item => item.cover === true).map(item => item.recordId));
          const archive = readMToolLibraryBatchArchive(zip, covers, exporting ? new Set(recordIds) : undefined);
          archiveRecords = new Map(archive.records.map(record => [record.id, record]));
          pictures = archive.pictures;
          templates = archive.templates;
          if (!recordIds.every(id => archiveRecords.has(id))) throw new AppError("mtool-library-match", 409);
        }
        const existing = await store.list(uid);
        if (exporting) {
          async function* entries() {
            for (const { id, recordId, source } of body.selections) {
              const game = existing[id];
              if (!game) throw new AppError("mtool-library-match", 409);
              if (zip && !templates.has(recordId)) throw new AppError("mtool-library-format");
              await scope.requireRead(game.root);
              await scope.requireRead(game.entry);
              const template = zip ? templates.get(recordId) : await loadMToolLibraryTemplate(game, scope, source);
              const savedCover = await store.cover(uid, game);
              let picture = savedCover?.data ? Buffer.from(savedCover.data, "base64") : pictures?.get(recordId);
              if (!picture && template.file) {
                const record = parseMToolLibraryRecord(template.text, template.name);
                picture = (await readMToolLibraryCover(scope, template.file, record))?.bytes;
              }
              yield { game, template, picture };
            }
          }
          const result = await exportMToolLibraryBatch(entries());
          return new Response(result, { headers: { ...security, "Content-Type": "application/zip",
            "Content-Disposition": 'attachment; filename="MTool-gameLib.zip"' } });
        }
        const targets = [];
        for (const item of body.selections) {
          let game;
          if (existing[item.id]) {
            await scope.requireRead(existing[item.id].root);
            await scope.requireRead(existing[item.id].entry);
          } else {
            const location = absolute(item.path);
            await scope.requireRead(location);
            const result = await recognize(location, scope);
            if (result.status !== "playable" || result.game.id !== item.id) throw new AppError("mtool-library-match", 409);
            game = result.game;
          }
          const record = archiveRecords ? archiveRecords.get(item.recordId) : item;
          targets.push({ id: item.id, game, displayTitle: record.displayTitle, tags: record.tags, comment: record.comment,
            firstPlayedAt: record.firstPlayedAt, lastPlayedAt: record.lastPlayedAt });
        }
        const result = await store.importLibraryMetadata(uid, targets);
        const covers = body.selections.filter(item => zip ? item.cover === true : typeof item.coverRecord === "string");
        if (!covers.length) return json(result);
        const registered = await store.list(uid);
        let importedCovers = 0;
        for (const item of covers) {
          try {
            // Read the exact companion of the selected MTool record with the current request's ACL.
            let bytes = pictures?.get(item.recordId);
            if (!zip) {
              const file = absolute(item.coverRecord);
              bytes = (await readMToolLibraryCover(scope, file, await readMToolLibraryRecord(scope, file)))?.bytes;
            }
            if (!bytes || !registered[item.id]) continue;
            if (await store.setCover(uid, registered[item.id], { action: "upload", data: bytes.toString("base64"), keepExisting: true })) {
              importedCovers++;
            }
          } catch (error) {
            if (!(error instanceof AppError) && !error.code) throw error;
          }
        }
        return json({ ...result, importedCovers, skippedCovers: covers.length - importedCovers });
      }
      throw new AppError("request");
    }
    if (method === "POST" && route === "/api/add") {
      const source = absolute((await payload(request)).path);
      const scope = userScope(api, uid, games, state);
      await scope.requireRead(source);
      const result = await recognize(source, scope);
      if (result.status !== "playable") return json(result);
      await store.register(uid, result.game);
      await extractGameCovers(uid, result.game, scope);
      return json({ status: "playable", game: view(result.game) });
    }
    if (method === "POST" && route === "/api/scan") {
      await payload(request);
      const scope = userScope(api, uid, games, state);
      await scope.requireRead(games);
      const results = [];
      for (const entry of (await scope.list(games)).filter(entry => entry.isDirectory()).slice(0, 300)) {
        const result = await recognize(path.join(games, entry.name), scope);
        if (result.status === "playable") await store.register(uid, result.game);
        else if (result.status !== "unknown") results.push({ directory: entry.name, ...result });
      }
      return json({ results, games: Object.values(await store.list(uid)).map(view) });
    }
    const match = /^\/api\/game\/([a-f0-9]{32})\/(session|played|delete|asset|save|save-inspector|import|settings|metadata|mtool-library|mtool-saves|location|controls|touch-layout|cover|font|lock-preset|play-preset|timed-autosave|backups|native-saves|translations|translation-source|translation-replace|translation-rules|translation-cache|translation-terms|text|translate|audio|map-events|mcenter)$/.exec(route);
    if (!match) throw new AppError("route", 404);
    const [, id, action] = match;
    if (!idPattern.test(id)) throw new AppError("game", 404);
    const game = (await store.list(uid))[id];
    if (!game) throw new AppError("game", 404);
    if (action === "settings" && method === "GET") {
      await extractGameCovers(uid, game, userScope(api, uid, games, state));
      const touchProfiles = await store.touchProfiles(uid, game);
      return json({ ...await store.info(uid, game), resourceWhitelist: game.resourceWhitelist !== false,
        missingImageFallback: game.missingImageFallback === true,
        missingAudioFallback: game.missingAudioFallback === true,
        preferLibraryTranslation: game.preferLibraryTranslation === true,
        fontName: (await store.font(uid, game))?.name || null, fontFamily: await store.fontFamily(uid, game),
        controls: await store.controls(uid, game),
        touchProfiles, touchLayout: touchProfiles.profiles.find(profile => profile.id === touchProfiles.activeId)?.layout ?? null,
        customCover: Boolean(await store.cover(uid, game)), displayTitle: game.displayTitle || "", tags: game.tags || [],
        comment: game.comment || "" });
    }
    if (action === "metadata" && method === "POST") return json(view(await store.setLibraryMetadata(uid, id, await payload(request))));
    if (action === "backups" && method === "GET") {
      if (url.searchParams.has("id")) {
        return json(await store.downloadBackup(uid, game, url.searchParams.get("id")));
      }
      return json(await store.listBackups(uid, game));
    }
    if (action === "backups" && method === "POST") {
      const body = await payload(request);
      if (body.action === "policy") return json(await store.setBackupPolicy(uid, game, body.autoBackup));
      if (body.action === "linked-policy") {
        if (body.linked === true && await hasMCenterLinkedPolicy(uid, game)) {
          return json({ ...await store.setLinkedBackup(uid, game, false), forced: true });
        }
        return json(await store.setLinkedBackup(uid, game, body.linked));
      }
      if (body.action === "mcenter-linked") {
        if (!await hasMCenterLinkedPolicy(uid, game)) throw new AppError("mcenter-selection");
        return json(await store.setLinkedBackup(uid, game, false));
      }
      if (body.action === "create") return json({ id: await store.createBackup(uid, game, body.label) });
      if (body.action === "import") return json({ id: await store.importBackup(uid, game, body.backup || {}) });
      if (body.action === "remove") await store.removeBackup(uid, game, body.id);
      else if (body.action === "restore") await store.restoreBackup(uid, game, body.id, body.revision, body.members);
      else throw new AppError("request");
      return json({});
    }
    if (action === "settings" && method === "POST") {
      return json(await store.setResourceSettings(uid, id, await payload(request)));
    }
    if (action === "delete" && method === "POST") {
      await payload(request);
      await store.remove(uid, id);
      return json({});
    }
    const scope = await scoped(uid, game);
    if (action === "save-inspector" && method === "GET") {
      const backup = url.searchParams.get("backup");
      const { slots } = backup === null ? await store.read(uid, game) : (await store.downloadBackup(uid, game, backup)).snapshot;
      const names = Object.keys(slots).filter(key => isSaveSlot(key, game.engine));
      const slot = url.searchParams.get("slot");
      if (slot === null) return json({ slots: names });
      if (!names.includes(slot)) throw new AppError("mtool-save-file", 404);
      const entry = readNativeSaveJson(slots[slot], game.engine, slot);
      if (!entry) throw new AppError("mtool-save-format");
      const name = { config: "Config", global: "GlobalInfo" }[slot] || slot;
      return new Response(entry.text, { headers: { ...security, "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}.json"` } });
    }
    if (action === "save-inspector" && method === "POST") {
      if (url.searchParams.get("action") === "read-current") {
        const component = url.searchParams.get("component") ?? "contents";
        if (!["contents", "config", "global"].includes(component)) throw new AppError("request");
        const zipped = request.headers.get("content-type")?.split(";")[0].toLowerCase() === "application/zip";
        requireRequestType(request, zipped ? "application/zip" : "application/octet-stream");
        const limit = zipped ? nativeZipLimit : (component === "contents" ? 16 : 2) * 1024 * 1024;
        const bytes = await requestBody(request, limit, "save-size");
        const name = { contents: "Contents", config: "Config", global: "GlobalInfo" }[component];
        return new Response(readMToolRawComponent(bytes, game.engine, component, zipped), { headers: {
          ...security, "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.json"`
        } });
      }
      const body = await payload(request);
      const { action: step, revision, after = -1 } = body;
      if (step === "export-current") return new Response(exportMToolRawBackup(body, game.engine), { headers: {
        ...security, "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="MTool-${game.engine}-Raw.zip"`
      } });
      if (step === "backup-current" || step === "backup-timed") {
        const files = await importCurrentMToolBackup(body, game, scope, MAX_SLOT, MAX_SAVE);
        const context = { mapName: body.mapName, playtime: body.playtime };
        if (step === "backup-timed") return json(await store.importNativeBackup(uid, game, files, "游玩自动备份", true, context));
        return json({ id: await store.importNativeBackup(uid, game, files, "游玩进度快照", false, context) });
      }
      if (!Number.isInteger(after) || after < -1 || after > maxProgressSlot) throw new AppError("request");
      if (step === "preview-index") return json(await store.inspectSaveIndex(uid, game, scope, after));
      if (step === "repair-index") return json(await store.repairSaveIndex(uid, game, scope, revision, after));
      throw new AppError("request");
    }
    if (action === "mtool-saves" && method === "POST") {
      const { action: step, directory, id, remember, saved } = await payload(request);
      if (step === "list") {
        if (!remember && !saved) return json(await listMToolSaves(game, scope, directory));
        if (remember === true && typeof directory === "string" && !saved) {
          const selected = absolute(directory);
          await scope.requireRead(selected);
          if (await scope.type(selected) !== "directory") throw new AppError("mtool-backup-directory", 404);
          const result = await listMToolSaves(game, scope, selected);
          await store.saveMToolBackupDirectory(uid, game, selected);
          return json({ ...result, directory: selected });
        }
        if (saved === true && directory === undefined && !remember) {
          const selected = await store.mtoolBackupDirectory(uid, game);
          if (!selected || await scope.type(selected) !== "directory") throw new AppError("mtool-backup-directory", 404);
          return json({ ...await listMToolSaves(game, scope, selected), directory: selected });
        }
        throw new AppError("request");
      }
      if (step === "forget-directory") {
        await store.saveMToolBackupDirectory(uid, game, null);
        return json({});
      }
      if (step === "read-current") {
        const { bytes } = await readMToolSave(game, scope, directory, id);
        return new Response(readMToolRawComponent(bytes, game.engine, "contents", true), { headers: {
          ...security, "Content-Type": "application/json; charset=utf-8", "Content-Disposition": 'attachment; filename="Contents.json"'
        } });
      }
      if (step === "import") {
        const { bytes, label } = await readMToolSave(game, scope, directory, id);
        const files = await importMToolSaveArchive(bytes, game, scope, MAX_SLOT, MAX_SAVE);
        return json({ id: await store.importNativeBackup(uid, game, files, label) });
      }
      throw new AppError("request");
    }
    if (action === "native-saves" && method === "GET") {
      const { slots } = await store.read(uid, game);
      if (!Object.keys(slots).length) throw new AppError("backup-empty", 409);
      const mtool = url.searchParams.get("format") === "mtool";
      const slot = url.searchParams.get("slot");
      const zip = mtool ? exportMToolSaveArchive(slots, game.engine, slot) : nativeSaveArchive(slots, game.engine);
      const filename = mtool ? `MTool-${game.engine}-${slot}.zip` : `RPG-Maker-${game.engine}-save.zip`;
      return new Response(zip, { headers: {
        ...security, "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${filename}"`
      } });
    }
    if (action === "native-saves" && method === "POST") {
      let files;
      if (request.headers.get("content-type")?.split(";")[0].toLowerCase() === "application/zip") {
        requireRequestType(request, "application/zip");
        const zip = await requestBody(request, nativeZipLimit, "save-size");
        files = await importMToolSaveArchive(zip, game, scope, MAX_SLOT, MAX_SAVE);
      } else {
        ({ files } = await payload(request));
      }
      return json({ id: await store.importNativeBackup(uid, game, files) });
    }
    if (action === "played" && method === "POST") {
      await payload(request);
      return json(await store.markPlayed(uid, id));
    }
    if (action === "location" && method === "GET" && gateway) {
      const directory = await scope.type(game.wrapper) === "directory" ? game.wrapper : game.root;
      return json({ path: directory });
    }
    if (action === "cover" && method === "GET") {
      const layer = url.searchParams.get("layer");
      if (layer !== null && layer !== "1" && layer !== "2") throw new AppError("request");
      const saved = await store.cover(uid, game);
      const custom = saved && Buffer.from(saved.data, "base64");
      const customType = custom && coverType(custom);
      let image;
      if (customType) {
        image = layer === "2" ? null : custom;
      } else {
        for await (const title of gameTitleImages(game, scope, layer ? [Number(layer)] : undefined)) {
          image = await store.storeTitleImage(uid, game, title.number, title.image);
          if (image) break;
        }
      }
      return new Response(image ?? null, { status: image ? 200 : 204, headers: {
        ...security, "Content-Type": customType || TYPE.png, "Content-Security-Policy": "default-src 'none'; sandbox"
      } });
    }
    if (action === "cover" && method === "POST") {
      const options = await payload(request);
      if (options.action === "select") {
        const file = absolute(options.path);
        if (!inside(game.wrapper, file) || file === game.wrapper) throw new AppError("authorization", 403);
        let image;
        try { image = await chosenGameCover(game, scope, file); }
        catch (error) {
          if (error.code !== "too-large") throw error;
          throw new AppError("cover-size", 413);
        }
        if (!image) throw new AppError("cover-format");
        return json({ customCover: await store.setCover(uid, game, { action: "upload", data: image.toString("base64") }) });
      }
      return json({ customCover: await store.setCover(uid, game, options) });
    }
    if (action === "mtool-library" && method === "GET") {
      const fromBundle = url.searchParams.get("cover");
      const fromFile = url.searchParams.get("cover-file");
      if (fromBundle === null && fromFile === null) return json({ records: await listMToolLibraryRecords(game, scope) });
      const file = fromFile === null ? bundledMToolRecordFile(game, fromBundle) : absolute(fromFile);
      if (!/\.gljson$/i.test(file)) throw new AppError("mtool-library-format");
      const record = await readMToolLibraryRecord(scope, file);
      const image = await readMToolLibraryCover(scope, file, record);
      if (!image) throw new AppError("mtool-library-file", 404);
      return new Response(image.bytes, { headers: {
        ...security, "Content-Type": image.type, "Content-Security-Policy": "default-src 'none'; sandbox"
      } });
    }
    if (action === "mtool-library" && method === "POST") {
      if (request.headers.get("content-type")?.split(";")[0].toLowerCase() === "application/zip") {
        requireRequestType(request, "application/zip");
        return json(readMToolLibraryArchive(await requestBody(request, mtoolLibraryArchiveLimit, "mtool-library-format")));
      }
      const body = await payload(request);
      if (body.kind === "export") {
        const source = body.source;
        const { file, name, text } = await loadMToolLibraryTemplate(game, scope, source);
        const savedCover = await store.cover(uid, game);
        let cover = savedCover?.data ? Buffer.from(savedCover.data, "base64") : null;
        if (!cover && file) cover = (await readMToolLibraryCover(scope, file, parseMToolLibraryRecord(text, name)))?.bytes;
        if (!cover && source.kind === "upload" && source.cover !== undefined) {
          const { cover: expected } = parseMToolLibraryRecord(text, name);
          const { name: supplied, data } = source.cover || {};
          if (!expected || typeof supplied !== "string" || supplied.toLowerCase() !== expected.toLowerCase() ||
              typeof data !== "string") throw new AppError("cover-format");
          if (data.length > Math.ceil(coverLimit / 3) * 4) throw new AppError("cover-size", 413);
          cover = Buffer.from(data, "base64");
          if (cover.length > coverLimit || cover.toString("base64") !== data || !coverType(cover)) throw new AppError("cover-format");
        }
        const exported = exportMToolLibraryRecord(text, name, game, cover);
        return new Response(exported.body, { headers: { ...security, "Content-Type": exported.type,
          "Content-Disposition": `attachment; filename="${exported.filename}"` } });
      }
      if (body.kind === "upload") {
        const record = parseMToolLibraryRecord(body.text, body.name);
        return json({ record: { ...record, ...(record.cover ? { coverName: record.cover } : {}), cover: false } });
      }
      if (body.kind === "nas") {
        const file = absolute(body.path);
        if (!/\.gljson$/i.test(file)) throw new AppError("mtool-library-format");
        const record = await readMToolLibraryRecord(scope, file);
        if (!record) throw new AppError("mtool-library-file", 404);
        return json({ record: { ...record, cover: Boolean(await readMToolLibraryCover(scope, file, record)) } });
      }
      throw new AppError("request");
    }
    if (action === "lock-preset" && method === "GET") {
      const section = url.searchParams.get("mtool");
      if (section === null) return json({ locks: await store.lockPreset(uid, game) });
      const pair = section === "pair";
      if (!pair && !Object.hasOwn(mtoolLockFiles, section)) throw new AppError("mtool-lock-format");
      const locks = [];
      const sections = [];
      for (const kind of pair ? Object.keys(mtoolLockFiles) : [section]) {
        for (const directory of new Set([game.wrapper, game.root])) {
          const bytes = await scope.optional(path.join(directory, mtoolLockFiles[kind]), mtoolLockLimit);
          if (!bytes) continue;
          try {
            locks.push(...importMToolLocks(new TextDecoder("utf-8", { fatal: true }).decode(bytes), kind));
          } catch { throw new AppError("mtool-lock-format"); }
          sections.push(kind);
          break;
        }
      }
      if (!sections.length) throw new AppError("mtool-lock-file", 404);
      return json(pair ? { sections, locks } : { locks });
    }
    if (action === "lock-preset" && method === "POST") {
      if (url.searchParams.get("mtool") === "archive") {
        if (request.headers.get("content-type")?.split(";")[0].toLowerCase() === "application/zip") {
          requireRequestType(request, "application/zip");
          const bytes = await requestBody(request, mtoolLockArchiveLimit, "mtool-lock-format");
          return json(readMToolLockArchive(bytes));
        }
        const { locks } = await payload(request, mtoolLockArchiveLimit);
        return new Response(exportMToolLockArchive(locks), { headers: { ...security, "Content-Type": "application/zip",
          "Content-Disposition": 'attachment; filename="MTool-locks.zip"' } });
      }
      return json({ locks: await store.setLockPreset(uid, game, (await payload(request)).locks) });
    }
    if (action === "play-preset" && method === "GET") {
      if (url.searchParams.get("mtool") === "font") return json({ mtool: await readMToolFontOffset(game, scope) });
      return json({ preset: await store.playPreset(uid, game) });
    }
    if (action === "timed-autosave" && method === "GET") {
      return json({ policy: await store.timedAutoSave(uid, game), mtool: await readMToolAutoSave(game, scope) });
    }
    if (action === "timed-autosave" && method === "POST") {
      return json({ policy: await store.saveTimedAutoSave(uid, game, (await payload(request)).policy) });
    }
    if (action === "play-preset" && method === "POST") {
      return json({ preset: await store.setPlayPreset(uid, game, (await payload(request)).preset) });
    }
    if (action === "controls" && method === "GET") {
      return json({ profiles: await store.controlProfiles(uid, game) });
    }
    if (action === "controls" && method === "POST") {
      const input = await payload(request);
      if (input.action) return json({ profiles: await store.updateControlProfiles(uid, game, input) });
      return json({ controls: await store.setControls(uid, game, input.controls) });
    }
    if (action === "touch-layout" && method === "POST") {
      const requestData = await payload(request);
      if (requestData.action) return json({ touchProfiles: await store.updateTouchProfiles(uid, game, requestData) });
      return json({ touchLayout: await store.setTouchLayout(uid, game, requestData.layout) });
    }
    if (action === "font" && method === "GET") {
      if (url.searchParams.get("mtool") === "family") return json({ family: await readMToolFontFamily(game, scope) });
      const font = await store.font(uid, game);
      if (!font) throw new AppError("font", 404);
      return attachResponse(Buffer.from(font.data, "base64"), /\.otf$/i.test(font.name) ? TYPE.otf : TYPE.ttf);
    }
    if (action === "font" && method === "POST") {
      const body = await payload(request);
      if (body.action === "family") return json({ fontFamily: await store.saveFontFamily(uid, game, body.family) });
      return json({ fontName: await store.setFont(uid, game, body) });
    }
    if (action === "translations" && method === "GET") {
      const format = url.searchParams.get("export");
      if (format === "dictionary" || format === "applied") {
        const saved = await store.translations(uid, game);
        const base = saved.source?.kind === "nas"
          ? await readTranslationDocument(scope, saved.source.path) : saved.source;
        const dictionary = new Map([...(base?.entries || []), ...selectedTranslationEdits(saved)]);
        for (const key of dictionary.keys()) if (isMToolMetadata(key)) dictionary.delete(key);
        const metadata = base?.metadata || [];
        if (format === "dictionary") return json({ entries: [...dictionary], metadata });

        const terms = await store.translationTerms(uid, game, translationSourceKey(saved.source));
        const rules = await store.translationRules(uid, game);
        const { runtime } = await resolveGameMCenter(uid, game, scope, await store.mcenter(uid, game));
        const corrections = createTranslationCorrections(dialogueText, rulePreview, { rules, terms, mcenterRules: runtime.rules }, maxMCenterRules);
        let processed = 0;
        for (const [original, translated] of dictionary) {
          // An untranslated entry must not run through replacement rules.
          dictionary.set(original, corrections.name(original) ??
            (translated && translated !== original ? corrections.apply(original, translated) : translated));
          if (++processed % 64 === 0) await new Promise(resolve => setImmediate(resolve));
        }
        for (const { original, replacement } of terms) if (!isMToolMetadata(original)) dictionary.set(original, replacement);
        return json({ entries: translationEntries([...dictionary]), metadata });
      }
      return json(await translations(uid, game, scope));
    }
    if (action === "translations" && method === "POST") {
      const body = await payload(request);
      if (body.action === "clear-edits" || body.action === "undo-clear-edits") {
        return json(await store.clearTranslationEdits(uid, game, {
          sourceId: body.sourceId, sourceRevision: body.sourceRevision, restore: body.action === "undo-clear-edits"
        }));
      }
      return json(await store.setTranslations(uid, game, body, source =>
        source.kind === "nas" ? readTranslationSource(scope, source.path) : source.entries));
    }
    if (action === "mcenter" && method === "GET") {
      const collectionScope = url.searchParams.get("scope") ?? "game";
      if (collectionScope !== "game" && collectionScope !== "shared") throw new AppError("mcenter-selection");
      const records = await store.mcenter(uid, game, collectionScope);
      if (collectionScope === "shared") return json(describeMCenterLibrary(records, url.searchParams.get("id")));
      const gameBundle = (await resolveGameMCenter(uid, game, scope, records)).status;
      return json({ ...describeMCenterLibrary(records, url.searchParams.get("id")), gameBundle });
    }
    if (action === "mcenter" && method === "POST") {
      const body = await payload(request);
      const collectionScope = body.scope ?? "game";
      if (collectionScope !== "game" && collectionScope !== "shared") throw new AppError("mcenter-selection");
      const readMCenter = () => store.mcenter(uid, game, collectionScope);
      const installMCenter = (bundle, selected, scripts, replacing, catalogVersion) =>
        store.installMCenter(uid, game, bundle, selected, scripts, replacing, catalogVersion, collectionScope);
      if (["quick-save-read", "quick-save-write", "quick-save-import"].includes(body.action)) {
        const { runtime } = await resolveGameMCenter(uid, game, scope, await store.mcenter(uid, game));
        if (!runtime.scripts.some(script => script.mode === "quick-save")) throw new AppError("mcenter-selection");
        if (body.action === "quick-save-read") return json({ data: await store.mcenterQuickSave(uid, game) });
        const changes = {};
        if (body.action === "quick-save-import") {
          if (!Array.isArray(body.files) || body.files.length < 1 || body.files.length > 2) throw new AppError("mcenter-script");
          const keys = new Map([["quickslot.json", "QuickSaveSystem_slot"], ["tags.json", "QuickSave_Tags"]]);
          for (const file of body.files) {
            const key = typeof file?.name === "string" && keys.get(file.name.toLowerCase());
            if (!key || Object.hasOwn(changes, key)) throw new AppError("mcenter-script");
            changes[key] = mcenterQuickSavePreference(key, file.text);
          }
        } else changes[body.key] = mcenterQuickSavePreference(body.key, body.value);
        await store.setMCenterQuickSave(uid, game, changes);
        return json({});
      }
      if (body.action === "keymapper-read" || body.action === "keymapper-write") {
        const { runtime } = await resolveGameMCenter(uid, game, scope, await store.mcenter(uid, game));
        if (!runtime.scripts.some(script => script.mode === "keymapper")) throw new AppError("mcenter-selection");
        if (body.action === "keymapper-read") return json({ data: await store.mcenterKeymap(uid, game) });
        if (typeof body.data !== "string" || Buffer.byteLength(body.data, "utf8") > 64 * 1024) throw new AppError("mcenter-script");
        let data;
        try { data = JSON.parse(body.data); }
        catch { throw new AppError("mcenter-script"); }
        if (!["windowSize", "scripts", "configScripts"].every(key =>
          data?.[key] && typeof data[key] === "object" && !Array.isArray(data[key]))) throw new AppError("mcenter-script");
        await store.setMCenterKeymap(uid, game, data);
        return json({});
      }
      if (body.action === "game-bundle") {
        if (collectionScope !== "game") throw new AppError("mcenter-selection");
        await store.setMCenterGameEnabled(uid, game, body.enabled);
        const records = await store.mcenter(uid, game);
        const gameBundle = (await resolveGameMCenter(uid, game, scope, records)).status;
        return json({ gameBundle });
      }
      if (body.action === "search") return json(await catalog.search(game.engine, body));
      if (body.action === "check-update") {
        const saved = (await readMCenter()).find(entry => entry.bundle.id === body.expected);
        const id = mcenterCatalogId(saved?.bundle);
        const source = id ? { kind: "catalog", id }
          : saved?.bundle.sourceKind === "game" ? { kind: "game" } : null;
        if (!source) throw new AppError("mcenter-changed", 409);
        const updated = await loadMCenter(source, game, scope);
        const unchanged = updated.id === saved.bundle.id && JSON.stringify(updated.objects) === JSON.stringify(saved.bundle.objects);
        return json({ bundle: unchanged ? null : describeMCenterUpdate(saved, updated) });
      }
      if (body.action === "export-local") {
        return json(exportLocalMCenterRules(game, await store.translationRules(uid, game), uid));
      }
      if (body.action === "export") {
        const saved = (await readMCenter()).find(entry => entry.bundle.id === body.expected);
        if (!saved) throw new AppError("mcenter-changed", 409);
        return json(exportMCenterBundle(saved.bundle));
      }
      if (body.action === "source") {
        const saved = (await readMCenter()).find(entry => entry.bundle.id === body.expected);
        if (!saved) throw new AppError("mcenter-changed", 409);
        const script = saved.bundle.objects.find(item => item.id === body.id && item.scriptStatus === "game");
        if (!script) throw new AppError("mcenter-selection");
        return json({ name: script.name, code: script.code, autoLoad: script.autoLoad, mode: script.scriptMode, timing: script.timing,
          local: saved.bundle.local === true });
      }
      if (body.action === "save-script") {
        const current = body.expected === undefined ? null : (await readMCenter()).find(entry =>
          entry.bundle.id === body.expected && entry.bundle.local === true && entry.bundle.root === body.id &&
          entry.bundle.objects.some(object => object.id === body.id && object.type === "script"));
        if (body.expected !== undefined && !current) throw new AppError("mcenter-changed", 409);
        const id = current?.bundle.root ?? String(2 ** 52 + randomBytes(6).readUIntBE(0, 6));
        const bundle = createLocalMCenterScript(body, id, game.engine, rulePreview.validate);
        return json(describeMCenterLibrary(await installMCenter(bundle, [], [], current?.bundle.id), bundle.id));
      }
      if (body.action === "save-collection") {
        if (!Array.isArray(body.dependencies) || body.dependencies.length > 12 ||
            new Set(body.dependencies).size !== body.dependencies.length || typeof body.localRules !== "boolean") {
          throw new AppError("mcenter-collection");
        }
        const records = await readMCenter();
        const existing = body.expected === undefined ? null : records.find(entry =>
          entry.bundle.id === body.expected && entry.bundle.local && entry.bundle.components);
        if (body.expected !== undefined && !existing) throw new AppError("mcenter-changed", 409);
        const dependencies = body.dependencies.map(id => records.find(entry => entry.bundle.id === id && id !== body.expected));
        if (dependencies.some(entry => !entry)) throw new AppError("mcenter-changed", 409);
        const root = existing?.bundle.root ?? String(2 ** 52 + randomBytes(6).readUIntBE(0, 6));
        const localRules = body.localRules ? await store.translationRules(uid, game) : null;
        const bundle = composeMCenterBundle({ game, name: body.name, root, dependencies, localRules, owner: uid,
          validate: rulePreview.validate, parse: parseMCenter, describe: describeMCenter });
        const saved = await installMCenter(bundle, [], [], existing?.bundle.id);
        return json(describeMCenterLibrary(saved, bundle.id));
      }
      if (body.action === "inspect" || body.action === "install") {
        if (collectionScope === "shared" && body.source?.kind === "game") throw new AppError("mcenter-selection");
        const bundle = await loadMCenter(body.source, game, scope);
        if (body.action === "inspect") return json({ bundle: describeMCenter(bundle) });
        if (body.expected !== bundle.id) throw new AppError("mcenter-changed", 409);
        const saved = await installMCenter(bundle, body.selected, body.scripts, undefined, body.updatedFrom);
        return json(describeMCenterLibrary(saved, bundle.id));
      }
      if (body.action === "select" || body.action === "clear") {
        const saved = await store.updateMCenter(uid, game, body.expected, body.action === "clear" ? null : body.selected,
          body.scripts, collectionScope);
        return json(describeMCenterLibrary(saved, body.action === "clear" ? null : body.expected));
      }
      if (body.action === "run") {
        const saved = (await readMCenter()).find(entry => entry.bundle.id === body.expected);
        if (!saved) throw new AppError("mcenter-changed", 409);
        if (saved.bundle.sourceKind === "game") {
          const current = await loadMCenter({ kind: "game" }, game, scope);
          if (current.id !== saved.bundle.id) throw new AppError("mcenter-changed", 409);
        }
        const script = selectMCenterScripts(saved.bundle, saved.scripts || []).find(item => item.id === body.id);
        if (!script || script.timing === "preload") throw new AppError("mcenter-selection");
        if (script.mode === "disable-linked") {
          await store.setLinkedBackup(uid, game, false);
          return json({ toolResult: { linked: false, messages: ["已自动关闭联动保存"] } });
        }
        return json({ script });
      }
      throw new AppError("mcenter-selection");
    }
    if (action === "translation-rules" && method === "POST") {
      const body = await payload(request);
      if (body.csvAction === "parse") return json({ rules: importRulesCsv(body.csv, rulePreview.validate) });
      if (body.csvAction === "format") return json({ csv: exportRulesCsv(body.rules, rulePreview.validate) });
      if (body.preview === true) {
        const { original, translated } = body;
        const rules = rulePreview.validate(body.rules);
        if (!rules || typeof original !== "string" || original.length > 4096 ||
            typeof translated !== "string" || translated.length > 4096) throw new AppError("translation-rules");
        if (body.trace !== true) return json({ translated: rulePreview.apply(rules, original, translated) });
        const steps = [];
        const elapsed = performance.now();
        const excerpt = text => text.length > 240 ? `${text.slice(0, 240)}…` : text;
        const trace = (stage, sources) => step => {
          steps.push({ ...step, stage, before: excerpt(step.before), after: excerpt(step.after),
            ...(sources ? { source: sources[step.index - 1] } : {}) });
        };
        let result = translated;
        if (body.includeMCenter === true) {
          const { runtime } = await resolveGameMCenter(uid, game, scope, await store.mcenter(uid, game), true);
          const enabled = rulePreview.validate(runtime.rules, maxMCenterRules);
          if (!enabled) throw new AppError("translation-rules");
          result = rulePreview.apply(enabled, original, result, trace("mcenter", runtime.ruleSources));
        }
        result = rulePreview.apply(rules, original, result, trace("local"));
        return json({ translated: result, steps, elapsedMs: Math.round(performance.now() - elapsed) });
      }
      return json({ rules: await store.setTranslationRules(uid, game, body.rules) });
    }
    if (action === "translation-replace" && method === "POST") {
      return json(await store.replaceTranslationText(uid, game, await payload(request), source =>
        source.kind === "nas" ? readTranslationSource(scope, source.path) : source.entries));
    }
    if (action === "translation-source" && method === "GET") {
      const files = new Set();
      for (const dir of new Set([game.wrapper, game.root])) {
        for (const entry of await scope.list(dir)) {
          if (entry.isFile() && !entry.name.startsWith(".") && /^.+\.json$/i.test(entry.name) &&
            entry.name.toLowerCase() !== "package.json" && await scope.type(path.join(dir, entry.name)) === "file") {
            files.add(path.join(dir, entry.name));
          }
          if (files.size >= 100) break;
        }
      }
      return json({ files: [...files] });
    }
    if (action === "translation-source" && method === "POST") {
      const body = await payload(request);
      if (body.kind === "nas" || body.kind === "mtool") {
        const location = body.kind === "mtool" ? await findMToolTranslationSource(game, scope) : absolute(body.path);
        await readTranslationSource(scope, location);
        await store.selectTranslationSource(uid, game, { kind: "nas", path: location, name: path.basename(location) });
      } else if (body.kind === "upload" || body.kind === "replace-upload") {
        if (typeof body.name !== "string" || !/^[^\\/\x00-\x1f]{1,235}\.json$/i.test(body.name)) throw new AppError("translation-format");
        const next = { kind: "upload", name: body.name, ...importTranslationDocument(body.entries) };
        const replacement = body.kind === "replace-upload" ? { sourceId: body.sourceId, revision: body.revision } : undefined;
        await store.selectTranslationSource(uid, game, next, replacement);
      } else if (body.kind === "clear") {
        await store.selectTranslationSource(uid, game, null);
      } else throw new AppError("request");
      return json(await translations(uid, game, scope));
    }
    if (action === "text" && method === "GET") return json(await extractGameText(game, scope, url.searchParams.get("cursor")));
    if (action === "map-events" && method === "GET") {
      return json(await searchMapEvents(game, scope, url.searchParams.get("query"), url.searchParams.get("cursor")));
    }
    if (action === "audio" && method === "GET") {
      const dir = path.join(game.root, "audio", "bgm");
      const tracks = new Set();
      for (const entry of await scope.list(dir)) {
        if (!entry.isFile() || !/\.(?:ogg_?|m4a_?|rpgmvo|rpgmvm)$/i.test(entry.name) ||
          entry.name.startsWith(".") || await scope.type(path.join(dir, entry.name)) !== "file") continue;
        tracks.add(path.parse(entry.name).name);
        if (tracks.size >= 1000) break;
      }
      return json({ tracks: [...tracks].sort((first, second) => first.localeCompare(second)) });
    }
    if (action === "translate" && method === "POST") {
      if (!translator) throw new AppError("translation-service", 503);
      const body = await payload(request);
      if (body.action === "languages") {
        if (!translator.checkLanguages) throw new AppError("translation-service", 503);
        return json(await translator.checkLanguages(body));
      }
      return json({ translations: await translator(uid, body) });
    }
    if (action === "translation-cache" && method === "POST") {
      const body = await payload(request);
      if (body.action === "profile") return json({ liveProfile: await store.setTranslationProfile(uid, game, body) });
      if (body.action === "reset-profile") return json({ liveProfile: await store.setTranslationProfile(uid, game, null) });
      return json(await store.translationCache(uid, game, translationCacheRequest(body)));
    }
    if (action === "translation-terms" && method === "GET") return json({ candidates: await extractGameTerms(game, scope) });
    if (action === "translation-terms" && method === "POST") {
      const { terms, sourceId, sourceRevision, expected } = await payload(request);
      return json({ terms: await store.setTranslationTerms(uid, game, terms, sourceId, sourceRevision, expected) });
    }
    if (action === "asset" && method === "GET") {
      const name = relativeAsset(url.searchParams.get("file"));
      const file = path.join(gameBase(game), name);
      const ext = path.extname(file).slice(1).toLowerCase();
      const htmlEntry = file === game.entry;
      const prefetch = url.searchParams.get("prefetch") === "map";
      if (prefetch && (htmlEntry || !/(?:^|\/)data\/Map\d{3,6}\.json$/i.test(name))) throw new AppError("asset-path");
      if (!htmlEntry) {
        if (!inside(game.root, file) || name.split("/").some(part => /^(save|node_modules|package\.json)$/i.test(part))) {
          throw new AppError("asset-path", 403);
        }
        const permittedType = (Object.hasOwn(TYPE, ext) && ext !== "html" && ext !== "htm") || EXTRA_ASSETS.has(ext);
        if (game.resourceWhitelist !== false && !permittedType) throw new AppError("asset-path", 403);
      }
      const bytes = htmlEntry
        ? await scope.read(file, 1024 * 1024)
        : await scope.readAsset(game.root, file, (prefetch ? 6 : 128) * 1024 * 1024);
      return attachResponse(bytes, TYPE[ext] || "application/octet-stream");
    }
    if (method !== "POST") throw new AppError("route", 404);
    const body = await payload(request);
    if (action === "session") {
      const saves = await store.read(uid, game);
      const timedAutoSave = await store.timedAutoSave(uid, game);
      const linkedBackup = await store.linkedBackup(uid, game);
      const fontFamily = await store.fontFamily(uid, game);
      const center = await store.mcenter(uid, game);
      const resolved = await resolveGameMCenter(uid, game, scope, center);
      const autoMCenterScripts = resolved.runtime.scripts.filter(script => script.autoLoad);
      const mcenterDisableLinked = autoMCenterScripts.some(script => script.mode === "disable-linked");
      const mcenterScripts = autoMCenterScripts.filter(script => script.mode !== "disable-linked");
      const canImport = !saves.importSkipped && !Object.keys(saves.slots).some(key => key.startsWith("file"));
      const sources = canImport ? await findNativeSaves(game, scope) : [];
      return json({ ...saves, entry: path.relative(gameBase(game), game.entry).split(path.sep).join("/"),
        missingImageFallback: game.missingImageFallback === true,
        missingAudioFallback: game.missingAudioFallback === true,
        ...(game.preferLibraryTranslation ? { preferLibraryTranslation: true } : {}),
        ...(linkedBackup ? { linkedBackup } : {}), maxProgressSlot,
        fontName: (await store.font(uid, game))?.name || null,
        ...(fontFamily ? { fontFamily } : {}),
        controls: await store.controls(uid, game),
        touchLayout: await store.touchLayout(uid, game),
        ...(timedAutoSave ? { timedAutoSave } : {}),
        ...(mcenterScripts.length ? { mcenterScripts } : {}), ...(mcenterDisableLinked ? { mcenterDisableLinked } : {}),
        translations: await translations(uid, game, scope, center, resolved),
        sources: sources.map(source => ({ id: source.id, count: Object.keys(source.slots).filter(key => key.startsWith("file")).length })) });
    }
    if (action === "save") return json(await store.commit(uid, game, body.revision, body.changes));
    if (action === "import") {
      if (body.source === "skip") return json(await store.commit(uid, game, body.revision, {}, { fromImport: true, skip: true }));
      const sources = await findNativeSaves(game, scope);
      const source = sources.find(candidate => candidate.id === body.source);
      if (!source) throw new AppError("import-source", 404);
      return json(await store.commit(uid, game, body.revision, source.slots, { fromImport: true }));
    }
    throw new AppError("route", 404);
  }
  return request => serve(request).catch(error => {
    if (error instanceof AppError) return json({ error: error.code }, error.status);
    if (["ENOENT", "ENOTDIR"].includes(error.code)) return json({ error: "missing" }, 404);
    if (["EACCES", "EPERM", "ELOOP"].includes(error.code)) return json({ error: "authorization" }, 403);
    console.error(error);
    return json({ error: "internal" }, 500);
  });
}

if (import.meta.main) {
  const socket = process.env.RPG_SOCKET;
  if (!socket || !process.env.TRIM_API_TOKEN) throw new Error("Gateway socket or TRIM_API_TOKEN is missing.");
  const games = await realpath(shareLocation("games"));
  const share = await realpath(shareLocation("data"));
  const state = path.join(share, "users");
  await mkdir(state, { mode: 0o700 }).catch(error => { if (error.code !== "EEXIST") throw error; });
  const privateStat = await lstat(state);
  if (!privateStat.isDirectory() || privateStat.uid !== process.getuid()) throw new Error("Invalid private state directory.");
  await chmod(state, 0o700);
  process.umask(0o077);
  let translator;
  if (process.env.TRIM_PKGETC) {
    try { translator = createTranslator(await readJson(path.join(process.env.TRIM_PKGETC, "translator.json"), null)); }
    catch { console.warn("Invalid translation service configuration"); }
  }
  const options = {
    games, state: share, api: platformFileApi(process.env.TRIM_API_TOKEN), access: () => listener, store: createStore(share), translator
  };
  const direct = createHandler({ ...options, gateway: false });
  const listener = createListener(path.join(state, ".listener.json"), direct, PREFIX);
  const server = Bun.serve({ unix: socket, maxRequestBodySize: nativeZipLimit,
    fetch: createHandler(options) });
  // Keep the socket accessible to the system gateway. The installation directory and
  // gateway service identity remain the access boundary.
  await chmod(socket, 0o660);
  await listener.restore();
  const shutdown = async () => {
    await listener.stop();
    await server.stop();
    process.exit(0);
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
