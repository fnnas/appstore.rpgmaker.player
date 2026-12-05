import path from "node:path";
import { chmod, lstat, mkdir, realpath } from "node:fs/promises";
import { serveHttp } from "./http-server.js";
import { createListener } from "./listener.js";
import { nativeZipLimit } from "./native-saves.js";
import { platformFileApi, shareLocation } from "./platform.js";
import { createHandler, PREFIX } from "./server.js";
import { createStore, readJson } from "./state.js";
import { createTranslator } from "./translator.js";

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
const server = await serveHttp({ unix: socket, maxRequestBodySize: nativeZipLimit,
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
