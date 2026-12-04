export function createGamepadMapping() {
  // Standard Gamepad axes are left X/Y followed by right X/Y.
  const directions = [
    { axis: 1, sign: -1, action: "up", label: "左摇杆上" },
    { axis: 1, sign: 1, action: "down", label: "左摇杆下" },
    { axis: 0, sign: -1, action: "left", label: "左摇杆左" },
    { axis: 0, sign: 1, action: "right", label: "左摇杆右" },
    { axis: 3, sign: -1, action: "up", label: "右摇杆上" },
    { axis: 3, sign: 1, action: "down", label: "右摇杆下" },
    { axis: 2, sign: -1, action: "left", label: "右摇杆左" },
    { axis: 2, sign: 1, action: "right", label: "右摇杆右" }
  ];
  function read(navigator) {
    try { return navigator?.getGamepads?.() ?? null; }
    catch { return null; }
  }
  function stickInputs(pad, threshold = 0.5) {
    if (!pad?.connected || pad.mapping !== "standard") return [];
    return directions.flatMap(({ axis, sign }, code) => {
      const strength = (pad.axes?.[axis] ?? 0) * sign;
      return strength > threshold ? [{ code, axis, strength }] : [];
    });
  }
  return { directions, read, stickInputs };
}
