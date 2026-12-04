import { AppError } from "./files.js";
import { maxMCenterBytes, mcenterEngineMatches } from "./mcenter.js";
import { mcenterLanguages, mcenterSourceLanguages, mcenterProviders } from "./public/mcenter-filters.js";

const base = "https://trs.mtool.app/share/backend/";
const types = new Set(["coll", "trs", "script"]);
const maxObjects = 300;
const pageSize = 16;
const batchSize = 40;

function publicEntry(entry) {
  return entry?.public === 1 || entry?.public === "1" || entry?.public === true;
}

function idNumber(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function idFrom(value) {
  if (typeof value === "string" && !/^[1-9]\d{0,15}$/.test(value)) return null;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const id = Number(value);
  return idNumber(id) ? id : null;
}

function displayLanguage(value) {
  if (typeof value === "string" && !/^\d{1,2}$/.test(value)) return;
  if (typeof value !== "number" && typeof value !== "string") return;
  const id = Number(value);
  if (Number.isInteger(id) && id >= 0 && id < mcenterLanguages.length) return id;
}

export function createMCenterCatalog(fetchCatalog = fetch) {
  async function request(endpoint, payload) {
    let response;
    try {
      response = await fetchCatalog(`${base}${endpoint}`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(payload),
        redirect: "error",
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok || !response.body) throw new Error("HTTP response");
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let text = "";
      let bytes = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          bytes += value.length;
          if (bytes > maxMCenterBytes) {
            await reader.cancel();
            throw new AppError("mcenter-catalog-size", 413);
          }
          text += decoder.decode(value, { stream: true });
        }
      } finally {
        reader.releaseLock();
      }
      return JSON.parse(text + decoder.decode());
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError("mcenter-catalog", 502);
    }
  }

  async function search(engine, { name, type, page, allEngines = false, sourceLanguage = "", targetLanguage = "",
    translationEngine = "", ownerName = "", ownerId = "" }) {
    if ((!types.has(type) && type !== "") || typeof name !== "string" || name.length > 100 ||
        typeof allEngines !== "boolean" ||
        (sourceLanguage !== "" && !mcenterSourceLanguages.some(id => String(id) === sourceLanguage)) ||
        (targetLanguage !== "" && !mcenterLanguages.some((_, id) => String(id) === targetLanguage)) ||
        (translationEngine !== "" && !mcenterProviders.includes(translationEngine)) ||
        typeof ownerName !== "string" || ownerName.length > 80 ||
        typeof ownerId !== "string" || (ownerId !== "" && !idFrom(ownerId)) ||
        typeof page !== "number" || !Number.isSafeInteger(page) || page < 1 || page > 500) {
      throw new AppError("mcenter-selection");
    }
    const result = await request(`search.php?page=${page}&pageSize=${pageSize}`, {
      type, name: name.trim(), slang: sourceLanguage, lang: targetLanguage, transengine: translationEngine,
      gameengine: allEngines ? "" : `RPG Maker ${engine}`, ownername: ownerName.trim(), ownerid: ownerId
    });
    if (!Array.isArray(result?.data) || !Number.isSafeInteger(Number(result.total))) throw new AppError("mcenter-catalog", 502);
    return {
      page, pageSize, total: Math.max(0, Math.min(500 * pageSize, Number(result.total))),
      items: result.data.slice(0, pageSize).filter(entry => publicEntry(entry) && idFrom(entry.id) && types.has(entry.type))
        .map(entry => {
          const gameEngine = typeof entry.gameengine === "string" ? entry.gameengine.slice(0, 160) : "";
          const sourceLanguage = displayLanguage(entry.slang);
          const targetLanguage = displayLanguage(entry.lang);
          const translationEngine = typeof entry.transengine === "string" ? entry.transengine.slice(0, 80) : "";
          return {
            id: String(entry.id), name: String(entry.name || "").slice(0, 150), type: entry.type,
            owner: String(entry.ownername || "").slice(0, 80), gameEngine,
            ...(idFrom(entry.ownerid) ? { ownerId: String(entry.ownerid) } : {}),
            ...(sourceLanguage !== undefined ? { sourceLanguage } : {}),
            ...(targetLanguage !== undefined ? { targetLanguage } : {}),
            ...(translationEngine ? { translationEngine } : {}),
            compatible: mcenterEngineMatches(gameEngine, engine)
          };
        })
    };
  }

  async function download(idInput) {
    const root = idFrom(idInput);
    if (!root) throw new AppError("mcenter-selection");
    const fetched = new Set();
    const entries = new Map();
    let queue = [root];
    while (queue.length > 0) {
      const batch = queue.splice(0, batchSize);
      for (const id of batch) fetched.add(id);
      if (fetched.size + queue.length > maxObjects) throw new AppError("mcenter-catalog-size", 413);
      const response = await request("objGet.php?data=1&downloadFromEditor=1", batch);
      if (!response || typeof response !== "object") throw new AppError("mcenter-catalog", 502);
      for (const id of batch) {
        const entry = Object.hasOwn(response, id) ? response[id] : null;
        if (!publicEntry(entry) || idFrom(entry.id) !== id || !types.has(entry.type)) continue;
        entries.set(id, { id, name: entry.name, type: entry.type, gameengine: entry.gameengine, data: entry.data });
        if (entry.type === "coll" && Array.isArray(entry.data)) {
          const queued = new Set(queue);
          for (const reference of entry.data) {
            const candidate = idFrom(reference);
            if (!candidate || fetched.has(candidate) || queued.has(candidate)) continue;
            queue.push(candidate);
            queued.add(candidate);
            if (fetched.size + queue.length > maxObjects) throw new AppError("mcenter-catalog-size", 413);
          }
        }
      }
      if (!entries.has(root)) throw new AppError("mcenter-catalog-file", 404);
    }
    const text = JSON.stringify(Object.fromEntries(entries));
    if (Buffer.byteLength(text, "utf8") > maxMCenterBytes) throw new AppError("mcenter-catalog-size", 413);
    return { text, name: `${entries.get(root).name || "MCenter"} #${root}`, root: String(root) };
  }

  return { search, download };
}
