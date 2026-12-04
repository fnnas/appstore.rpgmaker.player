import path from "node:path";
import { AppError, absolute, inside, relativeAsset } from "./files.js";
import { nativeZipLimit } from "./native-saves.js";

const archiveName = /^[^/\\:\x00-\x1f]+\.zip$/i;
const maxDepth = 4;
const maxDirectories = 64;
const maxArchives = 200;
const maxScannedArchives = 800;

function archiveInfo(name) {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2})_(\d{2})_(\d{2})(?:_(.*))?\.zip$/iu.exec(name);
  if (!match) return {};
  const [, year, month, day, hours, minutes, seconds, detail = ""] = match;
  const padded = [month, day, hours, minutes, seconds].map(field => field.padStart(2, "0"));
  const [m, d, h, min, sec] = padded;
  const format = `${year}-${m}-${d}T${h}:${min}:${sec}`;
  const stamp = new Date(`${format}Z`);
  if (!Number.isFinite(stamp.getTime()) || stamp.toISOString().slice(0, 19) !== format) return {};
  const automatic = /(?:^|_)AutoSave$/i.test(detail);
  const linked = /(?:^|_)GameSave$/i.test(detail);
  const title = automatic || linked ? detail.replace(/(?:^|_)(?:AutoSave|GameSave)$/i, "") : detail;
  const play = /(?:^|_)((?:\d+h)?(?:\d+m)?(?:\d+s)?)$/.exec(title);
  const playtime = play?.[1] || "";
  const mapName = (playtime ? title.slice(0, play.index) : title).replace(/\p{C}/gu, "").slice(0, 120);
  return { recordedAt: format.replace("T", " "), automatic, ...(linked ? { linked } : {}),
    ...(mapName ? { mapName } : {}), ...(playtime ? { playtime } : {}) };
}

function compareArchives(first, second) {
  return (second.recordedAt || "").localeCompare(first.recordedAt || "") || second.name.localeCompare(first.name);
}

function attachedRoots(game) {
  return [...new Set([game.wrapper, game.root])].map(root => path.join(root, "Tool", "gameSaveBackup", "MVMZSaveData"));
}

async function roots(game, scope, directory) {
  if (directory === undefined || directory === null) return attachedRoots(game);
  const selected = absolute(directory);
  await scope.requireRead(selected);
  for (const relative of ["MVMZSaveData", "gameSaveBackup/MVMZSaveData", "Tool/gameSaveBackup/MVMZSaveData"]) {
    const candidate = path.join(selected, relative);
    if (await scope.type(candidate) === "directory") return [candidate];
  }
  return [selected];
}

export async function listMToolSaves(game, scope, directory) {
  const locations = await roots(game, scope, directory);
  const queue = locations.map((root, index) => ({ root, index, relative: "", depth: 0 }));
  const candidates = [];
  let read = 0;
  let scanned = 0;
  let limited = false;
  while (queue.length && read < maxDirectories && scanned < maxScannedArchives) {
    const { root, index, relative, depth } = queue.shift();
    const entries = await scope.list(path.join(root, relative));
    read++;
    for (const file of entries) {
      if (file.name.startsWith(".") || /[/\\:\x00-\x1f]/.test(file.name)) continue;
      const entry = relative ? `${relative}/${file.name}` : file.name;
      if (entry.length > 2046) { limited = true; continue; }
      if (file.isDirectory()) {
        if (depth < maxDepth && queue.length + read < maxDirectories) {
          queue.push({ root, index, relative: entry, depth: depth + 1 });
        } else limited = true;
      } else if (file.isFile() && archiveName.test(file.name)) {
        if (scanned >= maxScannedArchives) { limited = true; break; }
        scanned++;
        candidates.push({ root, id: `${index}/${entry}`, name: entry, ...archiveInfo(file.name) });
      }
    }
  }
  const archives = [];
  for (const { root, ...entry } of candidates.sort(compareArchives)) {
    if (archives.length >= maxArchives) { limited = true; break; }
    if (await scope.type(path.join(root, entry.name)) === "file") archives.push(entry);
  }
  return { archives, limited: limited || queue.length > 0 };
}

export async function readMToolSave(game, scope, directory, input) {
  const id = relativeAsset(input);
  const [index, ...parts] = id.split("/");
  const location = /^[01]$/.test(index) && (await roots(game, scope, directory))[Number(index)];
  if (!location || !parts.length || parts.length > maxDepth + 1 ||
      parts.some(part => part.includes(":")) || !archiveName.test(parts.at(-1))) {
    throw new AppError("mtool-save-file", 404);
  }
  const file = path.join(location, ...parts);
  if (!inside(location, file) || await scope.type(file) !== "file") throw new AppError("mtool-save-file", 404);
  const bytes = await scope.read(file, nativeZipLimit);
  const label = `MTool · ${path.basename(file, path.extname(file)).replace(/\p{C}/gu, "")}`.slice(0, 80);
  return { bytes, label };
}
