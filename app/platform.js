import { existsSync } from "node:fs";
import { request } from "node:http";
import path from "node:path";
import { absolute, AppError, inside, kind, readDirectory, readFile } from "./files.js";

export function gatewayUser(headers) {
  const uid = headers.get("x-trim-userid");
  if (!/^(0|[1-9]\d{0,9})$/.test(uid || "") || Number(uid) > 0xffffffff) throw new AppError("login", 401);
  return Number(uid);
}

export function platformFileApi(token, socket = "/var/run/trim_open_gateway_apiscope.socket") {
  return async (method, data) => {
    try {
      if (!token) throw new Error("missing token");
      const body = JSON.stringify({ req: `trim.file.${method}`, reqId: crypto.randomUUID(), appName: "appstore.rpgmaker.player", data });
      return await new Promise((resolve, reject) => {
        const call = request({
          socketPath: socket, path: "/api/v1/trimapp", method: "POST", signal: AbortSignal.timeout(8000),
          headers: { host: "localhost", authorization: `Bearer ${token}`, "content-type": "application/json",
            "content-length": Buffer.byteLength(body) }
        }, async response => {
          try {
            if (response.statusCode < 200 || response.statusCode >= 300) {
              response.destroy();
              throw new Error("api response");
            }
            const chunks = [];
            let size = 0;
            for await (const chunk of response) {
              size += chunk.byteLength;
              if (size > 8 * 1024 * 1024) throw new Error("api response size");
              chunks.push(chunk);
            }
            const payload = JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
            if (payload.code !== 0) throw new Error("api response");
            resolve(payload.data);
          } catch (error) {
            reject(error);
          }
        });
        call.on("error", reject);
        call.end(body);
      });
    } catch {
      throw new AppError("platform-files", 503);
    }
  };
}

export function userScope(api, uid, games, state) {
  // Each HTTP operation gets fresh permissions. Requests within one operation share
  // a lookup, but do not bypass ACL checks on individual resources or saves.
  let grants;
  const permitted = new Map();
  const allowedSource = file => !inside(state, file);
  async function load() {
    if (!grants) {
      const result = await api("getUserAccessibleFolders", { uid });
      if (!Array.isArray(result?.paths)) throw new AppError("platform-files", 503);
      grants = [games];
      for (const raw of result.paths) {
        try { grants.push(absolute(raw)); } catch { /* ignore unusable grants */ }
      }
    }
  }
  const contains = file => allowedSource(file) && grants.some(root => inside(root, file));
  async function readable(file) {
    await load();
    if (!contains(file)) return false;
    if (!permitted.has(file)) {
      const rows = await api("checkUserACL", { uid, path: [file] });
      if (!Array.isArray(rows)) throw new AppError("platform-files", 503);
      permitted.set(file, rows.some(row => row?.path === file && row.readable === true));
    }
    return permitted.get(file);
  }
  async function requireRead(file) {
    if (!await readable(file)) throw new AppError("authorization", 403);
  }
  async function type(file) {
    // ACL APIs can reject paths that do not exist. Only stat candidates inside grants.
    await load();
    if (!contains(file)) return null;
    const result = await kind(file);
    return result && await readable(file) ? result : null;
  }
  return {
    load, contains, requireRead, type,
    async list(file) {
      return await type(file) === "directory" ? readDirectory(file) : [];
    },
    async optional(file, limit) {
      if (await type(file) !== "file") return null;
      try {
        return await readFile(file, limit);
      } catch (error) {
        if (["too-large", "ENOENT", "EACCES", "ELOOP", "ENOTDIR", "path"].includes(error.code)) return null;
        throw error;
      }
    },
    async read(file, limit) {
      await requireRead(file);
      return readFile(file, limit);
    },
    async readAsset(root, file, limit) {
      if (await kind(file) === "file") return this.read(file, limit);
      let actual = root;
      for (const segment of path.relative(root, file).split(path.sep)) {
        const exact = path.join(actual, segment);
        if (await kind(exact)) {
          actual = exact;
          continue;
        }
        const matches = (await this.list(actual)).filter(entry => entry.name.toLowerCase() === segment.toLowerCase());
        if (matches.length !== 1) throw new AppError("missing", 404);
        actual = path.join(actual, matches[0].name);
      }
      return this.read(actual, limit);
    }
  };
}

export function shareLocation(name, paths = process.env.TRIM_DATA_SHARE_PATHS || "", appDir = "/var/apps/appstore.rpgmaker.player") {
  const shared = paths.split(":").find(value => value.endsWith(`/appstore.rpgmaker.player/${name}`));
  if (shared) return shared;
  const preferred = path.join(appDir, "share", "appstore.rpgmaker.player", name);
  if (existsSync(preferred)) return preferred;
  return path.join(appDir, "shares", name);
}
