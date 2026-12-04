function createRuntimeTools(g, readMap, saveGame, initialTranslations, requestTranslation, requestPanel,
    initialAutosave, fontFamily, routeNotice = () => {}, performanceNotice = () => {}, backupGame,
    t = (key, values = {}) => key.replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match)) {
  const inventory = { items: "$dataItems", weapons: "$dataWeapons", armors: "$dataArmors" };
  const catalogNames = new Map();
  const actorFields = { hp: "setHp", mp: "setMp", tp: "setTp", level: "changeLevel", exp: "changeExp" };
  const systemFlags = { menu: "Menu", save: "Save", formation: "Formation" };
  const options = {
    speed: 1, animationMode: "normal", moveSpeed: 0, fontScale: 100, fontOffset: 0, experienceRate: 1, mapClick: "game",
    through: false, encounters: true,
    godMode: false, unlockEquip: false, unlockChoices: false, dash: false, oneHit: false, stopShake: false, warnLowFps: true,
    autoSaveSeconds: initialAutosave?.seconds || 0, autoSaveMode: initialAutosave?.mode === "backup" ? "backup" : "slot",
    autoSaveSlot: initialAutosave?.slot || 1, boostKey: "", boostSpeed: 4
  };
  const validatePlayPreset = createPlayPresetValidator();
  const gallery = createGalleryControls(g, t);
  const gameDataSearch = createGameDataSearch(g, t);
  const copyLockVariable = createLockVariableTools();
  const patches = new WeakSet();
  const fontResets = new WeakSet();
  const locked = new Map();
  let nextStructuredLockScan = 0;
  const lockedKey = (section, id, letter) => `${section}:${id || 0}:${letter || ""}`;
  let updates = 0;
  let boosting = false;
  let measuringFrames = false;
  let framesPerSecond = null;
  let lowFpsWarning = false;
  let mapFailure = null;
  let resourceFailure = null;
  let resourceDefaults;
  const filterIds = new WeakMap();
  let nextFilterId = 0;
  let nextAutoSave = options.autoSaveSeconds ? performance.now() + options.autoSaveSeconds * 1000 : 0;
  let isAutoSaving = false;
  let autoSaveStatus = "";
  let autoSaveInterval = options.autoSaveSeconds || 180;
  let customFont = "";
  const localFont = typeof fontFamily === "string" && /^[\p{L}\p{M}\p{N} _.-]{1,80}$/u.test(fontFamily)
    ? `"${fontFamily}"` : "";
  let previousBgm;
  let previewBgm = "";
  let translationEnabled = false;
  let translations = new Map();
  const translationRules = createTranslationRules(pattern => g.RE2JS.RE2JS.compile(pattern));
  let bundledTranslation = () => null;
  let corrections;
  let showOriginal = false;
  let liveEnabled = initialTranslations?.liveProfile?.autoCache === true;
  let liveGeneration = 0;
  let liveTimer;
  let liveInFlight = false;
  const pendingTranslations = new Map();
  const originalMessages = new WeakMap();
  const addingMessage = new WeakSet();
  const attemptedTranslations = new Set();
  const observed = new Set();
  const pluginDialogue = new Set();
  const translationLog = new Map();
  const liveTranslations = new Map();
  const touchKeys = new Set(["up", "down", "left", "right", "ok", "escape", "shift", "pageup", "pagedown", "menu"]);
  let touchHeld = new Set();
  let extraInputFrame = new Set();
  const touchPending = new Set();
  const gamepadMapping = createGamepadMapping();
  const gamepadAxes = new Map();
  const shortcuts = new Map();
  const shortcutOptions = ["through", "encounters", "dash", "godMode", "stopShake"];
  const dialogue = createDialogueTextTools();
  const routePlanner = createMapRoutePlanner(t);
  let planningRoute = false;
  let routeToken = 0;
  let routeEntrance;
  let routeWalk;
  let routeGuide;

  function withCustomFont(family) {
    if (typeof family !== "string") return family;
    const prefix = [customFont, localFont].filter(Boolean).join(", ");
    return !prefix || family.startsWith(prefix + ",") ? family : `${prefix}, ${family}`;
  }

  function skippingAnimations() {
    const speed = boosting ? options.boostSpeed : options.speed;
    return options.animationMode === "always" || (options.animationMode === "fast" && speed > 1);
  }

  function monitorFrameRate() {
    if (measuringFrames || typeof g.requestAnimationFrame !== "function") return;
    measuringFrames = true;
    let began = null;
    let frames = 0;
    let missed = 0;
    let previousSpeed = 1;
    function warning(show) {
      if (show === lowFpsWarning) return;
      lowFpsWarning = show;
      performanceNotice(show ? framesPerSecond : null);
    }
    function sampleFrameRate(time) {
      g.requestAnimationFrame(sampleFrameRate);
      const speed = boosting ? options.boostSpeed : options.speed;
      const visible = !g.document?.hidden && Boolean(g.SceneManager?._scene) && Number.isFinite(time);
      if (began === null || speed !== previousSpeed || !visible) {
        began = visible ? time : null;
        frames = 0;
        missed = 0;
        previousSpeed = speed;
        framesPerSecond = null;
        warning(false);
        return;
      }
      frames++;
      const elapsed = time - began;
      if (!options.warnLowFps || speed <= 1) { missed = 0; warning(false); }
      if (elapsed < 1000) return;
      framesPerSecond = Math.round(frames * 1000 / elapsed);
      began = time;
      frames = 0;
      if (speed <= 1 || !options.warnLowFps) return;
      missed = framesPerSecond < 35 ? missed + 1 : 0;
      if (missed >= 2) warning(true);
      else if (missed === 0) warning(false);
    }
    g.requestAnimationFrame(sampleFrameRate);
  }

  function finishAnimationEffects(sprite) {
    for (const [duration, update] of [
      ["_flashDuration", "updateFlash"], ["_hidingDuration", "updateHiding"], ["_screenFlashDuration", "updateScreenFlash"]
    ]) {
      if (sprite[duration] > 0 && typeof sprite[update] === "function") {
        sprite[duration] = 1;
        sprite[update]();
      }
    }
  }

  g.addEventListener?.("keydown", event => {
    if (!event.isTrusted || event.isComposing || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName) ||
      event.target?.isContentEditable) return;
    if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey) {
      if (event.code === "KeyG" || event.key.toLowerCase() === "g") {
        event.preventDefault();
        if (!event.repeat) requestPanel?.();
        return;
      }
      const action = shortcuts.get(event.code);
      if (action) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) {
          if (action === "speed") {
            options.speed = options.speed === 1 ? 2 : 1;
            updates = 0;
          } else {
            options[action] = !options[action];
            if (action === "stopShake" && options.stopShake) g.$gameScreen?.clearShake?.();
          }
        }
        return;
      }
    }
    if (options.boostKey && event.key === options.boostKey) {
      if (!boosting) updates = 0;
      boosting = true;
    }
  }, true);
  g.addEventListener?.("keyup", event => {
    if (event.key === options.boostKey) boosting = false;
  }, true);
  g.addEventListener?.("blur", () => { boosting = false; });

  function setTranslations(settings) {
    translationEnabled = settings?.enabled === true;
    translations = new Map(settings?.entries || []);
    corrections = createTranslationCorrections(dialogue, translationRules, settings, maxMCenterRules);
  }
  setTranslations(initialTranslations);

  function remember(text) {
    if (typeof text !== "string" || text.length > 4096 || observed.size >= 10000) return;
    const { body } = dialogue.split(text);
    if (/\p{L}/u.test(body)) observed.add(body);
  }

  function rememberPluginDialogue(text) {
    if (pluginDialogue.size >= 10000) return;
    pluginDialogue.add(text);
    remember(text);
  }

  function recordTranslation(text, translated, source) {
    if (typeof text !== "string" || text.length > 4096) return;
    const { normalized, body } = dialogue.split(text);
    if (!/\p{L}/u.test(body)) return;
    const key = translations.has(normalized) ? normalized : body;
    const suggestion = translations.get(key) || (source === "live" ? liveTranslations.get(body) : "") || "";
    translationLog.delete(text);
    translationLog.set(text, { text, translated, source, key, suggestion });
    if (translationLog.size > 400) translationLog.delete(translationLog.keys().next().value);
  }

  function translate(text, record = false, allowLive = true, observe = true) {
    if (bundledTranslation()) return text;
    if (showOriginal) {
      if (record === true) recordTranslation(text, text, "disabled");
      if (observe) remember(text);
      return text;
    }
    const name = translationEnabled ? corrections.name(text) : undefined;
    if (name !== undefined) {
      if (record) recordTranslation(text, name, "dictionary");
      return name;
    }
    const saved = translationEnabled ? dialogue.lookup(text, translations) : text;
    if (saved !== text) {
      const revised = corrections.apply(text, saved);
      if (record) recordTranslation(text, revised, "dictionary");
      return revised;
    }
    const live = liveEnabled && allowLive ? dialogue.lookup(text, liveTranslations) : text;
    if (live !== text) {
      const revised = corrections.apply(text, live, translationEnabled);
      if (record) recordTranslation(text, revised, "live");
      return revised;
    }
    if (record === true) recordTranslation(text, text, translationEnabled || liveEnabled ? "missing" : "disabled");
    if (observe) remember(text);
    return text;
  }

  function rememberCatalogNames(section, data) {
    if (section === "system") {
      for (const key of ["variables", "switches"]) {
        if (!catalogNames.has(key) && Array.isArray(data?.[key])) catalogNames.set(key, data[key].slice());
      }
    } else if (!catalogNames.has(section) && Array.isArray(data)) {
      catalogNames.set(section, data.map(item => item?.name));
    }
  }

  function eventLabel(mapId, id, name) {
    return catalogLabel(`map:${mapId}`, id, name);
  }

  function catalogLabel(section, id, current) {
    const plugin = bundledTranslation();
    const source = plugin ? catalogNames.get(section)?.[id] ?? current : current;
    const original = typeof source === "string" ? source : "";
    const name = original || current || t("未命名");
    if (!original && !current) return { name };
    let translated;
    if (plugin) {
      if (current && current !== name) translated = current;
      else {
        const manager = plugin === "JtJsonTranslationManager" ? g.TranslationManager : g.MToolTranslator;
        try { if (manager?.isInitialized?.() !== false) translated = manager?.translate?.(name); }
        catch { /* Some plugins only translate names after their runtime is ready. */ }
      }
    } else {
      translated = translate(name, false, true, false);
    }
    return typeof translated === "string" && translated.trim() && translated !== name
      ? { name, translatedName: translated } : { name };
  }

  function translateDialogue(text, record = false) {
    const result = translate(text, record);
    if (result === text && !bundledTranslation() && liveEnabled && !showOriginal && typeof text === "string" && text.length <= 4096) {
      const { body } = dialogue.split(text);
      if (!/\p{L}/u.test(body) || (translationEnabled && (translations.get(body) || corrections.hasName(body))) || liveTranslations.has(body) ||
        attemptedTranslations.has(body) || pendingTranslations.size >= 600) return result;
      attemptedTranslations.add(body);
      if (attemptedTranslations.size > 600) attemptedTranslations.delete(attemptedTranslations.values().next().value);
      pendingTranslations.set(body, performance.now() + 4500);
      scheduleTranslations();
    }
    return result;
  }

  function scheduleTranslations() {
    if (bundledTranslation() || !liveEnabled || showOriginal || liveTimer || liveInFlight || !pendingTranslations.size) return;
    liveTimer = setTimeout(async () => {
      liveTimer = undefined;
      liveInFlight = true;
      const current = liveGeneration;
      const texts = [...pendingTranslations.keys()].slice(0, 5);
      try {
        const results = await requestTranslation(texts);
        if (current !== liveGeneration) return;
        for (const [index, text] of texts.entries()) {
          const translated = results[index];
          if (typeof translated === "string" && translated && translated.length <= 4096) {
            liveTranslations.set(text, translated);
            if (liveTranslations.size > 600) liveTranslations.delete(liveTranslations.keys().next().value);
          }
        }
      } catch {
        // Dialogue continues with its original text when the translation service is unavailable.
      } finally {
        if (current === liveGeneration) for (const text of texts) pendingTranslations.delete(text);
        liveInFlight = false;
        scheduleTranslations();
      }
    }, 120);
  }

  function prepareMessage() {
    const message = g.$gameMessage;
    if (!liveEnabled || showOriginal || !message) return true;
    const source = originalMessages.get(message);
    const texts = source?.texts?.length === message._texts?.length ? source?.texts : message._texts;
    const choices = source?.choices?.length === message._choices?.length ? source?.choices : message._choices;
    const speaker = source?.speaker ?? message._speakerName;
    const text = [...(texts || []), ...(choices || []), speaker];
    if (texts?.length > 1 && !hasManualLine(texts)) {
      const whole = texts.join("\n");
      translateDialogue(whole);
      text.push(whole);
    }
    if (text.some(line => typeof line === "string" && (pendingTranslations.get(dialogue.split(line).body) || 0) > performance.now())) {
      return false;
    }
    if (texts?.length) message._texts = texts.map(translateLine);
    if (choices?.length) message._choices = choices.map(choice => translate(choice, true));
    if (speaker) message._speakerName = translate(speaker, true);
    return true;
  }

  const hasManualLine = lines => translationEnabled && lines.some(line =>
    dialogue.lookup(line, translations) !== line || (typeof line === "string" && corrections.hasName(dialogue.split(line).body)));
  const translateLine = line => translate(line);

  function refreshBufferedTranslation(translateBuffered = translateLine) {
    if (bundledTranslation()) return;
    const message = g.$gameMessage;
    const raw = message && originalMessages.get(message);
    if (!raw) return;
    if (Array.isArray(raw.texts) && raw.texts.length === message._texts?.length) {
      message._texts = raw.texts.map(line => translateBuffered(line));
    }
    if (Array.isArray(raw.choices) && raw.choices.length === message._choices?.length) {
      message._choices = raw.choices.map(line => translateBuffered(line));
    }
    if (typeof raw.speaker === "string") message._speakerName = translateBuffered(raw.speaker);
  }

  function originalMessage(message) {
    let source = originalMessages.get(message);
    if (!source) {
      source = {};
      originalMessages.set(message, source);
    }
    return source;
  }

  function extract() {
    for (const key of ["Actors", "Classes", "Items", "Weapons", "Armors", "Skills", "Enemies", "States"]) {
      for (const entry of g[`$data${key}`] || []) {
        for (const field of ["name", "nickname", "description", "profile", "message1", "message2", "message3", "message4"]) {
          remember(entry?.[field]);
        }
      }
    }
    const commands = list => dialogue.visitCommands(list, remember, remember);
    for (const event of g.$dataMap?.events || []) {
      for (const page of event?.pages || []) commands(page.list);
    }
    for (const event of g.$dataCommonEvents || []) commands(event?.list);
    return [...observed].slice(0, 4000);
  }

  function patch(object, method, wrap) {
    const original = object?.[method];
    if (typeof original !== "function" || patches.has(original)) return;
    const replacement = wrap(original);
    patches.add(replacement);
    object[method] = replacement;
  }

  function setTouchKeys(keys, reset) {
    if (reset) {
      touchHeld.clear();
      touchPending.clear();
      extraInputFrame.clear();
      addGamepadKeys(extraInputFrame);
      return;
    }
    const next = new Set(Array.isArray(keys) ? keys.slice(0, touchKeys.size).filter(key => touchKeys.has(key)) : []);
    for (const key of next) if (!touchHeld.has(key)) touchPending.add(key);
    touchHeld = next;
  }

  function setShortcuts(controls) {
    for (const { device, code, action } of controls || []) {
      if (device === "shortcut" && Number.isSafeInteger(code) && code >= 65 && code <= 90 && code !== 71 &&
          (action === "speed" || shortcutOptions.includes(action))) {
        shortcuts.set(`Key${String.fromCharCode(code)}`, action);
      }
    }
  }

  function setGamepadAxes(controls) {
    gamepadAxes.clear();
    for (const { device, code, action } of controls || []) {
      if (device === "gamepad-axis" && Number.isSafeInteger(code) && gamepadMapping.directions[code] &&
          (touchKeys.has(action) || action === "none")) gamepadAxes.set(code, action);
    }
  }

  function addGamepadKeys(pressed) {
    if (!gamepadAxes.size) return;
    for (const pad of gamepadMapping.read(g.navigator) || []) {
      for (const { code } of gamepadMapping.stickInputs(pad)) {
        const action = gamepadAxes.get(code);
        if (action && action !== "none") pressed.add(action);
      }
    }
  }

  function withExtraKeys(input, pressed, original, args) {
    const state = input._currentState;
    if (!pressed.size || !state || !Object.isExtensible(state)) return original.apply(input, args);
    const combined = new Proxy(state, {
      get(target, key) { return pressed.has(key) || Reflect.get(target, key); },
      ownKeys(target) { return [...new Set([...Reflect.ownKeys(target), ...pressed])]; },
      getOwnPropertyDescriptor(target, key) {
        return Reflect.getOwnPropertyDescriptor(target, key) ||
          (pressed.has(key) ? { configurable: true, enumerable: true, value: true } : undefined);
      }
    });
    input._currentState = combined;
    try { return original.apply(input, args); }
    finally { if (input._currentState === combined) input._currentState = state; }
  }

  function maybeAutoSave() {
    if (!nextAutoSave || performance.now() < nextAutoSave || isAutoSaving) return;
    const toBackup = options.autoSaveMode === "backup";
    if (!ready() || !(g.Scene_Map && g.SceneManager?._scene instanceof g.Scene_Map) ||
        g.SceneManager.isSceneChanging?.() || g.$gamePlayer?.isTransferring?.()) return;
    // Like MTool Raw, a backup can capture an event in progress. A slot autosave still waits for a quiet map.
    if (!toBackup && (g.$gameMap.isEventRunning?.() || g.$gameMessage?.isBusy?.())) return;
    if (!toBackup && options.autoSaveSlot > (g.DataManager?.maxSavefiles?.() ?? 0)) {
      options.autoSaveSeconds = 0;
      options.autoSaveSlot = 1;
      nextAutoSave = 0;
      autoSaveStatus = t("自动保存已暂停，所选槽位超出此游戏的范围。");
      return;
    }
    isAutoSaving = true;
    nextAutoSave = performance.now() + options.autoSaveSeconds * 1000;
    const status = toBackup ? t("自动备份") : t("自动保存");
    void Promise.resolve().then(() => toBackup ? backupGame(captureRawBackup(true)) : saveGame(options.autoSaveSlot)).then(result => {
      autoSaveStatus = toBackup && result?.skipped ? t("进度无变化，已跳过本次自动备份。") : t("上次{arg1} {arg2}", { arg1: status, arg2: new Date().toLocaleTimeString() });
    }, failure => {
      options.autoSaveSeconds = 0;
      nextAutoSave = 0;
      autoSaveStatus = t("{arg1}已暂停：{arg2}", { arg1: status, arg2: failure.message });
    }).finally(() => { isAutoSaving = false; });
  }

  function enforceActorResources(actor) {
    if (!options.resourceLocks) return false;
    const id = actor.actorId?.();
    if (!g.$gameParty?._actors?.includes(id) || (g.$gameActors?._data && g.$gameActors._data[id] !== actor)) return false;
    let changed = false;
    for (const [resource, lock] of Object.entries(options.resourceLocks)) {
      const max = resource === "hp" ? actor.mhp : resource === "mp" ? actor.mmp : actor.maxTp?.();
      if (!Number.isFinite(max)) continue;
      const value = lock === "max" ? max : Math.min(lock, max);
      if (actor[`_${resource}`] !== value) {
        actor[`_${resource}`] = value;
        changed = true;
      }
    }
    return changed;
  }

  function refreshResourceLocks() {
    if (!options.resourceLocks) return;
    for (const actor of (g.$gameParty?.allMembers?.() ?? g.$gameParty?.members?.() ?? [])) {
      if (enforceActorResources(actor)) actor.refresh?.();
    }
  }

  function refreshStructuredVariableLocks() {
    if (!locked.size || !g.$gameVariables) return;
    const now = performance.now();
    if (now < nextStructuredLockScan) return;
    nextStructuredLockScan = now + 250;
    for (const { section, id, value } of locked.values()) {
      if (section !== "variables" || typeof value !== "object") continue;
      const live = copyLockVariable(g.$gameVariables.value(id));
      if (JSON.stringify(live) !== JSON.stringify(value)) g.$gameVariables.setValue(id, value);
    }
  }

  function install() {
    monitorFrameRate();
    patch(g.Game_Interpreter?.prototype, "setup", original => function (...args) {
      interpreterTokens.delete(this);
      return original.apply(this, args);
    });
    patch(g.SceneManager, "catchException", original => function (failure, ...args) {
      if (Array.isArray(failure) && failure[0] === "LoadError" && typeof failure[2] === "function") {
        resourceFailure = { scene: this._scene, retry: failure[2] };
      } else if (failure instanceof Error && g.Scene_Map && this._scene instanceof g.Scene_Map) {
        const style = g.Graphics?._canvas?.style;
        mapFailure = { scene: this._scene, message: String(failure.message || failure.name).slice(0, 180),
          canvas: style && { opacity: style.opacity, filter: style.filter, webkitFilter: style.webkitFilter } };
      }
      return original.call(this, failure, ...args);
    });
    patch(g.Input, "update", original => function (...args) {
      extraInputFrame = new Set([...touchHeld, ...touchPending]);
      touchPending.clear();
      addGamepadKeys(extraInputFrame);
      return withExtraKeys(this, extraInputFrame, original, args);
    });
    patch(g.Input, "isPressed", original => function (...args) {
      return withExtraKeys(this, extraInputFrame, original, args);
    });
    if (gamepadAxes.size) patch(g.Input, "_updateGamepadState", original => function (pad, ...args) {
      // The engine normally merges the left stick with the physical D-pad. Suppress
      // only customized stick directions before that merge so the D-pad stays independent.
      const masked = gamepadMapping.stickInputs(pad).filter(({ code }) => code < 4 && gamepadAxes.has(code));
      if (!masked.length) return original.call(this, pad, ...args);
      const axes = Array.from(pad.axes);
      for (const { axis } of masked) axes[axis] = 0;
      return original.call(this, new Proxy(pad, {
        get(target, key) { return key === "axes" ? axes : Reflect.get(target, key, target); }
      }), ...args);
    });
    patch(g.SceneManager, "updateScene", original => function (...args) {
      gameDataSearch.enforce();
      refreshResourceLocks();
      refreshStructuredVariableLocks();
      maybeAutoSave();
      updateRouteGuide();
      const speed = boosting ? options.boostSpeed : options.speed;
      if (speed === 1) return original.apply(this, args);
      updates += speed;
      while (updates >= 1) {
        updates -= 1;
        original.apply(this, args);
        if (this.isSceneChanging?.()) { updates = 0; break; }
      }
    });
    patch(g.Scene_Map?.prototype, "processMapTouch", original => function (...args) {
      if (options.mapClick === "game") return original.apply(this, args);
      const input = g.TouchInput;
      this._touchCount = 0;
      if (!input?.isTriggered?.() || this.isAnyButtonPressed?.()) return;
      g.$gameTemp?.clearDestination?.();
      if (options.mapClick !== "teleport") return;
      const player = g.$gamePlayer;
      const map = g.$gameMap;
      if (!this.isMapTouchOk?.() || g.$gameMessage?.isBusy?.() || player?.isInVehicle?.() ||
          player?.isTransferring?.() || !player?.locate || !map?.isValid) return;
      const x = map.canvasToMapX(input.x);
      const y = map.canvasToMapY(input.y);
      if (!Number.isInteger(x) || !Number.isInteger(y) || !map.isValid(x, y)) return;
      stopRouteWalk();
      player.locate(x, y);
    });
    patch(g.Game_Player?.prototype, "moveByInput", original => function (...args) {
      if (!routeWalk) return original.apply(this, args);
      if (this.getInputDirection?.() || g.$gameTemp?.isDestinationValid?.() || g.Input?.isTriggered?.("cancel") ||
          (routeWalk.transport && g.Input?.isTriggered?.("ok"))) {
        stopRouteWalk(t("已切回手动走路。"));
        return original.apply(this, args);
      }
      if (!canContinueRoute()) {
        interruptRouteWalk();
        return original.apply(this, args);
      }
      if (this.isMoving() || routeWalk.pendingVehicle) return;
      if (this.x !== routeWalk.x || this.y !== routeWalk.y) {
        stopRouteWalk(t("当前位置已变化，请重新查询路线。"));
        return;
      }
      const direction = routeWalk.path[routeWalk.index];
      if (direction === undefined) {
        if (routeWalk.face !== null) this.setDirection([2, 4, 6, 8][routeWalk.face]);
        reachRouteEntrance();
        return;
      }
      if (typeof direction === "object") {
        performVehicleStep(routeWalk, direction);
        return;
      }
      if (!this.canPass(this.x, this.y, direction)) {
        stopRouteWalk(t("路线已被挡住，请重新查询。"));
        return;
      }
      const map = g.$gameMap;
      const x = map.roundXWithDirection(this.x, direction);
      const y = map.roundYWithDirection(this.y, direction);
      const walk = routeWalk;
      this.executeMove(direction);
      if (routeWalk !== walk) return;
      if (!this.isMovementSucceeded() || this.x !== x || this.y !== y) {
        stopRouteWalk(t("路线已被挡住，请重新查询。"));
      } else {
        routeWalk.x = x;
        routeWalk.y = y;
        routeWalk.index++;
      }
    });
    patch(g.Game_Player?.prototype, "performTransfer", original => function (...args) {
      const transfer = routeGuide && this.isTransferring?.() ? routeGuide : null;
      if (transfer && routeWalk && routeWalk.index < routeWalk.path.length) {
        stopRouteWalk(t("提前发生传送，请重新查询路线。"));
      }
      const result = original.apply(this, args);
      if (transfer && routeGuide === transfer && !this.isTransferring?.()) {
        transfer.arrived = { id: g.$gameMap.mapId(), x: this.x, y: this.y };
        routeWalk = null;
      }
      return result;
    });
    for (const animation of [g.Sprite_Animation, g.Sprite_AnimationMV]) {
      patch(animation?.prototype, "update", original => function (...args) {
        if (skippingAnimations()) finishAnimationEffects(this);
        else return original.apply(this, args);
      });
      patch(animation?.prototype, "isPlaying", original => function (...args) {
        if (skippingAnimations()) {
          finishAnimationEffects(this);
          return false;
        }
        return original.apply(this, args);
      });
    }
    patch(g.Game_Player?.prototype, "isDebugThrough", original => function (...args) {
      return options.through || original.apply(this, args);
    });
    patch(g.Game_Player?.prototype, "canEncounter", original => function (...args) {
      return options.encounters && original.apply(this, args);
    });
    patch(g.Game_Player?.prototype, "realMoveSpeed", original => function (...args) {
      return options.moveSpeed || original.apply(this, args);
    });
    patch(g.Game_Player?.prototype, "isDashing", original => function (...args) {
      return options.dash || original.apply(this, args);
    });
    patch(g.Game_Screen?.prototype, "startShake", original => function (...args) {
      if (!options.stopShake) return original.apply(this, args);
    });
    patch(g.Game_Action?.prototype, "executeHpDamage", original => function (target, amount) {
      if (options.oneHit && amount > 0 && this.subject()?.isActor?.() && target.isEnemy?.()) amount = target.hp;
      return original.call(this, target, amount);
    });
    patch(g.Game_Actor?.prototype, "gainHp", original => function (amount) {
      return original.call(this, options.godMode && amount < 0 ? 0 : amount);
    });
    patch(g.Game_Actor?.prototype, "refresh", original => function (...args) {
      enforceActorResources(this);
      return original.apply(this, args);
    });
    patch(g.Game_Actor?.prototype, "paySkillCost", original => function (...args) {
      const result = original.apply(this, args);
      enforceActorResources(this);
      return result;
    });
    patch(g.Game_Actor?.prototype, "isEquipChangeOk", original => function (slot) {
      return options.unlockEquip ? slot >= 0 && slot < this.equipSlots().length : original.call(this, slot);
    });
    const validChoice = (window, index) => options.unlockChoices &&
      Number.isInteger(index) && index >= 0 && index < window.maxItems();
    patch(g.Window_ChoiceList?.prototype, "isCurrentItemEnabled", original => function (...args) {
      return validChoice(this, this.index()) || original.apply(this, args);
    });
    patch(g.Window_ChoiceList?.prototype, "isCommandEnabled", original => function (index, ...args) {
      return validChoice(this, index) || original.call(this, index, ...args);
    });
    patch(g.Game_Troop?.prototype, "expTotal", original => function (...args) {
      const experience = original.apply(this, args);
      return options.experienceRate === 1 || !Number.isFinite(experience) ? experience :
        Math.floor(experience * options.experienceRate);
    });
    patch(g.Game_Party?.prototype, "gainGold", original => function (amount) {
      const entry = locked.get(lockedKey("gold"));
      return original.call(this, entry ? entry.value - this.gold() : amount);
    });
    patch(g.Game_Party?.prototype, "gainItem", original => function (item, amount, includeEquip) {
      const manager = g.DataManager;
      const section = manager?.isItem?.(item) ? "items" : manager?.isWeapon?.(item) ? "weapons"
        : manager?.isArmor?.(item) ? "armors" : null;
      const entry = section && locked.get(lockedKey(section, item.id));
      return original.call(this, item, entry ? entry.value - this.numItems(item) : amount, includeEquip);
    });
    for (const [section, klass] of [["variables", g.Game_Variables], ["switches", g.Game_Switches]]) {
      patch(klass?.prototype, "setValue", original => function (id, value) {
        const entry = locked.get(lockedKey(section, id));
        return original.call(this, id, entry ? copyLockVariable(entry.value) : value);
      });
    }
    patch(g.Game_Message?.prototype, "clear", original => function (...args) {
      originalMessages.delete(this);
      return original.apply(this, args);
    });
    patch(g.Game_Message?.prototype, "add", original => function (text) {
      if (addingMessage.has(this)) return original.call(this, text);
      addingMessage.add(this);
      try {
        if (Array.isArray(this._texts)) {
          const source = originalMessage(this);
          if (!source.texts || this._texts.length === 0) source.texts = [];
          source.texts.push(text);
        }
        return original.call(this, translateDialogue(text));
      } finally {
        addingMessage.delete(this);
      }
    });
    patch(g.Game_Message?.prototype, "allText", original => function (...args) {
      const source = originalMessages.get(this)?.texts;
      if (source && source.length === this._texts?.length) {
        if (showOriginal) {
          for (const line of source) recordTranslation(line, line, "disabled");
          return source.join("\n");
        }
        if (source.length > 1) {
          const originalText = source.join("\n");
          const translated = translate(originalText, "translated", !hasManualLine(source));
          if (translated !== originalText) return translated;
        }
        for (const line of source) translate(line, true);
      }
      return original.apply(this, args);
    });
    patch(g.Game_Message?.prototype, "setChoices", original => function (choices, ...args) {
      originalMessage(this).choices = choices.slice();
      return original.call(this, choices.map(choice => translateDialogue(choice, true)), ...args);
    });
    patch(g.Game_Message?.prototype, "setSpeakerName", original => function (text) {
      originalMessage(this).speaker = text;
      return original.call(this, translateDialogue(text, true));
    });
    patch(g.Window_Message?.prototype, "canStart", original => function (...args) {
      return original.apply(this, args) && prepareMessage();
    });
    patch(g.Window_Message?.prototype, "startInput", original => function (...args) {
      return !prepareMessage() || original.apply(this, args);
    });
    patch(g.Window_ScrollText?.prototype, "startMessage", original => function (...args) {
      if (prepareMessage()) return original.apply(this, args);
    });
    patch(g.Window_Base?.prototype, "drawText", original => function (text, ...args) {
      return original.call(this, translate(text), ...args);
    });
    patch(g.Window_Base?.prototype, "drawTextEx", original => function (text, ...args) {
      return original.call(this, translate(text), ...args);
    });
    patch(g.Bitmap?.prototype, "drawText", original => function (text, ...args) {
      const value = typeof text === "string" && pluginDialogue.has(text.trim()) ? translateDialogue(text, true) : text;
      return original.call(this, value, ...args);
    });
    patch(g.Bitmap?.prototype, "measureTextWidth", original => function (text, ...args) {
      const value = typeof text === "string" && pluginDialogue.has(text.trim()) ? translate(text) : text;
      return original.call(this, value, ...args);
    });
    patch(g.Window_Base?.prototype, "standardFontFace", original => function (...args) {
      return withCustomFont(original.apply(this, args));
    });
    for (const method of ["mainFontFace", "numberFontFace"]) {
      patch(g.Game_System?.prototype, method, original => function (...args) {
        return withCustomFont(original.apply(this, args));
      });
    }
    patch(g.Window_Base?.prototype, "resetFontSettings", original => function (...args) {
      // A game plugin may wrap an already patched method during boot.
      if (fontResets.has(this)) return original.apply(this, args);
      fontResets.add(this);
      try {
        const result = original.apply(this, args);
        if ((customFont || localFont) && this.contents?.fontFace) this.contents.fontFace = withCustomFont(this.contents.fontFace);
        if (this.contents?.fontSize && (options.fontScale !== 100 || options.fontOffset)) {
          this.contents.fontSize = Math.max(8, Math.round(this.contents.fontSize * options.fontScale / 100) + options.fontOffset);
        }
        return result;
      } finally {
        fontResets.delete(this);
      }
    });
  }

  function integer(value, min, max) {
    if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(t("数值超出范围"));
    return value;
  }

  function existing(data, id) {
    const entry = data?.[integer(id, 1, 999999)];
    if (!entry) throw new Error(t("此条目不存在"));
    return entry;
  }

  function validateLockTarget(section, id, value) {
    if (section === "gold") {
      integer(value, 0, g.$gameParty.maxGold());
    } else if (Object.hasOwn(inventory, section)) {
      integer(value, 0, g.$gameParty.maxItems(existing(g[inventory[section]], id)));
    } else if (section === "variables" || section === "switches") {
      integer(id, 1, (g.$dataSystem?.[section]?.length || 0) - 1);
      const allowed = section === "switches" ? typeof value === "boolean" : copyLockVariable(value) !== undefined;
      if (!allowed) throw new Error(t("无效的变量或开关值"));
    } else {
      throw new Error(t("此项无法锁定"));
    }
  }

  const ready = () => Boolean(g.$gameParty && g.$gameSystem && g.$gameMap?.mapId?.() > 0 &&
    !(g.Scene_Title && g.SceneManager?._scene instanceof g.Scene_Title));
  function needGame() {
    if (!ready()) throw new Error(t("请先开始游戏或读档"));
  }
  function canRetryResource() {
    const manager = g.SceneManager;
    return Boolean((resourceFailure && resourceFailure.scene === manager?._scene &&
      typeof manager?.resume === "function" && typeof g.Graphics?.eraseError === "function") ||
      (typeof g.ResourceHandler?.retry === "function" && g.ResourceHandler.exists?.()));
  }
  const mapImages = createMapImageTools(g, t);

  function actor(id) {
    const member = g.$gameParty?.members?.().find(item => item.actorId() === id) ??
      (Number.isSafeInteger(id) && id > 0 && g.$dataActors?.[id] ? g.$gameActors?.actor?.(id) : null);
    if (!member) throw new Error(t("找不到此角色"));
    return member;
  }

  function setActorParameter(member, id, value, field) {
    const currentBonus = member._paramPlus?.[id];
    if (field === "bonus") {
      if (!Number.isSafeInteger(currentBonus)) throw new Error(t("此游戏没有可编辑的参数加算值"));
      const delta = integer(value, -1000000, 1000000) - currentBonus;
      if (!Number.isSafeInteger(delta)) throw new Error(t("加算值变动超出范围"));
      member.addParam(id, delta);
      return;
    }
    if (field !== undefined) throw new Error(t("无效的角色参数"));
    const min = member.paramMin(id);
    const max = member.paramMax(id);
    const target = integer(value, min, max);
    const current = member.param(id);
    if (current === target) return;
    const base = member.paramBase?.(id) + member.paramPlus?.(id);
    const rate = member.paramRate?.(id) * member.paramBuffRate?.(id);
    if (!Number.isFinite(base) || !Number.isFinite(rate) || rate <= 0) {
      throw new Error(t("无法根据此游戏的倍率设置结果，可尝试编辑加算值"));
    }
    const result = bonus => Math.round(Math.max(min, Math.min(max, (base + bonus) * rate)));
    if (result(0) !== current) throw new Error(t("此游戏修改了参数计算，可尝试编辑加算值"));
    const required = target / rate - base;
    const delta = [Math.floor(required), Math.ceil(required)].find(amount =>
      Number.isSafeInteger(amount) && Math.abs(amount) <= 1000000 && result(amount) === target);
    if (delta === undefined) {
      throw new Error(t("当前倍率下无法设为该数值，可尝试编辑加算值"));
    }
    member.addParam(id, delta);
  }

  async function selectedMap(id) {
    existing(g.$dataMapInfos, id);
    const data = id === g.$gameMap.mapId() ? g.$dataMap : await readMap(id);
    if (!Number.isSafeInteger(data?.width) || !Number.isSafeInteger(data?.height) || data.width <= 0 || data.height <= 0) {
      throw new Error(t("无法读取目标地图"));
    }
    return data;
  }

  function currentMapMarkers(id) {
    if (id !== g.$gameMap.mapId()) return null;
    return {
      events: g.$gameMap.events().filter(event => !event._erased).slice(0, 1000)
        .map(event => ({ id: event.eventId?.() ?? event.event()?.id, x: event.x, y: event.y, name: event.event()?.name })),
      position: [g.$gamePlayer.x, g.$gamePlayer.y]
    };
  }

  let nextInterpreterToken = 0;
  const interpreterTokens = new WeakMap();
  function runningInterpreters() {
    const map = g.$gameMap;
    const roots = [{ interpreter: map._interpreter, source: "map", name: t("地图事件") }];
    for (const event of (map.events?.() || []).slice(0, 256)) {
      if (event?._interpreter) roots.push({
        interpreter: event._interpreter, source: "parallel", name: event.event?.()?.name || t("并行地图事件")
      });
    }
    for (const event of (map._commonEvents || []).slice(0, 256)) {
      if (event?._interpreter) roots.push({
        interpreter: event._interpreter, source: "common", name: event.event?.()?.name || t("并行公共事件")
      });
    }
    if (g.$gameParty?.inBattle?.() && g.$gameTroop?._interpreter) {
      roots.push({ interpreter: g.$gameTroop._interpreter, source: "battle", name: t("战斗事件") });
    }
    const running = [];
    for (const root of roots) {
      let interpreter = root.interpreter;
      for (let depth = 0; depth < 8 && interpreter?.isRunning?.() && running.length < 64;
        depth++, interpreter = interpreter._childInterpreter) {
        if (!Array.isArray(interpreter._list)) continue;
        const id = interpreter.eventId?.() ?? 0;
        const actualList = interpreter._list;
        const previous = interpreterTokens.get(interpreter);
        const token = previous?.list === actualList ? previous.token : ++nextInterpreterToken;
        interpreterTokens.set(interpreter, { list: actualList, token });
        const name = depth ? t("公共事件") : root.source === "map" ? map.event?.(id)?.event()?.name || t("公共事件") : root.name;
        running.push({ token, id, depth, source: root.source,
          ...catalogLabel(root.source === "common" ? "commonevents" : `map:${map.mapId()}`, id, String(name).slice(0, 120)),
          index: interpreter._index,
          length: actualList.length, command: interpreter.currentCommand?.()?.code, interpreter });
      }
    }
    return running;
  }

  function describeParameter(value, depth = 0, translated = false) {
    if (typeof value === "string") {
      const text = translated && value.length <= 4096 ? translate(value) : value;
      return text.length > 180 ? `${text.slice(0, 180)}…` : text;
    }
    if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
    if (!value || typeof value !== "object" || depth >= 2) return "…";
    if (Array.isArray(value)) {
      const result = value.slice(0, 8).map(part => describeParameter(part, depth + 1, translated));
      if (value.length > 8) result.push("…");
      return result;
    }
    return Object.fromEntries(Object.keys(value).slice(0, 8).map(key =>
      [key.slice(0, 80), describeParameter(value[key], depth + 1, translated)]));
  }

  const movementCommands = [
    "结束", "向下移动", "向左移动", "向右移动", "向上移动", "向左下移动", "向右下移动", "向左上移动", "向右上移动",
    "随机移动", "靠近玩家", "远离玩家", "前进一步", "后退一步", "跳跃", "等待", "面向下", "面向左", "面向右", "面向上",
    "右转 90°", "左转 90°", "转身 180°", "随机左转或右转", "随机转向", "面向玩家", "背向玩家", "开启开关", "关闭开关",
    "设置移动速度", "设置移动频率", "开启步行动画", "关闭步行动画", "开启原地踏步", "关闭原地踏步", "固定朝向",
    "解除固定朝向", "开启穿透", "关闭穿透", "开启透明", "关闭透明", "更换行走图", "更改不透明度", "更改混合方式",
    "播放音效", "脚本"
  ];

  const entityLabels = {
    switches: "开关", variables: "变量", commonevents: "公共事件", items: "道具",
    weapons: "武器", armors: "防具", actors: "角色", classes: "职业", skills: "技能", states: "状态"
  };
  const entityDatabases = {
    commonevents: "$dataCommonEvents", items: "$dataItems", weapons: "$dataWeapons", armors: "$dataArmors",
    actors: "$dataActors", classes: "$dataClasses", skills: "$dataSkills", states: "$dataStates"
  };
  const directionLabels = { 2: "下", 4: "左", 6: "右", 8: "上" };
  const vehicleLabels = ["小船", "大船", "飞空艇"];
  const comparisonSigns = ["=", "≥", "≤", ">", "<", "≠"];
  const parameterNames = ["最大 HP", "最大 MP", "攻击力", "防御力", "魔法攻击", "魔法防御", "敏捷", "幸运"];
  const isId = id => Number.isSafeInteger(id) && id > 0;

  function entityName(section, id) {
    const raw = section === "switches" || section === "variables"
      ? g.$dataSystem?.[section]?.[id] : g[entityDatabases[section]]?.[id]?.name;
    const { name, translatedName } = catalogLabel(section, id, raw);
    return `${t(entityLabels[section])} #${id}${raw ? `「${name}${translatedName ? ` → ${translatedName}` : ""}」` : ""}`;
  }

  function eventTargetName(id, context) {
    if (id === -1) return t("玩家");
    if (id === 0) return context?.eventId ? t("本事件 #{arg1}", { arg1: context.eventId }) : t("本事件");
    if (!isId(id)) return null;
    const events = context?.map?.events;
    const event = Array.isArray(events) ? events.find(entry => entry?.id === id) : null;
    if (!event?.name) return t("事件 #{arg1}", { arg1: id });
    const { name, translatedName } = eventLabel(context.mapId, id, event.name);
    return t("事件 #{arg1}「{arg2}{arg3}」", { arg1: id, arg2: name, arg3: translatedName ? ` → ${translatedName}` : "" });
  }

  function scriptSummary(text) {
    return typeof text === "string" && text.trim() ? t("脚本表达式 {arg1}", { arg1: text.trim().slice(0, 140) }) : t("脚本表达式");
  }

  function describeConditional(parameters, context) {
    const [type, subject, test, operand, comparison] = parameters;
    switch (type) {
      case 0: return isId(subject) && [0, 1].includes(test) ? t("{arg1} 为{arg2}", { arg1: entityName("switches", subject), arg2: test === 0 ? t("开") : t("关") }) : null;
      case 1: {
        if (!isId(subject) || !comparisonSigns[comparison]) return null;
        const target = test === 0 && Number.isFinite(operand) ? String(operand) :
          test === 1 && isId(operand) ? entityName("variables", operand) : null;
        return target === null ? null : `${entityName("variables", subject)} ${comparisonSigns[comparison]} ${target}`;
      }
      case 2: return /^[A-D]$/.test(subject) && [0, 1].includes(test)
        ? t("本事件的独立开关 {arg1} 为{arg2}", { arg1: subject, arg2: test === 0 ? t("开") : t("关") }) : null;
      case 3: return Number.isFinite(subject) && [0, 1].includes(test)
        ? t("计时器正在运行，剩余时间 {arg1} {arg2} 秒", { arg1: test === 0 ? "≥" : "≤", arg2: subject }) : null;
      case 4: {
        if (!isId(subject)) return null;
        const actor = entityName("actors", subject);
        if (test === 0) return t("队伍包含{arg1}", { arg1: actor });
        if (test === 1) return typeof operand === "string" ? t("{arg1}的名称为「{arg2}」", { arg1: actor, arg2: operand.slice(0, 100) }) : null;
        const condition = { 2: [t("职业为"), "classes"], 3: [t("拥有"), "skills"], 4: [t("装备"), "weapons"],
          5: [t("装备"), "armors"], 6: [t("处于"), "states"] }[test];
        return condition && isId(operand) ? `${actor}${condition[0]}${entityName(condition[1], operand)}` : null;
      }
      case 5:
        if (!Number.isSafeInteger(subject) || subject < 0) return null;
        if (test === 0) return t("敌群第 {arg1} 个敌人存活", { arg1: subject + 1 });
        return test === 1 && isId(operand) ? t("敌群第 {arg1} 个敌人处于{arg2}", { arg1: subject + 1, arg2: entityName("states", operand) }) : null;
      case 6: {
        const target = eventTargetName(subject, context);
        return target && directionLabels[test] ? t("{arg1}面朝{arg2}", { arg1: target, arg2: t(directionLabels[test]) }) : null;
      }
      case 7: {
        const sign = ["≥", "≤", "<"][test];
        return Number.isFinite(subject) && sign ? t("金钱 {arg1} {arg2}", { arg1: sign, arg2: subject }) : null;
      }
      case 8:
      case 9:
      case 10: return isId(subject) ? t("队伍持有{arg1}", { arg1: entityName(["items", "weapons", "armors"][type - 8], subject) })
        + (type !== 8 && test ? t("（计入已装备）") : "") : null;
      case 11: {
        const input = { ok: t("确认"), cancel: t("取消"), shift: t("冲刺"), down: t("下"), left: t("左"), right: t("右"), up: t("上"),
          pageup: t("上一页"), pagedown: t("下一页"), menu: t("菜单"), escape: t("取消 / 菜单") }[subject];
        const state = [t("已按下"), t("刚按下"), t("重复触发")][test ?? 0];
        return typeof subject === "string" && state ? t("按键「{arg1}」{arg2}", { arg1: input || subject.slice(0, 50), arg2: state }) : null;
      }
      case 12: return scriptSummary(subject);
      case 13: {
        const vehicle = { boat: "小船", ship: "大船", airship: "飞空艇" }[subject] ?? vehicleLabels[subject];
        return vehicle ? t("玩家正在乘坐{arg1}", { arg1: t(vehicle) }) : null;
      }
      default: return null;
    }
  }

  function describeGameDataOperand(type, subject, field, context) {
    switch (type) {
      case 0:
      case 1:
      case 2: return isId(subject) ? t("{arg1}的持有数量", { arg1: entityName(["items", "weapons", "armors"][type], subject) }) : null;
      case 3: {
        const attribute = [t("等级"), t("经验"), "HP", "MP", ...parameterNames.map(key => t(key)), "TP"][field];
        return attribute && isId(subject) ? t("{arg1}的{arg2}", { arg1: entityName("actors", subject), arg2: attribute }) : null;
      }
      case 4: {
        const attribute = ["HP", "MP", ...parameterNames.map(key => t(key)), "TP"][field];
        return attribute && Number.isSafeInteger(subject) && subject >= 0 ? t("敌群第 {arg1} 个敌人的{arg2}", { arg1: subject + 1, arg2: attribute }) : null;
      }
      case 5: {
        const attribute = [t("地图 X"), t("地图 Y"), t("朝向"), t("画面 X"), t("画面 Y")][field];
        const target = eventTargetName(subject, context);
        return attribute && target ? t("{arg1}的{arg2}", { arg1: target, arg2: attribute }) : null;
      }
      case 6: return Number.isSafeInteger(subject) && subject >= 0 ? t("队伍中第 {arg1} 位成员的角色编号", { arg1: subject + 1 }) : null;
      case 7: return [t("地图编号"), t("队伍人数"), t("金钱"), t("步数"), t("游玩时间"), t("计时器剩余秒数"), t("存档次数"),
        t("战斗次数"), t("胜利次数"), t("逃跑次数")][subject] ?? null;
      case 8: return [t("上次使用的技能编号"), t("上次使用的物品编号"), t("上次行动的角色编号"), t("上次行动的敌人序号"),
        t("上次目标角色的编号"), t("上次目标敌人的序号")][subject] ?? null;
      default: return null;
    }
  }

  function inspectEventCommand(command, context) {
    const parameters = Array.isArray(command?.parameters) ? command.parameters : [];
    const [first, last, operation, operand, arg1, arg2, arg3] = parameters;
    const showRange = section => {
      if (!isId(first) || !isId(last) || last < first) return null;
      return first === last ? entityName(section, first)
        : t("{arg1} ～ {arg2}（共 {arg3} 项）", { arg1: entityName(section, first), arg2: entityName(section, last), arg3: last - first + 1 });
    };
    if (command?.code === 111) return { summary: describeConditional(parameters, context) };
    if (command?.code === 117 && isId(first)) {
      const exists = g.$dataCommonEvents?.[first];
      return { summary: exists ? t("调用{arg1}", { arg1: entityName("commonevents", first) }) : t("公共事件 #{arg1} 未找到", { arg1: first }) };
    }
    if (command?.code === 121) {
      const target = showRange("switches");
      return target && [0, 1].includes(operation) ? { summary: `${operation === 0 ? t("开启") : t("关闭")}${target}` } : {};
    }
    if (command?.code === 122) {
      const target = showRange("variables");
      const verb = [t("设为"), t("加上"), t("减去"), t("乘以"), t("除以"), t("对其取余")][operation];
      let source;
      if (operand === 0 && Number.isFinite(arg1)) source = String(arg1);
      else if (operand === 1 && isId(arg1)) source = entityName("variables", arg1);
      else if (operand === 2 && [arg1, arg2].every(Number.isSafeInteger)) {
        source = t("随机整数 {arg1}～{arg2}", { arg1: arg1, arg2: Math.max(arg1, arg2) });
      } else if (operand === 3) source = describeGameDataOperand(arg1, arg2, arg3, context) ?? t("游戏数据");
      else if (operand === 4) source = scriptSummary(arg1);
      return target && verb && source ? { summary: `${target} ${verb} ${source}` } : {};
    }
    if (command?.code === 123 && /^[A-D]$/.test(first) && [0, 1].includes(last)) {
      return { summary: t("{arg1}本事件的独立开关 {arg2}", { arg1: last === 0 ? t("开启") : t("关闭"), arg2: first }) };
    }
    const location = (mode, args) => {
      if (args.length !== 3 || !args.every(Number.isSafeInteger)) return null;
      if (mode === 1) return t("地图、X、Y 分别由{arg1}指定", { arg1: args.map(id => entityName("variables", id)).join(" / ") });
      if (mode !== 0) return null;
      const [id, x, y] = args;
      const name = String(g.$dataMapInfos?.[id]?.name || t("地图 #{arg1}", { arg1: id })).slice(0, 100);
      return `${name} (${x}, ${y})`;
    };
    if (command?.code === 201) return { summary: location(parameters[0], parameters.slice(1, 4)) };
    if (command?.code === 202) {
      const kind = vehicleLabels[parameters[0]];
      const target = location(parameters[1], parameters.slice(2, 5));
      return kind && target ? { summary: `${t(kind)} → ${target}` } : {};
    }
    if (command?.code !== 205) return {};
    const [id, route] = parameters;
    if (!Number.isSafeInteger(id) || !Array.isArray(route?.list)) return {};
    const target = eventTargetName(id, context) ?? t("事件 #{arg1}", { arg1: id });
    const options = [route.wait && t("等待完成"), route.repeat && t("重复"), route.skippable && t("跳过无法执行的动作")].filter(Boolean);
    const limit = 24;
    const detailed = route.list.slice(0, limit).map(step => {
      const code = Number.isSafeInteger(step?.code) ? step.code : 0;
      const p = Array.isArray(step?.parameters) ? step.parameters : [];
      const name = movementCommands[code] ? t(movementCommands[code]) : t("移动指令 {arg1}", { arg1: code });
      if (code === 14 && p.slice(0, 2).length === 2 && p.slice(0, 2).every(Number.isSafeInteger)) return `${name} (${p[0]}, ${p[1]})`;
      if (code === 15 && Number.isSafeInteger(p[0])) return t("{arg1} {arg2} 帧", { arg1: name, arg2: p[0] });
      if ([27, 28].includes(code) && isId(p[0])) return `${code === 27 ? t("开启") : t("关闭")}${entityName("switches", p[0])}`;
      return p.length ? `${name} ${JSON.stringify(describeParameter(p)).slice(0, 170)}` : name;
    });
    return { summary: [target, ...options].join(" · "), movement: detailed, more: Math.max(0, route.list.length - limit) };
  }

  function eventConditions(definition, mapId, eventId, live) {
    const pages = Array.isArray(definition?.pages) ? definition.pages : [];
    const describeValue = value => value === undefined ? undefined :
      typeof value === "boolean" ? (value ? t("开") : t("关")) : JSON.stringify(describeParameter(value)).slice(0, 120);
    const result = pages.map((page, index) => {
      const condition = page?.conditions || {};
      const conditions = [];
      function add(label, value, satisfied, toggle) {
        conditions.push({ label, satisfied: value === undefined ? null : Boolean(satisfied),
          currentValue: describeValue(value), ...(live && toggle ? { toggle } : {}) });
      }
      for (const key of ["switch1", "switch2"]) {
        if (!condition[`${key}Valid`]) continue;
        const id = condition[`${key}Id`];
        const value = g.$gameSwitches?.value?.(id);
        add(t("{arg1} 为开", { arg1: entityName("switches", id) }), value, value === true, { kind: "switch", key: id });
      }
      if (condition.variableValid) {
        const id = condition.variableId;
        const value = g.$gameVariables?.value?.(id);
        add(`${entityName("variables", id)} ≥ ${condition.variableValue}`, value, value >= condition.variableValue);
      }
      if (condition.selfSwitchValid) {
        const letter = condition.selfSwitchCh;
        const value = g.$gameSelfSwitches?.value?.([mapId, eventId, letter]);
        add(t("独立开关 {arg1} 为开", { arg1: letter }), value, value === true, { kind: "self", key: letter });
      }
      if (condition.itemValid) {
        const id = condition.itemId;
        const value = g.$gameParty?.hasItem?.(g.$dataItems?.[id]);
        add(t("持有{arg1}", { arg1: entityName("items", id) }), value === undefined ? undefined : (value ? t("有") : t("无")), value);
      }
      if (condition.actorValid) {
        const id = condition.actorId;
        const value = g.$gameParty?.members?.().some(member => member.actorId() === id);
        add(t("队伍包含{arg1}", { arg1: entityName("actors", id) }), value === undefined ? undefined : (value ? t("在队伍中") : t("不在队伍中")), value);
      }
      const engineResult = page && live?.meetsConditions?.(page);
      const satisfied = !page ? null : typeof engineResult === "boolean" ? engineResult :
        conditions.some(item => item.satisfied === false) ? false :
        conditions.some(item => item.satisfied === null) ? null : true;
      return { page: index + 1, current: live?._pageIndex === index, satisfied, conditions,
        trigger: [t("确定键"), t("玩家接触"), t("事件接触"), t("自动执行"), t("并行处理")][page?.trigger] };
    });
    if (!live) {
      const highest = result.findLast(page => page.satisfied !== false);
      if (highest?.satisfied === true) highest.predicted = true;
    }
    return result;
  }

  function toggleEventSwitches(events, mapId, kind, key, selectedId) {
    if (!["switch", "self"].includes(kind) || g.$gameParty.inBattle?.()) {
      throw new Error(t("请在地图上切换事件条件开关。"));
    }
    const switches = new Set();
    const selfSwitches = new Map();
    for (const event of events) {
      for (const page of event.event()?.pages || []) {
        const conditions = page?.conditions;
        if (!conditions) continue;
        if (kind === "self") {
          const letter = conditions.selfSwitchCh;
          if (conditions.selfSwitchValid && ["A", "B", "C", "D"].includes(letter) && (key === undefined || key === letter)) {
            const id = selectedId ?? event.eventId();
            selfSwitches.set(`${id}:${letter}`, [mapId, id, letter]);
          }
          continue;
        }
        for (const slot of ["switch1", "switch2"]) {
          if (!conditions[`${slot}Valid`]) continue;
          const id = integer(conditions[`${slot}Id`], 1, (g.$dataSystem?.switches?.length || 0) - 1);
          if (key === undefined || key === id) switches.add(id);
        }
      }
    }
    const keys = kind === "switch" ? [...switches] : [...selfSwitches.values()];
    if (!keys.length) throw new Error(t("没有引用所选条件开关的事件。"));
    const target = kind === "switch" ? g.$gameSwitches : g.$gameSelfSwitches;
    const enabled = !keys.every(key => target.value(key));
    if (kind === "switch" && keys.some(id => locked.has(lockedKey("switches", id)) &&
        locked.get(lockedKey("switches", id)).value !== enabled)) {
      throw new Error(t("事件条件与当前数值锁定冲突"));
    }
    for (const key of keys) target.setValue(key, enabled);
    return { enabled, count: keys.length };
  }

  const branchCommands = new Map([[111, [412, [411]]], [112, [413, []]], [102, [404, [402, 403]]],
    [301, [604, [601, 602, 603]]]]);

  function eventFlow(list, offset, size, context) {
    const scopes = [];
    const blocks = new Map();
    const stack = [];
    const labels = new Map();
    const isDestination = code => [115, 117, 119, 201].includes(code);
    const armMarkers = new Set([402, 403, 411, 601, 602, 603]);
    function openArm(block, index, code) {
      const arm = { id: `arm:${index}`, index, code, first: null, destinations: [] };
      block.arms.push(arm);
      block.arm = arm;
    }
    for (const [index, entry] of list.entries()) {
      const code = entry?.code;
      const indent = entry?.indent ?? 0;
      const label = entry?.parameters?.[0];
      if (code === 118 && typeof label === "string" && !labels.has(label)) labels.set(label, index);
      let caseMarker = false;
      while (stack.length && indent <= stack.at(-1).indent) {
        const block = stack.at(-1);
        if (indent === block.indent && block.cases.includes(code)) {
          openArm(block, index, code);
          caseMarker = true;
          break;
        }
        stack.pop();
        block.after = indent === block.indent && code === block.end ? index + 1 : index;
        if (code === block.end && indent === block.indent) break;
      }
      if (index >= offset && index < offset + size) scopes.push(stack.flatMap(block =>
        block.arm ? [block, block.arm] : [block]));
      const parent = stack.at(-1);
      if (!caseMarker && code && parent?.arm && indent > parent.indent) {
        parent.arm.first ??= index;
        if (indent === parent.indent + 1 && isDestination(code) && parent.arm.destinations.length < 2) {
          parent.arm.destinations.push(index);
        }
      }
      const shape = branchCommands.get(code);
      if (!shape) continue;
      const block = { id: `block:${index}`, index, code, indent, end: shape[0], cases: shape[1],
        after: list.length, arms: [], arm: null };
      blocks.set(index, block);
      stack.push(block);
      if (code === 111 || code === 112) openArm(block, index, code);
    }

    function target(index) {
      const entry = list[index];
      if (!entry?.code) return null;
      let summary = inspectEventCommand(entry, context).summary;
      const label = entry.parameters?.[0];
      if (entry.code === 201 && summary) summary = t("传送到 {arg1}", { arg1: summary });
      if (entry.code === 118 && typeof label === "string") summary = t("标签「{arg1}」", { arg1: label.slice(0, 100) });
      if (entry.code === 119 && typeof label === "string") {
        const found = labels.get(label);
        summary = found === undefined ? t("跳转标签「{arg1}」（未找到）", { arg1: label.slice(0, 100) }) :
          t("跳到第 {arg1} 条标签「{arg2}」", { arg1: found + 1, arg2: label.slice(0, 100) });
      }
      return { index, code: entry.code, summary };
    }

    function choiceText(value) {
      if (typeof value !== "string" || !value) return t("空白选项");
      const translated = translate(value, false, true, false);
      const original = value.slice(0, 120);
      return translated !== value ? `${original} → ${translated.slice(0, 120)}` : original;
    }

    function continuation(index) {
      while (index < list.length && list[index]?.code === 0) index++;
      if (index >= list.length) return { after: null };
      return armMarkers.has(list[index]?.code) ? { resumesParent: true } : { after: target(index) };
    }

    const descriptions = new Map();
    const armDescriptions = new Map();
    function describe(block) {
      if (descriptions.has(block.index)) return descriptions.get(block.index);
      const parameters = list[block.index]?.parameters ?? [];
      const condition = block.code === 111 ? describeConditional(parameters, context) : null;
      const choices = block.code === 102 && Array.isArray(parameters[0]) ? parameters[0] : [];
      const rawCancel = parameters[1];
      const cancel = Number.isInteger(rawCancel) && rawCancel >= choices.length ? -2 : rawCancel;
      const next = continuation(block.after);
      const byChoice = new Map();
      const arms = block.arms.map(arm => {
        const values = list[arm.index]?.parameters ?? [];
        let caption;
        if (arm.code === 111) caption = condition ? t("成立 · {arg1}", { arg1: condition }) : t("条件成立");
        else if (arm.code === 411) caption = condition ? t("否则 · {arg1} 不成立", { arg1: condition }) : t("条件不成立");
        else if (arm.code === 402) caption = t("选择「{arg1}」", { arg1: choiceText(choices[values[0]] ?? values[1]) });
        else if (arm.code === 403) caption = cancel === -1 ? t("取消分支 · 取消键禁用") :
          cancel >= 0 ? t("取消分支 · 取消键转到指定选项") : t("取消时");
        else caption = { 112: t("循环体"), 601: t("战斗胜利"), 602: t("逃跑成功"), 603: t("战斗失败") }[arm.code];
        const data = { id: arm.id, index: arm.index, code: arm.code, caption, start: target(arm.first),
          destinations: arm.destinations.filter(index => index !== arm.first).map(target), ...next };
        armDescriptions.set(arm.id, data);
        if (arm.code === 402) byChoice.set(values[0], data);
        return data;
      });
      const missing = caption => ({ caption, start: null, destinations: [], ...next });
      if (block.code === 111 && !arms.some(arm => arm.code === 411)) arms.push(missing(t("条件不成立 · 跳过分支")));
      if (block.code === 102) {
        const cancelArm = arms.find(arm => arm.code === 403);
        arms.length = 0;
        for (const [index, choice] of choices.entries()) {
          arms.push(byChoice.get(index) ?? missing(t("选择「{arg1}」", { arg1: choiceText(choice) })));
          byChoice.delete(index);
        }
        arms.push(...byChoice.values());
        if (cancel === -1) arms.push({ caption: t("取消键禁用") });
        else if (Number.isInteger(cancel) && cancel >= 0) {
          const selected = arms[cancel];
          if (selected) arms.push({ ...selected, id: undefined, caption: t("取消键 · 转到{arg1}", { arg1: selected.caption }) });
        } else if (cancel === -2) arms.push(cancelArm ?? missing(t("取消时")));
        else if (cancelArm) arms.push(cancelArm);
      }
      const data = { id: block.id, index: block.index, code: block.code, arms };
      descriptions.set(block.index, data);
      return data;
    }
    return {
      scopes: scopes.map(path => path.map(scope => {
        if (blocks.get(scope.index) === scope) {
          const { id, index, code } = describe(scope);
          return { id, index, code, block: true };
        }
        return armDescriptions.get(scope.id);
      })),
      at: index => blocks.has(index) ? describe(blocks.get(index)) : undefined
    };
  }

  function authoredCommands(list, requestedOffset = 0, context) {
    const offset = integer(requestedOffset, 0, Math.max(0, list.length - 1));
    const size = 24;
    const flow = eventFlow(list, offset, size, context);
    return { length: list.length, previous: offset > 0 ? Math.max(0, offset - size) : null,
      next: offset + size < list.length ? offset + size : null,
      commands: list.slice(offset, offset + size).map((entry, position) => {
        const values = entry?.parameters ?? [];
        const parameters = JSON.stringify(describeParameter(values)).slice(0, 440);
        const translated = JSON.stringify(describeParameter(values, 0, true)).slice(0, 440);
        const branch = flow.at(offset + position);
        return {
          index: offset + position,
          code: Number.isInteger(entry?.code) ? entry.code : 0,
          indent: Number.isInteger(entry?.indent) ? Math.min(8, Math.max(0, entry.indent)) : 0,
          parameters,
          ...(flow.scopes[position]?.length ? { scopes: flow.scopes[position] } : {}),
          ...(branch ? { branch } : {}),
          ...(translated !== parameters ? { translated } : {}),
          ...inspectEventCommand(entry, context)
        };
      }) };
  }

  function satisfyEventPage(event, pageNumber, mapId) {
    if (g.$gameParty.inBattle?.()) throw new Error(t("请在地图上调整事件条件"));
    const pages = event.event()?.pages || [];
    const page = pages[integer(pageNumber, 1, pages.length) - 1];
    if (!page) throw new Error(t("该事件页不存在"));
    const condition = page.conditions || {};
    const changes = [];
    function checkLock(section, id, expected) {
      if (locked.has(lockedKey(section, id)) && !expected(locked.get(lockedKey(section, id)).value)) {
        throw new Error(t("事件条件与当前数值锁定冲突"));
      }
    }
    for (const kind of ["switch1", "switch2"]) {
      if (!condition[`${kind}Valid`]) continue;
      const switchId = integer(condition[`${kind}Id`], 1, (g.$dataSystem?.switches?.length || 0) - 1);
      if (!g.$gameSwitches.value(switchId)) {
        checkLock("switches", switchId, value => value === true);
        changes.push(() => g.$gameSwitches.setValue(switchId, true));
      }
    }
    if (condition.variableValid) {
      const variableId = integer(condition.variableId, 1, (g.$dataSystem?.variables?.length || 0) - 1);
      const value = integer(condition.variableValue, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
      if (!(g.$gameVariables.value(variableId) >= value)) {
        checkLock("variables", variableId, current => current >= value);
        changes.push(() => g.$gameVariables.setValue(variableId, value));
      }
    }
    if (condition.selfSwitchValid) {
      const letter = condition.selfSwitchCh;
      if (!["A", "B", "C", "D"].includes(letter)) throw new Error(t("事件页的独立开关无效"));
      const key = [mapId, event.eventId(), letter];
      if (!g.$gameSelfSwitches.value(key)) changes.push(() => g.$gameSelfSwitches.setValue(key, true));
    }
    if (condition.itemValid) {
      const item = existing(g.$dataItems, condition.itemId);
      if (!g.$gameParty.hasItem(item)) {
        if (g.$gameParty.maxItems(item) < 1) throw new Error(t("当前游戏无法加入事件所需的道具"));
        checkLock("items", item.id, amount => amount >= 1);
        changes.push(() => g.$gameParty.gainItem(item, 1));
      }
    }
    if (condition.actorValid) {
      const id = integer(condition.actorId, 1, (g.$dataActors?.length || 0) - 1);
      existing(g.$dataActors, id);
      if (!g.$gameParty.members().some(actor => actor.actorId() === id)) {
        changes.push(() => g.$gameParty.addActor(id));
      }
    }
    for (const change of changes) change();
    return { satisfied: event.meetsConditions(page) };
  }

  function mapPassability(map, current, eventTiles, directional = false) {
    const { width, height } = map;
    const count = width * height;
    if (count > 65536) return null;
    const currentPassage = current && typeof g.$gameMap.isPassable === "function";
    const flags = g.$dataTilesets?.[map.tilesetId]?.flags;
    if (!currentPassage && (!Array.isArray(flags) || !Array.isArray(map.data) || map.data.length < count * 4)) return null;
    const regionPolicy = currentPassage ? null : mapRegionPolicy();

    const directions = [2, 4, 6, 8];
    const deltaX = [0, -1, 1, 0];
    const deltaY = [1, 0, 0, -1];
    const flagsAt = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      if (currentPassage) {
        for (const [direction, key] of directions.entries()) {
          if (g.$gameMap.isPassable(i % width, Math.floor(i / width), key)) flagsAt[i] |= 1 << direction;
        }
      } else {
        const region = map.data[5 * count + i] || 0;
        if (regionPolicy?.passable.has(region)) {
          flagsAt[i] = 15;
          continue;
        }
        if (regionPolicy?.blocked.has(region)) continue;
        const eventFlag = eventTiles?.get(i)?.map(id => flags[id]).find(flag => Number.isInteger(flag) && !(flag & 16));
        if (eventFlag !== undefined) {
          flagsAt[i] = ~eventFlag & 15;
          continue;
        }
        for (let layer = 3; layer >= 0; layer--) {
          const flag = flags[map.data[layer * count + i] || 0];
          if (flag & 16) continue;
          flagsAt[i] = ~flag & 15;
          break;
        }
      }
    }

    if (directional) return flagsAt;
    const loopX = map.scrollType === 2 || map.scrollType === 3;
    const loopY = map.scrollType === 1 || map.scrollType === 3;
    const passable = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      for (let direction = 0; direction < directions.length; direction++) {
        if (!(flagsAt[i] & (1 << direction))) continue;
        let x = i % width + deltaX[direction];
        let y = Math.floor(i / width) + deltaY[direction];
        if (loopX) x = (x + width) % width;
        if (loopY) y = (y + height) % height;
        if (x >= 0 && x < width && y >= 0 && y < height &&
          (flagsAt[y * width + x] & (1 << (3 - direction)))) {
          passable[i] |= 1 << direction;
        }
      }
    }
    return passable;
  }

  function mapVehicleTerrain(map, current, eventTiles) {
    const walk = mapPassability(map, current, eventTiles, true);
    const engine = g.$gameMap;
    const flags = g.$dataTilesets?.[map.tilesetId]?.flags;
    const total = map.width * map.height;
    if (!walk || (!current && !flags)) return null;
    const methods = [["boat", "isBoatPassable", 0x200], ["ship", "isShipPassable", 0x400],
      ["airship", "isAirshipLandOk", 0x800]];
    const terrain = { walk };
    for (const [kind, method] of methods) {
      if (current && typeof engine[method] !== "function") return null;
      terrain[kind] = new Uint8Array(total);
    }
    function tilePassage(tiles, bit) {
      for (const id of tiles) {
        const flag = flags[id];
        if (flag & 0x10) continue;
        if (!(flag & bit)) return true;
        if ((flag & bit) === bit) return false;
      }
      return false;
    }
    for (let i = 0; i < total; i++) {
      const tiles = current ? null : [...(eventTiles?.get(i) || []), ...[3, 2, 1, 0].map(layer => map.data[layer * total + i] || 0)];
      for (const [kind, method, bit] of methods) {
        terrain[kind][i] = current ? Number(engine[method](i % map.width, Math.floor(i / map.width))) :
          Number(tilePassage(tiles, bit) && (kind !== "airship" || tilePassage(tiles, 15)));
      }
    }
    return terrain;
  }

  function routeVehicles() {
    return ["boat", "ship", "airship"].flatMap(kind => {
      const vehicle = g.$gameMap[kind]?.();
      return vehicle && Number.isSafeInteger(vehicle._mapId) && vehicle._mapId > 0 &&
        Number.isSafeInteger(vehicle.x) && Number.isSafeInteger(vehicle.y)
        ? [{ kind, id: vehicle._mapId, x: vehicle.x, y: vehicle.y }] : [];
    });
  }

  const routeRiding = () => g.$gamePlayer.isInVehicle?.() ? g.$gamePlayer._vehicleType : null;

  function vehicleRouteActions(entrance) {
    const transport = entrance.transport;
    if (!transport) return null;
    const player = g.$gamePlayer;
    if (typeof player.getOnVehicle !== "function" || typeof player.getOffVehicle !== "function" ||
        transport.legs.some(leg => leg.truncated) ||
        transport.legs.reduce((size, leg) => size + (leg.distance ?? 1), 0) > 1024) return null;
    return transport.legs.flatMap(leg => leg.segments
      ? leg.segments.flatMap(segment => Array(segment.count).fill([2, 4, 6, 8][segment.direction]))
      : [leg]);
  }

  function performVehicleStep(walk, step) {
    const player = g.$gamePlayer;
    const map = g.$gameMap;
    const kind = step.kind;
    const vehicle = map[kind]?.();
    const boarding = step.action === "board";
    if (!vehicle || player.x !== step.at[0] || player.y !== step.at[1] ||
        (boarding && (!vehicle.pos?.(...step.to) || routeRiding())) || (!boarding && routeRiding() !== kind)) {
      stopRouteWalk(t("载具位置或乘坐状态已变化，请重新查询路线。"));
      return;
    }
    if (step.face !== null) {
      const direction = [2, 4, 6, 8][step.face];
      player.setDirection(direction);
      if (player.direction?.() !== direction) {
        stopRouteWalk(t("角色无法转向预定上下船方向，请重新查询路线。"));
        return;
      }
    }
    if (boarding) {
      const intended = map.airship?.()?.pos?.(player.x, player.y) ? "airship" :
        map.ship?.()?.pos?.(...step.to) ? "ship" : map.boat?.()?.pos?.(...step.to) ? "boat" : null;
      if (intended !== kind) {
        stopRouteWalk(t("入口旁的载具已变化，请重新查询路线。"));
        return;
      }
    }
    const started = boarding ? player.getOnVehicle() : player.getOffVehicle();
    if (!started) {
      stopRouteWalk(t("当前无法上下船或起降，请重新查询路线。"));
      return;
    }
    walk.pendingVehicle = { kind: boarding ? kind : null, to: step.to, deadline: performance.now() + 10000 };
  }

  function mapRegionPolicy() {
    if (g.Imported?.TMRegionPassable !== true) return null;
    const parameters = g.PluginManager?.parameters?.("TMRegionPassable") || {};
    const regions = (value, fallback) => new Set((typeof value === "string" && value ? value : fallback).split(" ").map(Number));
    return {
      passable: regions(parameters.passableRegions, "251"),
      blocked: regions(parameters.dontPassRegions, "252 253"),
      counter: regions(parameters.counterRegions, "253")
    };
  }

  function mapCounters(map, current) {
    const { width, height } = map;
    const count = width * height;
    if (count > 65536) return null;
    const counters = new Uint8Array(count);
    if (current && typeof g.$gameMap.isCounter === "function") {
      for (let i = 0; i < count; i++) counters[i] = Number(g.$gameMap.isCounter(i % width, Math.floor(i / width)));
      return counters;
    }
    const flags = g.$dataTilesets?.[map.tilesetId]?.flags;
    const regions = mapRegionPolicy()?.counter;
    if (!Array.isArray(flags) || !Array.isArray(map.data) || map.data.length < count * 4) return null;
    for (let i = 0; i < count; i++) {
      if (regions?.has(map.data[count * 5 + i] || 0)) counters[i] = 1;
      else for (let layer = 0; layer < 4; layer++) {
        if (flags[map.data[layer * count + i] || 0] & 0x80) {
          counters[i] = 1;
          break;
        }
      }
    }
    return counters;
  }

  function transferDestination(mapId, x, y) {
    if (![mapId, x, y].every(Number.isSafeInteger) || mapId < 1 || x < 0 || y < 0) return null;
    return { mapId, name: String(g.$dataMapInfos?.[mapId]?.name || "").slice(0, 100), x, y };
  }

  function variableDestination(ids, read = id => g.$gameVariables?.value(id)) {
    const variables = g.$gameVariables;
    if (!variables || !Array.isArray(ids) || ids.length !== 3 ||
        !ids.every(id => Number.isSafeInteger(id) && id > 0 && id < (g.$dataSystem?.variables?.length || 0))) return null;
    const destination = transferDestination(...ids.map(read));
    return destination && g.$dataMapInfos?.[destination.mapId] ? destination : null;
  }

  function mapTransfers(map, mapId, current, values = routeState(), arrivalTarget = null) {
    const routes = [];
    let scanned = 0;
    function* commands(list, ancestors = new Set()) {
      if (!Array.isArray(list) || scanned > 30000) return;
      for (const command of list) {
        if (++scanned > 30000) return;
        if (arrivalTarget && command?.code === 117) {
          const id = command.parameters?.[0];
          const child = g.$dataCommonEvents?.[id]?.list;
          if (Number.isSafeInteger(id) && id > 0 && child && !ancestors.has(id) && ancestors.size < 6) {
            yield* commands(child, new Set([...ancestors, id]));
          }
        } else if (command?.code === 201) yield command;
      }
    }
    for (const event of Array.isArray(map.events) ? map.events : []) {
      if (!event || !Array.isArray(event.pages)) continue;
      const candidate = current ? g.$gameMap.event?.(event.id) : null;
      const liveEvent = candidate?.eventId?.() === event.id ? candidate : null;
      const x = liveEvent?.x ?? event.x;
      const y = liveEvent?.y ?? event.y;
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
      const activePage = liveEvent?._erased ? -1 : Number.isInteger(liveEvent?._pageIndex)
        ? liveEvent._pageIndex : routePlanner.activePage(event, values.read, mapId);
      for (const [index, page] of (Array.isArray(event.pages) ? event.pages : []).entries()) {
        if (!page || (!arrivalTarget && ![0, 1, 2].includes(page.trigger))) continue;
        const hidden = !page.image?.tileId && !page.image?.characterName;
        const active = index === activePage;
        const requirements = active ? [] : routePlanner.pageRequirements(page, values.read, mapId, event.id, values.mayAssume);
        for (const command of commands(page.list)) {
          const p = command?.parameters;
          if (!Array.isArray(p) || p.length < 4 || ![0, 1].includes(p[0]) ||
              !p.slice(1, 4).every(Number.isSafeInteger)) continue;
          const variableIds = p[0] === 1 ? p.slice(1, 4) : null;
          if (variableIds?.some(id => id < 1)) continue;
          const destination = variableIds ? variableDestination(variableIds, id => values.read(`var:${id}`)) :
            transferDestination(p[1], p[2], p[3]);
          if (p[0] === 0 && !destination) continue;
          if (arrivalTarget && (destination?.mapId !== arrivalTarget.id ||
              destination.x >= arrivalTarget.width || destination.y >= arrivalTarget.height)) continue;
          if (routes.length >= 100) return { routes, limited: true };
          routes.push({ id: event.id, name: String(event.name || "").slice(0, 100), x, y,
            page: index + 1, destination, variableIds, hidden, active, requirements });
        }
        if (scanned > 30000) return { routes, limited: true };
      }
    }
    return { routes, limited: false };
  }

  async function findMapArrivals(id, offset) {
    const target = await selectedMap(id);
    const ids = Object.keys(g.$dataMapInfos).map(Number).filter(mapId => mapId > 0 && g.$dataMapInfos[mapId]);
    const start = integer(offset ?? 0, 0, ids.length);
    const batch = ids.slice(start, start + 6);
    const values = routeState();
    const active = g.$gameMap.mapId();
    const arrivals = [];
    let limited = false;
    const deadline = performance.now() + 22000;
    let examined = 0;
    for (const mapId of batch) {
      if (performance.now() >= deadline && examined) break;
      examined++;
      let map;
      try { map = mapId === id ? target : await selectedMap(mapId); }
      catch { limited = true; continue; }
      const found = mapTransfers(map, mapId, mapId === active, values, { id, width: target.width, height: target.height });
      if (found.limited) limited = true;
      const mapName = String(g.$dataMapInfos[mapId].name || `#${mapId}`).slice(0, 100);
      for (const { destination, ...entry } of found.routes) {
        arrivals.push({ ...entry, mapId, mapName, targetX: destination.x, targetY: destination.y });
      }
    }
    return { arrivals, limited, nextOffset: start + examined < ids.length ? start + examined : null };
  }

  function routeState() {
    const needs = new Map();
    for (const [kind, values, get] of [
      ["switch", g.$dataSystem?.switches, id => Boolean(g.$gameSwitches?.value(id))],
      ["var", g.$dataSystem?.variables, id => {
        const value = g.$gameVariables?.value(id);
        return ["number", "boolean", "string"].includes(typeof value) ? value : 0;
      }],
      ["item", g.$dataItems, id => g.$dataItems[id] ? (g.$gameParty.numItems?.(g.$dataItems[id]) || 0) : 0],
      ["maxItem", g.$dataItems, id => g.$dataItems[id] ? (g.$gameParty.maxItems?.(g.$dataItems[id]) || 0) : 0],
      ["weapon", g.$dataWeapons, id => g.$dataWeapons[id] ? (g.$gameParty.numItems?.(g.$dataWeapons[id]) || 0) : 0],
      ["max-weapon", g.$dataWeapons, id => g.$dataWeapons[id] ? (g.$gameParty.maxItems?.(g.$dataWeapons[id]) || 0) : 0],
      ["armor", g.$dataArmors, id => g.$dataArmors[id] ? (g.$gameParty.numItems?.(g.$dataArmors[id]) || 0) : 0],
      ["max-armor", g.$dataArmors, id => g.$dataArmors[id] ? (g.$gameParty.maxItems?.(g.$dataArmors[id]) || 0) : 0],
      ["knownActor", g.$dataActors, id => Boolean(g.$dataActors[id])],
      ["knownSkill", g.$dataSkills, id => Boolean(g.$dataSkills[id])]
    ]) {
      for (let id = 1; id < Math.min(values?.length || 0, 20000); id++) {
        needs.set(`${kind}:${id}`, get(id));
      }
    }
    needs.set("gold", g.$gameParty.gold?.() ?? 0);
    needs.set("maxGold", g.$gameParty.maxGold?.() ?? 0);
    const members = g.$gameParty.members?.() || [];
    needs.set("partyOrder", members.map(member => member.actorId()));
    for (const member of members) needs.set(`actor:${member.actorId()}`, true);
    const actors = Array.isArray(g.$gameActors?._data) ? g.$gameActors._data : [];
    for (const member of new Set([...members, ...actors.slice(1, 20000).filter(Boolean)])) {
      const id = member.actorId();
      const data = list => Array.isArray(list) ? list.flatMap(entry => Number.isSafeInteger(entry?.id) ? [entry.id] : []) : null;
      const granted = member.addedSkills?.();
      const knownSkills = Array.isArray(member._skills) && Array.isArray(granted);
      needs.set(`actorFacts:${id}`, { classId: member.currentClass?.()?.id, skills: data(member.skills?.()), states: data(member.states?.()),
        grantedSkills: knownSkills ? granted.filter(Number.isSafeInteger) : null });
      if (knownSkills) {
        for (const skill of member._skills) if (Number.isSafeInteger(skill)) needs.set(`learned-skill:${id}:${skill}`, true);
      }
      needs.set(`actorName:${id}`, member.name?.());
      const equipped = member.equips?.();
      if (!Array.isArray(equipped)) continue;
      needs.set(`equipKnown:${id}`, true);
      for (const item of equipped) {
        if (!item) continue;
        const kind = g.$dataWeapons?.[item.id] === item ? "weapon" : g.$dataArmors?.[item.id] === item ? "armor" : null;
        if (!kind) continue;
        const key = `equipped-${kind}:${id}:${item.id}`;
        needs.set(key, (needs.get(key) ?? 0) + 1);
      }
    }
    for (const [key, value] of Object.entries(g.$gameSelfSwitches?._data || {})) {
      if (/^\d+,\d+,[A-D]$/.test(key) && value) needs.set("self:" + key.replaceAll(",", ":"), true);
    }
    return { read: key => needs.get(key) ?? (key.startsWith("var:") ? 0 : false),
      mayAssume: key => key.startsWith("self:") || needs.has(key) ||
        (key.startsWith("actor:") && needs.get(`knownActor:${key.slice(6)}`)) };
  }

  async function planMapRoute(goal) {
    if (planningRoute) throw new Error(t("正在查询路线。"));
    if (g.$gameParty.inBattle?.()) throw new Error(t("请在地图上查询路线。"));
    existing(g.$dataMapInfos, goal);
    const facing = [2, 4, 6, 8].indexOf(g.$gamePlayer.direction?.());
    const start = { id: g.$gameMap.mapId(), x: g.$gamePlayer.x, y: g.$gamePlayer.y, riding: routeRiding(),
      facing: facing < 0 ? null : facing, fixed: Boolean(g.$gamePlayer.isDirectionFixed?.()) };
    const vehicles = routeVehicles();
    const values = routeState();
    routeEntrance = null;
    if (routeWalk || routeGuide) stopRouteWalk(t("已停止上一次路线导航。"));
    planningRoute = true;
    try {
      const result = await routePlanner.find({ start, goal, vehicles,
        async readMap(id) {
          const map = await selectedMap(id);
          if (id !== start.id || id !== g.$gameMap.mapId() || !Array.isArray(map.events)) return map;
          return { ...map, events: map.events.map(event => {
            if (!event) return null;
            const active = g.$gameMap.event?.(event.id);
            return active?._erased ? null : active ? { ...event, x: active.x, y: active.y } : event;
          }) };
        },
        passability: (map, id, eventTiles, simulated) => mapPassability(map, !simulated && id === g.$gameMap.mapId(), eventTiles),
        vehicleTerrain: (map, id, eventTiles, simulated) => mapVehicleTerrain(map, !simulated && id === g.$gameMap.mapId(), eventTiles),
        counters: (map, id) => mapCounters(map, id === g.$gameMap.mapId()),
        value: values.read,
        mayAssume: values.mayAssume,
        name: id => g.$dataMapInfos?.[id] ? String(g.$dataMapInfos[id].name || `#${id}`).slice(0, 120) : null,
        common: id => Number.isSafeInteger(id) && id > 0 && Array.isArray(g.$dataCommonEvents?.[id]?.list)
          ? g.$dataCommonEvents[id].list : null
      });
      if (g.$gameMap.mapId() !== start.id || g.$gamePlayer.x !== start.x || g.$gamePlayer.y !== start.y ||
          routeRiding() !== start.riding || [2, 4, 6, 8].indexOf(g.$gamePlayer.direction?.()) !== facing ||
          Boolean(g.$gamePlayer.isDirectionFixed?.()) !== start.fixed || JSON.stringify(routeVehicles()) !== JSON.stringify(vehicles)) {
        throw new Error(t("当前坐标、朝向或载具已变化，请重新查询路线。"));
      }
      const first = result.steps?.[0];
      const canGuide = step => step.entrance.checked && (!step.entrance.transport || vehicleRouteActions(step.entrance));
      if (first && canGuide(first) && first.from === start.id) {
        routeEntrance = { token: ++routeToken, start, steps: result.steps };
        result.walkToken = routeEntrance.token;
        result.canFollow = result.steps.every(canGuide);
      }
      return result;
    } finally { planningRoute = false; }
  }

  function stopRouteWalk(message) {
    routeWalk = null;
    routeGuide = null;
    routeNotice(message, false);
  }

  function reachRouteEntrance() {
    if (!routeGuide) {
      stopRouteWalk(t("已到达入口站位。"));
      return;
    }
    routeWalk = null;
    const { index, steps } = routeGuide;
    const step = steps[index];
    const choice = step.choices.length ? t("，选择「{arg1}」", { arg1: step.choices.join(" → ") }) : "";
    routeNotice(t("第 {arg1} / {arg2} 段已到入口，请触发传送{arg3}。", { arg1: index + 1, arg2: steps.length, arg3: choice }), true);
  }

  function interruptRouteWalk() {
    if (routeGuide && routeWalk.index >= routeWalk.path.length) reachRouteEntrance();
    else stopRouteWalk(t("已停止路线步行，游戏状态已变化。"));
  }

  function updateVehicleStep() {
    const pending = routeWalk?.pendingVehicle;
    if (!pending) return;
    if (performance.now() >= pending.deadline) {
      stopRouteWalk(t("上下船或起降超时，请重新查询路线。"));
      return;
    }
    const player = g.$gamePlayer;
    if (player._vehicleGettingOn || player._vehicleGettingOff || player.isMoving() || !player.canMove?.()) return;
    if (player.x !== pending.to[0] || player.y !== pending.to[1] || routeRiding() !== pending.kind) {
      stopRouteWalk(t("实际载具落点和路线不同，请重新查询。"));
      return;
    }
    [routeWalk.x, routeWalk.y] = pending.to;
    routeWalk.riding = pending.kind;
    routeWalk.pendingVehicle = null;
    routeWalk.index++;
  }

  function updateRouteGuide() {
    if (routeWalk && !canContinueRoute()) interruptRouteWalk();
    updateVehicleStep();
    if (routeGuide && !routeGuide.arrived && g.$gameMap.mapId() !== routeGuide.steps[routeGuide.index].from &&
        !g.$gamePlayer.isTransferring?.()) {
      stopRouteWalk(t("实际地图和路线不同，请重新查询。"));
    }
    const landed = routeGuide?.arrived;
    if (!landed) return;
    const { steps, index } = routeGuide;
    const step = steps[index];
    const landing = step.landing ?? step.arrival;
    const next = steps[index + 1];
    if (landed.id !== step.to || landed.x !== landing[0] || landed.y !== landing[1] || g.$gameMap.mapId() !== landed.id) {
      stopRouteWalk(t("实际传送落点和路线不同，请重新查询。"));
      return;
    }
    // A destination may start an automatic event immediately after the transfer.
    if (!next && !step.landing && !step.vehicleChanges?.length) {
      stopRouteWalk(t("已到达目标地图。"));
      return;
    }
    if (!routeCanMove()) return;
    if (g.$gamePlayer.x !== step.arrival[0] || g.$gamePlayer.y !== step.arrival[1]) {
      stopRouteWalk(t("实际传送落点和路线不同，请重新查询。"));
      return;
    }
    if (step.vehicleChanges?.length) {
      const vehicles = routeVehicles();
      if (step.vehicleChanges.some(({ kind, after }) => {
        const actual = vehicles.find(vehicle => vehicle.kind === kind);
        return after.id ? actual?.id !== after.id || actual.x !== after.x || actual.y !== after.y : Boolean(actual);
      })) {
        stopRouteWalk(t("传送事件执行后的载具位置和路线不同，请重新查询。"));
        return;
      }
    }
    if (!next) {
      stopRouteWalk(t("已到达目标地图。"));
      return;
    }
    try {
      beginRouteWalk(next, { id: landed.id, x: step.arrival[0], y: step.arrival[1] });
      routeGuide.index++;
      routeGuide.arrived = null;
      routeNotice(t("开始第 {arg1} / {arg2} 段{arg3}。", { arg1: routeGuide.index + 1, arg2: steps.length, arg3: next.entrance.transport ? t("载具导航") : t("步行") }), true);
    } catch (failure) {
      stopRouteWalk(failure.message);
    }
  }

  function routeCanMove(riding = null, pending = false) {
    const player = g.$gamePlayer;
    const map = g.$gameMap;
    return typeof g.Scene_Map === "function" && g.SceneManager._scene instanceof g.Scene_Map &&
      !map.isEventRunning?.() && !g.SceneManager.isSceneChanging?.() &&
      !player.isTransferring?.() && (pending || (routeRiding() === riding && player.canMove?.()));
  }

  function canContinueRoute() {
    if (!routeWalk || !routeCanMove(routeWalk.riding, Boolean(routeWalk.pendingVehicle)) || g.$gameMap.mapId() !== routeWalk.mapId) return false;
    const step = routeWalk.step;
    const event = g.$gameMap.event?.(step.eventId);
    return event && !event._erased && event.x === step.x && event.y === step.y && event._pageIndex === step.page - 1;
  }

  function beginRouteWalk(step, start) {
    const map = g.$gameMap;
    const player = g.$gamePlayer;
    const event = map.event?.(step.eventId);
    if (map.mapId() !== start.id || player.x !== start.x || player.y !== start.y ||
        !step.entrance.checked || !event || event._erased || event.x !== step.x || event.y !== step.y ||
        event._pageIndex !== step.page - 1) {
      throw new Error(t("入口或当前位置已变化，请重新查询路线。"));
    }
    const data = g.$dataMap;
    const blocked = new Set((map.events?.() || []).filter(item => !item._erased &&
      item.isNormalPriority?.() && !item.isThrough?.()).map(item => item.y * data.width + item.x));
    for (const vehicle of routeVehicles()) {
      if (vehicle.kind !== "airship" && vehicle.id === start.id) blocked.add(vehicle.y * data.width + vehicle.x);
    }
    const transport = step.entrance.transport;
    const path = transport ? vehicleRouteActions(step.entrance) :
      routePlanner.walkTo(data, mapPassability(data, true), [player.x, player.y], step.entrance.stand, blocked);
    if (!path) throw new Error(t("入口站位已无法到达，请重新查询路线。"));
    const firstAction = transport?.legs[0];
    const riding = firstAction && ["ride", "leave"].includes(firstAction.action) ? firstAction.kind : null;
    routeWalk = { mapId: start.id, x: player.x, y: player.y, path, index: 0, face: step.entrance.face, step, transport, riding };
    if (!canContinueRoute()) {
      routeWalk = null;
      throw new Error(t("请等当前操作结束后开始步行。"));
    }
    g.$gameTemp?.clearDestination?.();
  }

  function walkToRouteEntrance(token, follow) {
    const entrance = routeEntrance;
    if (!entrance || token !== entrance.token || typeof g.Game_Player?.prototype?.moveByInput !== "function") {
      throw new Error(t("请重新查询路线后开始步行。"));
    }
    if (follow && (typeof g.Game_Player.prototype.performTransfer !== "function" ||
        entrance.steps.some(step => !step.entrance.checked || (step.entrance.transport && !vehicleRouteActions(step.entrance))))) {
      throw new Error(t("这条路线无法连续导航。"));
    }
    const { start, steps } = entrance;
    const facing = [2, 4, 6, 8].indexOf(g.$gamePlayer.direction?.());
    if ((facing < 0 ? null : facing) !== start.facing || Boolean(g.$gamePlayer.isDirectionFixed?.()) !== start.fixed) {
      throw new Error(t("当前朝向已变化，请重新查询路线。"));
    }
    beginRouteWalk(steps[0], start);
    routeGuide = follow ? { steps, index: 0, arrived: null } : null;
    const transport = Boolean(steps[0].entrance.transport);
    routeNotice(follow ? t("开始第 1 / {arg1} 段{arg2}。", { arg1: steps.length, arg2: transport ? t("载具导航") : t("步行") }) :
      transport ? t("正在乘坐载具前往入口。") : t("正在步行到入口。"), true);
    routeEntrance = null;
    return { close: true };
  }

  function list(section, request) {
    const { $dataSystem: system, $gameMap: map, $gameParty: party } = g;
    let rows;
    if (section === "variables" || section === "switches") {
      const game = section === "variables" ? g.$gameVariables : g.$gameSwitches;
      rows = (system?.[section] || []).slice(1).map((name, offset) => {
        const id = offset + 1;
        const value = copyLockVariable(game.value(id));
        const editable = value !== undefined;
        return { id, ...catalogLabel(section, id, name), value: editable ? value : null, editable,
          locked: locked.has(lockedKey(section, id)) };
      });
    } else if (Object.hasOwn(inventory, section)) {
      rows = (g[inventory[section]] || []).slice(1).flatMap(item =>
        item?.name ? [{ id: item.id, ...catalogLabel(section, item.id, item.name), description: String(item.description || "").slice(0, 1000),
          value: party.numItems(item), max: party.maxItems(item), editable: true,
          locked: locked.has(lockedKey(section, item.id)) }] : []);
      if (request.ownedOnly === true) rows = rows.filter(item => item.value > 0);
    } else if (section === "actors") {
      const members = party.allMembers?.() ?? party.members();
      const roster = new Map(members.map(member => [member.actorId(), member]));
      rows = request.roster === true && Array.isArray(g.$dataActors) ?
        g.$dataActors.slice(1).flatMap((entry, index) => {
          if (!entry) return [];
          const id = index + 1;
          const name = roster.get(id)?.name() ?? g.$gameActors?._data?.[id]?.name() ?? entry.name ?? "";
          return [{ id, name, inParty: roster.has(id) }];
        }) : members.map(member => describeActor(member, true));
    } else if (section === "actorDetail") {
      const member = actor(request.actor);
      rows = [describeActor(member, (party.allMembers?.() ?? party.members()).some(entry => entry.actorId() === member.actorId()))];
    } else if (section === "parameters") {
      const member = actor(request.actor);
      rows = Array.from({ length: 8 }, (_, id) => ({
        id, name: g.TextManager?.param?.(id) || [t("最大 HP"), t("最大 MP"), t("攻击"), t("防御"), t("魔攻"), t("魔防"), t("敏捷"), t("幸运")][id],
        value: member.param(id), editable: true, min: member.paramMin(id), max: member.paramMax(id),
        bonus: Number.isSafeInteger(member._paramPlus?.[id]) ? member._paramPlus[id] : null
      }));
    } else if (section === "classes") {
      const member = actor(request.actor);
      rows = (g.$dataClasses || []).slice(1).flatMap(entry =>
        entry?.name ? [{ id: entry.id, ...catalogLabel("classes", entry.id, entry.name), active: member.currentClass()?.id === entry.id }] : []);
    } else if (section === "formation") {
      const members = party.members();
      rows = (g.$dataActors || []).slice(1).flatMap(data => {
        if (!data?.name) return [];
        const position = members.findIndex(member => member.actorId() === data.id);
        return [{ id: data.id, name: data.name, value: position >= 0, position: position + 1, editable: true }];
      });
    } else if (section === "states") {
      const member = actor(request.actor);
      rows = (g.$dataStates || []).slice(1).flatMap(state =>
        state?.name ? [{ id: state.id, ...catalogLabel("states", state.id, state.name), description: String(state.message1 || "").slice(0, 1000),
          value: member.isStateAffected(state.id), editable: true, battleOnly: state.removeAtBattleEnd === true }] : []);
    } else if (section === "skills") {
      const member = actor(request.actor);
      rows = (g.$dataSkills || []).slice(1).flatMap(skill =>
        skill?.name ? [{ id: skill.id, ...catalogLabel("skills", skill.id, skill.name), description: String(skill.description || "").slice(0, 1000),
          value: member.isLearnedSkill(skill.id), editable: true }] : []);
    } else if (section === "selfSwitches") {
      rows = map.events().flatMap(event => ["A", "B", "C", "D"].map(letter => ({
        id: event.eventId(), name: `${event.event()?.name || t("事件")} · ${letter}`, letter,
        value: g.$gameSelfSwitches.value([map.mapId(), event.eventId(), letter]), editable: true
      })));
    } else if (section === "maps") {
      rows = (g.$dataMapInfos || []).flatMap(entry => entry?.id ?
        [{ id: entry.id, ...catalogLabel("mapinfos", entry.id, entry.name) }] : []);
    } else if (section === "events") {
      rows = map.events().map(event => ({ id: event.eventId(), ...eventLabel(map.mapId(), event.eventId(), event.event()?.name), x: event.x, y: event.y,
        note: String(event.event()?.note || "").slice(0, 600) }));
    } else if (section === "commonEvents") {
      rows = (g.$dataCommonEvents || []).slice(1).flatMap(event =>
        event?.name ? [{ id: event.id, ...catalogLabel("commonevents", event.id, event.name), length: event.list?.length ?? 0 }] : []);
    } else {
      throw new Error(t("无此工具"));
    }
    if (request.ownedOnly === true && ["states", "skills"].includes(section)) rows = rows.filter(row => row.value);
    const normalize = text => text.normalize("NFC").toLowerCase();
    const query = normalize(String(request.query || "").slice(0, 100).trim());
    if (query) rows = rows.filter(row =>
      normalize(`${row.id} ${row.name} ${row.translatedName ?? ""} ${row.value ?? ""} ${row.note ?? ""}`).includes(query));
    const offset = integer(request.offset ?? 0, 0, 999999);
    if (request.all === true) return { rows, total: rows.length };
    return { rows: rows.slice(offset, offset + 35), total: rows.length };
  }

  function describeActor(member, inParty) {
    const currentClass = member.currentClass?.();
    return {
      id: member.actorId(), name: member.name(), nickname: member.nickname(), profile: member.profile?.(),
      classId: currentClass?.id, className: currentClass?.name, inParty,
      hp: member.hp, mp: member.mp, tp: member.tp, level: member.level, exp: member.currentExp(),
      maxHp: member.mhp, maxMp: member.mmp, maxTp: member.maxTp(), maxLevel: member.maxLevel(),
      nextExp: member.isMaxLevel?.() ? undefined : member.nextLevelExp?.()
    };
  }

  function captureRawBackup(timed = false) {
    if (!g.JsonEx?.stringify || !g.ConfigManager?.makeData || !g.DataManager?.makeSaveContents) {
      throw new Error(t("当前游戏无法生成原始存档。"));
    }
    const system = g.$gameSystem;
    const saveFields = ["_saveCount", "_versionId", "_framesOnSave", "_sceneFramesOnSave", "_bgmOnSave", "_bgsOnSave"];
    const previous = new Map(timed ? saveFields.map(key => [key, Object.getOwnPropertyDescriptor(system, key)]) : []);
    function restore(key, original) {
      if (original) Object.defineProperty(system, key, original);
      else delete system[key];
    }
    let contents;
    try {
      system.onBeforeSave?.();
      if (timed) restore("_saveCount", previous.get("_saveCount"));
      contents = g.JsonEx.stringify(g.DataManager.makeSaveContents());
    } finally {
      for (const [key, original] of previous) restore(key, original);
    }
    const global = JSON.stringify(g.DataManager._globalInfo || g.DataManager.loadGlobalInfo?.() || []);
    const config = JSON.stringify(g.ConfigManager.makeData());
    const bytes = new TextEncoder();
    if (bytes.encode(contents).length > 16 * 1024 * 1024 || bytes.encode(config).length > 2 * 1024 * 1024 ||
        bytes.encode(global).length > 2 * 1024 * 1024) throw new Error(t("存档过大，无法导出。"));
    const mapId = g.$gameMap.mapId();
    return { contents, global, config, mapName: g.$gameMap.displayName?.() || g.$dataMapInfos?.[mapId]?.name || "",
      playtime: g.$gameSystem.playtime?.() };
  }

  function currentFilters() {
    const root = g.SceneManager?._scene;
    const queue = root ? [root] : [];
    const seenNodes = new WeakSet();
    const attached = new Map();
    for (let index = 0; index < queue.length && index < 4096; index++) {
      const node = queue[index];
      if (!node || typeof node !== "object" || seenNodes.has(node)) continue;
      seenNodes.add(node);
      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          if (queue.length >= 4096) break;
          queue.push(child);
        }
      }
      if (!Array.isArray(node.filters)) continue;
      for (const filter of node.filters) {
        if (!filter || typeof filter !== "object" || typeof filter.enabled !== "boolean" || attached.size >= 160) continue;
        if (!filterIds.has(filter)) filterIds.set(filter, ++nextFilterId);
        const id = filterIds.get(filter);
        if (!attached.has(id)) attached.set(id, { filter, id,
          name: String(filter.constructor?.name || t("滤镜")).slice(0, 80),
          target: String(node.name || node.constructor?.name || "").slice(0, 80), enabled: filter.enabled });
      }
    }
    return attached;
  }

  async function run(request) {
    install();
    const { action, section, id, value } = request;
    if (typeof action === "string" && action.startsWith("data-search-")) return gameDataSearch.run(request);
    if (action === "render-filters") return { rows: [...currentFilters().values()].map(({ filter, ...row }) => row) };
    if (action === "render-filter-toggle") {
      const row = currentFilters().get(id);
      if (!row || typeof value !== "boolean") throw new Error(t("当前场景的滤镜已变化，请刷新后再试。"));
      row.filter.enabled = value;
      return {};
    }
    if (action === "raw-load") {
      const scene = g.SceneManager?._scene;
      const canLoad = (g.Scene_Map && scene instanceof g.Scene_Map) || (g.Scene_Title && scene instanceof g.Scene_Title);
      if (!canLoad ||
          g.SceneManager.isSceneChanging?.() || g.$gamePlayer?.isTransferring?.() || isAutoSaving ||
          !g.JsonEx?.parse || !g.DataManager?.extractSaveContents || !g.DataManager?.createGameObjects ||
          !g.SceneManager.goto || !g.Scene_Load?.prototype.reloadMapIfUpdated) {
        throw new Error(t("请回到地图或标题画面，并等待场景切换或自动存档结束。"));
      }
      if (typeof request.contents !== "string" || request.contents.length > 16 * 1024 * 1024) throw new Error(t("存档过大，无法读取。"));
      const contents = g.JsonEx.parse(request.contents);
      if (!contents || !["system", "screen", "timer", "switches", "variables", "selfSwitches", "actors", "party", "map", "player"]
        .every(key => Object.hasOwn(contents, key) && contents[key] && typeof contents[key] === "object") ||
        typeof contents.system.versionId !== "function" || typeof contents.map.mapId !== "function" ||
        typeof contents.player.reserveTransfer !== "function") throw new Error(t("原始存档缺少必要的游戏数据。"));
      const mapId = contents.map.mapId();
      if (!Number.isInteger(mapId) || mapId < 1 || !g.$dataMapInfos?.[mapId]) throw new Error(t("原始存档里的地图不在当前游戏中。"));
      if (request.validateOnly === true) return {};
      stopRouteWalk();
      g.DataManager.createGameObjects();
      g.DataManager.extractSaveContents(contents);
      g.Scene_Load.prototype.reloadMapIfUpdated.call({});
      g.SceneManager.goto(g.Scene_Map);
      g.$gameSystem.onAfterLoad?.();
      return {};
    }
    if (action === "raw-backup") {
      if (!(g.Scene_Map && g.SceneManager?._scene instanceof g.Scene_Map) ||
          g.SceneManager.isSceneChanging?.() || g.$gamePlayer?.isTransferring?.() || isAutoSaving) {
        throw new Error(t("请进入地图并等待场景切换或自动存档结束。"));
      }
      return captureRawBackup();
    }
    if (action === "translation-status") return { bundled: bundledTranslation() };
    if (action === "translation-extract") {
      if (bundledTranslation()) throw new Error(t("此游戏正在使用自带的翻译插件。请从游戏卡片提取原始数据。"));
      return { entries: extract().map(text => [text, translations.get(text) ?? ""]) };
    }
    if (action === "translation-log") {
      const query = String(request.query || "").slice(0, 150).trim().toLowerCase();
      const source = String(request.source || "");
      const offset = integer(request.offset ?? 0, 0, 400);
      const limit = integer(request.limit ?? 15, 1, 100);
      const rows = [...translationLog.values()].reverse().filter(entry =>
        (!source || entry.source === source) &&
        (!query || entry.text.toLowerCase().includes(query) || entry.translated.toLowerCase().includes(query)));
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    }
    if (action === "translation-log-clear") { translationLog.clear(); return {}; }
    if (action === "translation-reload") {
      setTranslations(request.settings);
      if (request.refreshCurrent === true) refreshBufferedTranslation();
      return {};
    }
    if (action === "translation-original") {
      if (bundledTranslation()) return { showOriginal: false };
      showOriginal = request.enabled === true;
      if (showOriginal) {
        liveGeneration++;
        pendingTranslations.clear();
        attemptedTranslations.clear();
        clearTimeout(liveTimer);
        liveTimer = undefined;
      }
      refreshBufferedTranslation(translateDialogue);
      return { showOriginal };
    }
    if (action === "translation-live") {
      if (request.enabled === true && bundledTranslation()) throw new Error(t("此游戏正在使用自带的翻译插件。"));
      liveEnabled = request.enabled === true;
      liveGeneration++;
      pendingTranslations.clear();
      attemptedTranslations.clear();
      liveTranslations.clear();
      clearTimeout(liveTimer);
      liveTimer = undefined;
      return {};
    }
    if (action === "audio-play") {
      if (typeof value !== "string" || value.length > 255 || !value || /[\p{C}\\/]/u.test(value) || !g.AudioManager) {
        throw new Error(t("无效的曲目"));
      }
      if (!previewBgm) previousBgm = g.AudioManager.saveBgm();
      g.AudioManager.playBgm({ name: value, volume: 90, pitch: 100, pan: 0 });
      previewBgm = value;
      return {};
    }
    if (action === "audio-stop") {
      if (previewBgm && g.AudioManager.isCurrentBgm({ name: previewBgm })) {
        if (previousBgm?.name) g.AudioManager.replayBgm(previousBgm);
        else g.AudioManager.stopBgm();
      }
      previewBgm = "";
      previousBgm = null;
      return {};
    }
    if (action === "retry-resource") {
      if (!canRetryResource()) throw new Error(t("当前没有可重试的资源加载错误。"));
      const manager = g.SceneManager;
      if (resourceFailure && resourceFailure.scene === manager?._scene &&
          typeof manager?.resume === "function" && typeof g.Graphics?.eraseError === "function") {
        const { retry } = resourceFailure;
        resourceFailure = null;
        g.Graphics.eraseError();
        retry();
        manager.resume();
      } else {
        g.ResourceHandler.retry();
      }
      return { close: true };
    }
    if (action === "resource-fallback") {
      if (!resourceDefaults || !["missingImageFallback", "missingAudioFallback"].includes(section) || typeof value !== "boolean") {
        throw new Error(t("无效的资源补救选项。"));
      }
      resourceDefaults[section] = value;
      return {};
    }
    if (action === "overview") {
      const followers = g.$gamePlayer?.followers?.();
      const followersVisible = typeof followers?.isVisible === "function" ? Boolean(followers.isVisible()) : undefined;
      const system = g.$gameSystem;
      const gameFlags = {};
      for (const [key, suffix] of Object.entries(systemFlags)) {
        const read = system?.[`is${suffix}Enabled`];
        if (typeof read === "function") gameFlags[key] = Boolean(read.call(system));
      }
      const battle = !!g.$gameParty?.inBattle?.();
      return { ...options, framesPerSecond, ready: ready(), battle, battleInput: battle && !!g.BattleManager?.isInputting?.(),
        resourceRetry: canRetryResource(), gold: g.$gameParty?.gold?.(),
        maxGold: g.$gameParty?.maxGold?.(), maxSlots: g.DataManager?.maxSavefiles?.(),
        map: g.$gameMap?.mapId?.(), x: g.$gamePlayer?.x, y: g.$gamePlayer?.y, goldLocked: locked.has(lockedKey("gold")),
        autoSaveStatus, autoSaveInterval, previewBgm, lockCount: locked.size, gallery: gallery.status(), followersVisible,
        resourceFallback: resourceDefaults && { image: !!resourceDefaults.missingImageFallback, audio: !!resourceDefaults.missingAudioFallback },
        mapFailure: mapFailure?.scene === g.SceneManager?._scene ? mapFailure?.message : undefined, gameFlags };
    }
    if (action === "gallery") return gallery.set(value);
    if (action === "play-preset-read") return { preset: validatePlayPreset(options) };
    if (action === "play-preset-apply") {
      const preset = validatePlayPreset(request.preset);
      if (!preset) throw new Error(t("游玩方案无效"));
      options.fontOffset = 0;
      options.warnLowFps = true;
      options.experienceRate = 1;
      options.mapClick = "game";
      options.unlockChoices = false;
      options.resourceLocks = undefined;
      Object.assign(options, preset);
      refreshResourceLocks();
      boosting = false;
      updates = 0;
      if (options.stopShake) g.$gameScreen?.clearShake?.();
      return {};
    }
    if (action === "option") {
      if (section === "speed" && [0.5, 1, 1.5, 2, 3, 4, 5].includes(value)) {
        options.speed = value;
        updates = 0;
      } else if (section === "moveSpeed") {
        options.moveSpeed = integer(value, 0, 6);
      } else if (section === "fontScale") {
        options.fontScale = integer(value, 50, 175);
      } else if (section === "fontOffset") {
        options.fontOffset = integer(value, -24, 24);
      } else if (section === "experienceRate" && Number.isFinite(value) && value >= 0 && value <= 100) {
        options.experienceRate = value;
      } else if (section === "mapClick" && ["game", "off", "teleport"].includes(value)) {
        options.mapClick = value;
        g.$gameTemp?.clearDestination?.();
      } else if (section === "resourceLocks") {
        const validated = validatePlayPreset({ ...options, resourceLocks: value });
        if (!validated) throw new Error(t("无效的角色资源锁定"));
        options.resourceLocks = validated.resourceLocks;
        refreshResourceLocks();
      } else if (section === "animationMode" && ["normal", "fast", "always"].includes(value)) {
        options.animationMode = value;
      } else if (section === "boost") {
        if (!["", "Control", "Shift"].includes(request.key) || ![2, 3, 4, 5].includes(value)) throw new Error(t("无效的加速键"));
        options.boostKey = request.key;
        options.boostSpeed = value;
        boosting = false;
      } else if ([...shortcutOptions, "unlockEquip", "unlockChoices", "oneHit", "warnLowFps"].includes(section) &&
        typeof value === "boolean") {
        options[section] = value;
        if (section === "stopShake" && value) g.$gameScreen?.clearShake?.();
        if (section === "unlockChoices") {
          const scene = g.SceneManager?._scene;
          const choices = scene?._choiceListWindow ?? scene?._messageWindow?._choiceWindow;
          if (choices?.visible) choices.refresh?.();
        }
      } else throw new Error(t("无效的游戏选项"));
      return { ...options };
    }
    if (action === "map-route-stop") { stopRouteWalk(t("已停止路线导航。")); return {}; }
    needGame();
    if (action === "lock-preset-read") return { locks: [...locked.values()] };
    if (action === "lock-preset-apply") {
      const only = request.sections ?? (request.section ? [request.section] : null);
      if (only !== null && (!Array.isArray(only) || !only.length || only.length > 2 || new Set(only).size !== only.length ||
          only.some(kind => !["variables", "switches"].includes(kind)))) throw new Error(t("MTool 锁定文件类别不一致"));
      if (!lockPresetFits(request.locks, only)) throw new Error(t("锁定方案无效"));
      for (const { section, id, value } of request.locks) validateLockTarget(section, id, value);
      if (only) {
        for (const [key, entry] of locked) {
          if (only.includes(entry.section)) locked.delete(key);
        }
      } else locked.clear();
      for (const entry of request.locks) await run({ ...entry, action: "lock", enabled: true });
      return {};
    }
    if (action === "list") return list(section, request);
    if (action === "map-event-labels") {
      const events = Array.isArray(request.events) ? request.events.slice(0, 100) : [];
      return { labels: events.map(event => ({
        ...eventLabel(event.mapId, event.id, String(event.name ?? "").slice(0, 240)),
        mapLabel: catalogLabel("mapinfos", event.mapId, String(event.mapName ?? "").slice(0, 240))
      })) };
    }
    if (action === "map-toggle-event-switches") {
      if (request.mapId !== g.$gameMap.mapId()) throw new Error(t("请在当前游戏地图切换事件条件。"));
      const events = g.$gameMap.events().filter(event => !event._erased);
      return toggleEventSwitches(events, request.mapId, request.kind);
    }
    if (["event-conditions", "event-self-switches", "event-satisfy-page", "event-toggle-conditions"].includes(action)) {
      if (request.mapId !== g.$gameMap.mapId()) throw new Error(t("地图已更换，请重新查看事件。"));
      const event = g.$gameMap.event(integer(id, 1, 999999));
      if (!event || event._erased) throw new Error(t("事件已离开当前地图。"));
      if (action === "event-conditions") return { pages: eventConditions(event.event(), request.mapId, id, event) };
      if (action === "event-satisfy-page") return satisfyEventPage(event, request.page, request.mapId);
      if (action === "event-toggle-conditions") {
        return toggleEventSwitches([event], request.mapId, request.kind, request.key, id);
      }
      if (typeof value !== "boolean") throw new Error(t("请选择开关状态。"));
      for (const letter of ["A", "B", "C", "D"]) {
        g.$gameSelfSwitches.setValue([request.mapId, id, letter], value);
      }
      return {};
    }
    if (action === "stop-interpreter") {
      const interpreter = g.$gameMap._interpreter;
      if (!interpreter?.isRunning?.() || interpreter.eventId() !== id || interpreter._index !== request.index ||
          (request.token !== undefined && !runningInterpreters().some(item => item.interpreter === interpreter && item.token === request.token))) {
        throw new Error(t("事件状态已变化，请刷新后再试"));
      }
      interpreter.clear();
      return {};
    }
    if (action === "interpreter") {
      return { active: runningInterpreters().map(({ interpreter, ...entry }) => entry) };
    }
    if (action === "interpreter-commands") {
      const selected = runningInterpreters().find(item => item.token === request.token);
      if (!selected) throw new Error(t("事件状态已变化，请刷新后再试"));
      const { interpreter, index, length } = selected;
      const size = 24;
      const current = Math.min(Math.max(0, index), Math.max(0, length - 1));
      const start = request.offset === undefined ? Math.floor(current / size) * size : integer(request.offset, 0, Math.max(0, length - 1));
      const mapId = interpreter._mapId ?? g.$gameMap.mapId();
      const map = mapId === g.$gameMap.mapId() ? g.$dataMap : null;
      return { ...authoredCommands(interpreter._list, start, { mapId, map, eventId: selected.id }), index };
    }
    if (action === "interpreter-jump") {
      const selected = runningInterpreters().find(item => item.token === request.token);
      if (!selected || selected.index !== request.expectedIndex || selected.index < 0 || selected.index >= selected.length) {
        throw new Error(t("事件状态已变化，请刷新后再试"));
      }
      const { interpreter, length } = selected;
      if (typeof interpreter.jumpTo !== "function" || typeof interpreter.setWaitMode !== "function" ||
          interpreter._childInterpreter?.isRunning?.() ||
          g.SceneManager?.isSceneChanging?.() || g.$gamePlayer?.isTransferring?.() || g.$gameMessage?.isBusy?.()) {
        throw new Error(t("请先结束当前对话、传送或子事件"));
      }
      const index = integer(request.index, 0, length - 1);
      interpreter.jumpTo(index);
      interpreter._waitCount = 0;
      interpreter.setWaitMode("");
      return { close: true };
    }
    if (action === "event-page-commands") {
      const map = await selectedMap(request.mapId);
      const event = (Array.isArray(map.events) ? map.events : []).find(entry => entry?.id === id);
      const page = event?.pages?.[integer(request.page, 1, event?.pages?.length || 0) - 1];
      if (!Array.isArray(page?.list)) throw new Error(t("找不到所选事件页的指令"));
      return authoredCommands(page.list, request.offset, { mapId: request.mapId, map, eventId: id });
    }
    if (action === "common-event-commands") {
      const event = existing(g.$dataCommonEvents, id);
      if (!Array.isArray(event.list)) throw new Error(t("找不到所选公共事件的指令。"));
      return authoredCommands(event.list, request.offset);
    }
    if (action === "event-page-start" || action === "common-event-start") {
      const mapId = g.$gameMap.mapId();
      const scene = g.SceneManager?._scene;
      const readyToRun = () => g.Scene_Map && scene instanceof g.Scene_Map &&
        g.SceneManager._scene === scene && g.$gameMap.mapId() === mapId &&
        !g.SceneManager.isSceneChanging?.() && !g.$gamePlayer?.isTransferring?.() &&
        !g.$gameParty.inBattle?.() && !g.$gameMessage?.isBusy?.();
      if (!readyToRun()) throw new Error(t("请等当前游戏操作结束后再运行事件。"));
      integer(id, 1, 999999);
      let list;
      let eventId = 0;
      if (action === "common-event-start") {
        list = existing(g.$dataCommonEvents, id).list;
      } else {
        let event;
        if (request.mapId !== mapId) {
          const map = await selectedMap(request.mapId);
          if (!readyToRun()) throw new Error(t("当前地图或场景已变化，请重新选择事件。"));
          event = Array.isArray(map.events) ? map.events.find(entry => entry?.id === id) : null;
        } else {
          const current = g.$gameMap.event(id);
          if (current && !current._erased) event = current.event();
          eventId = id;
        }
        if (!Array.isArray(event?.pages)) throw new Error(t("找不到所选事件。"));
        list = event.pages[integer(request.page, 1, event.pages.length) - 1]?.list;
      }
      if (!Array.isArray(list) || !list.length) throw new Error(t("找不到所选事件的指令。"));
      const index = integer(request.index, 0, list.length - 1);
      const interpreter = g.$gameMap._interpreter;
      if (interpreter?.isRunning?.()) throw new Error(t("当前已有事件在执行。"));
      if (!interpreter?.setup) throw new Error(t("此地图缺少事件解释器。"));
      stopRouteWalk();
      interpreter.setup(list, eventId);
      interpreter._index = index;
      return { close: true };
    }
    if (action === "autosave") {
      const mode = request.mode ?? "slot";
      if (!["slot", "backup"].includes(mode)) throw new Error(t("请选择存档目标。"));
      const seconds = value === 0 ? 0 : integer(value, 30, 3600);
      const slot = mode === "slot" ? integer(request.slot, 1, g.DataManager.maxSavefiles()) : options.autoSaveSlot;
      options.autoSaveSlot = slot;
      options.autoSaveMode = mode;
      options.autoSaveSeconds = seconds;
      if (seconds) autoSaveInterval = seconds;
      nextAutoSave = options.autoSaveSeconds ? performance.now() + options.autoSaveSeconds * 1000 : 0;
      autoSaveStatus = "";
      return {};
    }
    if (action === "scene") {
      const scenes = { menu: "Scene_Menu", status: "Scene_Status", item: "Scene_Item", equip: "Scene_Equip",
        skill: "Scene_Skill", options: "Scene_Options", debug: "Scene_Debug", load: "Scene_Load", save: "Scene_Save" };
      const next = Object.hasOwn(scenes, section) && g[scenes[section]];
      if (!next || !(g.Scene_Map && g.SceneManager?._scene instanceof g.Scene_Map) || g.SceneManager.isSceneChanging?.()) {
        throw new Error(t("请在地图上打开此界面"));
      }
      g.SceneManager.push(next);
      return { close: true };
    }
    if (action === "recover-map") {
      const manager = g.SceneManager;
      if (section === "close-layer") {
        const windows = manager?._scene?._windowLayer?.children;
        if (!Array.isArray(windows) || manager.isSceneChanging?.()) throw new Error(t("当前场景没有可关闭的窗口层。"));
        for (const window of windows.slice()) {
          if ((g.Window && window instanceof g.Window) || window?._isWindow === true) window.close?.();
        }
        return {};
      }
      if (!manager?._scene || manager.isSceneChanging?.() || g.$gameParty.inBattle?.() || g.$gamePlayer.isTransferring?.()) {
        throw new Error(t("请等战斗或场景切换结束后再使用。"));
      }
      if (section === "return-map" || section === "title" || section === "pop") {
        if (section === "pop") {
          if (!manager._stack?.length) throw new Error(t("没有上一个游戏界面。"));
          manager.pop();
        } else {
          stopRouteWalk();
          const target = section === "title" ? g.Scene_Title : g.Scene_Map;
          if (!target) throw new Error(t("当前游戏缺少该界面。"));
          if (manager._scene instanceof target) return { close: true };
          manager.clearStack?.();
          manager.goto(target);
        }
        return { close: true };
      }
      if (!g.Scene_Map || !(manager._scene instanceof g.Scene_Map)) throw new Error(t("请在地图上使用该操作。"));
      if (section === "resume-error") {
        const graphics = g.Graphics;
        if (mapFailure?.scene !== manager._scene || !manager.resume ||
            (!graphics?.eraseError && !graphics?.eraseLoadingError)) throw new Error(t("没有可恢复的地图错误。"));
        const styles = mapFailure.canvas;
        mapFailure = null;
        g.Input?.clear?.();
        g.TouchInput?.clear?.();
        if (graphics.eraseError) graphics.eraseError();
        else {
          graphics._errorShowed = false;
          graphics.eraseLoadingError();
          graphics.endLoading?.();
          if (styles && graphics._canvas?.style) Object.assign(graphics._canvas.style, styles);
        }
        manager.resume();
        return { close: true };
      }
      if (section === "close-message") {
        const scene = manager._scene;
        const message = scene._messageWindow;
        if (!message?.terminateMessage && !g.$gameMessage?.clear) throw new Error(t("当前地图没有可关闭的对话窗口。"));
        const windows = message?.subWindows?.() || [scene._choiceListWindow, scene._numberInputWindow, scene._eventItemWindow];
        for (const item of windows) {
          item?.deactivate?.();
          item?.close?.();
        }
        if (message?.terminateMessage) {
          message._textState = null;
          message._waitCount = 0;
          message.pause = false;
          message.terminateMessage();
        } else g.$gameMessage.clear();
        if (scene._scrollTextWindow?._text) scene._scrollTextWindow.terminateMessage?.();
      } else if (section === "pictures" && g.$gameScreen?.clearPictures) g.$gameScreen.clearPictures();
      else if (section === "fade" && g.$gameScreen?.startFadeIn && manager._scene.startFadeIn) {
        g.$gameScreen.startFadeIn(24);
        manager._scene.startFadeIn(24, false);
      } else if (section === "forced-route") {
        stopRouteWalk();
        const chars = [...new Set([g.$gamePlayer, ...g.$gameMap.events(), ...(g.$gameMap.vehicles?.() || [])])];
        for (const character of chars) {
          if (!character?.isMoveRouteForcing?.() || !character.processRouteEnd || !character._moveRoute) continue;
          // End only the forced route and let the engine restore autonomous movement.
          character._moveRoute = { ...character._moveRoute, repeat: false };
          character.processRouteEnd();
          character._waitCount = 0;
        }
      } else throw new Error(t("当前游戏不支持该操作。"));
      return {};
    }
    if (action === "lock") {
      if (!(["gold", "variables", "switches"].includes(section) || Object.hasOwn(inventory, section)) ||
        typeof request.enabled !== "boolean") {
        throw new Error(t("此项无法锁定"));
      }
      const key = lockedKey(section, id);
      if (request.enabled) {
        locked.delete(key);
        await run({ ...request, action: "set" });
        let actual;
        if (section === "gold") actual = g.$gameParty.gold();
        else if (Object.hasOwn(inventory, section)) actual = g.$gameParty.numItems(g[inventory[section]][id]);
        else actual = copyLockVariable((section === "variables" ? g.$gameVariables : g.$gameSwitches).value(id));
        locked.set(key, { section, id: section === "gold" ? 0 : id, value: actual });
      } else {
        locked.delete(key);
      }
      return {};
    }
    if (action === "heal") {
      g.$gameParty.members().forEach(member => member.recoverAll());
      return {};
    }
    if (action === "followers") {
      const followers = g.$gamePlayer.followers?.();
      if (typeof value !== "boolean" || !followers?.isVisible || !g.$gamePlayer.showFollowers || !g.$gamePlayer.hideFollowers) {
        throw new Error(t("当前游戏无法调整跟随者。"));
      }
      if (value) g.$gamePlayer.showFollowers();
      else g.$gamePlayer.hideFollowers();
      followers.refresh?.();
      return {};
    }
    if (action === "game-system-flag") {
      if (!Object.hasOwn(systemFlags, section) || typeof value !== "boolean") throw new Error(t("游戏设置无效。"));
      const method = `${value ? "enable" : "disable"}${systemFlags[section]}`;
      const system = g.$gameSystem;
      if (typeof system[method] !== "function") throw new Error(t("当前游戏无法修改此设置。"));
      system[method]();
      return {};
    }
    if (action === "map-preview") {
      const map = await selectedMap(id);
      const active = currentMapMarkers(id);
      const events = active?.events ||
        (Array.isArray(map.events) ? map.events : []).filter(Boolean).slice(0, 1000)
          .map(event => ({ id: event.id, x: event.x, y: event.y, name: event.name }));
      const values = routeState();
      const eventTiles = active ? null : routePlanner.tileEvents(map, id, values.read);
      const system = g.$dataSystem;
      const start = system?.startMapId === id && Number.isSafeInteger(system.startX) && Number.isSafeInteger(system.startY) &&
        system.startX >= 0 && system.startX < map.width && system.startY >= 0 && system.startY < map.height
        ? [system.startX, system.startY] : null;
      return { width: map.width, height: map.height, events, position: active?.position ?? null, drawTiles: Boolean(mapImages.supports(map)),
        start, passable: mapPassability(map, Boolean(active), eventTiles), transfers: mapTransfers(map, id, Boolean(active), values) };
    }
    if (action === "map-event-list") {
      const map = await selectedMap(id);
      const live = id === g.$gameMap.mapId();
      const query = String(request.query || "").slice(0, 100).trim().normalize("NFC").toLowerCase();
      const point = request.x !== undefined || request.y !== undefined
        ? [integer(request.x, 0, map.width - 1), integer(request.y, 0, map.height - 1)]
        : null;
      const rows = (map.events || []).flatMap(event => {
        if (!Number.isSafeInteger(event?.id) || event.id < 1 || !Number.isInteger(event.x) || !Number.isInteger(event.y)) return [];
        const current = live ? g.$gameMap.event(event.id) : null;
        const x = current?.x ?? event.x;
        const y = current?.y ?? event.y;
        if (point && (x !== point[0] || y !== point[1] || current?._erased)) return [];
        const label = eventLabel(id, event.id, String(event.name || "").slice(0, 160));
        const note = String(event.note || "").slice(0, 600);
        if (query && !`${event.id} ${label.name} ${label.translatedName ?? ""} ${note}`.normalize("NFC").toLowerCase().includes(query)) return [];
        return [{ id: event.id, ...label, note, x, y,
          pages: Array.isArray(event.pages) ? event.pages.length : 0,
          pageLengths: Array.isArray(event.pages) ? event.pages.map(page => page?.list?.length ?? 0) : [],
          ...(current && Number.isInteger(current._pageIndex) ? { page: current._pageIndex + 1 } : {}),
          ...(current ? { erased: current._erased === true } : {}),
          ...(request.includeConditions === true ? { pageConditions: eventConditions(event, id, event.id, current) } : {}) }];
      });
      const offset = integer(request.offset ?? 0, 0, 999999);
      return { events: request.all === true ? rows : rows.slice(offset, offset + 30), total: rows.length };
    }
    if (action === "map-image") return mapImages.render(await selectedMap(id));
    if (action === "map-arrivals") return findMapArrivals(id, request.offset);
    if (action === "map-markers") {
      const markers = currentMapMarkers(id);
      if (markers && request.transfers && g.$dataMap) markers.transfers = mapTransfers(g.$dataMap, id, true);
      return markers;
    }
    if (action === "map-route") return planMapRoute(id);
    if (action === "map-route-walk") return walkToRouteEntrance(request.token, request.follow === true);
    if (action === "battle") {
      if (!g.$gameParty.inBattle() || !g.BattleManager?.isInputting?.()) throw new Error(t("请在战斗指令界面使用"));
      if (value === "win") {
        g.$gameTroop.members().forEach(enemy => enemy.setHp(0));
        g.BattleManager.processVictory();
      } else if (value === "lose") g.BattleManager.processDefeat();
      else if (value === "abort") g.BattleManager.abort();
      else if (["enemies-one", "enemies-full", "party-one", "party-zero"].includes(value)) {
        const targets = value.startsWith("enemies") ? g.$gameTroop.members().filter(enemy => enemy.isAppeared?.() !== false) :
          g.$gameParty.battleMembers();
        for (const battler of targets) {
          battler.setHp(value === "enemies-full" ? battler.mhp : value === "party-zero" ? 0 : 1);
        }
      } else throw new Error(t("无效的战斗操作"));
      return {};
    }
    if (action === "save") {
      if (g.$gameParty.inBattle()) throw new Error(t("请在地图上保存进度"));
      await saveGame(integer(value, 1, g.DataManager.maxSavefiles()));
      return {};
    }
    if (action === "transfer" || action === "transfer-variables") {
      if (g.$gameParty.inBattle()) throw new Error(t("请在地图上使用传送"));
      const destination = action === "transfer" ? { mapId: id, x: request.x, y: request.y } : variableDestination(request.variableIds);
      if (!destination) throw new Error(t("当前变量没有指向有效的地图坐标"));
      const map = await selectedMap(destination.mapId);
      const x = integer(destination.x, 0, map.width - 1);
      const y = integer(destination.y, 0, map.height - 1);
      g.$gamePlayer.reserveTransfer(destination.mapId, x, y, 0, 0);
      return {};
    }
    if (action === "event-transfer") {
      if (g.$gameParty.inBattle()) throw new Error(t("请在地图上使用传送"));
      if (request.mapId !== g.$gameMap.mapId()) throw new Error(t("地图已更换，请重新查看事件。"));
      const event = g.$gameMap.event(integer(id, 1, 999999));
      if (!event) throw new Error(t("事件已离开当前地图"));
      g.$gamePlayer.reserveTransfer(g.$gameMap.mapId(), event.x, event.y, 0, 0);
      return {};
    }
    if (action === "common-event") {
      if (g.$gameParty.inBattle() || g.$gameMap.isEventRunning?.()) throw new Error(t("请等待当前事件或战斗结束"));
      existing(g.$dataCommonEvents, id);
      g.$gameTemp.reserveCommonEvent(id);
      return {};
    }
    if (action === "inventory-delta") {
      if (!Object.hasOwn(inventory, section) || ![-100, -1, 1, 100].includes(value)) throw new Error(t("无效的数量调整"));
      if (locked.has(lockedKey(section, id))) throw new Error(t("请先解除此项目的锁定"));
      const item = existing(g[inventory[section]], id);
      g.$gameParty.gainItem(item, value, false);
      return { value: g.$gameParty.numItems(item) };
    }
    if (action !== "set") throw new Error(t("无效的游戏操作"));
    if (section === "gold") {
      const party = g.$gameParty;
      const actual = integer(value, 0, party.maxGold());
      const entry = locked.get(lockedKey("gold"));
      if (entry) entry.value = actual;
      party.gainGold(actual - party.gold());
    } else if (section === "variables" || section === "switches") {
      integer(id, 1, (g.$dataSystem?.[section]?.length || 0) - 1);
      const target = section === "variables" ? g.$gameVariables : g.$gameSwitches;
      const prepared = typeof value === "number" ? Math.floor(value) : value;
      const actual = copyLockVariable(prepared);
      if (section === "switches" ? typeof actual !== "boolean" : actual === undefined) {
        throw new Error(t("无效的变量或开关值"));
      }
      const entry = locked.get(lockedKey(section, id));
      if (entry) entry.value = actual;
      target.setValue(id, actual);
    } else if (section === "selfSwitches") {
      if (!g.$gameMap.event(id) || !["A", "B", "C", "D"].includes(request.letter) || typeof value !== "boolean") {
        throw new Error(t("无效的独立开关"));
      }
      g.$gameSelfSwitches.setValue([g.$gameMap.mapId(), id, request.letter], value);
    } else if (Object.hasOwn(inventory, section)) {
      const party = g.$gameParty;
      const item = existing(g[inventory[section]], id);
      const actual = integer(value, 0, party.maxItems(item));
      const entry = locked.get(lockedKey(section, id));
      if (entry) entry.value = actual;
      party.gainItem(item, actual - party.numItems(item));
    } else if (section === "actors") {
      const member = actor(id);
      if (request.field === "name" || request.field === "nickname") {
        if (typeof value !== "string" || value.length > 100 || /[\r\n\x00]/.test(value)) throw new Error(t("角色名称长度或格式无效"));
        if (request.field === "name") {
          member.setName(value);
          g.$gamePlayer?.refresh?.();
        } else member.setNickname(value);
        return {};
      }
      if (!Object.hasOwn(actorFields, request.field)) throw new Error(t("无效的角色属性"));
      member[actorFields[request.field]](integer(value, request.field === "level" ? 1 : 0, Number.MAX_SAFE_INTEGER), false);
    } else if (section === "parameters") {
      const member = actor(request.actor);
      const param = integer(id, 0, 7);
      setActorParameter(member, param, value, request.field);
    } else if (section === "classes") {
      existing(g.$dataClasses, id);
      if (g.$gameParty.inBattle()) throw new Error(t("请在地图上更换职业"));
      const keepExp = request.keepExp ?? true;
      if (typeof keepExp !== "boolean") throw new Error(t("请选择是否保留当前经验"));
      actor(request.actor).changeClass(id, keepExp);
    } else if (section === "skills") {
      existing(g.$dataSkills, id);
      const member = actor(request.actor);
      if (typeof value !== "boolean") throw new Error(t("请选择学习或遗忘"));
      if (value) member.learnSkill(id);
      else member.forgetSkill(id);
    } else if (section === "states") {
      const state = existing(g.$dataStates, id);
      const member = actor(request.actor);
      if (typeof value !== "boolean") throw new Error(t("请选择添加或移除状态"));
      if (value && state.removeAtBattleEnd === true && !g.$gameParty.inBattle()) throw new Error(t("此状态只能在战斗中添加"));
      if (value) member.addState(id);
      else member.removeState(id);
    } else if (section === "formation") {
      existing(g.$dataActors, id);
      const party = g.$gameParty;
      if (party.inBattle()) throw new Error(t("请在地图上调整队伍"));
      const members = party.members();
      if (typeof value === "boolean") {
        if (value) party.addActor(id);
        else if (members.length > 1) party.removeActor(id);
        else throw new Error(t("请至少保留一位队伍成员"));
      } else {
        const current = members.findIndex(member => member.actorId() === id);
        if (current < 0) throw new Error(t("角色不在当前队伍中"));
        party.swapOrder(current, integer(value, 1, members.length) - 1);
      }
    } else {
      throw new Error(t("无此工具"));
    }
    return {};
  }
  return { run, install, setTouchKeys, setShortcuts, setGamepadAxes, rememberPluginDialogue, rememberCatalogNames,
    setResourceFallback(config) { resourceDefaults = config; },
    setBundledTranslation(read) { bundledTranslation = read; }, setCustomFont(family) { customFont = family; } };
}
