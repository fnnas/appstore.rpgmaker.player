import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { serveHttp } from "../app/http-server.js";
import { saveArchive, saveZipEntries } from "../app/native-saves.js";
import { platformFileApi } from "../app/platform.js";
import { PREFIX } from "../app/server.js";
import { useTranslationCache } from "../app/translation-cache.js";

const exec = promisify(execFile);
const parent = await realpath(os.tmpdir());
const root = await mkdtemp(path.join(parent, "rpg-runtime-"));
const major = Number(process.versions.node.split(".")[0]);
const runtime = process.versions.bun ? "Bun" : `Node.js ${major}`;
const app = path.join(root, "app");
const launcher = path.join(root, "launcher");
const diagnostic = path.join(root, "failure.log");
const share = path.join(root, "appstore.rpgmaker.player");
const socket = path.join(app, "app.sock");
const env = { ...process.env, TRIM_API_TOKEN: "runtime-smoke", TRIM_APPDEST: app, TRIM_PKGVAR: root,
  TRIM_TEMP_LOGFILE: diagnostic, TRIM_DATA_SHARE_PATHS: `${share}/games:${share}/data` };
const lifecycle = action => exec("bash", [launcher, action], { env, timeout: 32000 });

function get(route, uid) {
  return new Promise((resolve, reject) => {
    const call = request({
      socketPath: socket, path: `${PREFIX}/${route}`, headers: uid === undefined ? {} : { "x-trim-userid": uid }
    }, async response => {
      try {
        const chunks = [];
        for await (const chunk of response) chunks.push(chunk);
        resolve([response.statusCode, Buffer.concat(chunks).toString("utf8")]);
      } catch (error) { reject(error); }
    });
    call.on("error", reject);
    call.end();
  });
}

try {
  await cp("app", app, { recursive: true });
  await symlink(path.resolve("node_modules"), path.join(app, "node_modules"));
  for (const name of ["games", "data"]) await mkdir(path.join(share, name), { recursive: true });
  const localBun = path.join(root, "bun");
  const candidates = path.join(root, "runtimes");
  const script = (await readFile("package/cmd/main", "utf8"))
    .replace("bun=/var/apps/bunjs/target/bin/bun", `bun='${localBun}'`)
    .replace('candidate="/vol1/@appcenter/', `candidate="${candidates}/`);
  await writeFile(launcher, script);
  const cpuError = "error: this CPU does not support the required instructions";
  await writeFile(localBun, `#!/bin/bash\nprintf '%s\\n' '${cpuError}' >&2\nkill -ILL "$$"\n`, { mode: 0o700 });
  await assert.rejects(lifecycle("start"), { code: 1 });
  assert.match(await readFile(diagnostic, "utf8"), /^Bun startup probe failed\. Received SIGILL[\s\S]*required instructions[\s\S]*\nInstall or update Node\.js/);
  await writeFile(localBun, "#!/bin/bash\nexit 0\n");
  await assert.rejects(lifecycle("start"), { code: 1 });
  assert.match(await readFile(diagnostic, "utf8"), /^Bun startup probe failed\. Startup probe exited without reporting success\.\nInstall or update Node\.js/);
  await writeFile(localBun, `#!/bin/bash\nprintf '%s\\n' '${cpuError}' >&2\nexit 1\n`);
  await assert.rejects(lifecycle("start"), { code: 1 });
  assert.match(await readFile(diagnostic, "utf8"), /^Bun startup probe failed\. Startup probe exited with status 1\. error: this CPU does not support the required instructions\nInstall or update Node\.js/);
  if (process.versions.bun) {
    const standaloneProbe = path.join(root, "runtime-probe.mjs");
    await cp("app/runtime-probe.js", standaloneProbe);
    const { stdout } = await exec(process.execPath, [standaloneProbe, "bun"]);
    assert.match(stdout, /^Bun [^\n]+\nRPG_RUNTIME_PROBE_OK\n$/);
    await rm(localBun);
    await symlink(process.execPath, localBun);
  } else {
    for (const version of [22, 24, 26].filter(version => version <= major)) {
      const dir = path.join(candidates, `nodejs_v${version}`, "bin");
      await mkdir(dir, { recursive: true });
      const node = path.join(dir, "node");
      if (version === major) await symlink(process.execPath, node);
      else await writeFile(node, '#!/bin/bash\nexit 126\n', { mode: 0o700 });
    }
  }
  await lifecycle("start");
  await lifecycle("status");
  assert.ok((await readFile(path.join(root, "player.log"), "utf8")).includes(`Selected ${runtime}`));
  assert.deepEqual(await get("health"), [204, ""]);
  assert.equal((await get("api/library"))[0], 401);
  assert.deepEqual(JSON.parse((await get("api/library", 1000))[1]).games, []);
  await lifecycle("stop");

  const apiSocket = path.join(root, "api.sock");
  const mock = await serveHttp({ unix: apiSocket, async fetch(req) {
    assert.equal(new URL(req.url).pathname, "/api/v1/trimapp");
    assert.equal(req.headers.get("authorization"), "Bearer runtime-smoke");
    const { req: method, data } = await req.json();
    assert.equal(method, "trim.file.checkUserACL");
    return Response.json({ code: 0, data });
  } });
  try {
    const api = platformFileApi("runtime-smoke", apiSocket);
    assert.deepEqual(await api("checkUserACL", { uid: 1000, path: [share] }), { uid: 1000, path: [share] });
  } finally { await mock.stop(true); }

  const file = path.join(root, "cache.sqlite");
  const profile = "device:ja:zh";
  await useTranslationCache(file, { action: "store", profile, entries: [["原文", "译文"]], generation: "0" });
  assert.deepEqual(await useTranslationCache(file, { action: "lookup", profile, texts: ["原文"] }),
    { generation: "0", count: 1, translations: ["译文"] });
  const bytes = Buffer.from('{"fixture":true}');
  assert.deepEqual([...saveZipEntries(saveArchive([["Contents.json", bytes]]), () => 1024)][0].contents, bytes);
  console.log(`Runtime smoke passed for ${runtime}: failed Bun probe, gateway, Unix API, SQLite and ZIP.`);
} finally {
  await lifecycle("stop").catch(() => {});
  if (path.dirname(root) === parent && path.basename(root).startsWith("rpg-runtime-")) {
    await rm(root, { recursive: true, force: true });
  }
}
