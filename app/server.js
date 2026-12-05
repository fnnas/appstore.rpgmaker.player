import path from "node:path";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { RE2JS } from "re2js";
import { absolute, AppError, inside, relativeAsset } from "./files.js";
import { chosenGameCover, coverType, gameTitleImages } from "./cover.js";
import { createLockVariableTools, lockPresetFits } from "./public/game-locks.js";
import { libraryHistory } from "./library-history.js";
import { listMToolSaves, readMToolSave } from "./mtool-saves.js";
import { gatewayUser, userScope } from "./platform.js";
import { createGalleryControls } from "./gallery.js";
import { createGameDataSearch } from "./game-data-search.js";
import { createGamepadMapping } from "./public/gamepad-mapping.js";
import { extractGameText } from "./game-text.js";
import { searchMapEvents } from "./game-map-events.js";
import { createPlayPresetValidator } from "./play-preset.js";
import { recognize } from "./recognize.js";
import { createStore, findNativeSaves, MAX_SAVE, MAX_SLOT } from "./state.js";
import { isSaveSlot, maxProgressSlot } from "./save-slots.js";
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
const fileReadReasons = new Map([
  ["EACCES", "permission-denied"], ["EPERM", "permission-denied"], ["ENOENT", "file-not-found"],
  ["ENOTDIR", "not-a-directory"], ["ELOOP", "symbolic-link"]
]);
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
  logReadFailure = record => console.warn(JSON.stringify(record))
}) {
  const runner = path.join(publicDir, "runner.js");
  const runtimeTools = path.join(publicDir, "runtime-tools.js");
  const regexEngine = new URL("./index.umd.js", import.meta.resolve("re2js"));
  function reportReadFailure({ uid, game, action, requestedFile, prefetch }, file, error) {
    const { failedPath, stage = "filesystem", reason, method, apiRequestId, upstreamStatus, upstreamCode,
      systemCode, size, limit } = error.details || {};
    let failedTarget;
    if (failedPath === game.root) failedTarget = "game-directory";
    else if (failedPath === game.entry) failedTarget = "game-entry";
    else if (failedPath) failedTarget = "file";
    logReadFailure({
      event: "file-read-failed", timestamp: new Date().toISOString(), uid, gameId: game.id, action,
      requestedFile: requestedFile?.slice(0, 2048), path: file, prefetch,
      stage, reason: reason ?? fileReadReasons.get(error.code) ?? "read-error",
      code: error.code || error.name, syscall: error.syscall, failedTarget, failedPath,
      method, apiRequestId, upstreamStatus, upstreamCode, systemCode, size, limit
    });
  }
  async function extractGameCovers(uid, game, scope) {
    for await (const { number, image } of gameTitleImages(game, scope)) {
      await store.storeTitleImage(uid, game, number, image);
    }
  }
  async function translations(uid, game, scope) {
    const saved = await store.translations(uid, game);
    const rules = await store.translationRules(uid, game);
    const sourceId = translationSourceKey(saved.source);
    const terms = await store.translationTerms(uid, game, sourceId);
    const profile = await store.translationProfile(uid, game);
    const additions = {};
    const editCount = selectedTranslationEdits(saved).length;
    if (editCount) additions.editCount = editCount;
    if (saved.clearedEdits?.sourceId === sourceId && Array.isArray(saved.clearedEdits.entries) && saved.clearedEdits.entries.length) {
      additions.undoClearCount = saved.clearedEdits.entries.length;
    }
    if (profile) additions.liveProfile = profile;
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
    const publicShell = !gateway && method === "GET" && (localeAsset || ["/", "/open", "/style.css", "/shell.js", "/game-tools.js", "/gamepad-mapping.js", "/touch-layout.js", "/game-locks.js",
      "/dialogue-text.js", "/translation-protection.js", "/translation-languages.js", "/icon.png",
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
      const body = `${await readFile(regexEngine, "utf8")}\n(() => {\n${formatMessage.toString()}\n${createDialogueTextTools.toString()}\n${createPluginDialogueTools.toString()}\n${createMapImageTools.toString()}\n${createMapCache.toString()}\n${createMapRoutePlanner.toString()}\n${createGalleryControls.toString()}\n${createGameDataSearch.toString()}\n${createGamepadMapping.toString()}\n${createLockVariableTools.toString()}\n${lockPresetFits.toString()}\n${createPlayPresetValidator.toString()}\n${createTranslationRules.toString()}\n${createTranslationCorrections.toString()}\n${await readFile(runtimeTools, "utf8")}\n${await readFile(runner, "utf8")}\n})();`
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
      "/game-locks.js": "game-locks.js", "/locale.js": "locale.js", "/ui-language.js": "ui-language.js"
    };
    const staticFile = localeAsset ? `locales/${localeAsset}.json` : Object.hasOwn(staticFiles, route) ? staticFiles[route] : null;
    if (method === "GET" && staticFile) {
      const bytes = await readFile(path.join(publicDir, staticFile)).catch(error => {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") throw new AppError("route", 404);
        throw error;
      });
      return new Response(bytes, {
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
    const match = /^\/api\/game\/([a-f0-9]{32})\/(session|played|delete|asset|save|save-inspector|import|settings|metadata|mtool-saves|location|controls|touch-layout|cover|font|lock-preset|play-preset|timed-autosave|backups|native-saves|translations|translation-source|translation-replace|translation-rules|translation-cache|translation-terms|text|translate|audio|map-events)$/.exec(route);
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
        return json(await store.setLinkedBackup(uid, game, body.linked));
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
    const readContext = { uid, game, action };
    const recordFailure = (file, error) => reportReadFailure(readContext, file, error);
    const scope = userScope(api, uid, games, state, recordFailure);
    if (action === "asset" && method === "GET") {
      readContext.requestedFile = url.searchParams.get("file");
      const prefetch = url.searchParams.get("prefetch") === "map";
      if (prefetch) readContext.prefetch = true;
      const denyAsset = (reason, status = 400) => {
        const error = new AppError("asset-path", status, { stage: "asset-policy", reason });
        recordFailure(undefined, error);
        throw error;
      };
      let name;
      try { name = relativeAsset(readContext.requestedFile); }
      catch (error) {
        if (!(error instanceof AppError)) throw error;
        denyAsset("invalid-relative-path");
      }
      const file = path.join(gameBase(game), name);
      const ext = path.extname(file).slice(1).toLowerCase();
      const htmlEntry = file === game.entry;
      if (prefetch && (htmlEntry || !/(?:^|\/)data\/Map\d{3,6}\.json$/i.test(name))) denyAsset("not-a-map-for-prefetch");
      if (!htmlEntry) {
        if (!inside(game.root, file)) denyAsset("outside-game-directory", 403);
        if (name.split("/").some(part => /^(save|node_modules|package\.json)$/i.test(part))) denyAsset("reserved-path", 403);
        const permittedType = (Object.hasOwn(TYPE, ext) && ext !== "html" && ext !== "htm") || EXTRA_ASSETS.has(ext);
        if (game.resourceWhitelist !== false && !permittedType) denyAsset("file-type-not-allowed", 403);
      }
      const required = [game.root, game.entry];
      const bytes = htmlEntry
        ? await scope.read(file, 1024 * 1024, required)
        : await scope.readAsset(game.root, file, (prefetch ? 6 : 128) * 1024 * 1024, required);
      return attachResponse(bytes, TYPE[ext] || "application/octet-stream");
    }
    try {
      await scope.requireRead(game.root, game.entry);
    } catch (error) {
      recordFailure(error.details?.failedPath || game.entry, error);
      throw error;
    }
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
    if (action === "lock-preset" && method === "GET") return json({ locks: await store.lockPreset(uid, game) });
    if (action === "lock-preset" && method === "POST") {
      return json({ locks: await store.setLockPreset(uid, game, (await payload(request)).locks) });
    }
    if (action === "play-preset" && method === "GET") {
      return json({ preset: await store.playPreset(uid, game) });
    }
    if (action === "timed-autosave" && method === "GET") {
      return json({ policy: await store.timedAutoSave(uid, game) });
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
        const corrections = createTranslationCorrections(dialogueText, rulePreview, { rules, terms });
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
        const result = rulePreview.apply(rules, original, translated, step => {
          steps.push({ ...step, stage: "local", before: excerpt(step.before), after: excerpt(step.after) });
        });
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
    if (method !== "POST") throw new AppError("route", 404);
    const body = await payload(request);
    if (action === "session") {
      const saves = await store.read(uid, game);
      const timedAutoSave = await store.timedAutoSave(uid, game);
      const linkedBackup = await store.linkedBackup(uid, game);
      const fontFamily = await store.fontFamily(uid, game);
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
        translations: await translations(uid, game, scope),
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
