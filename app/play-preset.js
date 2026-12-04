export function createPlayPresetValidator() {
  const switches = ["through", "encounters", "godMode", "unlockEquip", "dash", "oneHit", "stopShake"];
  const speeds = [0.5, 1, 1.5, 2, 3, 4, 5];
  return function playPreset(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const { speed, animationMode, moveSpeed, fontScale, boostKey, boostSpeed, resourceLocks,
      fontOffset = 0, warnLowFps = true, experienceRate = 1, mapClick = "game", unlockChoices = false } = data;
    if (!speeds.includes(speed) || !["normal", "fast", "always"].includes(animationMode) ||
        !Number.isSafeInteger(moveSpeed) || moveSpeed < 0 || moveSpeed > 6 ||
        !Number.isSafeInteger(fontScale) || fontScale < 50 || fontScale > 175 ||
        !Number.isSafeInteger(fontOffset) || fontOffset < -24 || fontOffset > 24 ||
        !Number.isFinite(experienceRate) || experienceRate < 0 || experienceRate > 100 ||
        !["game", "off", "teleport"].includes(mapClick) ||
        typeof unlockChoices !== "boolean" ||
        typeof warnLowFps !== "boolean" ||
        !["", "Control", "Shift"].includes(boostKey) || ![2, 3, 4, 5].includes(boostSpeed) ||
        !switches.every(key => typeof data[key] === "boolean")) return null;
    const locks = {};
    if (resourceLocks !== undefined) {
      if (!resourceLocks || typeof resourceLocks !== "object" || Array.isArray(resourceLocks)) return null;
      for (const [resource, value] of Object.entries(resourceLocks)) {
        if (!["hp", "mp", "tp"].includes(resource) || (value !== "max" &&
          (!Number.isSafeInteger(value) || value < (resource === "hp" ? 1 : 0) || value > 999999999))) return null;
        locks[resource] = value;
      }
    }
    return { speed, animationMode, moveSpeed, fontScale, boostKey, boostSpeed,
      ...(fontOffset ? { fontOffset } : {}),
      ...(experienceRate !== 1 ? { experienceRate } : {}),
      ...(mapClick !== "game" ? { mapClick } : {}),
      ...(unlockChoices ? { unlockChoices } : {}),
      ...(Object.keys(locks).length ? { resourceLocks: locks } : {}),
      ...(!warnLowFps ? { warnLowFps: false } : {}),
      ...Object.fromEntries(switches.map(key => [key, data[key]])) };
  };
}
