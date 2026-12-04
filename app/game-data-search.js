export function createGameDataSearch(game, t = key => key) {
  const roots = ["$gameParty", "$gameVariables", "$gameSwitches", "$gameSelfSwitches", "$gameActors",
    "$gamePlayer", "$gameMap", "$gameSystem", "$gameTimer", "$gameScreen"];
  const browserGlobals = new Set(Object.getOwnPropertyNames(game));
  const excluded = new Set(["constructor", "prototype", "__proto__"]);
  const locks = new Map();
  const newSearch = () => ({ matches: [], history: [], limited: false, query: "", exact: true, plugins: true });
  const searches = new Map([[0, newSearch()]]);
  let searchSequence = 0;
  let currentSearch = 0;
  let serial = 0;

  function scalar(value) {
    return typeof value === "boolean" || Number.isFinite(value) ||
      (typeof value === "string" && value.length <= 1000);
  }

  function descriptor(object, key) {
    return Object.getOwnPropertyDescriptor(object, key);
  }

  function container(value) {
    if (!value || typeof value !== "object") return false;
    const prototype = Object.getPrototypeOf(value);
    const name = prototype && descriptor(prototype, "constructor")?.value?.name;
    return !prototype || Array.isArray(value) || name === "Object" || /^Game_[A-Za-z0-9_]+$/.test(name || "");
  }

  function current(entry) {
    if (entry.path.length === 1) {
      const property = descriptor(game, entry.path[0]);
      return property?.writable && typeof property.value === entry.type && scalar(property.value) ? property : null;
    }
    let owner = game;
    for (const key of entry.path.slice(0, -1)) {
      owner = descriptor(owner, key)?.value;
      if (!container(owner)) return null;
    }
    if (owner !== entry.owner) return null;
    const property = descriptor(owner, entry.path.at(-1));
    return property?.writable && typeof property.value === entry.type && scalar(property.value) ? property : null;
  }

  function scan(query, exact, plugins) {
    const seen = new WeakSet();
    const queue = roots.map(root => ({ value: descriptor(game, root)?.value, path: [root] }));
    const found = [];
    let limited = false;
    if (plugins) {
      let objects = 0;
      for (const name of Object.getOwnPropertyNames(game)) {
        if (browserGlobals.has(name) || roots.includes(name) || name.startsWith("$data") ||
            name === "nw" || !/^[A-Za-z_$][0-9A-Za-z_$]{0,79}$/.test(name)) continue;
        const property = descriptor(game, name);
        const value = property?.value;
        if (container(value)) {
          if (++objects <= 1000) queue.push({ value, path: [name] });
          else limited = true;
        } else if (property?.writable && scalar(value) && matchesText(value, query, exact)) {
          if (found.length < 6000) found.push({ id: ++serial, owner: game, path: [name], type: typeof value, value });
          else limited = true;
        }
      }
    }
    let visited = 0;
    for (let index = 0; index < queue.length; index++) {
      const { value, path } = queue[index];
      if (!container(value) || seen.has(value)) continue;
      seen.add(value);
      for (const key of Object.keys(value)) {
        if (excluded.has(key) || /\p{C}/u.test(key) || key.length > 100) continue;
        if (++visited > 20000 || found.length >= 6000) return { matches: found, limited: true };
        const property = descriptor(value, key);
        if (!property || !Object.hasOwn(property, "value")) continue;
        const child = property.value;
        if (property.writable && scalar(child) && matchesText(child, query, exact)) {
          found.push({ id: ++serial, owner: value, path: [...path, key], type: typeof child, value: child });
        } else if (path.length < 8 && container(child)) {
          queue.push({ value: child, path: [...path, key] });
        }
      }
    }
    return { matches: found, limited };
  }

  function matchesText(value, query, exact) {
    if (!query) return true;
    return exact ? String(value) === query : String(value).toLowerCase().includes(query.toLowerCase());
  }

  function list(entries, offset) {
    const live = entries.flatMap(entry => {
      const property = current(entry);
      return property ? [{ id: entry.id, path: entry.path, type: entry.type, value: property.value,
        locked: locks.has(entry.path.join("\0")) }] : [];
    });
    return { rows: live.slice(offset, offset + 40), total: live.length };
  }

  function enforce() {
    for (const [key, entry] of locks) {
      const property = current(entry);
      if (!property) locks.delete(key);
      else if (property.value !== entry.value) Reflect.defineProperty(entry.owner, entry.path.at(-1), { value: entry.value });
    }
  }

  function run(request) {
    const offset = Number.isInteger(request.offset) && request.offset >= 0 ? request.offset : 0;
    let searchId = request.searchId ?? currentSearch;
    if (request.action === "data-search-new") {
      if (searches.size >= 8) throw new Error(t("最多可同时保留 8 个搜索。"));
      searchId = ++searchSequence;
      searches.set(searchId, newSearch());
    }
    let search = searches.get(searchId);
    if (!search) throw new Error(t("搜索已关闭。"));
    if (request.action === "data-search-close") {
      if (searches.size === 1) throw new Error(t("至少保留一个搜索。"));
      searches.delete(searchId);
      searchId = searches.keys().next().value;
      search = searches.get(searchId);
    }
    currentSearch = searchId;
    if (request.action === "data-search-start") {
      if (typeof request.query !== "string" || request.query.length > 1000) throw new Error(t("请输入有效的搜索值。"));
      search.query = request.query;
      search.exact = request.exact === true;
      search.plugins = request.plugins !== false;
      search.history = [];
      Object.assign(search, scan(search.query, search.exact, search.plugins));
    } else if (request.action === "data-search-refine") {
      const { mode, query, exact } = request;
      if (!["match", "changed", "unchanged", "greater", "less"].includes(mode) ||
          typeof query !== "string" || query.length > 1000) throw new Error(t("请选择有效的筛选条件。"));
      if (search.history.length >= 5) search.history.shift();
      search.history.push({ matches: search.matches, query: search.query, exact: search.exact });
      if (mode === "match") {
        search.query = query;
        search.exact = exact === true;
      }
      search.matches = search.matches.flatMap(entry => {
        const property = current(entry);
        if (!property) return [];
        const value = property.value;
        const accepted = mode === "match" ? matchesText(value, query, exact === true) :
          mode === "changed" ? value !== entry.value :
            mode === "unchanged" ? value === entry.value :
              typeof value === "number" && (mode === "greater" ? value > entry.value : value < entry.value);
        return accepted ? [{ ...entry, value }] : [];
      });
    } else if (request.action === "data-search-back") {
      const previous = search.history.pop();
      if (previous) Object.assign(search, previous);
    } else if (request.action === "data-search-set") {
      const entry = search.matches.find(item => item.id === request.id) || [...locks.values()].find(item => item.id === request.id);
      if (!entry || !current(entry)) throw new Error(t("游戏数据已经变更，请重新搜索。"));
      const key = entry.path.join("\0");
      if (request.locked === false) { locks.delete(key); return {}; }
      const value = request.value;
      if (typeof value !== entry.type || !scalar(value)) throw new Error(t("请输入与当前数据类型一致的值。"));
      if (request.locked && locks.size >= 120 && !locks.has(key)) throw new Error(t("本次游玩的锁定项目已达上限。"));
      if (!Reflect.defineProperty(entry.owner, entry.path.at(-1), { value })) throw new Error(t("该游戏数据不可写入。"));
      if (request.locked) locks.set(key, { ...entry, value });
      else locks.delete(key);
      return {};
    }
    const onlyLocks = request.action === "data-search-locks";
    return { ...list(onlyLocks ? [...locks.values()] : search.matches, offset),
      searchId, query: search.query, exact: search.exact, plugins: search.plugins, limited: !onlyLocks && search.limited,
      searches: [...searches.entries()].map(([id, entry]) => ({ id, query: entry.query })), canBack: search.history.length > 0 };
  }

  return { run, enforce };
}
