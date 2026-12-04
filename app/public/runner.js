(() => {
  "use strict";
  const postReady = () => parent.postMessage({ type: "rpg-runner-ready" }, "*");
  addEventListener("message", function initialize(event) {
    if (event.source !== parent || event.data?.type !== "rpg-start" || !event.ports[0]) return;
    removeEventListener("message", initialize);
    run(event.data, event.ports[0]).catch(error => {
      event.ports[0].postMessage({ type: "error", message: String(error.message || error) });
      document.body.textContent = formatMessage(event.data.messages, "游戏启动失败。");
    });
  });
  postReady();

  async function run(config, port) {
    let messages = config.messages;
    const t = (key, values) => formatMessage(messages, key, values);
    document.documentElement.lang = config.locale || "zh-CN";
    let number = 0;
    const pending = new Map();
    const textFilters = createMCenterTextFilters();
    const pluginDialogue = createPluginDialogueTools();
    const talkDecoder = new TextDecoder();
    let externMessage;
    let configuredPlugins = [];
    const stagedTranslation = new Map();
    let recognizedTranslationScript = false;
    let bundledTranslation = null;
    const skippedTranslationPlugins = new Set();
    const consoleHistory = [];
    function consoleText(value) {
      try {
        const formatted = typeof value === "string" ? value : value instanceof Error ? `${value.name}: ${value.message}` :
          JSON.stringify(value) ?? String(value);
        return formatted.slice(0, 1200);
      } catch {
        return typeof value === "object" ? t("[对象]") : t("[无法显示]");
      }
    }
    function captureConsole(level, args) {
      consoleHistory.push({ level, text: args.slice(0, 8).map(consoleText).join(" ").slice(0, 1200) });
      if (consoleHistory.length > 100) consoleHistory.shift();
    }
    for (const level of ["log", "info", "warn", "error"]) {
      const original = console[level].bind(console);
      console[level] = (...args) => {
        captureConsole(level, args);
        original(...args);
      };
    }
    const tools = createRuntimeTools(window, async id =>
      JSON.parse(new TextDecoder().decode((await raw(mapFile(id))).bytes)), slot => saves.save(slot), config.translations,
    async texts => (await rpc("translate-live", { texts })).translations, () => port.postMessage({ type: "tools-open" }),
    config.timedAutoSave, config.fontFamily, (message, active) => port.postMessage({ type: "route-notice", message, active }),
    fps => port.postMessage({ type: "performance-notice", fps }),
    ({ contents, global, config, mapName, playtime }) => rpc("snapshot-auto", { contents, global, config, mapName, playtime }), t);
    tools.setShortcuts(config.controls);
    tools.setGamepadAxes(config.controls);
    tools.setBundledTranslation(() => bundledTranslation);
    tools.setResourceFallback(config);
    const rpc = (type, data) => new Promise((resolve, reject) => {
      const id = ++number;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(t("请求超时")));
      }, 30000);
      pending.set(id, { resolve, reject, timer });
      port.postMessage({ id, type, ...data });
    });
    port.onmessage = ({ data }) => {
      if (data?.type === "app-language") {
        messages = data.messages;
        document.documentElement.lang = data.locale;
        return;
      }
      if (data?.type === "touch-controls") {
        tools.setTouchKeys(data.keys, data.reset === true);
        return;
      }
      if (data?.type === "tools-request") {
        const task = Promise.resolve().then(() => {
          switch (data.request?.action) {
            case "mcenter-script": return runMCenterScript(data.request.script);
            case "game-console-log": return { rows: consoleHistory.slice() };
            case "game-console-clear": consoleHistory.length = 0; return { rows: [] };
            case "game-console-run": return runGameConsole(data.request.source);
            case "mcenter-text-status": return { filters: textFilters.size };
            case "mcenter-text-filter": return textFilters.apply(data.request.texts);
            case "translation-reload":
              textFilters.retain(data.request.settings?.mcenterFilterIds || []);
              return tools.run(data.request);
            case "map-cache-status": return mapCache.status();
            case "map-cache-start": return mapCache.start([...new Set((window.$dataMapInfos || []).flatMap(map =>
              Number.isSafeInteger(map?.id) && map.id > 0 && map.id <= 999999 ? [mapFile(map.id)] : []))]);
            case "map-cache-stop": return mapCache.stop();
            case "map-cache-clear": return mapCache.clear();
            case "raw-metadata": return saves.applyMetadata(data.request.component, data.request.contents);
            case "raw-metadata-batch": return saves.applyMetadataBatch(data.request.parts);
            default: return tools.run(data.request);
          }
        });
        void task.then(result => {
          port.postMessage({ type: "tools-response", requestId: data.requestId, result });
        }, error => {
          port.postMessage({ type: "tools-response", requestId: data.requestId, error: String(error.message || error) });
        });
        return;
      }
      const call = pending.get(data.id);
      if (!call) return;
      pending.delete(data.id);
      clearTimeout(call.timer);
      if (data.error) call.reject(new Error(data.error));
      else call.resolve(data);
    };
    const report = message => port.postMessage({ type: "error", message: String(message) });
    addEventListener("error", event => {
      if (event.message) { captureConsole("error", [event.message]); report(event.message); }
    });
    addEventListener("unhandledrejection", event => {
      captureConsole("error", [event.reason]);
      report(event.reason?.message || event.reason);
    });

    async function runGameConsole(source) {
      if (typeof source !== "string" || !source.trim() || source.length > 16 * 1024) throw new Error(t("请输入游戏脚本。"));
      captureConsole("input", [source]);
      let timer;
      try {
        const result = await Promise.race([
          Promise.resolve().then(() => (0, eval)(`${source}\n//# sourceURL=GameConsole.js`)),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(t("脚本等待结果超时。"))), 3000);
          })
        ]);
        if (result !== undefined) captureConsole("result", [result]);
      } catch (failure) {
        captureConsole("error", [failure]);
      } finally {
        clearTimeout(timer);
      }
      return { rows: consoleHistory.slice() };
    }

    const installedMCenterPlugins = new Set();
    let mcenterKeymapper;
    let mcenterQuickSave;

    async function installMCenterQuickSave(script, sourceName) {
      const keys = new Set(["QuickSaveSystem_slot", "QuickSave_Tags", "STWS"]);
      const { data } = await rpc("mcenter-quick-save", {});
      const stored = new Map(Object.entries(data || {}).filter(([key, value]) => keys.has(key) && typeof value === "string"));
      let writes = Promise.resolve();
      const local = Object.freeze({
        getItem(key) { return stored.get(key) ?? null; },
        setItem(key, value) {
          if (!keys.has(key) || typeof value !== "string" || value.length > 256 * 1024) return;
          stored.set(key, value);
          writes = writes.catch(() => {}).then(() => rpc("mcenter-quick-save", { key, value }));
          void writes.catch(error => report(t("快速存读档设置保存失败 · {arg1}", { arg1: error.message })));
        }
      });
      let activeDialog;
      function ask(message, defaultValue) {
        if (activeDialog) return Promise.resolve(null);
        const dialog = document.createElement("dialog");
        dialog.style.cssText = "max-inline-size:min(28rem,85vw);box-sizing:border-box;border:1px solid #64748b;border-radius:.5rem;padding:1rem;background:#fff;color:#17212f;font:1rem system-ui";
        const title = document.createElement("p");
        title.id = "mcenter-quick-save-question";
        title.textContent = message;
        dialog.setAttribute("aria-labelledby", title.id);
        dialog.append(title);
        let field;
        if (defaultValue !== undefined) {
          field = document.createElement("input");
          field.maxLength = 160;
          field.value = defaultValue;
          field.setAttribute("aria-labelledby", title.id);
          dialog.append(field);
        }
        const actions = document.createElement("div");
        actions.style.cssText = "display:flex;justify-content:flex-end;gap:.5rem;margin-block-start:1rem";
        for (const [label, result] of [["取消", "cancel"], ["确定", "accept"]]) {
          const button = document.createElement("button");
          button.textContent = label;
          button.type = "button";
          button.addEventListener("click", () => dialog.close(result));
          actions.append(button);
        }
        dialog.append(actions);
        dialog.addEventListener("keydown", event => {
          event.stopPropagation();
          if (event.key === "Enter" && event.target === field) {
            event.preventDefault();
            dialog.close("accept");
          }
        });
        activeDialog = dialog;
        document.body.append(dialog);
        dialog.showModal();
        field?.select();
        return new Promise(resolve => dialog.addEventListener("close", () => {
          const value = dialog.returnValue === "accept" ? field ? field.value : true : null;
          activeDialog = undefined;
          dialog.remove();
          resolve(value);
        }, { once: true }));
      }
      // This mode is selected only for the supported fingerprint. Keep its key bindings and UI.
      const code = script.code.replace(/function (loadTagSlot|hsmk|htk)\(/g, "async function $1(")
        .replace(/\b(prompt|confirm)\(/g, "await $1(")
        .replace("function okd(e) {", "function okd(e) { if (isDialogOpen()) return;")
        .replace("var nn = await prompt(", "clearTimeout(pt); var nn = await prompt(");
      new Function("localStorage", "prompt", "confirm", "isDialogOpen", "require", `${code}${sourceName}`)(
        local, ask, ask, () => Boolean(activeDialog), undefined
      );
    }

    async function runMCenterScript(script) {
      if (typeof script?.id !== "string" || !/^[1-9]\d{0,15}$/.test(script.id) ||
          typeof script.code !== "string" || !script.code.length || script.code.length > 96 * 1024) {
        throw new Error(t("MCenter 脚本无效"));
      }
      const sourceName = `\n//# sourceURL=MCenter-${script.id}.js`;
      const messages = [];
      if (script.mode === "quick-save") {
        mcenterQuickSave ??= installMCenterQuickSave(script, sourceName);
        try { await mcenterQuickSave; }
        catch (error) { mcenterQuickSave = undefined; throw error; }
        return { messages };
      }
      if (script.mode === "keymapper") {
        mcenterKeymapper ??= (async () => {
          const key = "KeyBind_keybinds_game.json";
          const { data } = await rpc("mcenter-keymapper", {});
          let stored = data === null ? null : JSON.stringify(data);
          let writes = Promise.resolve();
          const local = Object.freeze({
            getItem(name) { return name === key ? stored : null; },
            setItem(name, value) {
              if (name !== key || typeof value !== "string" || new TextEncoder().encode(value).length > 64 * 1024) return;
              stored = value;
              writes = writes.catch(() => {}).then(() => rpc("mcenter-keymapper", { data: value }));
              void writes.catch(error => console.warn(t("MCenter 按键设置保存失败"), error.message));
            }
          });
          new Function("localStorage", `${script.code}${sourceName}`)(local);
        })();
        try { await mcenterKeymapper; }
        catch (error) { mcenterKeymapper = undefined; throw error; }
        return { messages };
      }
      if (script.mode === "plugin") {
        const name = script.plugin;
        const manager = window.PluginManager;
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(name) || !manager?.parameters || !manager?.setParameters) {
          throw new Error(t("当前游戏无法载入插件。"));
        }
        const key = name.toLowerCase();
        if (installedMCenterPlugins.has(key) || manager._scripts?.some(item => item.toLowerCase() === key)) {
          return { messages: [t("已载入 {arg1}", { arg1: name })] };
        }
        const defaults = pluginDefaults(script.code);
        const existing = manager.parameters(name);
        manager.setParameters(name, { ...defaults, ...existing });
        try {
          await execute({ code: script.code, virtualPath: `js/plugins/${name}.js` });
        } catch (error) {
          manager.setParameters(name, existing);
          throw error;
        }
        installedMCenterPlugins.add(key);
        return { messages };
      }
      if (script.mode === "dialogue") return { close: true, openDialogue: true, messages };
      if (script.mode === "speed") {
        await tools.run({ action: "option", section: "speed", value: 5 });
        return { messages: [t("游戏速度已设为 5×")] };
      }
      if (script.mode === "command") {
        if (!["save", "load"].includes(script.scene)) throw new Error(t("MCenter 命令无效"));
        const result = await tools.run({ action: "scene", section: script.scene });
        return { ...result, messages };
      }
      if (script.mode === "text") {
        await textFilters.install(script.id, `${script.code}${sourceName}`);
        return { messages };
      }
      if (script.mode === "bridge" || script.mode === "hybrid") {
        async function v8Eval(source) {
          if (typeof source !== "string" || source.length > 96 * 1024) throw new Error(t("MCenter 游戏脚本参数无效"));
          const result = await (0, eval)(`${source}\n//# sourceURL=MCenter-${script.id}-game.js`);
          return result === undefined ? undefined : JSON.parse(JSON.stringify(result));
        }
        const notify = value => {
          const message = String(value ?? "").slice(0, 300);
          if (message && messages.length < 4) messages.push(message);
        };
        const names = ["v8Eval", "alert", "showToast", "source"];
        const args = [v8Eval, notify, notify, `${script.code}${sourceName}`];
        if (script.mode === "hybrid") {
          const unavailable = async () => { throw new Error(t("当前游戏没有 RGSS 环境。")); };
          names.push("RGSSEval", "RGSS");
          args.push(unavailable, unavailable);
        }
        const wrapper = new Function(...names, `return eval(source);`);
        let timer;
        try {
          await Promise.race([
            Promise.resolve(wrapper(...args)),
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error(t("MCenter 脚本运行超时"))), 3000);
            })
          ]);
        } finally {
          clearTimeout(timer);
        }
      } else {
        (0, eval)(`${script.code}${sourceName}`);
      }
      return { messages };
    }

    function pluginDefaults(code) {
      const params = Object.create(null);
      const header = /\/\*:(?![a-zA-Z])([\s\S]*?)\*\//.exec(code)?.[1] || "";
      let key, continuation;
      for (const line of header.split(/\r?\n/)) {
        const text = line.replace(/^\s*\*?\s?/, "").trimEnd();
        const param = /^@param\s+(.+)$/.exec(text);
        const fallback = /^@default(?:\s+(.*))?$/.exec(text);
        if (param) key = param[1].trim();
        if (text.startsWith("@") || !text) continuation = false;
        if (fallback && key) {
          params[key] = fallback[1] || "";
          continuation = true;
        } else if (continuation) {
          params[key] += `\n${text}`;
        }
      }
      return params;
    }

    const entryUrl = new URL(config.entry.split("/").map(encodeURIComponent).join("/"), "https://game.invalid/");
    let base = entryUrl;
    const nativeFetch = window.fetch.bind(window);
    function relative(value, from = base) {
      const url = new URL(String(value), from);
      if (url.origin !== base.origin || url.username || url.password) throw new Error(t("游戏请求了外部资源"));
      return decodeURIComponent(url.pathname.slice(1));
    }
    const mapFile = id => relative(`data/Map${String(id).padStart(3, "0")}.json`);
    const mapCache = createMapCache(file => rpc("asset", { file, prefetch: "map" }));
    const reportedFallbacks = new Set();
    function encodeReplacement(bytes, mime, encrypted) {
      if (!encrypted) return { bytes: bytes.buffer, mime };
      const key = window.$dataSystem?.encryptionKey;
      if (typeof key !== "string" || !/^[\da-f]{32}$/i.test(key)) return null;
      const wrapped = new Uint8Array(16 + bytes.length);
      wrapped.set([0x52, 0x50, 0x47, 0x4d, 0x56, 0, 0, 0, 0, 3, 1, 0, 0, 0, 0, 0]);
      wrapped.set(bytes, 16);
      for (let offset = 0; offset < 16; offset++) wrapped[16 + offset] ^= parseInt(key.slice(offset * 2, offset * 2 + 2), 16);
      return { bytes: wrapped.buffer, mime: "application/octet-stream" };
    }
    function replacementImage(file) {
      if (!config.missingImageFallback ||
          !/(?:^|\/)img\/(?:pictures|titles[12]|parallaxes|battlebacks[12]|enemies|sv_enemies|animations)\/.+\.(?:png_?|rpgmvp|jpe?g|webp)$/i.test(file)) {
        return null;
      }
      const image = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg=="),
        char => char.charCodeAt(0));
      return encodeReplacement(image, "image/png", /\.(?:png_|rpgmvp)$/i.test(file));
    }
    function replacementAudio(file) {
      if (!config.missingAudioFallback ||
          !/(?:^|\/)audio\/(?:bgm|bgs|me|se)\/.+\.(?:ogg_?|m4a_?|rpgmvo|rpgmvm|mp3|wav|opus|flac)$/i.test(file)) return null;
      const samples = 400;
      const rate = 8000;
      const pcm = new Uint8Array(44 + samples * 2);
      pcm.set(new TextEncoder().encode("RIFF"));
      pcm.set(new TextEncoder().encode("WAVEfmt "), 8);
      pcm.set(new TextEncoder().encode("data"), 36);
      const view = new DataView(pcm.buffer);
      view.setUint32(4, pcm.length - 8, true);
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, rate, true);
      view.setUint32(28, rate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      view.setUint32(40, samples * 2, true);
      return encodeReplacement(pcm, "audio/wav", /\.(?:ogg_|m4a_|rpgmvo|rpgmvm)$/i.test(file));
    }
    const isMToolTranslationPlugin = name => /^(?:mtool_translator|MToolTranslator)$/i.test(name);
    async function raw(file) {
      let asset;
      try { asset = await (mapCache.get(file) ?? rpc("asset", { file })); }
      catch (error) {
        if (error.message !== "missing") throw error;
        const image = replacementImage(file);
        asset = image || replacementAudio(file);
        if (!asset) throw error;
        if (!reportedFallbacks.has(file) && reportedFallbacks.size < 12) {
          reportedFallbacks.add(file);
          const format = image ? t("缺失图片已使用透明占位") : t("缺失音频已使用静音占位");
          report(`${format} ${file.slice(-160)}`);
        }
      }
      if (/(?:^|\/)js\/plugins\.js$/i.test(file) && asset.bytes.byteLength <= pluginDialogue.limit) {
        const manifest = talkDecoder.decode(asset.bytes);
        configuredPlugins = pluginDialogue.configuredPlugins(manifest);
        const messageFile = pluginDialogue.externMessageFile(configuredPlugins);
        externMessage = messageFile ? file.slice(0, -"js/plugins.js".length) + messageFile : null;
      }
      if (/(?:^|\/)js\/plugins\/.+\.js$/i.test(file) && asset.bytes.byteLength <= pluginDialogue.limit) {
        const name = file.split("/").at(-1).slice(0, -3);
        const plugin = configuredPlugins.find(item => item.name.toLowerCase() === name.toLowerCase());
        if (plugin) {
          const source = talkDecoder.decode(asset.bytes);
          const jtJson = /^JtJsonTranslationManager(?:\.(?:Broader|Comprehensive|Faster))?$/i.test(name) ||
            (source.includes("JtJsonTranslationManager") && source.includes("window.TranslationManager") &&
              source.includes("translateCommonData") && source.includes("translateDataMap"));
          const mtool = isMToolTranslationPlugin(name) ||
            (/\bwindow\.MToolTranslator\s*=/.test(source) && /\btranslate\b/.test(source));
          if (config.preferLibraryTranslation && (jtJson || mtool)) {
            skippedTranslationPlugins.add(name);
            return { bytes: new ArrayBuffer(0), mime: "text/javascript" };
          }
          if (jtJson) {
            recognizedTranslationScript = true;
            const originalName = /PluginManager\.parameters\(\s*['"]JtJsonTranslationManager['"]\s*\)/i.test(source);
            const settings = originalName ? configuredPlugins.find(item => /^JtJsonTranslationManager$/i.test(item.name)) : plugin;
            const dictionary = pluginDialogue.bundledTranslationFile(settings);
            if (dictionary && !stagedTranslation.size) {
              const location = relative(dictionary);
              let prepared = null;
              try {
                const result = await rpc("asset", { file: location });
                if (result.bytes.byteLength <= 24 * 1024 * 1024) {
                  const text = talkDecoder.decode(result.bytes);
                  const data = JSON.parse(text);
                  if (data && typeof data === "object" && !Array.isArray(data) &&
                      Object.values(data).some(value => typeof value === "string" && value)) {
                    prepared = { text, mime: result.mime };
                  }
                }
              } catch { /* The plugin receives a normal 404 for an unavailable dictionary. */ }
              stagedTranslation.set(location, prepared);
            }
          }
        }
      }
      if (file === externMessage && asset.bytes.byteLength <= pluginDialogue.limit) {
        pluginDialogue.visitExternMessage(pluginDialogue.decodeCsv(asset.bytes), tools.rememberPluginDialogue);
      }
      const catalog = /(?:^|\/)data\/(Items|Weapons|Armors|System|MapInfos|CommonEvents|Classes|States|Skills|Map(\d+))\.json$/i.exec(file);
      if (catalog && asset.bytes.byteLength <= 24 * 1024 * 1024 &&
          file === relative(`data/${catalog[1]}.json`)) {
        try {
          const data = JSON.parse(talkDecoder.decode(asset.bytes));
          tools.rememberCatalogNames(catalog[2] ? `map:${Number(catalog[2])}` : catalog[1].toLowerCase(),
            catalog[2] ? data.events : data);
        }
        catch { /* The engine reports malformed database files. */ }
      }
      return asset;
    }
    const startup = new Set();
    let booting = true;
    function track(promise) {
      if (booting) {
        startup.add(promise);
        const cleanup = () => startup.delete(promise);
        void promise.then(cleanup, cleanup);
      }
      return promise;
    }
    const gameFetch = async (input, options = {}) => {
      const url = input?.url || String(input);
      if (/^(blob|data):/.test(url)) return nativeFetch(input, options);
      if ((options.method || input?.method || "GET").toUpperCase() !== "GET") throw new Error(t("游戏只可读取资源"));
      try {
        const file = relative(url);
        const asset = await raw(file);
        if (pluginDialogue.matches(file) && asset.bytes.byteLength <= pluginDialogue.limit) {
          pluginDialogue.visit(talkDecoder.decode(asset.bytes), tools.rememberPluginDialogue);
        }
        return new Response(asset.bytes, { headers: { "content-type": asset.mime } });
      } catch {
        return new Response(null, { status: 404 });
      }
    };
    window.fetch = gameFetch;
    class AssetRequest extends EventTarget {
      readyState = 0;
      status = 0;
      response = null;
      responseType = "";
      responseText = "";
      #controller;
      #headers;
      #charset;
      #prepared;
      #notify(name) {
        const event = new Event(name);
        this.dispatchEvent(event);
        this[`on${name}`]?.call(this, event);
      }
      open(method, url, async = true) {
        if (String(method).toUpperCase() !== "GET") throw new Error(t("游戏只可读取资源"));
        this.#prepared = undefined;
        if (!async) {
          const location = relative(String(url));
          if (!stagedTranslation.has(location)) throw new Error(t("游戏仅支持异步读取资源"));
          this.#prepared = stagedTranslation.get(location);
        }
        this.url = url;
        this.#charset = undefined;
        this.readyState = 1;
        this.#notify("readystatechange");
      }
      overrideMimeType(mimeType) {
        this.#charset = /(?:^|;)\s*charset\s*=\s*["']?([a-z0-9._-]{1,35})/i.exec(String(mimeType))?.[1];
      }
      setRequestHeader() {}
      getResponseHeader(name) { return this.#headers?.get(name) || null; }
      abort() { this.#controller?.abort(); }
      send() {
        if (this.#prepared !== undefined) {
          // This synchronous compatibility path uses already-authorized bytes.
          const asset = this.#prepared;
          this.status = asset ? 200 : 404;
          this.#headers = new Headers({ "content-type": asset?.mime || "application/json" });
          this.responseText = asset?.text || "";
          this.response = this.responseType === "json" ? JSON.parse(this.responseText || "null") : this.responseText;
          this.readyState = 4;
          this.#notify("readystatechange");
          this.#notify("load");
          this.#notify("loadend");
          return;
        }
        void track(this.#send());
      }
      async #send() {
        const controller = this.#controller = new AbortController();
        try {
          const response = await gameFetch(this.url, { signal: controller.signal });
          if (controller.signal.aborted) return;
          this.status = response.status;
          this.#headers = response.headers;
          switch (this.responseType) {
            case "arraybuffer": this.response = await response.arrayBuffer(); break;
            case "blob": this.response = await response.blob(); break;
            case "json": this.response = response.ok ? await response.json() : null; break;
            default: {
              let decoder;
              if (this.#charset) {
                try { decoder = new TextDecoder(this.#charset); }
                catch { /* Use the default UTF-8 decoding for unknown labels. */ }
              }
              this.response = this.responseText = decoder ? decoder.decode(await response.arrayBuffer()) : await response.text();
            }
          }
          this.readyState = 4;
          this.#notify("readystatechange");
          this.#notify("load");
        } catch {
          this.readyState = 4;
          this.#notify("readystatechange");
          this.#notify("error");
        } finally {
          this.#notify("loadend");
        }
      }
    }
    for (const [key, value] of Object.entries({ UNSENT: 0, OPENED: 1, HEADERS_RECEIVED: 2, LOADING: 3, DONE: 4 })) {
      AssetRequest[key] = AssetRequest.prototype[key] = value;
    }
    window.XMLHttpRequest = AssetRequest;

    const cache = new Map();
    function blobUrl(value, from = base, fallbackMime) {
      if (/^(blob|data):/.test(String(value))) return Promise.resolve(String(value));
      const file = relative(value, from);
      const key = `${file}\0${fallbackMime || ""}\0${Number(!!config.missingImageFallback)}${Number(!!config.missingAudioFallback)}`;
      if (!cache.has(key)) {
        cache.set(key, raw(file).then(asset => URL.createObjectURL(new Blob([asset.bytes], {
          type: fallbackMime || asset.mime
        }))).catch(error => {
          cache.delete(key);
          throw error;
        }));
      }
      return cache.get(key);
    }
    addEventListener("pagehide", () => {
      for (const asset of cache.values()) asset.then(url => URL.revokeObjectURL(url), () => {});
    }, { once: true });

    const nativeAttribute = Element.prototype.setAttribute;
    const mediaClasses = [HTMLImageElement, HTMLMediaElement, HTMLSourceElement];
    function patchSrc(klass) {
      const descriptor = Object.getOwnPropertyDescriptor(klass.prototype, "src");
      const requested = new WeakMap();
      Object.defineProperty(klass.prototype, "src", {
        ...descriptor,
        get() { return requested.get(this)?.url ?? descriptor.get.call(this); },
        set(value) {
          const current = { url: String(value) };
          requested.set(this, current);
          if (!current.url || /^(blob|data):/.test(current.url)) {
            descriptor.set.call(this, current.url);
            return;
          }
          Promise.resolve().then(() => blobUrl(current.url)).then(url => {
            if (requested.get(this) === current) descriptor.set.call(this, url);
          }).catch(() => {
            if (requested.get(this) === current) this.dispatchEvent(new Event("error"));
          });
        }
      });
    }
    for (const klass of mediaClasses) patchSrc(klass);
    const scriptSrc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, "src");
    const scriptPaths = new WeakMap();
    let scriptQueue = Promise.resolve();
    function setScript(element, value) {
      const url = String(value);
      scriptPaths.set(element, url);
      if (/^(blob|data):/.test(url)) {
        scriptSrc.set.call(element, url);
        return;
      }
      const loading = scriptQueue.then(async () => {
        const source = await blobUrl(url, base, "text/javascript");
        if (!element.isConnected) {
          scriptSrc.set.call(element, source);
          return;
        }
        await new Promise(resolve => {
          const finish = () => {
            clearTimeout(timer);
            element.removeEventListener("load", finish);
            element.removeEventListener("error", finish);
            resolve();
          };
          const timer = setTimeout(finish, 15000);
          element.addEventListener("load", finish);
          element.addEventListener("error", finish);
          scriptSrc.set.call(element, source);
        });
      }).catch(() => element.dispatchEvent(new Event("error")));
      scriptQueue = loading;
      track(loading);
    }
    Object.defineProperty(HTMLScriptElement.prototype, "src", {
      ...scriptSrc,
      get() { return scriptPaths.get(this) ?? scriptSrc.get.call(this); },
      set(value) { setScript(this, value); }
    });
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url, options) {
        const current = document.currentScript;
        // Some engine libraries launch the currently executing script as a worker.
        if (current && String(url) === current.src) url = scriptSrc.get.call(current);
        super(url, options);
      }
    };
    const gameWindow = { on() {}, showDevTools() {} };
    window.nw = { Window: { get: () => gameWindow }, App: { argv: [], quit() {} } };
    Element.prototype.setAttribute = function (key, value) {
      if (String(key).toLowerCase() === "src" &&
          (this instanceof HTMLScriptElement || mediaClasses.some(klass => this instanceof klass))) {
        this.src = value;
      } else {
        nativeAttribute.call(this, key, value);
      }
    };

    async function cssAssets(css, from) {
      const resources = [...css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)];
      for (const [match, double, single, plain] of resources) {
        const url = (double ?? single ?? plain).trim();
        if (!url || /^(data|blob|#)/.test(url)) continue;
        try { css = css.replace(match, `url("${await blobUrl(url, from)}")`); } catch { /* optional asset */ }
      }
      return css;
    }
    const insertRule = CSSStyleSheet.prototype.insertRule;
    CSSStyleSheet.prototype.insertRule = function (rule, index) {
      const match = /^\s*@font-face\b[\s\S]*?\burl\(\s*["']?([^"')]+)["']?\s*\)/i.exec(String(rule));
      if (!match || /^(blob|data):/.test(match[1])) return insertRule.call(this, rule, index);
      const inserted = insertRule.call(this, rule.replace(match[0], match[0].replace(/\burl\(.*?\)/i, "local('__rpg_pending_font__')")), index);
      const face = this.cssRules[inserted];
      void track(blobUrl(match[1]).then(url => face.style.setProperty("src", `url("${url}")`))
        .catch(error => report(error.message)));
      return inserted;
    };

    const linkHref = Object.getOwnPropertyDescriptor(HTMLLinkElement.prototype, "href");
    const stylesheetUrls = new WeakMap();
    Object.defineProperty(HTMLLinkElement.prototype, "href", {
      ...linkHref,
      get() { return stylesheetUrls.get(this) ?? linkHref.get.call(this); },
      set(value) {
        const url = String(value);
        if (this.rel !== "stylesheet" || /^(blob|data):/.test(url)) {
          linkHref.set.call(this, url);
          return;
        }
        stylesheetUrls.set(this, url);
        void track((async () => {
          const css = new TextDecoder().decode((await raw(relative(url))).bytes);
          const resolved = await cssAssets(css, new URL(url, base));
          if (stylesheetUrls.get(this) === url) {
            linkHref.set.call(this, URL.createObjectURL(new Blob([resolved], { type: "text/css" })));
          }
        })().catch(() => this.dispatchEvent(new Event("error"))));
      }
    });
    const NativeFontFace = window.FontFace;
    let customFont = false;
    if (NativeFontFace) {
      const bridgedFonts = new WeakMap();
      const addFont = document.fonts.add.bind(document.fonts);
      if (config.fontBytes instanceof ArrayBuffer) {
        try {
          const family = "RPGGameLibraryCustomFont";
          addFont(await new NativeFontFace(family, config.fontBytes).load());
          tools.setCustomFont(family);
          customFont = true;
        } catch { /* the game can still start with its original font */ }
      }
      document.fonts.add = font => addFont(bridgedFonts.get(font) || font);
      window.FontFace = class extends NativeFontFace {
        constructor(family, source, options) {
          const match = typeof source === "string" && /^url\(\s*["']?([^"')]+)["']?\s*\)/i.exec(source);
          const asset = match && !/^(blob|data):/.test(match[1]) ? match[1] : "";
          super(family, asset ? "local('__rpg_game_font_placeholder__')" : source, options);
          this.gameFontAsset = asset;
          this.assetOptions = options;
        }
        async load() {
          if (!this.gameFontAsset) return super.load();
          const resource = await raw(relative(this.gameFontAsset));
          const actual = new NativeFontFace(this.family, resource.bytes, this.assetOptions);
          bridgedFonts.set(this, actual);
          return actual.load();
        }
      };
    }
    const entry = await raw(config.entry);
    const page = new DOMParser().parseFromString(new TextDecoder().decode(entry.bytes), "text/html");
    const baseHref = page.querySelector("base[href]")?.getAttribute("href");
    if (baseHref) {
      relative(baseHref, entryUrl);
      base = new URL(baseHref, entryUrl);
    }
    const entryScripts = [...page.querySelectorAll("script")].map(element => ({
      type: element.getAttribute("type"),
      src: element.getAttribute("src"),
      code: element.textContent
    }));
    // Only mount game-owned layout and scripts. The original document cannot replace
    // the runner, loosen its CSP or open a privileged same-origin child.
    if (page.title) document.title = page.title;
    document.body.style.backgroundColor = "#000";
    for (const name of ["id", "class", "style"]) {
      const value = page.body.getAttribute(name);
      if (value !== null) document.body.setAttribute(name, value);
    }
    for (const element of page.querySelectorAll("style, link[rel=stylesheet]")) {
      const href = element.getAttribute("href");
      const from = href ? new URL(href, base) : base;
      const css = href ? new TextDecoder().decode((await raw(relative(href))).bytes) : element.textContent;
      const style = document.createElement("style");
      style.textContent = await cssAssets(css, from);
      document.head.append(style);
    }
    for (const node of page.body.querySelectorAll("script, style, link, iframe, frame, object, embed, meta, base")) node.remove();
    for (const node of page.body.querySelectorAll("*")) {
      for (const attr of [...node.attributes]) {
        if (attr.name.startsWith("on") || attr.name === "srcset") node.removeAttribute(attr.name);
      }
    }
    for (const node of [...page.body.childNodes]) document.body.append(document.importNode(node, true));
    for (const item of document.body.querySelectorAll("img[src], audio[src], video[src], source[src]")) {
      item.src = item.getAttribute("src");
    }
    const saves = makeSaves(config, rpc, report);
    let fittedGraphics;
    function configureEngine(script) {
      const manager = window.TranslationManager;
      if (recognizedTranslationScript && manager && typeof manager.translate === "function" &&
          typeof manager.isInitialized === "function" && [...stagedTranslation.values()].some(Boolean)) {
        bundledTranslation ||= "JtJsonTranslationManager";
      }
      const pluginName = scriptPaths.get(script)?.split("/").at(-1);
      if (typeof window.MToolTranslator?.translate === "function" ||
          (pluginName && !skippedTranslationPlugins.has(pluginName.slice(0, -3)) &&
            isMToolTranslationPlugin(pluginName.slice(0, -3)))) bundledTranslation ||= "MToolTranslator";
      saves.install();
      tools.install();
      const graphics = window.Graphics;
      if (!graphics || graphics === fittedGraphics || typeof graphics._updateRealScale !== "function") return;
      fittedGraphics = graphics;
      // Use the engine's scale so rendering and input keep the same coordinates.
      graphics._updateRealScale = function () {
        if (this._width > 0 && this._height > 0) {
          this._realScale = Math.min(innerWidth / this._width, innerHeight / this._height);
        }
      };
    }
    // Patch both engine adapters before the standard MZ loader starts the game.
    document.addEventListener("load", event => {
      if (event.target instanceof HTMLScriptElement) configureEngine(event.target);
    }, true);
    const mcenterErrors = [];
    const mcenterNotices = [];
    const bootScripts = (config.mcenterScripts || []).slice(0, 12);
    async function runStartupScripts(preload) {
      for (const script of bootScripts) {
        if ((script.timing === "preload") !== preload) continue;
        try {
          const { messages } = await runMCenterScript(script);
          for (const message of messages) if (mcenterNotices.length < 4) mcenterNotices.push({ name: script.name, message });
        } catch (error) {
          mcenterErrors.push({ name: script.name, message: String(error?.message || error).slice(0, 150) });
        }
      }
    }
    await runStartupScripts(true);
    for (const script of entryScripts) await execute(script);
    while (startup.size) await Promise.allSettled([...startup]);
    configureEngine();
    function applyControls() {
      for (const { device, code, action } of config.controls || []) {
        if (!["keyboard", "gamepad"].includes(device)) continue;
        const mapper = device === "keyboard" ? window.Input?.keyMapper : window.Input?.gamepadMapper;
        if (!mapper || Object.isFrozen(mapper)) continue;
        if (action === "none") delete mapper[code];
        else mapper[code] = action;
      }
    }
    applyControls();
    await runStartupScripts(false);
    booting = false;
    window.dispatchEvent(new Event("load"));
    applyControls();
    port.postMessage({ type: "loaded", customFont, mcenterErrors, mcenterNotices, bundledTranslation,
      skippedTranslationPlugins: [...skippedTranslationPlugins].slice(0, 4) });

    async function execute(descriptor) {
      const type = descriptor.type || "";
      if (type && !["text/javascript", "application/javascript", "module"].includes(type)) return;
      if (type === "module") throw new Error(t("首版不支持以模块作为游戏入口"));
      const element = document.createElement("script");
      const url = descriptor.src ? await blobUrl(descriptor.src, base, "text/javascript")
        : URL.createObjectURL(new Blob([descriptor.code], { type: "text/javascript" }));
      if (descriptor.src || descriptor.virtualPath) scriptPaths.set(element, descriptor.virtualPath || descriptor.src);
      scriptSrc.set.call(element, url);
      let failure;
      const observe = event => {
        if (event.filename === url) failure = new Error(event.message);
      };
      if (descriptor.virtualPath) addEventListener("error", observe);
      try {
        await new Promise((resolve, reject) => {
          element.onload = resolve;
          element.onerror = () => reject(new Error(t("无法执行游戏脚本 {arg1}", { arg1: descriptor.virtualPath || descriptor.src || "" })));
          document.head.append(element);
        });
        if (failure) throw failure;
      } finally {
        if (descriptor.virtualPath) removeEventListener("error", observe);
        if (!descriptor.src) URL.revokeObjectURL(url);
      }
    }
  }

  function makeSaves(config, rpc, report) {
    const values = new Map(Object.entries(config.slots));
    let revision = config.revision;
    let changes = Object.create(null);
    let transaction = false;
    let scheduled = false;
    let queue = Promise.resolve();
    let installedStorage;
    let conflict = false;
    const backups = new Map();
    const legacyString = bytes => {
      let result = "";
      for (let start = 0; start < bytes.length; start += 8192) {
        result += String.fromCharCode(...bytes.subarray(start, start + 8192));
      }
      return result;
    };
    const toBase64 = value => btoa(legacyString(typeof value === "string" ? new TextEncoder().encode(value) : value));
    const bytes = key => Uint8Array.from(atob(values.get(key)), character => character.charCodeAt(0));
    const keyForId = id => id < 0 ? "config" : id === 0 ? "global" : `file${id}`;

    function flush() {
      const run = async () => {
        if (conflict) throw new Error(t("其他设备已更新存档。请重新打开游戏。"));
        const batch = changes;
        if (!Object.keys(batch).length) return;
        changes = Object.create(null);
        try {
          const result = await rpc("save", { revision, changes: batch });
          revision = result.revision;
        } catch (error) {
          changes = { ...batch, ...changes };
          if (error.message === "save-conflict") conflict = true;
          throw error;
        }
      };
      const done = queue.then(run);
      queue = done.catch(() => {});
      return done;
    }
    function set(key, value) {
      if (value === null) values.delete(key);
      else values.set(key, value);
      changes[key] = value;
      if (!transaction && !scheduled) {
        scheduled = true;
        setTimeout(() => { scheduled = false; if (!transaction) flush().catch(error => report(error.message)); }, 0);
      }
    }
    function install() {
      const storage = window.StorageManager;
      if (!storage || storage === installedStorage ||
        (config.engine === "MZ" ? typeof storage.saveObject !== "function" : !window.DataManager)) return;
      installedStorage = storage;
      storage.isLocalMode = () => false;
      if (config.engine === "MV") {
        storage.saveToWebStorage = (id, json) => set(keyForId(id), toBase64(LZString.compressToBase64(json)));
        storage.loadFromWebStorage = id => values.has(keyForId(id)) ? LZString.decompressFromBase64(new TextDecoder().decode(bytes(keyForId(id)))) : null;
        storage.webStorageExists = id => values.has(keyForId(id));
        storage.removeWebStorage = id => set(keyForId(id), null);
        storage.backup = id => { const key = keyForId(id); if (values.has(key)) backups.set(key, values.get(key)); };
        storage.backupExists = id => backups.has(keyForId(id));
        storage.cleanBackup = id => backups.delete(keyForId(id));
        storage.restoreBackup = id => {
          const key = keyForId(id);
          if (backups.has(key)) set(key, backups.get(key));
          backups.delete(key);
        };
      } else {
        storage.saveToForage = async (key, zip) => { set(key, toBase64(zip)); };
        storage.loadFromForage = async key => {
          if (!values.has(key)) return null;
          const data = bytes(key);
          // MZ versions may store either raw compressed bytes or UTF-8-encoded
          // pako binary strings. Both can start with the same zlib header.
          try {
            pako.inflate(data);
            return data;
          } catch {
            return new TextDecoder("utf-8", { fatal: true }).decode(data);
          }
        };
        storage.forageExists = key => values.has(key);
        storage.removeForage = async key => { set(key, null); };
        storage.updateForageKeys = async () => {};
        storage.forageKeysUpdated = () => true;
      }
    }
    function installSaveScene() {
      if (config.engine === "MV") {
        if (!window.Scene_Save || Scene_Save.prototype.rpgPatched) return;
        Scene_Save.prototype.rpgPatched = true;
        Scene_Save.prototype.onSavefileOk = async function () {
          Scene_File.prototype.onSavefileOk.call(this);
          this._listWindow?.deactivate();
          try {
            await save(this.savefileId());
            this.onSaveSuccess();
          } catch (error) {
            report(error.message);
            this.onSaveFailure();
          }
        };
      } else {
        const data = window.DataManager;
        if (!data?.saveGame || data.rpgPatched) return;
        data.rpgPatched = true;
        const original = data.saveGame;
        let globalWrite;
        data.saveGlobalInfo = function () {
          globalWrite = StorageManager.saveObject("global", this._globalInfo);
          void globalWrite.catch(error => report(error.message));
          return globalWrite;
        };
        data.saveGame = async function (...args) {
          if (transaction) throw new Error(t("正在保存游戏"));
          transaction = true;
          globalWrite = undefined;
          try {
            const result = await original.apply(this, args);
            await globalWrite;
            await flush();
            return result;
          } catch (error) {
            report(error.message);
            throw error;
          } finally {
            transaction = false;
          }
        };
      }
    }
    async function save(id) {
      if (transaction) throw new Error(t("正在保存游戏"));
      $gameSystem.onBeforeSave();
      if (config.engine === "MZ") {
        const result = await DataManager.saveGame(id);
        if (result === false) throw new Error(t("游戏无法生成存档"));
        return;
      }
      transaction = true;
      try {
        if (!DataManager.saveGame(id)) throw new Error(t("游戏无法生成存档"));
        await flush();
      } finally {
        transaction = false;
      }
    }
    function applyMetadata(key, text) {
      return applyMetadataBatch({ [key]: text });
    }
    async function applyMetadataBatch(parts) {
      if (transaction || !installedStorage) throw new Error(t("正在保存游戏或存档尚未载入。"));
      if (!parts || typeof parts !== "object" || Array.isArray(parts)) throw new Error(t("存档数据无效。"));
      const entries = Object.entries(parts);
      if (!entries.length || entries.some(([key, text]) =>
        !["config", "global"].includes(key) || typeof text !== "string" || text.length > 2 * 1024 * 1024)) {
        throw new Error(t("存档数据无效。"));
      }
      const inputs = Object.fromEntries(entries.map(([key, text]) => [key, JSON.parse(text)]));
      const mv = config.engine === "MV";
      transaction = true;
      try {
        await flush();
        const stored = entries.map(([key]) => [key, values.get(key)]);
        let oldConfig;
        try {
          const writes = {};
          let count = 0;
          if (Object.hasOwn(inputs, "config")) {
            const input = inputs.config;
            if (!input || typeof input !== "object" || Array.isArray(input) ||
                !window.ConfigManager?.applyData || !ConfigManager.makeData) throw new Error(t("游戏配置无效。"));
            oldConfig = ConfigManager.makeData();
            ConfigManager.applyData(input);
            writes.config = ConfigManager.makeData();
          }
          if (Object.hasOwn(inputs, "global")) {
            const input = inputs.global;
            if (!Array.isArray(input) || input.length > config.maxProgressSlot + 1) throw new Error(t("读档索引无效。"));
            const current = mv ? DataManager.loadGlobalInfo() : DataManager._globalInfo;
            const index = Array.isArray(current) ? current.slice(0, config.maxProgressSlot + 1) : [];
            for (const [id, row] of input.entries()) {
              if ((mv && id === 0) || !values.has(`file${id}`) || !row || typeof row !== "object" || Array.isArray(row)) continue;
              if (mv && (row.globalId !== DataManager._globalId || row.title !== window.$dataSystem?.gameTitle)) continue;
              index[id] = row;
              count++;
            }
            if (!count) throw new Error(t("读档索引中没有与当前存档匹配的条目。"));
            writes.global = index;
          }
          for (const [key, data] of Object.entries(writes)) {
            if (mv) StorageManager.save(key === "global" ? 0 : -1, JSON.stringify(data));
            else await StorageManager.saveObject(key, data);
          }
          await flush();
          if (writes.global) DataManager._globalInfo = writes.global;
          return { count };
        } catch (error) {
          for (const [key, oldBytes] of stored) {
            if (oldBytes === undefined) values.delete(key);
            else values.set(key, oldBytes);
            delete changes[key];
          }
          if (oldConfig) ConfigManager.applyData(oldConfig);
          throw error;
        }
      } finally {
        transaction = false;
      }
    }
    return { save, applyMetadata, applyMetadataBatch, install() { install(); if (window.StorageManager === installedStorage) installSaveScene(); } };
  }
})();
