import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { AppError } from "./files.js";
import { readJson, writeJson } from "./state.js";
import { nativeZipLimit } from "./native-saves.js";
import { serveHttp } from "./http-server.js";

const cookieName = "appstore_rpgmaker_player";
const ticketLifetime = 60_000;
const sessionLifetime = 8 * 60 * 60 * 1000;
const defaults = { enabled: false, address: "0.0.0.0", port: 17880 };
const secret = () => randomBytes(32).toString("base64url");

function config(value) {
  if (typeof value?.enabled !== "boolean" || typeof value.address !== "string" ||
    !isIP(value.address) || !Number.isInteger(value.port) || value.port < 1024 || value.port > 65535) {
    throw new AppError("listener-config");
  }
  return { enabled: value.enabled, address: value.address, port: value.port };
}

export function createListener(file, handler, prefix, serve = serveHttp) {
  let settings = defaults;
  let server;
  let failure = false;
  let operation = Promise.resolve();
  const tickets = new Map();
  const sessions = new Map();

  function find(map, value, consume = false) {
    const item = map.get(value);
    if (!item) return null;
    if (Date.now() >= item.expires) {
      map.delete(value);
      return null;
    }
    if (consume) map.delete(value);
    return item.uid;
  }

  function issue(map, uid, lifetime, limit) {
    const now = Date.now();
    for (const [key, item] of map) if (item.expires <= now) map.delete(key);
    if (map.size >= limit) throw new AppError("listener-busy", 503);
    const value = secret();
    map.set(value, { uid, expires: now + lifetime });
    return value;
  }

  const inspect = () => ({ ...settings, active: Boolean(server), failure });
  async function listen(value) {
    try {
      return await serve({ hostname: value.address, port: value.port, maxRequestBodySize: nativeZipLimit, fetch: handler });
    } catch {
      throw new AppError("listener-bind", 409);
    }
  }

  function ordered(task) {
    const next = operation.then(task);
    operation = next.catch(() => {});
    return next;
  }

  return {
    inspect,
    restore: () => ordered(async () => {
      try {
        settings = config(await readJson(file, defaults));
        if (settings.enabled) server = await listen(settings);
      } catch (error) {
        failure = true;
        console.warn("Could not restore the optional TCP listener:", error.code || error.message);
      }
    }),
    update: value => ordered(async () => {
      const next = config(value);
      if (server && next.enabled && settings.address === next.address && settings.port === next.port) return inspect();
      const previous = server;
      const samePort = previous && settings.port === next.port;
      if (samePort && next.enabled) {
        await previous.stop(true);
        server = undefined;
      }
      let replacement;
      try {
        if (next.enabled) replacement = await listen(next);
        await writeJson(file, next);
      } catch (error) {
        if (replacement) await replacement.stop(true);
        if (samePort && next.enabled) {
          try { server = await listen(settings); } catch { failure = true; }
        }
        throw error;
      }
      settings = next;
      server = replacement;
      tickets.clear();
      sessions.clear();
      failure = false;
      if (previous && !(samePort && next.enabled)) await previous.stop(true);
      return inspect();
    }),
    stop: () => ordered(async () => {
      if (server) await server.stop(true);
      server = undefined;
      tickets.clear();
      sessions.clear();
    }),
    ticket(uid) {
      if (!server) throw new AppError("listener-inactive", 409);
      return issue(tickets, uid, ticketLifetime, 512);
    },
    redeem(ticket) {
      if (!server || typeof ticket !== "string" || !/^[\w-]{43}$/.test(ticket)) throw new AppError("login", 401);
      const uid = find(tickets, ticket, true);
      if (uid === null) throw new AppError("login", 401);
      const session = issue(sessions, uid, sessionLifetime, 4096);
      return `${cookieName}=${session}; Path=${prefix}/; Max-Age=${sessionLifetime / 1000}; HttpOnly; SameSite=Strict`;
    },
    identity(request) {
      if (!server) throw new AppError("login", 401);
      const session = request.headers.get("cookie")?.split(";").map(part => part.trim())
        .find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
      const uid = find(sessions, session);
      if (uid === null) throw new AppError("login", 401);
      return uid;
    }
  };
}
