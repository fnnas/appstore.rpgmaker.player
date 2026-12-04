import path from "node:path";
import { AppError } from "./files.js";

export async function searchMapEvents(game, scope, query, cursor) {
  const term = query?.trim().normalize("NFC").toLowerCase();
  if (!term || term.length > 100 || (cursor !== null && !/^\d{1,7}:\d{1,7}$/.test(cursor))) {
    throw new AppError("request");
  }
  const [startMap, startEvent] = cursor === null ? [0, 0] : cursor.split(":").map(Number);
  const directory = path.join(game.root, "data");
  const files = (await scope.list(directory)).flatMap(entry => {
    const match = entry.isFile() && /^Map(\d{1,6})\.json$/.exec(entry.name);
    const id = match && Number(match[1]);
    return id ? [{ id, name: entry.name }] : [];
  }).sort((a, b) => a.id - b.id || a.name.localeCompare(b.name));
  const decoder = new TextDecoder();
  const catalog = await scope.optional(path.join(directory, "MapInfos.json"), 2 * 1024 * 1024);
  const names = new Map();
  if (catalog) {
    try {
      const data = JSON.parse(decoder.decode(catalog));
      for (const entry of Array.isArray(data) ? data : []) {
        if (Number.isSafeInteger(entry?.id) && typeof entry.name === "string") names.set(entry.id, entry.name);
      }
    } catch {
      // Map names are optional and serve as labels in the result list.
    }
  }
  const events = [];
  let bytes = 0;
  let limited = false;
  let nextCursor = null;
  for (let index = startMap; index < files.length; index++) {
    if (bytes >= 32 * 1024 * 1024 || index - startMap >= 30 || events.length >= 40) {
      nextCursor = `${index}:0`;
      break;
    }
    const file = files[index];
    const data = await scope.optional(path.join(directory, file.name), 32 * 1024 * 1024);
    if (!data) { limited = true; continue; }
    bytes += data.byteLength;
    let map;
    try { map = JSON.parse(decoder.decode(data)); }
    catch { limited = true; continue; }
    if (!Array.isArray(map?.events)) continue;
    const displayName = typeof map.displayName === "string" ? map.displayName : "";
    const mapName = (names.get(file.id) || displayName || `#${file.id}`).slice(0, 240);
    for (let offset = index === startMap ? startEvent : 0; offset < map.events.length; offset++) {
      const event = map.events[offset];
      if (!Number.isSafeInteger(event?.id) || event.id < 1 || !Number.isSafeInteger(event.x) ||
        !Number.isSafeInteger(event.y) || event.x < 0 || event.y < 0) continue;
      const label = typeof event.name === "string" ? event.name.slice(0, 240) : "";
      const note = typeof event.note === "string" ? event.note.slice(0, 600) : "";
      if (!`${file.id} ${mapName} ${event.id} ${label} ${note}`.normalize("NFC").toLowerCase().includes(term)) continue;
      if (events.length >= 40) { nextCursor = `${index}:${offset}`; break; }
      events.push({ id: event.id, name: label || "未命名", mapId: file.id, mapName, x: event.x, y: event.y,
        ...(note ? { note } : {}) });
    }
    if (nextCursor) break;
  }
  return { events, nextCursor, limited };
}
