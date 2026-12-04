import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { RE2JS } from "re2js";
import { createDialogueTextTools } from "../app/public/dialogue-text.js";
import { createPlayPresetValidator } from "../app/play-preset.js";
import { createTranslationCorrections, createTranslationRules } from "../app/translation-rules.js";
import { createMapImageTools } from "../app/map-image.js";
import { createMapCache } from "../app/map-cache.js";
import { createMapRoutePlanner } from "../app/map-route.js";
import { createGalleryControls } from "../app/gallery.js";
import { createGameDataSearch } from "../app/game-data-search.js";
import { createGamepadMapping } from "../app/public/gamepad-mapping.js";
import { maxMCenterRules } from "../app/mcenter.js";
import { createLockVariableTools, lockPresetFits } from "../app/public/mtool-locks.js";
import { createMCenterTextFilters } from "../app/mcenter-text.js";
import { translateProtected } from "../app/public/translation-protection.js";

const source = await readFile(new URL("../app/public/runtime-tools.js", import.meta.url), "utf8");
const embedded = `const maxMCenterRules = ${maxMCenterRules};\n${createDialogueTextTools.toString()}\n${createMapImageTools.toString()}\n${createMapRoutePlanner.toString()}\n${createGalleryControls.toString()}\n${createGameDataSearch.toString()}\n${createGamepadMapping.toString()}\n${createLockVariableTools.toString()}\n${lockPresetFits.toString()}\n${createPlayPresetValidator.toString()}\n${createTranslationRules.toString()}\n${createTranslationCorrections.toString()}\n${source}\ncreateRuntimeTools`;

test("restores a full native variable and switch preset without exceeding either category limit", async () => {
  const values = () => {
    const data = new Map();
    return { value: id => data.get(id), setValue: (id, value) => data.set(id, value) };
  };
  const g = { $gameParty: {}, $gameSystem: {}, $gameMap: { mapId: () => 1 },
    $gameVariables: values(), $gameSwitches: values(), $dataSystem: { variables: Array(258), switches: Array(258) } };
  const tools = runInNewContext(embedded, {})(g);
  const locks = Array.from({ length: 256 }, (_, i) => [
    { section: "variables", id: i + 1, value: i },
    { section: "switches", id: i + 1, value: false }
  ]).flat();
  await tools.run({ action: "lock-preset-apply", locks });
  expect((await tools.run({ action: "lock-preset-read" })).locks).toHaveLength(512);
  expect(g.$gameVariables.value(256)).toBe(255);
  await expect(tools.run({ action: "lock-preset-apply", locks: [
    ...locks, { section: "variables", id: 257, value: 1 }
  ] })).rejects.toThrow("锁定方案无效");
  expect((await tools.run({ action: "lock-preset-read" })).locks).toHaveLength(512);
});

test("lists active PIXI filters and rejects instances detached from the current scene", async () => {
  const create = runInNewContext(embedded, {});
  class ToneFilter { enabled = true; }
  const tone = new ToneFilter();
  const child = { name: "map", filters: [tone] };
  const scene = { children: [child, child] };
  const manager = { _scene: scene };
  const tools = create({ SceneManager: manager });
  const { rows } = await tools.run({ action: "render-filters" });
  expect(rows).toEqual([{ id: 1, name: "ToneFilter", target: "map", enabled: true }]);
  await tools.run({ action: "render-filter-toggle", id: rows[0].id, value: false });
  expect(tone.enabled).toBe(false);
  manager._scene = {};
  await expect(tools.run({ action: "render-filter-toggle", id: rows[0].id, value: true })).rejects.toThrow("当前场景的滤镜已变化");
});

test("searches writable game data, refines by a changed value and releases stale object locks", () => {
  let reads = 0;
  const board = { bank: 13579, unrelated: 13579, privateNote: "name" };
  Object.defineProperty(board, "readOnly", { enumerable: true, value: 13579 });
  Object.defineProperty(board, "deferred", { enumerable: true, get() { reads++; return 13579; } });
  board.cycle = board;
  const game = { $gameParty: board, hidden: { value: 13579 } };
  const search = createGameDataSearch(game);
  const initial = search.run({ action: "data-search-start", query: "13579", exact: true });
  expect(initial.rows.map(row => row.path.at(-1))).toEqual(["bank", "unrelated"]);
  expect(reads).toBe(0);
  board.bank += 1;
  const changed = search.run({ action: "data-search-refine", query: "", mode: "changed" });
  expect(changed.rows).toHaveLength(1);
  const [{ id, path }] = changed.rows;
  expect(path).toEqual(["$gameParty", "bank"]);
  expect(() => search.run({ action: "data-search-set", id, value: "5", locked: true })).toThrow();
  search.run({ action: "data-search-set", id, value: 5, locked: true });
  board.bank = 6;
  search.enforce();
  expect(board.bank).toBe(5);
  expect(search.run({ action: "data-search-locks" }).total).toBe(1);
  expect(search.run({ action: "data-search-back" }).total).toBe(2);
  game.$gameParty = { bank: 7 };
  search.enforce();
  expect(search.run({ action: "data-search-locks" }).total).toBe(0);
  expect(game.$gameParty.bank).toBe(7);
});

test("keeps search history independent while the tracked game locks remain shared", () => {
  const game = { $gameParty: { gold: 17, rank: 4 } };
  const search = createGameDataSearch(game);
  const primary = search.run({ action: "data-search-start", query: "17", exact: true }).searchId;
  const other = search.run({ action: "data-search-new" }).searchId;
  expect(other).not.toBe(primary);
  const rank = search.run({ action: "data-search-start", searchId: other, query: "4", exact: true }).rows[0];
  search.run({ action: "data-search-set", searchId: other, id: rank.id, locked: true, value: 8 });
  game.$gameParty.gold = 18;
  expect(search.run({ action: "data-search-refine", searchId: primary, mode: "changed", query: "" }).rows).toHaveLength(1);
  expect(search.run({ action: "data-search-page", searchId: other }).canBack).toBe(false);
  expect(search.run({ action: "data-search-close", searchId: primary }).searchId).toBe(other);
  expect(search.run({ action: "data-search-locks" }).rows[0]).toMatchObject({ value: 8, locked: true });
});

test("finds plugin state introduced by game scripts and respects the search scope", () => {
  const game = { unrelated: { value: 24680 }, $gameVariables: { _data: [null, 24680] } };
  const search = createGameDataSearch(game);
  game.QAPluginState = { charge: 24680 };
  game.QAPluginLimit = 24680;
  expect(search.run({ action: "data-search-start", query: "24680", exact: true }).rows.map(item => item.path.join(".")).sort()).toEqual([
    "$gameVariables._data.1", "QAPluginLimit", "QAPluginState.charge"
  ]);
  expect(search.run({ action: "data-search-start", query: "24680", exact: true, plugins: false }).rows.map(item => item.path))
    .toEqual([["$gameVariables", "_data", "1"]]);
});

test("recovers a blocked map without replacing its autonomous routes or saved state", async () => {
  const create = runInNewContext(embedded, { performance });
  const autonomous = { repeat: true, list: [] };
  const forced = { repeat: true, list: [{ code: 1 }] };
  const player = {
    _moveRoute: forced, _waitCount: 30, isMoveRouteForcing: () => true,
    processRouteEnd() {
      expect(this._moveRoute.repeat).toBe(false);
      this._moveRoute = autonomous;
    }
  };
  const event = { _moveRoute: autonomous, _waitCount: 12, isMoveRouteForcing: () => false };
  let pictures = 1, sceneFade, screenFade;
  class SceneMap { startFadeIn(value) { sceneFade = value; } }
  class SceneTitle {}
  class SceneOptions {}
  const manager = { _scene: new SceneMap(), _stack: [SceneMap],
    goto(target) { this._scene = new target(); },
    clearStack() { this._stack.length = 0; },
    pop() { this.goto(this._stack.pop()); },
    push(target) { this._stack.push(this._scene.constructor); this.goto(target); }
  };
  const tools = create({
    Scene_Map: SceneMap, Scene_Title: SceneTitle, Scene_Options: SceneOptions, SceneManager: manager,
    $gameParty: { inBattle: () => false }, $gameSystem: {}, $gamePlayer: player,
    $gameMap: { events: () => [event], mapId: () => 1 },
    $gameScreen: { clearPictures: () => { pictures = 0; }, startFadeIn: value => { screenFade = value; } }
  });
  const recover = section => tools.run({ action: "recover-map", section });
  await recover("pictures");
  await recover("fade");
  await recover("forced-route");
  expect({ pictures, sceneFade, screenFade }).toEqual({ pictures: 0, sceneFade: 24, screenFade: 24 });
  expect(player._moveRoute).toBe(autonomous);
  expect(forced.repeat).toBe(true);
  expect(player._waitCount).toBe(0);
  expect(event._waitCount).toBe(12);
  await tools.run({ action: "scene", section: "options" });
  expect(manager._scene).toBeInstanceOf(SceneOptions);
  await recover("pop");
  expect(manager._scene).toBeInstanceOf(SceneMap);
  await recover("title");
  expect(manager._scene).toBeInstanceOf(SceneTitle);
  expect(manager._stack).toHaveLength(0);
});

test("closes active message inputs and resumes only a recorded map failure", async () => {
  const create = runInNewContext(embedded, { performance, Error });
  class SceneMap {}
  let closed = 0, stopped = false, erased = 0;
  const scene = new SceneMap();
  const input = { deactivate() { this.active = false; }, close() { closed++; }, active: true };
  scene._choiceListWindow = input;
  scene._messageWindow = {
    pause: true, _waitCount: 4, _textState: { index: 1 },
    terminateMessage() { closed++; }
  };
  const manager = { _scene: scene, catchException() { stopped = true; }, resume() { stopped = false; } };
  const tools = create({ Scene_Map: SceneMap, SceneManager: manager, Graphics: { eraseError() { erased++; } },
    $gameParty: {}, $gameSystem: {}, $gameMap: { mapId: () => 1 }, $gamePlayer: {} });
  const recover = section => tools.run({ action: "recover-map", section });
  await recover("close-message");
  expect([closed, input.active, scene._messageWindow._waitCount, scene._messageWindow.pause]).toEqual([2, false, 0, false]);
  await expect(recover("resume-error")).rejects.toThrow("没有可恢复的地图错误");
  manager.catchException(["LoadError"]);
  await expect(recover("resume-error")).rejects.toThrow("没有可恢复的地图错误");
  manager.catchException(new Error("Fixture exception"));
  expect((await tools.run({ action: "overview" })).mapFailure).toBe("Fixture exception");
  expect(stopped).toBe(true);
  expect(await recover("resume-error")).toEqual({ close: true });
  expect([stopped, erased]).toEqual([false, 1]);
  expect((await tools.run({ action: "overview" })).mapFailure).toBeUndefined();
});

test("adjusts battle HP for participating battlers during command input", async () => {
  const create = runInNewContext(embedded, { performance });
  const battler = (hp, mhp, appears = true) => ({ hp, mhp, isAppeared: () => appears, setHp(value) { this.hp = value; } });
  const enemy = battler(13, 50);
  const hidden = battler(39, 55, false);
  const actor = battler(19, 40);
  const reserve = battler(11, 30);
  let commandPhase = true;
  const tools = create({
    $gameParty: { inBattle: () => true, battleMembers: () => [actor], members: () => [actor, reserve] },
    $gameSystem: {}, $gameMap: { mapId: () => 2 },
    $gameTroop: { members: () => [enemy, hidden] }, BattleManager: { isInputting: () => commandPhase }
  });
  const adjust = value => tools.run({ action: "battle", value });
  await adjust("enemies-one");
  expect([enemy.hp, hidden.hp]).toEqual([1, 39]);
  await adjust("enemies-full");
  expect([enemy.hp, hidden.hp]).toEqual([50, 39]);
  await adjust("party-one");
  expect([actor.hp, reserve.hp]).toEqual([1, 11]);
  await adjust("party-zero");
  expect([actor.hp, reserve.hp]).toEqual([0, 11]);
  commandPhase = false;
  await expect(adjust("enemies-one")).rejects.toThrow("请在战斗指令界面使用");
  expect(enemy.hp).toBe(50);
});

test("uses the battle experience rate in reward totals and resets it with older play presets", async () => {
  const create = runInNewContext(embedded, { performance });
  class Troop { expTotal() { return 35; } }
  const tools = create({ Game_Troop: Troop });
  const old = (await tools.run({ action: "play-preset-read" })).preset;
  const troop = new Troop();
  await tools.run({ action: "option", section: "experienceRate", value: 2.5 });
  expect(troop.expTotal()).toBe(87);
  const { preset } = await tools.run({ action: "play-preset-read" });
  expect(preset.experienceRate).toBe(2.5);
  await tools.run({ action: "option", section: "experienceRate", value: 0 });
  expect(troop.expTotal()).toBe(0);
  await tools.run({ action: "play-preset-apply", preset: old });
  expect(troop.expTotal()).toBe(35);
  await expect(tools.run({ action: "option", section: "experienceRate", value: Infinity })).rejects.toThrow("无效的游戏选项");
});

test("uses native movement by default and guards opt-in map click teleportation", async () => {
  const create = runInNewContext(embedded, { performance });
  const location = [];
  let nativeClicks = 0, cleared = 0, visible = true, menuPressed = false, mounted = false;
  class SceneMap {
    processMapTouch() { nativeClicks++; }
    isMapTouchOk() { return true; }
    isAnyButtonPressed() { return menuPressed; }
  }
  const scene = new SceneMap();
  const engine = {
    Scene_Map: SceneMap,
    SceneManager: { _scene: scene },
    TouchInput: { isTriggered: () => true, x: 120, y: 144 },
    $gameParty: {},
    $gameSystem: {},
    $gameTemp: { clearDestination: () => { cleared++; } },
    $gamePlayer: { locate: (...position) => location.push(position), isInVehicle: () => mounted,
      followers: () => ({ isVisible: () => visible }),
      showFollowers: () => { visible = true; }, hideFollowers: () => { visible = false; } },
    $gameMap: { mapId: () => 1, canvasToMapX: position => Math.floor(position / 48),
      canvasToMapY: position => Math.floor(position / 48), isValid: (x, y) => x < 4 && y < 4 }
  };
  const tools = create(engine);
  const opt = value => tools.run({ action: "option", section: "mapClick", value });
  const original = (await tools.run({ action: "play-preset-read" })).preset;
  scene.processMapTouch();
  await opt("off");
  scene.processMapTouch();
  expect(nativeClicks).toBe(1);
  expect(location).toEqual([]);
  await opt("teleport");
  scene.processMapTouch();
  expect(location).toEqual([[2, 3]]);
  menuPressed = true;
  scene.processMapTouch();
  menuPressed = false;
  mounted = true;
  scene.processMapTouch();
  mounted = false;
  engine.TouchInput.x = 800;
  scene.processMapTouch();
  expect(location).toHaveLength(1);
  expect(cleared).toBeGreaterThan(0);
  await tools.run({ action: "followers", value: false });
  expect((await tools.run({ action: "overview" })).followersVisible).toBe(false);
  await tools.run({ action: "play-preset-apply", preset: original });
  scene.processMapTouch();
  expect(nativeClicks).toBe(2);
});

test("unlocks existing dialogue choices without unlocking other commands or invalid indexes", async () => {
  const create = runInNewContext(embedded, { performance });
  class Command {
    index() { return this.selected ?? 0; }
    maxItems() { return 2; }
    isCommandEnabled(index) { return index === 1; }
    isCurrentItemEnabled() { return this.isCommandEnabled(this.index()); }
  }
  class Choice extends Command {}
  const tools = create({ Window_ChoiceList: Choice });
  const old = (await tools.run({ action: "play-preset-read" })).preset;
  const choice = new Choice();
  expect(choice.isCurrentItemEnabled()).toBe(false);
  await tools.run({ action: "option", section: "unlockChoices", value: true });
  expect(choice.isCurrentItemEnabled()).toBe(true);
  expect(new Command().isCurrentItemEnabled()).toBe(false);
  choice.selected = -1;
  expect(choice.isCurrentItemEnabled()).toBe(false);
  choice.selected = 0;
  await tools.run({ action: "play-preset-apply", preset: old });
  expect(choice.isCurrentItemEnabled()).toBe(false);
});

test("applies configurable resource locks to initialized party actors and skill payments", async () => {
  const create = runInNewContext(embedded, { performance });
  class Actor {
    constructor(id) { this.id = id; this.mhp = 40; this.mmp = 20; this._hp = 12; this._mp = 8; this._tp = 1; }
    actorId() { return this.id; }
    maxTp() { return 100; }
    refresh() {}
    paySkillCost() { this._mp -= 3; this._tp -= 2; }
  }
  const actor = new Actor(1);
  const unregistered = new Actor(1);
  const outsider = new Actor(2);
  const tools = create({ Game_Actor: Actor, $gameParty: { _actors: [1], allMembers: () => [actor] },
    $gameActors: { _data: [null, actor, outsider] } });
  const old = (await tools.run({ action: "play-preset-read" })).preset;
  const value = { hp: "max", mp: 6, tp: 3 };
  await tools.run({ action: "option", section: "resourceLocks", value });
  expect([actor._hp, actor._mp, actor._tp]).toEqual([40, 6, 3]);
  actor._hp = 1;
  actor.refresh();
  actor.paySkillCost();
  expect([actor._hp, actor._mp, actor._tp]).toEqual([40, 6, 3]);
  unregistered.refresh();
  outsider.paySkillCost();
  expect(unregistered._hp).toBe(12);
  expect(outsider._mp).toBe(5);
  expect((await tools.run({ action: "play-preset-read" })).preset.resourceLocks).toEqual(value);
  await tools.run({ action: "play-preset-apply", preset: old });
  actor.paySkillCost();
  expect([actor._mp, actor._tp]).toEqual([3, 1]);
});

test("plans a reachable chain containing choices, simulated switches and variable transfers", async () => {
  const command = (code, parameters, indent = 0) => ({ code, parameters, indent });
  const event = (id, x, y, ...pages) => ({ id, name: `Gate ${id}`, x, y, pages });
  const page = (conditions, list) => ({ conditions, list, trigger: 0, priorityType: 0 });
  const maps = new Map([
    [1, { width: 4, height: 3, events: [
      event(1, 1, 1, page({}, [
        command(102, [["Road", "Dead end"]]),
        command(402, [0, "Road"]),
        command(121, [2, 2, 0], 1),
        command(201, [0, 2, 1, 1, 0, 0], 1),
        command(402, [1, "Dead end"]),
        command(201, [0, 4, 1, 1, 0, 0], 1),
        command(404, [])
      ]))
    ] }],
    [2, { width: 4, height: 3, events: [
      event(2, 2, 1, page({ switch1Valid: true, switch1Id: 2 }, [
        command(111, [1, 9, 0, 4, 1]),
        command(201, [1, 3, 4, 5, 0, 0], 1),
        command(412, [])
      ]))
    ] }],
    [3, { width: 4, height: 3, events: [] }],
    [4, { width: 4, height: 3, events: [] }]
  ]);
  const planner = createMapRoutePlanner();
  const initial = new Map([["var:3", 3], ["var:4", 0], ["var:5", 2], ["var:9", 4]]);
  const find = () => planner.find({
    start: { id: 1, x: 0, y: 0 },
    goal: 3,
    readMap: async id => maps.get(id),
    passability: map => new Uint8Array(map.width * map.height).fill(15),
    value: key => initial.get(key) ?? false,
    name: id => maps.has(id) ? `Stage ${id}` : null
  });
  const { steps, limited } = await find();
  expect(limited).toBe(false);
  expect(steps.map(step => [step.from, step.to, step.choices, step.arrival]))
    .toEqual([[1, 2, ["Road"], [1, 1]], [2, 3, [], [0, 2]]]);
  expect(steps[0].entrance).toMatchObject({ checked: true, stand: [1, 1], distance: 2 });
  expect(steps[0].entrance.segments.reduce((total, segment) => total + segment.count, 0)).toBe(2);
  expect(steps[0].changes).toEqual([{ key: "switch:2", before: false, after: true }]);
  expect(steps[1].changes).toEqual([]);
  expect(initial.has("switch:2")).toBe(false);
  initial.set("var:9", 3);
  expect((await find()).steps).toBeNull();
});

test("checks requested equipped gear and accounts for inventory and equipment spent by a transfer event", async () => {
  const list = [
    { code: 111, parameters: [9, 2, true] },
    { code: 127, indent: 1, parameters: [2, 1, 0, 2, true] },
    { code: 128, indent: 1, parameters: [3, 0, 0, 1, false] },
    { code: 201, indent: 1, parameters: [0, 2, 0, 0] },
    { code: 412 }
  ];
  const second = [
    { code: 111, parameters: [10, 3, false] },
    { code: 201, indent: 1, parameters: [0, 3, 0, 0] },
    { code: 412 }
  ];
  const commands = [list, second];
  const equipped = new Map([["partyOrder", [1, 2]], ["equipKnown:1", true], ["equipKnown:2", true],
    ["equipped-weapon:1:2", 1], ["equipped-weapon:2:2", 1], ["weapon:2", 0],
    ["armor:3", 0], ["max-weapon:2", 99], ["max-armor:3", 99]]);
  const find = () => createMapRoutePlanner().find({
    start: { id: 1, x: 0, y: 0 }, goal: 3, value: key => equipped.get(key) ?? false, name: id => `Map ${id}`,
    readMap: async id => ({ width: 1, height: 1, events: id >= 3 ? [] : [{
      id: 1, x: 0, y: 0, pages: [{ priorityType: 0, trigger: 0, list: commands[id - 1] }]
    }] }),
    passability: () => new Uint8Array(1)
  });
  const { steps, limited } = await find();
  expect(limited).toBe(false);
  expect(steps[0].changes).toEqual([
    { key: "equipped-weapon:1:2", before: 1, after: 0 }, { key: "equipped-weapon:2:2", before: 1, after: 0 },
    { key: "armor:3", before: 0, after: 1 }
  ]);
  expect(steps[1].to).toBe(3);
  expect(equipped.get("armor:3")).toBe(0);
  list[0].parameters[2] = false;
  expect((await find()).steps).toBeNull();
});

test("ignores blocked entrances and flags unknown event scripts", async () => {
  const planner = createMapRoutePlanner();
  const exit = { id: 7, x: 2, y: 0, pages: [{ trigger: 0, priorityType: 0,
    list: [{ code: 355, parameters: ["invalid standalone fixture"] }, { code: 201, parameters: [0, 2, 1, 0] }] }] };
  const start = { id: 1, x: 0, y: 0 };
  const test = flags => planner.find({
    start, goal: 2,
    readMap: async id => ({ width: 3, height: 1, events: id === 1 ? [exit] : [] }),
    passability: () => flags, value: () => false, name: id => `${id}`
  });
  expect(await test(new Uint8Array(3))).toMatchObject({ steps: null, limited: false });
  expect(await test(new Uint8Array([4, 6, 2]))).toMatchObject({ steps: null, limited: true });
});

test("evaluates actor conditions and carries a scripted rename into the following map", async () => {
  const command = (code, parameters, indent = 0) => ({ code, parameters, indent });
  const nested = [2, 3, 4, 6].map((condition, index) => command(111, [4, 3, condition, index + 4], index));
  const first = [...nested, command(320, [3, "Keeper"], 4), command(201, [0, 2, 0, 0], 4),
    ...[3, 2, 1, 0].map(indent => command(412, [], indent))];
  const second = [command(111, [4, 3, 1, "Keeper"]), command(201, [0, 3, 0, 0], 1), command(412, [])];
  const values = new Map([["knownActor:3", true], ["actorName:3", "Scout"],
    ["actorFacts:3", { classId: 4, skills: [5], states: [7] }], ["equipKnown:3", true], ["equipped-weapon:3:6", 1]]);
  const find = () => createMapRoutePlanner().find({
    start: { id: 1, x: 0, y: 0 }, goal: 3, value: key => values.get(key) ?? false, name: id => `Map ${id}`,
    readMap: async id => ({ width: 1, height: 1, events: id >= 3 ? [] : [{
      id: 1, x: 0, y: 0, pages: [{ priorityType: 0, trigger: 0, list: id === 1 ? first : second }]
    }] }),
    passability: () => new Uint8Array(1)
  });
  const { steps, limited } = await find();
  expect(limited).toBe(false);
  expect(steps[0].changes).toEqual([{ key: "actorName:3", before: "Scout", after: "Keeper" }]);
  expect(steps[1].to).toBe(3);
  expect(values.get("actorName:3")).toBe("Scout");
  values.delete("actorFacts:3");
  expect(await find()).toMatchObject({ steps: null, limited: true });
});

test("routes through a skill learned by an event and preserves skills granted by traits after forgetting", async () => {
  const command = (code, parameters, indent = 0) => ({ code, parameters, indent });
  const lists = [
    [command(318, [0, 0, 0, 5]), command(318, [1, 2, 1, 6]), command(201, [0, 2, 0, 0])],
    [command(111, [4, 1, 3, 5]), command(111, [4, 1, 3, 6], 1), command(201, [0, 3, 0, 0], 2),
      command(412, [], 1), command(412, [])]
  ];
  const facts = { grantedSkills: [6] };
  const values = new Map([["knownActor:1", true], ["knownSkill:5", true], ["knownSkill:6", true],
    ["actorFacts:1", facts], ["partyOrder", [1]], ["var:2", 1], ["learned-skill:1:6", true]]);
  const find = () => createMapRoutePlanner().find({
    start: { id: 1, x: 0, y: 0 }, goal: 3, value: key => values.get(key) ?? false, name: id => `Map ${id}`,
    readMap: async id => ({ width: 1, height: 1, events: id === 3 ? [] : [{
      id: 1, x: 0, y: 0, pages: [{ priorityType: 0, trigger: 0, list: lists[id - 1] }]
    }] }),
    passability: () => new Uint8Array(1)
  });
  const { steps, limited } = await find();
  expect(limited).toBe(false);
  expect(steps[0].changes).toEqual([{ key: "learned-skill:1:5", before: false, after: true },
    { key: "learned-skill:1:6", before: true, after: false }]);
  facts.grantedSkills = [];
  expect((await find()).steps).toBeNull();
});

test("plans boarding and landing using the active vehicle and its own terrain rules", async () => {
  const planner = createMapRoutePlanner();
  const transfer = { id: 1, x: 4, y: 0, pages: [{ priorityType: 0, trigger: 0,
    list: [{ code: 201, parameters: [0, 2, 0, 0] }] }] };
  const passage = new Uint8Array([0, 0, 0, 4, 2]);
  const terrain = {
    walk: new Uint8Array([15, 0, 0, 15, 15]),
    boat: new Uint8Array([0, 1, 1, 0, 0]),
    ship: new Uint8Array([0, 1, 1, 0, 0]),
    airship: new Uint8Array([1, 0, 0, 1, 1])
  };
  const find = (kind, x, riding, extraEvents = []) => planner.find({
    start: { id: 1, x: riding ? x : 0, y: 0, riding },
    goal: 2, readMap: async id => ({ width: 5, height: 1, events: id === 1 ? [transfer, ...extraEvents] : [] }),
    vehicles: [{ kind, id: 1, x, y: 0 }], passability: () => passage,
    vehicleTerrain: () => terrain, value: () => false, name: id => `Map ${id}`
  });
  for (const kind of ["boat", "ship"]) {
    const { steps, limited } = await find(kind, 1);
    expect(limited).toBe(false);
    expect(steps[0].entrance.transport).toMatchObject({
      kind, parking: [2, 0], legs: [
        { action: "board", at: [0, 0], to: [1, 0], face: 2 },
        { action: "ride", segments: [{ direction: 2, count: 1 }] },
        { action: "leave", at: [2, 0], to: [3, 0], face: 2 },
        { action: "walk", segments: [{ direction: 2, count: 1 }] }
      ]
    });
  }
  const { steps } = await find("boat", 1, "boat");
  expect(steps[0].entrance.transport.legs.map(leg => leg.action)).toEqual(["ride", "leave", "walk"]);
  expect(await find("boat", 2)).toMatchObject({ steps: null });
  const flying = await find("airship", 0);
  expect(flying.steps[0].entrance.transport).toMatchObject({ kind: "airship", parking: [3, 0],
    legs: [{ action: "board", at: [0, 0], face: null },
      { action: "ride", segments: [{ direction: 2, count: 3 }] }, { action: "leave", at: [3, 0] }, { action: "walk" }] });
  const obstructed = await find("airship", 0, null, [{ id: 2, x: 3, y: 0, pages: [] }]);
  expect(obstructed.steps).toBeNull();
});

test("plans a change from boat to airship on the same map when either vehicle alone is insufficient", async () => {
  const boats = [{ kind: "boat", id: 1, x: 1, y: 0 }, { kind: "airship", id: 1, x: 3, y: 0 }];
  const planner = createMapRoutePlanner();
  const find = list => planner.find({
    start: { id: 1, x: 0, y: 0 }, goal: 2, vehicles: list, value: () => false, name: id => `Map ${id}`,
    readMap: async id => ({ width: 9, height: 1, events: id === 2 ? [] : [{
      id: 1, x: 8, y: 0, pages: [{ priorityType: 0, trigger: 0, list: [{ code: 201, parameters: [0, 2, 0, 0] }] }]
    }] }),
    passability: () => new Uint8Array([0, 0, 0, 0, 0, 0, 4, 6, 2]),
    vehicleTerrain: () => ({
      walk: new Uint8Array([15, 0, 0, 15, 0, 0, 15, 15, 15]),
      boat: new Uint8Array([0, 1, 1, 0, 0, 0, 0, 0, 0]), airship: new Uint8Array([1, 0, 0, 1, 0, 0, 1, 1, 1])
    })
  });
  expect((await find([boats[0]])).steps).toBeNull();
  expect((await find([boats[1]])).steps).toBeNull();
  const { steps, limited } = await find(boats);
  expect(limited).toBe(false);
  const connection = steps[0].entrance.transport;
  expect(connection.vehicles.map(item => item.kind)).toEqual(["boat", "airship"]);
  expect(connection.vehicles[0].parking).toEqual([2, 0]);
  expect(connection.legs.filter(leg => leg.action === "board").map(leg => [leg.kind, leg.at])).toEqual([
    ["boat", [0, 0]], ["airship", [3, 0]]
  ]);
});

test("moves a vehicle in the simulated event state before planning the next map", async () => {
  const fence = kind => ({ id: 1, x: kind === 1 ? 0 : 4, y: 0, pages: [{ priorityType: 0, trigger: 0,
    list: [
      ...(kind === 1 ? [{ code: 202, parameters: [1, 1, 12, 13, 14] }] : []),
      { code: 201, parameters: [0, kind + 1, 0, 0] }
    ] }] });
  const variables = new Map([["var:12", 2], ["var:13", 1], ["var:14", 0]]);
  const positions = [{ kind: "ship", id: 3, x: 0, y: 0 }];
  const find = () => createMapRoutePlanner().find({
    start: { id: 1, x: 0, y: 0 }, goal: 3, vehicles: positions,
    readMap: async id => ({ width: 5, height: 1, events: id === 3 ? [] : [fence(id)] }),
    passability: () => new Uint8Array([0, 0, 0, 4, 2]),
    vehicleTerrain: () => ({ walk: new Uint8Array([15, 0, 0, 15, 15]), ship: new Uint8Array([0, 1, 1, 0, 0]) }),
    value: key => variables.get(key) ?? false, name: id => `Map ${id}`
  });
  const { steps } = await find();
  expect(steps[0].vehicleChanges).toEqual([{ kind: "ship",
    before: { kind: "ship", id: 3, x: 0, y: 0, name: "Map 3" },
    after: { kind: "ship", id: 2, x: 1, y: 0, name: "Map 2" } }]);
  expect(steps[1].entrance.transport.kind).toBe("ship");
  expect(positions).toEqual([{ kind: "ship", id: 3, x: 0, y: 0 }]);
  variables.set("var:12", 0);
  expect((await find()).steps).toBeNull();
});

test("distinguishes native transfer coordinates from an event's forced walking destination", async () => {
  const move = (...codes) => ({ code: 205, parameters: [-1, { wait: true, repeat: false, skippable: false,
    list: [...codes, 0].map(code => ({ code, parameters: [] })) }] });
  const entry = (x, y, ...list) => ({ id: 1, x, y, pages: [{ conditions: {}, priorityType: 0, trigger: 0, list }] });
  const end = { code: 201, parameters: [0, 3, 0, 0] };
  const first = entry(0, 0, move(3), { code: 201, parameters: [0, 2, 0, 0] }, move(6));
  const passage = id => id === 1 ? new Uint8Array([4, 2, 0, 0, 0, 0]) : new Uint8Array([1, 0, 0, 12, 6, 2]);
  const find = () => createMapRoutePlanner().find({
    start: { id: 1, x: 0, y: 0 }, goal: 3, value: () => false, name: id => `Map ${id}`,
    readMap: async id => ({ width: 3, height: 2, events: id === 1 ? [first] : id === 2 ? [entry(2, 1, end)] : [] }),
    passability: (map, id) => passage(id)
  });
  const { steps, limited } = await find();
  expect(limited).toBe(false);
  expect(steps[0]).toMatchObject({ landing: [0, 0], arrival: [1, 1] });
  expect(steps[1].entrance).toMatchObject({ checked: true, distance: 1 });
  first.pages[0].list[2] = move(4);
  expect((await find()).steps).toBeNull();
  first.pages[0].list[2].parameters[1].skippable = true;
  const skipped = await find();
  expect(skipped.steps[0]).toMatchObject({ arrival: [0, 0] });
  expect(skipped.steps[1].entrance.distance).toBe(3);
});

test("uses event turning, forward and backward moves, and jumping over blocked tiles", async () => {
  const command = (code, parameters = []) => ({ code, parameters });
  const route = (list, skippable = false) => command(205, [-1, { wait: true, repeat: false, skippable, list }]);
  const movement = route([command(14, [2, 0]), command(18), command(12), command(13), command(0)]);
  const exit = id => ({ x: id === 1 ? 0 : 4, y: 0, id: 1, pages: [{ trigger: 0, priorityType: 0, list: id === 1
    ? [command(201, [0, 2, 0, 0, 6, 0]), movement] : [command(201, [0, 3, 0, 0])] }] });
  const find = () => createMapRoutePlanner().find({
    start: { id: 1, x: 0, y: 0 }, goal: 3, value: () => false, name: id => `Map ${id}`,
    readMap: async id => ({ width: 5, height: 1, events: id === 3 ? [] : [exit(id)] }),
    passability: () => new Uint8Array([0, 0, 4, 6, 2])
  });
  const { steps, limited } = await find();
  expect(limited).toBe(false);
  expect(steps[0]).toMatchObject({ landing: [0, 0], arrival: [2, 0] });
  expect(steps[1].entrance.distance).toBe(2);
  movement.parameters[1].list = [command(24), command(12), command(0)];
  expect(await find()).toMatchObject({ steps: null, limited: true });
});

test("evaluates the player's facing after approaching the entrance and after a forced turn", async () => {
  const command = (code, parameters, indent = 0) => ({ code, parameters, indent });
  const walk = [command(18, []), command(0, [])];
  const first = [
    command(111, [6, -1, 6]),
    command(201, [0, 2, 0, 0, 8], 1),
    command(412, [])
  ];
  const second = [
    command(205, [-1, { wait: true, repeat: false, list: walk }]),
    command(111, [6, -1, 6]),
    command(201, [0, 3, 0, 0], 1),
    command(412, [])
  ];
  const find = () => createMapRoutePlanner().find({
    start: { id: 1, x: 0, y: 0, facing: 3 }, goal: 3, value: () => false, name: id => `Map ${id}`,
    readMap: async id => ({ width: 2, height: 1, events: id === 3 ? [] : [{
      id: 1, x: id === 1 ? 1 : 0, y: 0, pages: [{ trigger: 0, priorityType: id === 1 ? 1 : 0, list: id === 1 ? first : second }]
    }] }),
    passability: () => new Uint8Array([4, 2])
  });
  expect((await find()).steps.map(step => step.to)).toEqual([2, 3]);
  walk[0].code = 17;
  expect(await find()).toMatchObject({ steps: null, limited: false });
  walk[0].code = 24;
  expect(await find()).toMatchObject({ steps: null, limited: true });
});

test("follows common event calls and same-level labels without running skipped scripts", async () => {
  const command = (code, parameters) => ({ code, indent: 0, parameters });
  const common = new Map([
    [4, [command(119, ["open"]), command(355, ["should never be interpreted"]), command(118, ["open"]),
      command(121, [2, 2, 0]), command(115, []), command(117, [4])]],
    [5, [command(201, [0, 2, 0, 1])]]
  ]);
  const planner = createMapRoutePlanner();
  const map = { width: 2, height: 2, events: [{ id: 3, x: 0, y: 0, pages: [{
    priorityType: 0, trigger: 0, list: [command(117, [4]), command(111, [0, 2, 0]), command(117, [5]), command(412, [])]
  }] }] };
  const find = () => planner.find({
    start: { id: 1, x: 0, y: 0 }, goal: 2,
    readMap: async id => id === 1 ? map : { ...map, events: [] },
    passability: () => new Uint8Array(4).fill(15), value: () => false, name: id => `Map ${id}`,
    common: id => common.get(id)
  });
  const result = await find();
  expect(result.steps).toMatchObject([{ from: 1, to: 2, arrival: [0, 1] }]);
  expect(result.limited).toBe(false);
  common.set(4, [command(117, [4]), command(201, [0, 2, 0, 1])]);
  expect(await find()).toMatchObject({ steps: null, limited: true });
});

test("simulates bounded loops, costs and party changes before evaluating later entrances", async () => {
  const command = (code, parameters, indent = 0) => ({ code, indent, parameters });
  const gate = (conditions, list) => ({ id: 1, x: 0, y: 0, pages: [{ trigger: 0, priorityType: 0, conditions, list }] });
  const mapOne = gate({}, [
    command(111, [7, 10, 0]),
    command(125, [1, 0, 10], 1),
    command(112, [], 1),
    command(126, [9, 0, 0, 1], 2),
    command(122, [3, 3, 1, 0, 1], 2),
    command(111, [1, 3, 0, 2, 1], 2),
    command(113, [], 3),
    command(412, [], 2),
    command(413, [], 1),
    command(129, [2, 0, 0], 1),
    command(201, [0, 2, 0, 0], 1),
    command(412, [])
  ]);
  const mapTwo = gate({ actorValid: true, actorId: 2, itemValid: true, itemId: 9 },
    [command(201, [0, 3, 0, 0])]);
  const state = new Map([["gold", 12], ["maxGold", 9999], ["item:9", 0], ["maxItem:9", 1], ["var:3", 0],
    ["knownActor:2", true]]);
  const find = () => createMapRoutePlanner().find({
    start: { id: 1, x: 0, y: 0 }, goal: 3,
    readMap: async id => ({ width: 1, height: 1, events: id === 1 ? [mapOne] : id === 2 ? [mapTwo] : [] }),
    passability: () => new Uint8Array([0]), value: key => state.get(key) ?? false, name: id => `Map ${id}`
  });
  const route = await find();
  expect(route.steps?.map(step => `${step.from}-${step.to}`)).toEqual(["1-2", "2-3"]);
  expect(route.steps[0].changes).toContainEqual({ key: "gold", before: 12, after: 2 });
  expect(route.steps[0].changes).toContainEqual({ key: "item:9", before: 0, after: 1 });
  expect(route.limited).toBe(false);
  expect(state.get("item:9")).toBe(0);
  state.set("gold", 5);
  expect((await find()).steps).toBeNull();
});

test("offers unmet entrance conditions and prefers a route available in the current state", async () => {
  const ferry = { id: 7, x: 0, y: 0, pages: [{ trigger: 0, priorityType: 0, list: [] }, {
    trigger: 0, priorityType: 0,
    conditions: { switch1Valid: true, switch1Id: 3, variableValid: true, variableId: 7, variableValue: 4 },
    list: [{ code: 201, indent: 0, parameters: [0, 2, 0, 0] }]
  }] };
  const state = new Map([["switch:3", false], ["var:7", 2]]);
  const find = () => createMapRoutePlanner().find({
    start: { id: 1, x: 0, y: 0 }, goal: 2,
    readMap: async id => ({ width: 1, height: 1, events: id === 1 ? [ferry] : [] }),
    passability: () => new Uint8Array([0]), value: key => state.get(key), name: id => `Map ${id}`,
    mayAssume: key => state.has(key)
  });
  const blocked = await find();
  expect(blocked.steps).toBeNull();
  expect(blocked.alternatives[0]).toMatchObject({ page: 2, entrance: { checked: false }, requirements: [
    { key: "switch:3", before: false, after: true }, { key: "var:7", before: 2, after: 4 }
  ] });
  expect(state.get("switch:3")).toBe(false);
  state.set("switch:3", true);
  state.set("var:7", 4);
  const open = await find();
  expect(open.alternatives).toBeUndefined();
  expect(open.steps[0]).toMatchObject({ page: 2, requirements: [], entrance: { checked: true } });
});

test("allows an action across a counter without walking through the blocked tile", async () => {
  const start = { width: 3, height: 1, events: [{ id: 1, x: 2, y: 0, pages: [{
    priorityType: 1, trigger: 0, list: [{ code: 201, indent: 0, parameters: [0, 2, 0, 0] }]
  }] }] };
  const args = {
    start: { id: 1, x: 0, y: 0 }, goal: 2,
    readMap: async id => id === 1 ? start : { width: 1, height: 1, events: [] },
    passability: map => new Uint8Array(map.width), value: () => false, name: id => `Map ${id}`
  };
  expect((await createMapRoutePlanner().find(args)).steps).toBeNull();
  const routes = await createMapRoutePlanner().find({ ...args, counters: () => new Uint8Array([0, 1, 0]) });
  expect(routes.steps[0].entrance).toMatchObject({ checked: true, stand: [0, 0], face: 2, counter: true, distance: 0 });
  start.events.push({ id: 2, x: 1, y: 0, pages: [{ priorityType: 1, trigger: 0, through: true,
    list: [{ code: 101 }, { code: 0 }] }] });
  expect((await createMapRoutePlanner().find({ ...args, counters: () => new Uint8Array([0, 1, 0]) })).steps).toBeNull();
});

test("walks to the verified first entrance and yields immediately to manual input", async () => {
  class SceneMap {}
  class Player {
    x = 0;
    y = 0;
    manualDirection = 0;
    manualMoves = 0;
    canMove() { return true; }
    canPass() { return this.x < 3; }
    isMoving() { return false; }
    isMovementSucceeded() { return true; }
    getInputDirection() { return this.manualDirection; }
    executeMove(direction) { if (direction === 6) this.x++; }
    moveByInput() { this.manualMoves++; }
  }
  const event = { x: 3, y: 0, _pageIndex: 0, eventId: () => 1 };
  const player = new Player();
  const notices = [];
  const engine = {
    Game_Player: Player, Scene_Map: SceneMap,
    SceneManager: { _scene: new SceneMap(), updateScene() {} },
    $gameParty: {}, $gameSystem: {}, $gamePlayer: player,
    $gameMap: { mapId: () => 1, event: () => event, events: () => [event], isPassable: () => true,
      roundXWithDirection: (x, direction) => x + (direction === 6 ? 1 : 0), roundYWithDirection: y => y },
    $dataMapInfos: [null, { name: "Origin" }, { name: "Target" }],
    $dataMap: { width: 4, height: 1, events: [{ id: 1, x: 3, y: 0, pages: [
      { priorityType: 0, trigger: 0, list: [{ code: 201, indent: 0, parameters: [0, 2, 0, 0] }] }
    ] }] }
  };
  const make = runInNewContext(embedded, { performance, setTimeout, clearTimeout });
  const tools = make(engine, async () => ({ width: 1, height: 1, events: [] }), null, {},
    undefined, undefined, undefined, undefined, message => notices.push(message));
  async function start() {
    const { walkToken } = await tools.run({ action: "map-route", id: 2 });
    expect(walkToken).toBeGreaterThan(0);
    expect(await tools.run({ action: "map-route-walk", token: walkToken })).toEqual({ close: true });
    return walkToken;
  }
  const token = await start();
  for (let count = 0; count < 4; count++) player.moveByInput();
  expect(player.x).toBe(3);
  expect(notices).toEqual(["正在步行到入口。", "已到达入口站位。"]);
  await expect(tools.run({ action: "map-route-walk", token })).rejects.toThrow("请重新查询路线");
  player.x = 0;
  await start();
  player.moveByInput();
  player.manualDirection = 4;
  player.moveByInput();
  expect(player.x).toBe(1);
  expect(player.manualMoves).toBe(1);
  expect(notices.at(-1)).toBe("已切回手动走路。");
});

test("continues multi-map navigation only after an expected native transfer", async () => {
  class SceneMap {}
  class Player {
    x = 0;
    y = 0;
    pending = null;
    available = true;
    canMove() { return this.available; }
    canPass() { return this.x < 2; }
    isMoving() { return false; }
    isMovementSucceeded() { return true; }
    isTransferring() { return Boolean(this.pending); }
    executeMove(direction) { if (direction === 6) this.x++; }
    moveByInput() {}
    performTransfer() {
      [current, this.x, this.y] = this.pending;
      this.pending = null;
      engine.$dataMap = maps.get(current);
    }
  }
  const maps = new Map();
  for (const id of [1, 2, 3]) maps.set(id, { width: 3, height: 1, events: id === 3 ? [] : [{
    id: 1, x: 2, y: 0, pages: [{ priorityType: 0, trigger: 0, list: [
      { code: 201, indent: 0, parameters: [0, id + 1, 0, 0] }
    ] }]
  }] });
  let current = 1;
  const player = new Player();
  const event = { x: 2, y: 0, _pageIndex: 0 };
  const engine = {
    Game_Player: Player, Scene_Map: SceneMap,
    SceneManager: { _scene: new SceneMap(), updateScene() {} },
    $gameParty: {}, $gameSystem: {}, $gamePlayer: player,
    $gameMap: { mapId: () => current, event: () => event, events: () => [event], isPassable: () => true,
      roundXWithDirection: (x, direction) => x + (direction === 6 ? 1 : 0), roundYWithDirection: y => y },
    $dataMapInfos: [null, { name: "Origin" }, { name: "Middle" }, { name: "Target" }],
    $dataMap: maps.get(1)
  };
  for (const map of maps.values()) {
    map.tilesetId = 1;
    map.data = Array(18).fill(0);
  }
  engine.$dataTilesets = [null, { flags: [0] }];
  const notices = [];
  const tools = runInNewContext(embedded, { performance, setTimeout, clearTimeout })(engine, async id => maps.get(id),
    null, {}, undefined, undefined, undefined, undefined, (...args) => notices.push(args));
  async function start() {
    const { walkToken } = await tools.run({ action: "map-route", id: 3 });
    await tools.run({ action: "map-route-walk", token: walkToken, follow: true });
    for (let count = 0; count < 3; count++) player.moveByInput();
    expect(player.x).toBe(2);
  }
  function transfer(destination) {
    player.pending = destination;
    player.performTransfer();
    engine.SceneManager.updateScene();
  }
  await start();
  expect(notices.at(-1)).toEqual(["第 1 / 2 段已到入口，请触发传送。", true]);
  transfer([2, 0, 0]);
  expect(notices.at(-1)).toEqual(["开始第 2 / 2 段步行。", true]);
  for (let count = 0; count < 3; count++) player.moveByInput();
  expect(player.x).toBe(2);
  player.available = false;
  transfer([3, 0, 0]);
  expect(notices.at(-1)).toEqual(["已到达目标地图。", false]);
  player.available = true;
  transfer([1, 0, 0]);
  await start();
  transfer([2, 1, 0]);
  expect(notices.at(-1)).toEqual(["实际传送落点和路线不同，请重新查询。", false]);
  player.moveByInput();
  expect(player.x).toBe(1);
});

test("guides native boarding and landing, and stops before boarding a moved boat", async () => {
  class SceneMap {}
  class Player {
    x = 0;
    y = 0;
    _vehicleType = "walk";
    isInVehicle() { return this._vehicleType === "boat"; }
    isMoving() { return false; }
    canMove() { return !this._vehicleGettingOn && !this._vehicleGettingOff; }
    canPass() { return true; }
    setDirection(facing) { this.facing = facing; }
    direction() { return this.facing; }
    isMovementSucceeded() { return true; }
    executeMove(direction) { if (direction === 6) this.x++; }
    moveByInput() {}
    getOnVehicle() { this._vehicleGettingOn = true; this._vehicleType = "boat"; this.x++; return true; }
    getOffVehicle() { this._vehicleGettingOff = true; this.x++; return true; }
  }
  const player = new Player();
  const event = { x: 4, y: 0, _pageIndex: 0 };
  const boat = { x: 1, y: 0, _mapId: 1, pos(x, y) { return this.x === x && this.y === y; } };
  const engine = {
    Game_Player: Player, Scene_Map: SceneMap,
    SceneManager: { _scene: new SceneMap(), updateScene() {} },
    $gameParty: {}, $gameSystem: {}, $gamePlayer: player,
    $gameMap: { mapId: () => 1, event: () => event, events: () => [event], isPassable: x => [0, 3, 4].includes(x),
      isBoatPassable: x => x === 1 || x === 2, isShipPassable: () => false, isAirshipLandOk: () => false, boat: () => boat,
      roundXWithDirection: (x, direction) => x + (direction === 6 ? 1 : 0), roundYWithDirection: y => y },
    $dataMapInfos: [null, { name: "Shore" }, { name: "Target" }],
    $dataMap: { width: 5, height: 1, events: [{ id: 1, x: 4, y: 0, pages: [{
      priorityType: 0, trigger: 0, list: [{ code: 201, parameters: [0, 2, 0, 0] }]
    }] }] }
  };
  const notices = [];
  const tools = runInNewContext(embedded, { performance, setTimeout, clearTimeout })(engine,
    async () => ({ width: 1, height: 1, events: [] }), null, {}, undefined, undefined, undefined, undefined,
    message => notices.push(message));
  async function start() {
    const { walkToken } = await tools.run({ action: "map-route", id: 2 });
    expect(walkToken).toBeGreaterThan(0);
    await tools.run({ action: "map-route-walk", token: walkToken });
  }
  await start();
  boat.x = 2;
  player.moveByInput();
  expect(notices.at(-1)).toBe("载具位置或乘坐状态已变化，请重新查询路线。");
  expect(player.isInVehicle()).toBe(false);
  boat.x = 1;
  await start();
  player.moveByInput();
  expect(player._vehicleGettingOn).toBe(true);
  player.moveByInput();
  expect(player.x).toBe(1);
  player._vehicleGettingOn = false;
  engine.SceneManager.updateScene();
  player.moveByInput();
  expect(player.x).toBe(2);
  player.moveByInput();
  expect(player._vehicleGettingOff).toBe(true);
  player._vehicleGettingOff = false;
  player._vehicleType = "walk";
  engine.SceneManager.updateScene();
  player.moveByInput();
  player.moveByInput();
  expect(player.x).toBe(4);
  expect(notices.at(-1)).toBe("已到达入口站位。");
});

test("switches class with the selected experience rule and only adds combat states during battle", async () => {
  const affected = new Set();
  const changes = [];
  let battle = false;
  const member = {
    actorId: () => 1, currentClass: () => ({ id: 1 }),
    changeClass: (...args) => changes.push(args),
    isStateAffected: id => affected.has(id), addState: id => affected.add(id), removeState: id => affected.delete(id)
  };
  const tools = runInNewContext(embedded, { performance })({
    $gameParty: { members: () => [member], inBattle: () => battle }, $gameSystem: {}, $gameMap: { mapId: () => 1 },
    $dataClasses: [null, { id: 1, name: "Mage" }, { id: 2, name: "Ranger" }],
    $dataStates: [null, { id: 1, name: "Guard", removeAtBattleEnd: true }, { id: 2, name: "Poison" }]
  });
  const change = (section, edit) => tools.run({ action: "set", section, actor: 1, ...edit });
  await change("classes", { id: 2 });
  await change("classes", { id: 2, keepExp: false });
  expect(changes).toEqual([[2, true], [2, false]]);
  await expect(change("classes", { id: 2, keepExp: "true" })).rejects.toThrow("保留当前经验");
  const { rows } = await tools.run({ action: "list", section: "states", actor: 1 });
  expect(rows.map(row => row.battleOnly)).toEqual([true, false]);
  await expect(change("states", { id: 1, value: true })).rejects.toThrow("只能在战斗中添加");
  await change("states", { id: 2, value: true });
  battle = true;
  await change("states", { id: 1, value: true });
  battle = false;
  await change("states", { id: 1, value: false });
  expect([...affected]).toEqual([2]);
});

test("sets the actor's bonus independently and solves the displayed value using equipment, rates, and buffs", async () => {
  const member = {
    _paramPlus: Array(8).fill(0),
    actorId: () => 1, paramBase: () => 20, paramMin: () => 0, paramMax: () => 999,
    paramPlus(id) { return 4 + this._paramPlus[id]; },
    paramRate: () => 1.2, paramBuffRate: () => 1.25,
    param(id) { return Math.round(Math.max(0, (20 + this.paramPlus(id)) * this.paramRate() * this.paramBuffRate())); },
    addParam(id, delta) { this._paramPlus[id] += delta; }
  };
  const tools = runInNewContext(embedded, { performance })({
    $gameParty: { members: () => [member] }, $gameSystem: {}, $gameMap: { mapId: () => 1 }
  });
  const edit = (value, field) => tools.run({ action: "set", section: "parameters", actor: 1, id: 2, value, field });
  const list = async () => (await tools.run({ action: "list", section: "parameters", actor: 1 })).rows.find(row => row.id === 2);
  await edit(8, "bonus");
  expect(await list()).toMatchObject({ value: 48, bonus: 8 });
  await edit(45);
  expect(await list()).toMatchObject({ value: 45, bonus: 6 });
  await expect(edit(46)).rejects.toThrow("当前倍率下无法设为该数值");
  expect(await list()).toMatchObject({ value: 45, bonus: 6 });
});

test("warns after sustained low frame delivery during acceleration and respects saved opt-out", async () => {
  let nextFrame;
  let time = 0;
  const notices = [];
  const engine = {
    document: { hidden: false },
    SceneManager: { _scene: {} },
    requestAnimationFrame(callback) { nextFrame = callback; }
  };
  const tools = runInNewContext(embedded, { performance })(engine, null, null, {}, undefined, undefined,
    undefined, undefined, undefined, fps => notices.push(fps));
  const advance = (count, milliseconds) => {
    for (let index = 0; index < count; index++) nextFrame(time += milliseconds);
  };
  tools.install();
  advance(41, 50);
  expect((await tools.run({ action: "overview" })).framesPerSecond).toBe(20);
  expect(notices).toEqual([]);
  const { preset: defaultPreset } = await tools.run({ action: "play-preset-read" });
  await tools.run({ action: "option", section: "speed", value: 3 });
  advance(21, 50);
  expect(notices).toEqual([]);
  advance(20, 50);
  expect(notices).toEqual([20]);
  engine.document.hidden = true;
  advance(1, 50);
  expect(notices).toEqual([20, null]);
  engine.document.hidden = false;
  advance(41, 50);
  expect(notices).toEqual([20, null, 20]);
  await tools.run({ action: "option", section: "warnLowFps", value: false });
  advance(41, 50);
  expect(notices).toEqual([20, null, 20, null]);
  const { preset } = await tools.run({ action: "play-preset-read" });
  expect(preset.warnLowFps).toBe(false);
  await tools.run({ action: "play-preset-apply", preset: defaultPreset });
  expect((await tools.run({ action: "overview" })).warnLowFps).toBe(true);
});

test("protects RPG Maker control codes on the way to the provider and rejects damaged placeholders", async () => {
  const texts = ["\\C[1]Hello\\V[2]World%1\\!", "\\C[3]", "\uE000Start %2"];
  const translated = await translateProtected(texts, async batch => {
    expect(batch).toHaveLength(2);
    expect(batch[0]).not.toMatch(/\\[CV]|%1|\\!/);
    expect(batch[1]).not.toContain("%2");
    return batch.map(text => text.replace("Hello", "你好").replace("World", "世界").replace("Start", "开始"));
  });
  expect(translated).toEqual(["\\C[1]你好\\V[2]世界%1\\!", null, "\uE000开始 %2"]);
  const broken = await translateProtected([texts[0]], async batch => batch.map(text => text.replace(/\uE0000\uE001/, "")));
  expect(broken).toEqual([null]);
});
test("runs approved MTool extraction hooks for both collector and batch processing", async () => {
  const filters = createMCenterTextFilters();
  await filters.install("collector", `const collect = tEnv.Impl.Translate.instance.getStrings;
    tEnv.Impl.Translate.instance.getStrings = async function () {
      return (await collect()).map(text => text.replaceAll("#", ""));
    };`);
  await filters.install("split", `const original = tEnv.procTrsStrings;
    tEnv.procTrsStrings = function (values) { return original(values).flatMap(value => value.split("|")); };`);
  expect(await filters.apply(["#first\nsecond|third"])).toEqual(["first\nsecond", "third"]);
  filters.retain(["split"]);
  expect(await filters.apply(["#first|third"])).toEqual(["#first", "third"]);
  await filters.install("bad", `tEnv.procTrsStrings = function () { return [null]; };`);
  await expect(filters.apply(["#first|third"])).rejects.toThrow("无效的词条");
  expect(filters.size).toBe(1);
});

test("the fivefold preset advances five updates and persists the matching boost", async () => {
  let updates = 0;
  const engine = { SceneManager: { updateScene() { updates++; } } };
  const tools = runInNewContext(embedded, {})(engine, null, null, {});
  tools.install();
  await tools.run({ action: "option", section: "speed", value: 5 });
  await tools.run({ action: "option", section: "boost", value: 5, key: "Control" });
  engine.SceneManager.updateScene();
  expect(updates).toBe(5);
  const { preset } = await tools.run({ action: "play-preset-read" });
  expect(preset).toMatchObject({ speed: 5, boostSpeed: 5, boostKey: "Control" });
});

test("applies the MTool font offset after scaling and clears it when loading an older preset", async () => {
  class Window {
    constructor() { this.contents = {}; }
    resetFontSettings() { this.contents.fontSize = 28; }
  }
  const tools = runInNewContext(embedded, {})({ Window_Base: Window }, null, null, {});
  const { preset: initial } = await tools.run({ action: "play-preset-read" });
  expect(initial.fontOffset).toBeUndefined();
  await tools.run({ action: "option", section: "fontScale", value: 125 });
  await tools.run({ action: "option", section: "fontOffset", value: -3 });
  const window = new Window();
  window.resetFontSettings();
  expect(window.contents.fontSize).toBe(32);
  const installed = Window.prototype.resetFontSettings;
  Window.prototype.resetFontSettings = function (...args) { return installed.apply(this, args); };
  tools.install();
  window.resetFontSettings();
  expect(window.contents.fontSize).toBe(32);
  const { preset } = await tools.run({ action: "play-preset-read" });
  expect(preset.fontOffset).toBe(-3);
  await tools.run({ action: "play-preset-apply", preset: initial });
  window.resetFontSettings();
  expect(window.contents.fontSize).toBe(28);
});

test("keeps uploaded, selected browser, and game fonts in the fallback order", () => {
  class Window {
    constructor() { this.contents = {}; }
    standardFontFace() { return "GameFont, sans-serif"; }
    resetFontSettings() { this.contents.fontFace = this.standardFontFace(); }
  }
  const tools = runInNewContext(embedded, {})({ Window_Base: Window }, null, null, {}, null, null, null, "黑体");
  const window = new Window();
  tools.install();
  window.resetFontSettings();
  expect(window.contents.fontFace).toBe(`"黑体", GameFont, sans-serif`);
  tools.setCustomFont("GameLibraryFont");
  window.resetFontSettings();
  expect(window.contents.fontFace).toBe(`GameLibraryFont, "黑体", GameFont, sans-serif`);
});
test("toggles recognized recollection windows without changing switch data or other lists", () => {
  class RecList {
    is_valid_picture(id) { return id === 1; }
  }
  class GalleryList {
    isEnabled() { return false; }
    loadBitmaps() { this.loaded = true; }
  }
  class SceneRecollection {
    createEventWindow() { this._listWindow = new GalleryList(); }
  }
  const scene = new SceneRecollection();
  const originalSwitches = [null, false, true];
  const engine = {
    Window_RecList: RecList, Scene_Recollection: SceneRecollection, SceneManager: { _scene: scene },
    $gameSwitches: { _data: originalSwitches }
  };
  const gallery = createGalleryControls(engine);
  const standard = new RecList();
  const outside = new GalleryList();
  scene.createEventWindow();
  expect(gallery.status()).toEqual({ supported: true, enabled: false });
  expect(standard.is_valid_picture(2)).toBe(false);
  gallery.set(true);
  expect(standard.is_valid_picture(2)).toBe(true);
  expect(standard.is_valid_picture(-1)).toBe(false);
  expect(outside.isEnabled()).toBe(false);
  expect(scene._listWindow.isEnabled()).toBe(true);
  expect(scene._listWindow.loaded).toBe(true);
  scene.createEventWindow();
  expect(scene._listWindow.isEnabled()).toBe(true);
  gallery.set(false);
  expect(scene._listWindow.isEnabled()).toBe(false);
  expect(standard.is_valid_picture(2)).toBe(false);
  expect(engine.$gameSwitches._data).toBe(originalSwitches);
  expect(originalSwitches).toEqual([null, false, true]);
  expect(createGalleryControls({}).status().supported).toBe(false);
});

test("reuses preloaded map bytes, enforces the memory limit, and discards a canceled read", async () => {
  let release;
  const deferred = new Promise(resolve => { release = resolve; });
  const asset = size => ({ bytes: new ArrayBuffer(size), mime: "application/json" });
  const reads = [];
  const cache = createMapCache(async file => {
    reads.push(file);
    if (file === "missing") throw new Error("missing");
    if (file === "pending") return deferred;
    return asset(file === "large" ? 8 : 3);
  }, 6);
  cache.start(["first", "large", "missing", "second", "exceeds-limit"]);
  await Bun.sleep(0);
  expect(cache.status()).toEqual({ running: false, total: 5, checked: 5, skipped: 3, cached: 2, bytes: 6 });
  expect(cache.get("first").bytes.byteLength).toBe(3);
  cache.start(["first", "pending"]);
  expect(reads.filter(file => file === "first")).toHaveLength(1);
  expect(cache.stop().running).toBe(false);
  cache.clear();
  release(asset(3));
  await Bun.sleep(0);
  expect(cache.get("pending")).toBeUndefined();
  expect(cache.status().cached).toBe(0);
});

test("updates translated phrases in order and preserves embedded RPG Maker commands", () => {
  const library = createTranslationRules();
  const rules = library.validate([
    { original: "Foo", find: "1", replacement: "$&" },
    { original: "", find: "$&", replacement: "二" }
  ]);
  expect(library.apply(rules, "Foo", "\\C[1]1件\\V[1]")).toBe("\\C[1]二件\\V[1]");
  expect(library.apply(rules, "Bar", "\\C[1]1件\\V[1]")).toBe("\\C[1]1件\\V[1]");
  expect(library.validate([{ original: "", find: "", replacement: "二" }])).toBeNull();
  const regex = createTranslationRules(pattern => RE2JS.compile(pattern));
  const captures = regex.validate([{ original: "^Foo$", originalRegex: true, find: "(\\d+)件", findRegex: true, replacement: "$1个" }]);
  expect(regex.apply(captures, "Foo", "\\C[1]12件\\V[2]")).toBe("\\C[1]12个\\V[2]");
  expect(regex.apply(captures, "Foooo", "12件")).toBe("12件");
  expect(regex.validate([{ original: "", find: "[invalid", findRegex: true, replacement: "" }])).toBeNull();
});

test("touch holds and short taps are merged without changing the physical input state", () => {
  const make = runInNewContext(embedded, {});
  const Input = {
    _currentState: {},
    isPressed(key) { return Boolean(this._currentState[key]); },
    update() {
      this.buttons = Object.keys(this._currentState).filter(key => this.isPressed(key));
      this._currentState.down = true;
    }
  };
  const tools = make({ Input });
  tools.install();
  tools.setTouchKeys(["right", "ok", "unknown"]);
  tools.setTouchKeys(["right"]);
  Input.update();
  expect(Input.buttons).toEqual(["right", "ok"]);
  expect(Input._currentState).toEqual({ down: true });
  expect(Input.isPressed("ok")).toBe(true);
  Input.update();
  expect(Input.buttons).toEqual(["down", "right"]);
  tools.setTouchKeys([]);
  Input._currentState.right = true;
  Input.update();
  expect(Input.isPressed("right")).toBe(true);
  delete Input._currentState.right;
  tools.setTouchKeys(["ok"]);
  tools.setTouchKeys([], true);
  Input.update();
  expect(Input.buttons).toEqual(["down"]);
});

test("binds standard stick directions without suppressing the D-pad, touch, or unmapped input", () => {
  const make = runInNewContext(embedded, {});
  const [left, up] = [14, 12];
  const pad = {
    connected: true, mapping: "standard", axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false }))
  };
  const Input = {
    _currentState: {},
    _updateGamepadState(gamepad) {
      this._currentState.left = gamepad.buttons[left].pressed || gamepad.axes[0] < -0.5;
      this._currentState.up = gamepad.buttons[up].pressed || gamepad.axes[1] < -0.5;
    },
    isPressed(key) { return Boolean(this._currentState[key]); },
    update() {
      if (pad.connected) this._updateGamepadState(pad);
      this.keys = Object.keys(this._currentState).filter(key => this.isPressed(key));
    }
  };
  const tools = make({ Input, navigator: { getGamepads: () => [null, pad] } });
  tools.setGamepadAxes([
    { device: "gamepad-axis", code: 0, action: "none" },
    { device: "gamepad-axis", code: 2, action: "ok" },
    { device: "gamepad-axis", code: 7, action: "down" }
  ]);
  tools.install();
  pad.axes = [-1, -1, 0.9, 0];
  tools.setTouchKeys(["right"]);
  Input.update();
  expect(Input.keys.toSorted()).toEqual(["down", "ok", "right"]);
  expect(pad.axes).toEqual([-1, -1, 0.9, 0]);
  expect(Input._currentState).toEqual({ left: false, up: false });
  tools.setTouchKeys([], true);
  pad.buttons[left].pressed = true;
  pad.buttons[up].pressed = true;
  pad.axes[2] = 0.4;
  Input.update();
  expect(Input.keys.toSorted()).toEqual(["left", "ok", "up"]);
  pad.connected = false;
  Input.update();
  expect(Input.isPressed("ok")).toBe(false);
});

test("animation skip modes clean up flashes and hidden targets before engine removal", async () => {
  const make = runInNewContext(embedded, {});
  class Sprite {
    constructor() {
      this._flashDuration = this._hidingDuration = this._screenFlashDuration = 10;
      this.frames = 0;
    }
    update() { this.frames++; }
    isPlaying() { return true; }
    updateFlash() { this._flashDuration--; }
    updateHiding() { this._hidingDuration--; }
    updateScreenFlash() { this._screenFlashDuration--; }
  }
  const engine = { Sprite_Animation: Sprite, Sprite_AnimationMV: class extends Sprite {} };
  const tools = make(engine);
  const sprite = new engine.Sprite_AnimationMV();
  await tools.run({ action: "option", section: "animationMode", value: "fast" });
  sprite.update();
  expect(sprite.isPlaying()).toBe(true);
  await tools.run({ action: "option", section: "speed", value: 2 });
  expect(sprite.isPlaying()).toBe(false);
  sprite.update();
  expect([sprite.frames, sprite._flashDuration, sprite._hidingDuration, sprite._screenFlashDuration]).toEqual([1, 0, 0, 0]);
  await tools.run({ action: "option", section: "animationMode", value: "normal" });
  expect(sprite.isPlaying()).toBe(true);
  await tools.run({ action: "option", section: "speed", value: 1 });
  await tools.run({ action: "option", section: "animationMode", value: "always" });
  expect(sprite.isPlaying()).toBe(false);
});

test("timed saves wait for a safe map moment and pause on a save conflict", async () => {
  let now = 0;
  const make = runInNewContext(embedded, { performance: { now: () => now } });
  const saved = [];
  let busy = false;
  class SceneMap {}
  const engine = {
    Scene_Map: SceneMap,
    SceneManager: { _scene: new SceneMap(), updateScene() {}, isSceneChanging: () => false },
    DataManager: { maxSavefiles: () => 20 },
    $gameParty: { gold: () => 1, inBattle: () => false },
    $gameSystem: {},
    $gameMap: { mapId: () => 1, isEventRunning: () => busy },
    $gameMessage: { isBusy: () => false }
  };
  const tools = make(engine, async () => {}, async slot => {
    saved.push(slot);
    if (saved.length > 1) throw new Error("save-conflict");
  }, null, async () => [], null, { seconds: 30, slot: 4 });
  expect((await tools.run({ action: "overview" })).autoSaveSlot).toBe(4);
  now = 29000;
  engine.SceneManager.updateScene();
  expect(saved).toEqual([]);
  now = 30000;
  busy = true;
  engine.SceneManager.updateScene();
  expect(saved).toEqual([]);
  engine.SceneManager._scene = {};
  busy = false;
  engine.SceneManager.updateScene();
  expect(saved).toEqual([]);
  engine.SceneManager._scene = new SceneMap();
  engine.SceneManager.updateScene();
  await Bun.sleep(1);
  expect(saved).toEqual([4]);
  now = 60000;
  engine.SceneManager.updateScene();
  await Bun.sleep(1);
  expect((await tools.run({ action: "overview" })).autoSaveSeconds).toBe(0);
  now = 90000;
  engine.SceneManager.updateScene();
  expect(saved).toEqual([4, 4]);
});

test("timed backups capture the current game and never call the slot writer", async () => {
  let now = 0;
  const make = runInNewContext(embedded, { performance: { now: () => now }, TextEncoder });
  class SceneMap {}
  const saved = [], snapshots = [];
  let transferring = true;
  const system = {
    _saveCount: 3, _framesOnSave: 60,
    onBeforeSave() {
      this._saveCount++;
      this._framesOnSave = 1800;
      this._bgmOnSave = { name: "Town", pos: 4 };
    }
  };
  const engine = {
    Scene_Map: SceneMap,
    SceneManager: { _scene: new SceneMap(), updateScene() {} },
    DataManager: { makeSaveContents: () => ({ stage: 7, system }) }, ConfigManager: { makeData: () => ({ bgmVolume: 80 }) },
    JsonEx: { stringify: JSON.stringify }, $gameSystem: system, $gamePlayer: { isTransferring: () => transferring },
    $gameParty: { inBattle: () => false },
    $gameMap: { mapId: () => 7, isEventRunning: () => true }, $gameMessage: { isBusy: () => true }
  };
  const tools = make(engine, async () => {}, async slot => saved.push(slot), null, null, null,
    { seconds: 30, mode: "backup" }, null, null, null, async snapshot => {
      snapshots.push(snapshot);
      return { skipped: snapshots.length > 1 };
    });
  expect((await tools.run({ action: "overview" })).autoSaveMode).toBe("backup");
  now = 30000;
  engine.SceneManager.updateScene();
  expect(snapshots).toEqual([]);
  transferring = false;
  engine.SceneManager.updateScene();
  await Bun.sleep(1);
  expect(snapshots).toHaveLength(1);
  expect(JSON.parse(snapshots[0].contents)).toEqual({
    stage: 7, system: { _saveCount: 3, _framesOnSave: 1800, _bgmOnSave: { name: "Town", pos: 4 } }
  });
  expect(system._saveCount).toBe(3);
  expect(system._framesOnSave).toBe(60);
  expect(system._bgmOnSave).toBeUndefined();
  expect(saved).toEqual([]);
  now = 60000;
  engine.SceneManager.updateScene();
  await Bun.sleep(1);
  expect((await tools.run({ action: "overview" })).autoSaveStatus).toBe("进度无变化，已跳过本次自动备份。");
  engine.JsonEx.stringify = () => { throw new Error("测试序列化错误"); };
  now = 90000;
  engine.SceneManager.updateScene();
  await Bun.sleep(1);
  expect((await tools.run({ action: "overview" })).autoSaveSeconds).toBe(0);
  expect(system._saveCount).toBe(3);
  expect(system._framesOnSave).toBe(60);
  expect(system._bgmOnSave).toBeUndefined();
});

test("event termination targets the interpreter shown in the tool and refuses a stale command", async () => {
  const make = runInNewContext(embedded, {});
  const interpreter = {
    _index: 2,
    _list: [{ code: 100 }, { code: 101 }, { code: 105 }, { code: 106 }],
    eventId: () => 3,
    isRunning() { return this._list !== null; },
    currentCommand() { return this._list[this._index]; },
    clear() { this._list = null; }
  };
  const engine = {
    $gameParty: {},
    $gameSystem: {},
    $gameMap: { _interpreter: interpreter, mapId: () => 1, event: () => ({ event: () => ({ name: "Gate" }) }) }
  };
  const tools = make(engine, async () => {}, async () => {}, null, async () => []);
  const { active } = await tools.run({ action: "interpreter" });
  expect(active).toEqual([{ token: 1, id: 3, depth: 0, source: "map", name: "Gate", index: 2, length: 4, command: 105 }]);
  interpreter._index++;
  await expect(tools.run({ action: "stop-interpreter", id: 3, index: 2, token: active[0].token })).rejects.toThrow("事件状态已变化");
  expect(interpreter.isRunning()).toBe(true);
  await tools.run({ action: "stop-interpreter", id: 3, index: 3, token: active[0].token });
  expect(interpreter.isRunning()).toBe(false);
});

test("inspects nested and parallel event lists without running commands", async () => {
  const make = runInNewContext(embedded, {});
  const makeInterpreter = (id, list, index = 0) => ({
    _list: list,
    _index: index,
    isRunning() { return this._list !== null; },
    currentCommand() { return this._list[this._index]; },
    eventId: () => id
  });
  const main = makeInterpreter(3, [{ code: 117 }, { code: 205, parameters: [-1, { wait: true, skippable: true,
    list: [{ code: 3 }, { code: 14, parameters: [0, 2] }, { code: 15, parameters: [30] }, { code: 0 }]
  }] }, { code: 201, parameters: [0, 2, 8, 9] }, { code: 202, parameters: [1, 1, 10, 11, 12] }]);
  const child = makeInterpreter(3, [{ code: 401, indent: 1, parameters: ["Read this text"] }]);
  main._childInterpreter = child;
  const parallel = makeInterpreter(9, Array.from({ length: 49 }, () => ({ code: 230, parameters: [60] })), 28);
  const engine = { $gameParty: {}, $gameSystem: {}, $dataMapInfos: [null, null, { name: "Harbor" }],
    $gameMap: { mapId: () => 2, _interpreter: main, events: () => [
    { _interpreter: parallel, event: () => ({ name: "Loop" }) }
  ] } };
  const tools = make(engine);
  const { active } = await tools.run({ action: "interpreter" });
  expect(active.map(({ source, depth }) => [source, depth])).toEqual([["map", 0], ["map", 1], ["parallel", 0]]);
  const mainPage = await tools.run({ action: "interpreter-commands", token: active[0].token });
  expect(mainPage.commands.slice(1)).toMatchObject([
    { summary: "玩家 · 等待完成 · 跳过无法执行的动作", movement: ["向右移动", "跳跃 (0, 2)", "等待 30 帧", "结束"], more: 0 },
    { summary: "Harbor (8, 9)" }, { summary: "大船 → 地图、X、Y 分别由变量 #10 / 变量 #11 / 变量 #12指定" }
  ]);
  const details = await tools.run({ action: "interpreter-commands", token: active[1].token });
  expect(details.commands).toEqual([{ index: 0, code: 401, indent: 1, parameters: '["Read this text"]' }]);
  const page = await tools.run({ action: "interpreter-commands", token: active[2].token });
  expect([page.previous, page.commands[0].index, page.index, page.next]).toEqual([0, 24, 28, 48]);
  expect(parallel._index).toBe(28);
  child._list = [{ code: 0 }];
  await expect(tools.run({ action: "interpreter-commands", token: active[1].token })).rejects.toThrow("事件状态已变化");
});

test("applies name overrides to standalone names and known translations of matching dialogue", async () => {
  class Message {
    constructor() { this._texts = []; }
    add(line) { this._texts.push(line); }
    allText() { return this._texts.join("\n"); }
  }
  const make = runInNewContext(embedded, {});
  const tools = make({ Game_Message: Message }, null, null, {
    enabled: true, entries: [["ウルは到着", "乌尔到达"], ["ウラは到着", "乌尔到达"]],
    terms: [{ original: "ウル", previous: "乌尔", replacement: "乌璐" }]
  });
  tools.install();
  function line(text) {
    const message = new Message();
    message.add(text);
    return message.allText();
  }
  expect(line("\\C[9]ウル\\!")).toBe("\\C[9]乌璐\\!");
  expect(line("ウルは到着")).toBe("乌璐到达");
  expect(line("ウラは到着")).toBe("乌尔到达");
  const aliasTerms = [{ original: "ウル", previous: "乌", aliases: ["乌尔", "U.r[2]"], replacement: "乌璐" }];
  await tools.run({ action: "translation-reload", settings: {
    enabled: true, entries: [["ウルは到着", "乌尔、U.r[2]、乌璐\\C[9]"], ["ウラは到着", "乌尔"]],
    terms: aliasTerms
  } });
  expect(line("ウルは到着")).toBe("乌璐、乌璐、乌璐\\C[9]");
  expect(line("ウラは到着")).toBe("乌尔");
  await tools.run({ action: "translation-reload", settings: { enabled: false,
    terms: [{ original: "ウル", previous: "乌尔", replacement: "乌璐" }] } });
  expect(line("ウル")).toBe("ウル");
});

test("original-text view restores active messages and prevents new live translation", async () => {
  class Message {
    constructor() { this._texts = []; this._choices = []; }
    add(line) { this._texts.push(line); }
    allText() { return this._texts.join("\n"); }
    setChoices(choices) { this._choices = choices; }
  }
  const message = new Message();
  const engine = { Game_Message: Message, $gameMessage: message };
  const requested = [];
  const tools = runInNewContext(embedded, { performance, setTimeout, clearTimeout })(engine, null, null,
    { enabled: true, entries: [["Line", "对白"], ["Choice", "选项"]] }, async texts => {
      requested.push(...texts);
      return texts;
    });
  tools.install();
  message.add("Line");
  message.setChoices(["Choice"]);
  expect(message.allText()).toBe("对白");
  expect(message._choices).toEqual(["选项"]);
  await tools.run({ action: "translation-original", enabled: true });
  await tools.run({ action: "translation-live", enabled: true });
  expect(message.allText()).toBe("Line");
  expect(message._choices).toEqual(["Choice"]);
  message.add("Another line");
  await Bun.sleep(140);
  expect(requested).toEqual([]);
  await tools.run({ action: "translation-original", enabled: false });
  expect(message._texts[0]).toBe("对白");
  expect(message._choices).toEqual(["选项"]);
  await tools.run({ action: "translation-live", enabled: false });
});

test("reapplies a reloaded dictionary to buffered text and choices using their original values", async () => {
  class Message {
    constructor() { this._texts = []; this._choices = []; }
    add(line) { this._texts.push(line); }
    allText() { return this._texts.join("\n"); }
    setChoices(choices) { this._choices = choices; }
  }
  const message = new Message();
  const tools = runInNewContext(embedded, { clearTimeout })({ Game_Message: Message, $gameMessage: message }, null, null,
    { enabled: true, entries: [["Line", "旧译"], ["Choice", "旧选项"]] });
  tools.install();
  message.add("Line");
  message.setChoices(["Choice"]);
  await tools.run({ action: "translation-reload", settings: {
    enabled: true, entries: [["Line", "新译"], ["Choice", "新选项"]]
  }, refreshCurrent: true });
  expect(message.allText()).toBe("新译");
  expect(message._choices).toEqual(["新选项"]);
  await tools.run({ action: "translation-original", enabled: true });
  expect(message._texts).toEqual(["Line"]);
  expect(message._choices).toEqual(["Choice"]);
});

test("lists both catalog names from the applied dictionary or the game's translation plugin", async () => {
  const item = { id: 1, name: "ポーション" };
  const system = { variables: ["", "日数"], switches: ["", "門"] };
  const g = {
    $gameParty: { numItems: () => 5, maxItems: () => 99 },
    $gameSystem: {}, $gameMap: { mapId: () => 1 }, $dataSystem: system,
    $gameVariables: { value: () => 7 }, $gameSwitches: { value: () => true },
    $dataItems: [null, item], $dataWeapons: [null, { id: 1, name: "剣" }],
    $dataArmors: [null, { id: 1, name: "盾" }]
  };
  const tools = runInNewContext(embedded, { clearTimeout })(g, null, null, {
    enabled: true, entries: [["ポーション", "药水"], ["剣", "剑"], ["盾", "盾"], ["日数", "天数"], ["門", "城门"]]
  });
  const read = (section, query) => tools.run({ action: "list", section, query });
  for (const [section, original, translation] of [
    ["items", "ポーション", "药水"], ["weapons", "剣", "剑"], ["armors", "盾", undefined],
    ["variables", "日数", "天数"], ["switches", "門", "城门"]
  ]) {
    const { rows: [named] } = await read(section, original);
    expect(named.name).toBe(original);
    expect(named.translatedName).toBe(translation);
    if (translation) expect((await read(section, translation)).rows).toEqual([named]);
  }
  expect(item.name).toBe("ポーション");
  await tools.run({ action: "translation-reload", settings: { enabled: true, entries: [["ポーション", "新药水"]] } });
  expect((await read("items")).rows[0].translatedName).toBe("新药水");
  await tools.run({ action: "translation-original", enabled: true });
  expect((await read("items")).rows[0].translatedName).toBeUndefined();
  tools.rememberCatalogNames("items", g.$dataItems);
  tools.rememberCatalogNames("system", system);
  tools.setBundledTranslation(() => "JtJsonTranslationManager");
  item.name = "恢复药";
  system.variables[1] = "总天数";
  g.TranslationManager = { translate: text => text === "門" ? "大门" : text };
  expect((await read("items", "恢复药")).rows[0]).toMatchObject({ name: "ポーション", translatedName: "恢复药" });
  expect((await read("variables", "总天数")).rows[0]).toMatchObject({ name: "日数", translatedName: "总天数" });
  expect((await read("switches", "大门")).rows[0]).toMatchObject({ name: "門", translatedName: "大门" });
});

test("handles native resource retries and session fallback controls", async () => {
  const create = runInNewContext(embedded, {});
  const sequence = [];
  const scene = {};
  const manager = { _scene: scene, catchException() {}, resume() { sequence.push("resume"); } };
  const tools = create({ SceneManager: manager, Graphics: { eraseError() { sequence.push("erase"); } } });
  const config = { missingImageFallback: false, missingAudioFallback: true };
  tools.setResourceFallback(config);
  tools.install();
  await tools.run({ action: "resource-fallback", section: "missingImageFallback", value: true });
  expect(config.missingImageFallback).toBe(true);
  await expect(tools.run({ action: "retry-resource" })).rejects.toThrow("当前没有可重试");
  manager.catchException(["LoadError", "img/pictures/test.png", () => { sequence.push("retry"); }]);
  expect((await tools.run({ action: "overview" })).resourceRetry).toBe(true);
  expect(await tools.run({ action: "retry-resource" })).toEqual({ close: true });
  expect(sequence).toEqual(["erase", "retry", "resume"]);
  const mv = create({ ResourceHandler: { exists: () => true, retry() { sequence.push("mv"); } } });
  expect(await mv.run({ action: "retry-resource" })).toEqual({ close: true });
  expect(sequence.at(-1)).toBe("mv");
});

test("matches MTool dialogue keys past edge controls while retaining RPG Maker formatting", async () => {
  class Message {
    constructor() { this.clear(); }
    clear() { this._texts = []; this._choices = []; }
    add(text) { this._texts.push(text); }
    allText() { return this._texts.join("\n"); }
    setChoices(choices) { this._choices = choices; }
  }
  class WindowMessage {
    canStart() { return message._texts.length > 0; }
    startInput() { this.displayed = [...message._choices]; return true; }
  }
  const message = new Message();
  const engine = { Game_Message: Message, Window_Message: WindowMessage, $gameMessage: message };
  const request = [];
  const make = runInNewContext(embedded, { performance, setTimeout, clearTimeout });
  const tools = make(engine, null, null, {
    enabled: true,
    entries: [["出発する", "出发"], ["一行\n二行", "整段"], ["内側文字", "内部正文"]]
  }, async texts => { request.push(...texts); return texts.map(() => "继续"); });
  tools.install();
  message.add("\\N[30]出発する\\!");
  expect(message.allText()).toBe("\\N[30]出发\\!");
  const originalAdd = Message.prototype.add;
  Message.prototype.add = function (line) { return originalAdd.call(this, line); };
  tools.install();
  message.clear();
  message.add("\\N[30]一行");
  message.add("二行\\!");
  expect(message.allText()).toBe("\\N[30]整段\\!");
  message.clear();
  message.add("内側\\V[1]文字");
  expect(message.allText()).toBe("内側\\V[1]文字");
  message.clear();
  await tools.run({ action: "translation-live", enabled: true });
  message.setChoices([String.raw`\C[1]Next`]);
  const window = new WindowMessage();
  window.startInput();
  expect(window.displayed).toBeUndefined();
  await Bun.sleep(150);
  window.startInput();
  expect(request).toEqual(["Next"]);
  expect(window.displayed).toEqual(["\\C[1]继续"]);
  const recorded = await tools.run({ action: "translation-log" });
  expect(recorded.rows).toEqual([
    { text: "\\C[1]Next", translated: "\\C[1]继续", source: "live", key: "Next", suggestion: "继续" },
    { text: "内側\\V[1]文字", translated: "内側\\V[1]文字", source: "missing", key: "内側\\V[1]文字", suggestion: "" },
    { text: "\\N[30]一行\n二行\\!", translated: "\\N[30]整段\\!", source: "dictionary", key: "一行\n二行", suggestion: "整段" },
    { text: "\\N[30]出発する\\!", translated: "\\N[30]出发\\!", source: "dictionary", key: "出発する", suggestion: "出发" }
  ]);
  expect((await tools.run({ action: "translation-log", source: "dictionary", query: "整段" })).total).toBe(1);
  await tools.run({ action: "translation-log-clear" });
  expect((await tools.run({ action: "translation-log" })).rows).toEqual([]);
  expect(message._choices).toEqual(["\\C[1]继续"]);
});

test("finds incoming locations and the new-game start without executing source events", async () => {
  const event = (id, ...list) => ({ id, x: 0, y: 0, pages: [{ trigger: 3, conditions: {}, list }] });
  const remote = { width: 2, height: 2, events: [event(2, { code: 201, parameters: [1, 1, 2, 3] })] };
  const engine = {
    $gameParty: {}, $gameSystem: {}, $gamePlayer: {},
    $gameMap: { mapId: () => 1, events: () => [] },
    $gameVariables: { value: id => [0, 1, 0, 1][id] }, $dataSystem: {
      startMapId: 1, startX: 0, startY: 1, variables: ["", "Map", "X", "Y"]
    },
    $dataMapInfos: [null, ...Array.from({ length: 7 }, (_, index) => ({ id: index + 1, name: `Map ${index + 1}` }))],
    $dataMap: { width: 2, height: 2, events: [event(1, { code: 117, parameters: [1] })] },
    $dataCommonEvents: [null, { list: [
      { code: 117, parameters: [1] },
      { code: 201, parameters: [0, 1, 1, 0] },
      { code: 201, parameters: [0, 1, 5, 0] }
    ] }]
  };
  const make = runInNewContext(embedded, { performance });
  const tools = make(engine, async id => id === 2 ? remote : { width: 2, height: 2, events: [] });
  expect((await tools.run({ action: "map-preview", id: 1 })).start).toEqual([0, 1]);
  expect((await tools.run({ action: "map-preview", id: 2 })).start).toBeNull();
  const arrivals = await tools.run({ action: "map-arrivals", id: 1 });
  expect(arrivals.nextOffset).toBe(6);
  expect(arrivals.arrivals).toMatchObject([
    { mapId: 1, id: 1, targetX: 1, targetY: 0, variableIds: null, active: true },
    { mapId: 2, id: 2, targetX: 0, targetY: 1, variableIds: [1, 2, 3], active: true }
  ]);
  expect(await tools.run({ action: "map-arrivals", id: 1, offset: 6 })).toEqual({ arrivals: [], limited: false, nextOffset: null });
});

test("inspects exact map cells using current event positions and skips erased events", async () => {
  const openedMap = { width: 3, height: 3, events: [null, { id: 1, name: "Moved", x: 0, y: 0, pages: [{}] },
    { id: 2, name: "Erased", x: 1, y: 1, pages: [{}] }] };
  const current = [null, { x: 1, y: 1, _pageIndex: 0 }, { x: 1, y: 1, _pageIndex: -1, _erased: true }];
  const engine = {
    $gameParty: {}, $gameSystem: {},
    $gameMap: { mapId: () => 1, event: id => current[id] },
    $dataMap: openedMap, $dataMapInfos: [null, { id: 1 }, { id: 2 }]
  };
  const tools = runInNewContext(embedded, {})(engine, async () => openedMap);
  const list = (id, coordinates) => tools.run({ action: "map-event-list", id, ...coordinates });
  expect((await list(1, { x: 0, y: 0 })).events).toEqual([]);
  expect((await list(1, { x: 1, y: 1 })).events).toMatchObject([{ id: 1, name: "Moved", page: 1 }]);
  expect((await list(2, { x: 0, y: 0 })).events).toMatchObject([{ id: 1, name: "Moved" }]);
  expect((await list(1)).events).toMatchObject([{ id: 1 }, { id: 2, erased: true }]);
  await expect(list(1, { x: 3, y: 0 })).rejects.toThrow("数值超出范围");
  await expect(list(1, { x: 0 })).rejects.toThrow("数值超出范围");
});

test("checks both sides of tile passage and refreshes only the active map's positions", async () => {
  const make = runInNewContext(embedded, {});
  const event = { x: 1, y: 0, event: () => ({ name: "Gate" }) };
  const variables = [undefined, 1, 0, 1];
  const moved = [];
  const engine = {
    $gameParty: { inBattle: () => false },
    $gameSystem: {},
    $gamePlayer: { x: 0, y: 0, reserveTransfer: (...args) => moved.push(args) },
    $gameVariables: { value: id => variables[id] },
    $dataSystem: { variables: ["", "Map", "X", "Y"], switches: ["", "Door"] },
    $gameSwitches: { value: () => false },
    $gameMap: { mapId: () => 1, isPassable: () => true, events: () => [event] },
    $dataMapInfos: [null, { id: 1 }, { id: 2 }],
    $dataMap: { width: 2, height: 2 },
    $dataTilesets: [null, { flags: [16, 0, 2] }]
  };
  // Tile 2 blocks movement west, so nobody can move horizontally between these two cells.
  const map = { width: 2, height: 1, tilesetId: 1, data: [1, 2, 0, 0, 0, 0, 0, 0] };
  const tools = make(engine, async () => map);
  const preview = await tools.run({ action: "map-preview", id: 1 });
  expect([...preview.passable]).toEqual([5, 3, 12, 10]);
  const remote = await tools.run({ action: "map-preview", id: 2 });
  expect([...remote.passable]).toEqual([0, 0]);
  map.events = [
    null,
    { id: 1, name: "Portal", x: 1, y: 0, pages: [
      { image: null, trigger: 1, list: [{ code: 201, parameters: [0, 1, 0, 0, 2, 0] }] },
      { image: { characterName: "Door" }, trigger: 1, list: [{ code: 201, parameters: [0, 1, 0, 0] }] },
      { image: null, trigger: 4, conditions: { switch1Valid: true, switch1Id: 1 }, list: [{ code: 201, parameters: [0, 1, 0, 0] }] },
      { image: null, trigger: 0, conditions: { switch1Valid: true, switch1Id: 1 }, list: [{ code: 201, parameters: [1, 1, 2, 3] }] }
    ] }
  ];
  expect((await tools.run({ action: "map-preview", id: 2 })).transfers).toEqual({
    limited: false,
    routes: [
      { id: 1, name: "Portal", x: 1, y: 0, page: 1, hidden: true, variableIds: null,
        destination: { mapId: 1, name: "", x: 0, y: 0 }, active: false, requirements: [] },
      { id: 1, name: "Portal", x: 1, y: 0, page: 2, hidden: false, variableIds: null,
        destination: { mapId: 1, name: "", x: 0, y: 0 }, active: true, requirements: [] },
      { id: 1, name: "Portal", x: 1, y: 0, page: 4, hidden: true, variableIds: [1, 2, 3],
        destination: { mapId: 1, name: "", x: 0, y: 1 }, active: false,
        requirements: [{ key: "switch:1", before: false, after: true }] }
    ]
  });
  variables[3] = 0;
  await tools.run({ action: "transfer-variables", variableIds: [1, 2, 3] });
  expect(moved).toEqual([[1, 0, 0, 0, 0]]);
  variables[1] = 0;
  await expect(tools.run({ action: "transfer-variables", variableIds: [1, 2, 3] })).rejects.toThrow("有效的地图坐标");
  map.scrollType = 2;
  expect([...(await tools.run({ action: "map-preview", id: 2 })).passable]).toEqual([2, 4]);
  expect(await tools.run({ action: "map-markers", id: 2 })).toBeNull();
  engine.$gamePlayer.y = 1;
  event._erased = true;
  expect(await tools.run({ action: "map-markers", id: 1 })).toEqual({ position: [0, 1], events: [] });
});

test("uses enabled TMRegionPassable settings when checking a remote map", async () => {
  const make = runInNewContext(embedded, {});
  const map = { width: 3, height: 1, tilesetId: 1, data: [...Array(15).fill(1), 251, 251, 252] };
  const engine = {
    Imported: { TMRegionPassable: true },
    PluginManager: { parameters: () => ({ passableRegions: "251", dontPassRegions: "251 252" }) },
    $gameParty: {}, $gameSystem: {}, $gamePlayer: { x: 0, y: 0 },
    $gameMap: { mapId: () => 1 }, $dataMapInfos: [null, { id: 1 }, { id: 2 }],
    $dataTilesets: [null, { flags: [0, 15] }]
  };
  const tools = make(engine, async () => map);
  expect([...(await tools.run({ action: "map-preview", id: 2 })).passable]).toEqual([4, 2, 0]);
  engine.Imported.TMRegionPassable = false;
  expect([...(await tools.run({ action: "map-preview", id: 2 })).passable]).toEqual([0, 0, 0]);
});

test("checks remote tile event passage using the active event page", async () => {
  let opened = false;
  const map = { width: 2, height: 1, tilesetId: 1, data: Array(12).fill(1), events: [{
    id: 1, x: 1, y: 0, pages: [
      { priorityType: 0, image: { tileId: 2 } },
      { priorityType: 0, image: { tileId: 3 }, conditions: { switch1Valid: true, switch1Id: 1 } }
    ]
  }] };
  const engine = {
    $gameParty: {}, $gameSystem: {}, $gamePlayer: { x: 0, y: 0 }, $gameSwitches: { value: () => opened },
    $gameMap: { mapId: () => 1 }, $dataMapInfos: [null, { id: 1 }, { id: 2 }],
    $dataSystem: { switches: ["", "Door"] }, $dataTilesets: [null, { flags: [0, 0, 15, 16] }]
  };
  const tools = runInNewContext(embedded, {})(engine, async () => map);
  const preview = () => tools.run({ action: "map-preview", id: 2 });
  expect([...(await preview()).passable]).toEqual([0, 0]);
  opened = true;
  expect([...(await preview()).passable]).toEqual([4, 2]);
  opened = false;
  map.events[0].pages[0].through = true;
  expect([...(await preview()).passable]).toEqual([4, 2]);
});

test("shows event page conditions and changes only the selected event's self-switches", async () => {
  const make = runInNewContext(embedded, {});
  const writes = [];
  const event = {
    _pageIndex: 0,
    eventId: () => 4,
    event: () => ({ pages: [
      { conditions: { switch1Valid: true, switch1Id: 1 } },
      { conditions: { selfSwitchValid: true, selfSwitchCh: "A" } }
    ] }),
    meetsConditions: page => page.conditions.switch1Valid === true
  };
  const engine = {
    $gameParty: {},
    $gameSystem: {},
    $gameMap: { mapId: () => 9, event: id => id === 4 ? event : null },
    $gameSwitches: { value: () => true },
    $gameSelfSwitches: { value: () => false, setValue: (key, value) => writes.push([key, value]) },
    $dataSystem: { switches: [null, "Gate"] }
  };
  const tools = make(engine);
  const { pages } = await tools.run({ action: "event-conditions", id: 4, mapId: 9 });
  expect(pages).toEqual([
    { page: 1, current: true, satisfied: true, trigger: undefined,
      conditions: [{ label: "开关 #1「Gate」 为开", currentValue: "开", satisfied: true, toggle: { kind: "switch", key: 1 } }] },
    { page: 2, current: false, satisfied: false, trigger: undefined,
      conditions: [{ label: "独立开关 A 为开", currentValue: "关", satisfied: false, toggle: { kind: "self", key: "A" } }] }
  ]);
  await expect(tools.run({ action: "event-self-switches", id: 4, mapId: 2, value: true })).rejects.toThrow("地图已更换");
  expect(writes).toEqual([]);
  await tools.run({ action: "event-self-switches", id: 4, mapId: 9, value: true });
  expect(writes).toEqual(["A", "B", "C", "D"].map(letter => [[9, 4, letter], true]));
});

test("describes event operations with named operands and never evaluates script expressions", async () => {
  const list = [
    { code: 122, parameters: [1, 2, 1, 1, 3] },
    { code: 122, parameters: [1, 1, 5, 2, 3, 7] },
    { code: 122, parameters: [1, 1, 0, 3, 0, 1] },
    { code: 111, parameters: [1, 1, 1, 2, 5] },
    { code: 111, parameters: [0, 1, 1] },
    { code: 111, parameters: [2, "B", 0] },
    { code: 111, parameters: [4, 1, 3, 1] },
    { code: 111, parameters: [6, 2, 8] },
    { code: 111, parameters: [12, "throw new Error('must never execute')"] },
    { code: 117, parameters: [2] },
    { code: 117, parameters: [3] },
    { code: 121, parameters: [1, 1, 0] },
    { code: 123, parameters: ["B", 1] }
  ];
  const useMap = { width: 4, height: 4, events: [null, { id: 1, pages: [{ list }] }, { id: 2, name: "Lookout" }] };
  const game = { $dataMap: useMap, $dataMapInfos: [null, { id: 1 }], $gameMap: { mapId: () => 1 }, $gameSystem: {}, $gameParty: {},
    $dataSystem: { variables: [null, "Score", "Target", "Bonus"], switches: [null, "Door"] },
    $dataActors: [null, { name: "Hero" }], $dataSkills: [null, { name: "Heal" }], $dataItems: [null, { name: "Potion" }],
    $dataCommonEvents: [null, null, { name: "Reward" }] };
  const tools = runInNewContext(embedded, {})(game, null, null, { enabled: true, entries: [["Score", "分数"], ["Reward", "奖励"]] });
  const { commands } = await tools.run({ action: "event-page-commands", mapId: 1, id: 1, page: 1 });
  expect(commands.map(item => item.summary)).toEqual([
    "变量 #1「Score → 分数」 ～ 变量 #2「Target」（共 2 项） 加上 变量 #3「Bonus」",
    "变量 #1「Score → 分数」 对其取余 随机整数 3～7",
    "变量 #1「Score → 分数」 设为 道具 #1「Potion」的持有数量",
    "变量 #1「Score → 分数」 ≠ 变量 #2「Target」",
    "开关 #1「Door」 为关",
    "本事件的独立开关 B 为开",
    "角色 #1「Hero」拥有技能 #1「Heal」",
    "事件 #2「Lookout」面朝上",
    "脚本表达式 throw new Error('must never execute')",
    "调用公共事件 #2「Reward → 奖励」",
    "公共事件 #3 未找到",
    "开启开关 #1「Door」",
    "关闭本事件的独立开关 B"
  ]);
});

test("reports independent branch destinations across pages, including empty arms and cancel handling", async () => {
  const list = [
    { code: 111, indent: 0, parameters: [0, 1, 0] },
    { code: 102, indent: 1, parameters: [["Stay", "Go", "Empty"], 1] },
    { code: 402, indent: 1, parameters: [0, "Stay"] },
    { code: 401, indent: 2, parameters: ["Waiting"] },
    { code: 0, indent: 2 },
    { code: 402, indent: 1, parameters: [1, "Go"] },
    { code: 119, indent: 2, parameters: ["exit"] },
    { code: 402, indent: 1, parameters: [2, "Empty"] },
    { code: 0, indent: 2 },
    { code: 404, indent: 1 },
    { code: 411, indent: 0 },
    ...Array.from({ length: 24 }, () => ({ code: 230, indent: 1, parameters: [1] })),
    { code: 412, indent: 0 },
    { code: 118, indent: 0, parameters: ["exit"] },
    { code: 111, indent: 0, parameters: [0, 1, 1] },
    { code: 115, indent: 1 },
    { code: 412, indent: 0 },
    { code: 201, indent: 0, parameters: [0, 1, 3, 3] },
    { code: 0, indent: 0 }
  ];
  const g = { $gameMap: { mapId: () => 1 }, $gameParty: {}, $gameSystem: {},
    $dataSystem: { switches: [null, "Open"] }, $dataCommonEvents: [null, { id: 1, list }],
    $dataMapInfos: [null, { id: 1, name: "Town" }] };
  const tools = runInNewContext(embedded, {})(g, null, null, { enabled: true, entries: [["Go", "离开"]] });
  const read = offset => tools.run({ action: "common-event-commands", id: 1, offset });
  const { commands } = await read(0);
  const [choice, decline] = commands[0].branch.arms;
  expect(choice).toMatchObject({ caption: "成立 · 开关 #1「Open」 为开", start: { index: 1, code: 102 } });
  expect(decline).toMatchObject({ caption: "否则 · 开关 #1「Open」 为开 不成立", start: { index: 11, code: 230 } });
  const branches = commands[1].branch.arms;
  expect(branches[0]).toMatchObject({ caption: "选择「Stay」", start: { index: 3, code: 401 } });
  expect(branches[1]).toMatchObject({ caption: "选择「Go → 离开」",
    start: { index: 6, code: 119, summary: "跳到第 37 条标签「exit」" } });
  expect(branches[2]).toMatchObject({ caption: "选择「Empty」", start: null, resumesParent: true });
  expect(branches[3]).toMatchObject({ caption: "取消键 · 转到选择「Go → 离开」", start: { index: 6 } });
  const next = await read(24);
  expect(next.commands[0].scopes.map(scope => scope.id)).toEqual(["block:0", "arm:10"]);
  const then = next.commands.find(command => command.index === 37).branch;
  expect(then.arms[1]).toMatchObject({ caption: "条件不成立 · 跳过分支", start: null,
    after: { index: 40, summary: "传送到 Town (3, 3)" } });
});

test("evaluates tile page conditions for the viewed map with its own self switch key", async () => {
  const event = { id: 3, name: "Gate", x: 1, y: 1, pages: [
    { trigger: 0, conditions: { switch1Valid: true, switch1Id: 1, variableValid: true, variableId: 1, variableValue: 5 } },
    { trigger: 4, conditions: { selfSwitchValid: true, selfSwitchCh: "A" } }
  ] };
  const map = { width: 4, height: 4, events: [null, event] };
  const current = { _pageIndex: 0, x: 1, y: 1, meetsConditions: page => page === event.pages[0] };
  const game = { $dataMap: map, $dataMapInfos: [null, { id: 1 }, { id: 2 }], $gameSystem: {}, $gameParty: {},
    $gameMap: { mapId: () => 1, event: () => current },
    $dataSystem: { switches: [null, "Gate"], variables: [null, "Score"] }, $gameSwitches: { value: () => true },
    $gameVariables: { value: () => 6 }, $gameSelfSwitches: { value: key => key.join(":") === "2:3:A" } };
  const tools = runInNewContext(embedded, {})(game, async () => map);
  const query = async id => (await tools.run({ action: "map-event-list", id, x: 1, y: 1, includeConditions: true })).events[0].pageConditions;
  expect(await query(1)).toMatchObject([
    { page: 1, trigger: "确定键", current: true, satisfied: true, conditions: [
      { label: "开关 #1「Gate」 为开", currentValue: "开" },
      { label: "变量 #1「Score」 ≥ 5", currentValue: "6" }
    ] },
    { page: 2, current: false, satisfied: false, conditions: [{ label: "独立开关 A 为开", currentValue: "关" }] }
  ]);
  expect((await query(2))[1]).toMatchObject({ page: 2, trigger: "并行处理", current: false, satisfied: true, predicted: true,
    conditions: [{ label: "独立开关 A 为开", currentValue: "开" }] });
});

test("toggles only referenced condition switches in the way the original map panel does", async () => {
  const create = runInNewContext(embedded, {});
  const switches = new Map([[1, true], [2, false], [3, true]]);
  const local = new Map([["9,4,B", true]]);
  const event = { eventId: () => 4, event: () => ({ pages: [
    { conditions: { switch1Id: 1, switch1Valid: true, selfSwitchCh: "A", selfSwitchValid: true } },
    { conditions: { switch2Id: 2, switch2Valid: true, switch1Id: 1, switch1Valid: true } }
  ] }) };
  const other = { eventId: () => 5, event: () => ({ pages: [
    { conditions: { switch1Id: 1, switch1Valid: true, selfSwitchCh: "A", selfSwitchValid: true } }
  ] }) };
  const erased = { eventId: () => 6, _erased: true, event: () => ({ pages: [
    { conditions: { switch1Id: 3, switch1Valid: true, selfSwitchCh: "A", selfSwitchValid: true } }
  ] }) };
  const tools = create({ $gameParty: {}, $gameSystem: {}, $dataSystem: { switches: [null, "A", "B", "C"] },
    $gameMap: { mapId: () => 9, event: () => event, events: () => [event, other, erased] },
    $gameSwitches: { value: id => switches.get(id), setValue: (id, value) => switches.set(id, value) },
    $gameSelfSwitches: { value: key => local.get(key.join(",")), setValue: (key, value) => local.set(key.join(","), value) } });
  const toggle = (kind, key) => tools.run({ action: "event-toggle-conditions", id: 4, mapId: 9, kind, key });
  expect(await toggle("switch")).toEqual({ enabled: true, count: 2 });
  expect([...switches.values()]).toEqual([true, true, true]);
  expect(await toggle("switch")).toEqual({ enabled: false, count: 2 });
  expect([...switches.values()]).toEqual([false, false, true]);
  expect(await toggle("self")).toEqual({ enabled: true, count: 1 });
  expect(local.get("9,4,B")).toBe(true);
  expect(await toggle("self", "A")).toEqual({ enabled: false, count: 1 });
  await expect(toggle("self", "B")).rejects.toThrow();
  const all = (kind, mapId = 9) => tools.run({ action: "map-toggle-event-switches", mapId, kind });
  expect(await all("switch")).toEqual({ enabled: true, count: 2 });
  expect(await all("self")).toEqual({ enabled: true, count: 2 });
  expect([...local.entries()]).toEqual([["9,4,B", true], ["9,4,A", true], ["9,5,A", true]]);
  await expect(all("self", 10)).rejects.toThrow();
});

test("starts an authored event at the selected command without replacing a running event", async () => {
  const create = runInNewContext(embedded, {});
  class SceneMap {}
  const list = [{ code: 121, parameters: [2, 2, 0] }, { code: 121, parameters: [1, 1, 0] }, { code: 0 }];
  const event = { event: () => ({ pages: [{ list }] }) };
  let running = false;
  const setups = [];
  const interpreter = { isRunning: () => running, setup(commands, id) { setups.push({ commands, id }); this._index = 0; } };
  const tools = create({ Scene_Map: SceneMap, SceneManager: { _scene: new SceneMap() }, $gameParty: {}, $gameSystem: {},
    $gameMap: { mapId: () => 1, event: () => event, _interpreter: interpreter } });
  const request = { action: "event-page-start", mapId: 1, id: 4, page: 1, index: 1 };
  expect(await tools.run(request)).toEqual({ close: true });
  expect(setups[0].commands).toBe(list);
  expect(setups[0].id).toBe(4);
  expect(interpreter._index).toBe(1);
  running = true;
  await expect(tools.run(request)).rejects.toThrow("当前已有事件在执行");
  expect(setups).toHaveLength(1);
});

test("jumps a live interpreter with wait cleanup and rejects a restarted event with the same list", async () => {
  const create = runInNewContext(embedded, {});
  class Interpreter {
    setup(list) { this._list = list; this._index = 1; this._waitCount = 120; this._waitMode = "route"; }
    isRunning() { return Boolean(this._list); }
    jumpTo(index) { this._index = index; }
    setWaitMode(mode) { this._waitMode = mode; }
  }
  const list = [{ code: 230 }, { code: 121 }, { code: 0 }];
  const interpreter = new Interpreter();
  const tools = create({ Game_Interpreter: Interpreter, $gameSystem: {}, $gameParty: {},
    $gameMap: { mapId: () => 1, _interpreter: interpreter } });
  await tools.run({ action: "overview" });
  interpreter.setup(list);
  const [first] = (await tools.run({ action: "interpreter" })).active;
  interpreter.setup(list);
  await expect(tools.run({ action: "interpreter-jump", token: first.token, expectedIndex: 1, index: 2 }))
    .rejects.toThrow("事件状态已变化");
  const [active] = (await tools.run({ action: "interpreter" })).active;
  expect(await tools.run({ action: "interpreter-jump", token: active.token, expectedIndex: 1, index: 2 })).toEqual({ close: true });
  expect([interpreter._index, interpreter._waitCount, interpreter._waitMode]).toEqual([2, 0, ""]);
});

test("runs a remote event in the current context without binding an unrelated event ID", async () => {
  const create = runInNewContext(embedded, {});
  class SceneMap {}
  const list = [{ code: 121 }, { code: 0 }];
  const map = { width: 5, height: 5, events: [{ id: 4, pages: [{ list }] }] };
  let current = 1;
  let onRead = () => {};
  const setup = [];
  const interpreter = { setup: (...args) => setup.push(args) };
  const tools = create({
    Scene_Map: SceneMap, SceneManager: { _scene: new SceneMap() }, $gameParty: {}, $gameSystem: {},
    $gameMap: { mapId: () => current, _interpreter: interpreter }, $dataMapInfos: [null, { id: 1 }, { id: 2 }]
  }, async () => { onRead(); return map; });
  const request = { action: "event-page-start", mapId: 2, id: 4, page: 1, index: 0 };
  expect(await tools.run(request)).toEqual({ close: true });
  expect(setup).toEqual([[list, 0]]);
  expect(current).toBe(1);
  onRead = () => { current = 3; };
  await expect(tools.run(request)).rejects.toThrow("当前地图或场景已变化");
  expect(setup).toHaveLength(1);
});

test("reads public event commands and runs from the selected index with no map event binding", async () => {
  const create = runInNewContext(embedded, {});
  class SceneMap {}
  const list = [{ code: 121, parameters: [2, 2, 0] }, { code: 121, parameters: [1, 1, 0] }, { code: 0 }];
  const setup = [];
  const interpreter = { setup: (...args) => setup.push(args) };
  const tools = create({ Scene_Map: SceneMap, SceneManager: { _scene: new SceneMap() },
    $gameParty: {}, $gameSystem: {}, $gameMap: { mapId: () => 1, _interpreter: interpreter },
    $dataCommonEvents: [null, { id: 1, list }] });
  const result = await tools.run({ action: "common-event-commands", id: 1 });
  expect(result.commands.map(command => command.code)).toEqual([121, 121, 0]);
  expect(setup).toHaveLength(0);
  expect(await tools.run({ action: "common-event-start", id: 1, index: 1 })).toEqual({ close: true });
  expect(setup).toEqual([[list, 0]]);
  expect(interpreter._index).toBe(1);
});

test("satisfies a single event page without applying preflight changes on a conflict", async () => {
  const make = runInNewContext(embedded, {});
  const switches = new Map();
  const variables = new Map([[1, 3]]);
  const keys = new Map();
  const members = [];
  const items = new Set();
  const required = { switch1Valid: true, switch1Id: 1, variableValid: true, variableId: 1, variableValue: 5,
    selfSwitchValid: true, selfSwitchCh: "B", itemValid: true, itemId: 1, actorValid: true, actorId: 1 };
  const page = { conditions: required };
  const event = {
    eventId: () => 4, event: () => ({ pages: [page, { conditions: { switch1Valid: true, switch1Id: 2 } }] }),
    meetsConditions: () => switches.get(1) && variables.get(1) >= 5 && keys.get("9,4,B") && items.has(1) && members.includes(1)
  };
  const table = (storage, keyFrom = value => value) => ({
    value: id => storage.get(keyFrom(id)) ?? false,
    setValue: (id, value) => storage.set(keyFrom(id), value)
  });
  const engine = {
    $gameParty: {
      inBattle: () => false, hasItem: item => items.has(item.id), gainItem: item => items.add(item.id), maxItems: () => 99,
      members: () => members.map(id => ({ actorId: () => id })), addActor: id => members.push(id)
    },
    $gameSystem: {}, $gameMap: { mapId: () => 9, event: () => event },
    $gameSwitches: table(switches), $gameVariables: table(variables), $gameSelfSwitches: table(keys, String),
    $dataItems: [null, { id: 1, name: "钥匙" }], $dataActors: [null, { id: 1, name: "同伴" }],
    $dataSystem: { switches: [null, "门", "旁路"], variables: [null, "计数"] }
  };
  const tools = make(engine);
  await tools.run({ action: "lock", section: "variables", id: 1, enabled: true, value: 3 });
  await expect(tools.run({ action: "event-satisfy-page", id: 4, page: 1, mapId: 9 })).rejects.toThrow("数值锁定冲突");
  expect(switches.size + keys.size + items.size + members.length).toBe(0);
  await tools.run({ action: "lock", section: "variables", id: 1, enabled: false });
  expect(await tools.run({ action: "event-satisfy-page", id: 4, page: 1, mapId: 9 })).toEqual({ satisfied: true });
  expect([...switches]).toEqual([[1, true]]);
  expect([...variables]).toEqual([[1, 5]]);
  expect([...keys]).toEqual([["9,4,B", true]]);
  expect([...items]).toEqual([1]);
  expect(members).toEqual([1]);
});
