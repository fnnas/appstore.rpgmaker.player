import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const prefix = "/app/appstore-rpgmaker-player";
const appName = "RPG Maker 游戏库";
const desktopApp = /^(应用中心|應用中心|App Center)$/i;
const installedTab = /^(已安装|已安裝|Installed)$/i;
const versionLabel = /^(当前版本|目前版本|當前版本|Current version)$/i;
const { RPG_NAS_URL, RPG_NAS_USER, RPG_NAS_PASSWORD, RPG_NAS_VERSION, RPG_CHROMIUM } = process.env;

assert(RPG_NAS_URL && RPG_NAS_USER && RPG_NAS_PASSWORD, "Set RPG_NAS_URL, RPG_NAS_USER and RPG_NAS_PASSWORD.");
const nas = new URL(RPG_NAS_URL);
assert(["http:", "https:"].includes(nas.protocol) && !nas.username && !nas.password, "Use a fnOS HTTP(S) origin.");
const origin = nas.origin;
const manifest = await readFile(new URL("../package/manifest", import.meta.url), "utf8");
const expectedVersion = RPG_NAS_VERSION || manifest.match(/^version=(.+)$/m)[1].trim();
const browser = await chromium.launch({ executablePath: RPG_CHROMIUM || undefined });

try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(origin);
  try {
    await page.getByPlaceholder(/^(用户名|使用者名稱|帳號|Username)$/i).fill(RPG_NAS_USER);
    const password = page.locator('input[type="password"]').first();
    await password.fill(RPG_NAS_PASSWORD);
    await password.press("Enter");
    await page.getByText(desktopApp, { exact: true }).first().waitFor();
  } catch {
    throw new Error("fnOS sign-in did not reach the desktop.");
  }

  await page.getByText(desktopApp, { exact: true }).first().dblclick();
  await page.getByText(installedTab, { exact: true }).click();
  await page.locator("p").filter({ hasText: /^RPG Maker 游戏库$/ }).first().click();
  const version = await page.getByText(versionLabel, { exact: true }).evaluate(element =>
    element.parentElement.innerText.match(/\b\d+\.\d+\.\d+(?:-[\w.-]+)?\b/)?.[0]);
  assert.equal(version, expectedVersion, "Installed FPK version");

  const health = await page.request.get(`${origin}${prefix}/health`);
  assert.equal(health.status(), 204, "fnOS gateway health");
  const library = await page.request.get(`${origin}${prefix}/api/library`);
  assert.equal(library.status(), 200, "Game library status");
  const { games } = await library.json();
  assert(Array.isArray(games), "Game library response");

  await page.reload();
  await page.getByText(appName, { exact: true }).first().dblclick();
  const frame = page.frameLocator(`iframe[src*="${prefix}/"]`).first();
  await frame.locator("#library-view").waitFor();
  await frame.locator("#game-view-mode").waitFor();
  console.log(`fnOS smoke passed for ${version} (${games.length} registered games).`);
} finally {
  await browser.close();
}
