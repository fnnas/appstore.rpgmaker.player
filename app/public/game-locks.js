export function lockPresetFits(locks) {
  if (!Array.isArray(locks) || locks.length > 3 * 256) return false;
  const counts = { variables: 0, switches: 0, other: 0 };
  for (const entry of locks) {
    if (!entry || typeof entry !== "object") return false;
    const group = entry.section === "variables" || entry.section === "switches" ? entry.section : "other";
    if (++counts[group] > 256) return false;
  }
  return true;
}

export function createLockVariableTools() {
  const unsafe = new Set(["__proto__", "prototype", "constructor", "@", "@c", "@a", "@r"]);
  return function copyVariable(input) {
    const active = new WeakSet();
    let count = 0;
    let units = 0;
    function visit(value, depth) {
      if (++count > 4096 || depth > 8) throw new Error("complex");
      if (typeof value === "boolean" || (value === null && depth) ||
          (typeof value === "number" && (depth ? Number.isFinite(value) : Number.isSafeInteger(value)))) return value;
      if (typeof value === "string" && value.length <= 4096) {
        if ((units += value.length) > 65536) throw new Error("size");
        return value;
      }
      if (!value || typeof value !== "object" || active.has(value)) throw new Error("complex");
      const prototype = Object.getPrototypeOf(value);
      if (!Array.isArray(value) && prototype && Object.getOwnPropertyDescriptor(prototype, "constructor")?.value?.name !== "Object") {
        throw new Error("type");
      }
      active.add(value);
      const copy = Array.isArray(value) ? [] : {};
      if (Array.isArray(copy) && (value.length > 4096 || Object.keys(value).length !== value.length)) throw new Error("size");
      for (const key of Object.keys(value)) {
        const element = Object.getOwnPropertyDescriptor(value, key);
        if (!Object.hasOwn(element, "value") || unsafe.has(key) || (units += key.length) > 65536 ||
            (Array.isArray(copy) && (!/^(?:0|[1-9]\d*)$/.test(key) || Number(key) >= value.length))) throw new Error("key");
        copy[key] = visit(element.value, depth + 1);
      }
      active.delete(value);
      return copy;
    }
    try { return visit(input, 0); }
    catch { return undefined; }
  };
}

export const copyLockVariable = createLockVariableTools();
