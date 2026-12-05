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
    const apiRequestId = crypto.randomUUID();
    const fail = (reason, fields) =>
      new AppError("platform-files", 503, { stage: "file-api", reason, method, apiRequestId, ...fields });
    try {
      if (!token) throw fail("missing-token");
      const body = JSON.stringify({ req: `trim.file.${method}`, reqId: apiRequestId, appName: "appstore.rpgmaker.player", data });
      return await new Promise((resolve, reject) => {
        const call = request({
          socketPath: socket, path: "/api/v1/trimapp", method: "POST", signal: AbortSignal.timeout(8000),
          headers: { host: "localhost", authorization: `Bearer ${token}`, "content-type": "application/json",
            "content-length": Buffer.byteLength(body) }
        }, async response => {
          try {
            if (response.statusCode < 200 || response.statusCode >= 300) {
              response.destroy();
              throw fail("http-status", { upstreamStatus: response.statusCode });
            }
            const chunks = [];
            let size = 0;
            for await (const chunk of response) {
              size += chunk.byteLength;
              if (size > 8 * 1024 * 1024) throw fail("response-too-large");
              chunks.push(chunk);
            }
            const payload = JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
            if (payload?.code !== 0) throw fail("api-rejected", {
              ...(typeof payload?.code === "number" ? { upstreamCode: payload.code } : {})
            });
            resolve(payload.data);
          } catch (error) {
            reject(error);
          }
        });
        call.on("error", reject);
        call.end(body);
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error.name === "AbortError") throw fail("timeout", { systemCode: error.code });
      if (error instanceof SyntaxError) throw fail("invalid-json");
      throw fail("connection-error", { systemCode: error.code });
    }
  };
}

export function userScope(api, uid, games, state, reportReadFailure) {
  // Each HTTP operation gets fresh permissions. Requests within one operation share
  // a lookup, but do not bypass ACL checks on individual resources or saves.
  let grants;
  const permitted = new Map();
  const allowedSource = file => !inside(state, file);
  async function load() {
    if (!grants) {
      const result = await api("getUserAccessibleFolders", { uid });
      if (!Array.isArray(result?.paths)) {
        throw new AppError("platform-files", 503, { stage: "file-api", reason: "invalid-grant-response", method: "getUserAccessibleFolders" });
      }
      grants = [games];
      for (const raw of result.paths) {
        try { grants.push(absolute(raw)); } catch { /* ignore unusable grants */ }
      }
    }
  }
  const contains = file => allowedSource(file) && grants.some(root => inside(root, file));
  function requireGrant(files) {
    const file = files.find(candidate => !contains(candidate));
    if (file !== undefined) throw new AppError("authorization", 403, {
      stage: "grant", reason: allowedSource(file) ? "directory-not-granted" : "private-data-directory", failedPath: file
    });
  }
  async function checkPaths(files) {
    const unchecked = [...new Set(files.filter(file => !permitted.has(file)))];
    if (!unchecked.length) return;
    const rows = await api("checkUserACL", { uid, path: unchecked });
    if (!Array.isArray(rows)) {
      throw new AppError("platform-files", 503, { stage: "file-api", reason: "invalid-acl-response", method: "checkUserACL" });
    }
    const result = new Map();
    for (const row of rows) {
      if (typeof row?.path !== "string" || result.get(row.path) === true) continue;
      if (row.readable === true) result.set(row.path, true);
      else if (row.readable === false) result.set(row.path, "read-denied");
      else if (!result.has(row.path)) result.set(row.path, "invalid-acl-entry");
    }
    for (const file of unchecked) permitted.set(file, result.get(file) ?? "missing-acl-entry");
  }
  async function readable(file) {
    await load();
    if (!contains(file)) return false;
    await checkPaths([file]);
    return permitted.get(file) === true;
  }
  async function requireRead(...files) {
    await load();
    requireGrant(files);
    await checkPaths(files);
    const file = files.find(candidate => permitted.get(candidate) !== true);
    if (file !== undefined) throw new AppError("authorization", 403, {
      stage: "acl", reason: permitted.get(file), failedPath: file
    });
  }
  async function type(file) {
    // ACL APIs can reject paths that do not exist. Only stat candidates inside grants.
    await load();
    if (!contains(file)) return null;
    const result = await kind(file);
    return result && await readable(file) ? result : null;
  }
  async function read(file, limit, required = []) {
    await requireRead(...required, file);
    return onFile(file, () => readFile(file, limit));
  }
  async function readAsset(root, file, limit, required) {
    await load();
    requireGrant([...required, file]);
    if (await onFile(file, () => kind(file, true)) === "file") return read(file, limit, required);
    if (required.length) await requireRead(...required);
    let actual = root;
    for (const segment of path.relative(root, file).split(path.sep)) {
      const exact = path.join(actual, segment);
      if (await onFile(exact, () => kind(exact, true))) {
        actual = exact;
        continue;
      }
      await requireRead(actual);
      const entries = await onFile(actual, () => readDirectory(actual));
      const matches = entries.filter(entry => entry.name.toLowerCase() === segment.toLowerCase());
      if (matches.length !== 1) throw new AppError("missing", 404, {
        stage: "filesystem", reason: matches.length ? "ambiguous-file-name" : "file-not-found", failedPath: exact
      });
      actual = path.join(actual, matches[0].name);
    }
    return read(actual, limit);
  }
  async function report(file, task) {
    try {
      return await task();
    } catch (error) {
      reportReadFailure?.(file, error);
      throw error;
    }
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
    read(file, limit, required) {
      return report(file, () => read(file, limit, required));
    },
    readAsset(root, file, limit, required = []) {
      return report(file, () => readAsset(root, file, limit, required));
    }
  };
}

async function onFile(file, task) {
  try {
    return await task();
  } catch (error) {
    error.details = { stage: "filesystem", failedPath: file, ...error.details };
    throw error;
  }
}

export function shareLocation(name, paths = process.env.TRIM_DATA_SHARE_PATHS || "", appDir = "/var/apps/appstore.rpgmaker.player") {
  const shared = paths.split(":").find(value => value.endsWith(`/appstore.rpgmaker.player/${name}`));
  if (shared) return shared;
  const preferred = path.join(appDir, "share", "appstore.rpgmaker.player", name);
  if (existsSync(preferred)) return preferred;
  return path.join(appDir, "shares", name);
}
