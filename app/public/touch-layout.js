export const touchActions = {
  up: ["↑", "上"], left: ["←", "左"], down: ["↓", "下"], right: ["→", "右"],
  shift: ["冲刺"], escape: ["取消"], ok: ["确认"], pageup: ["上一页"], pagedown: ["下一页"], menu: ["菜单"]
};

export const maxTouchControls = 16;
export const maxTouchProfiles = 8;

export function normalizeTouchLayout(layout) {
  if (!Array.isArray(layout) || !layout.length || layout.length > maxTouchControls) return null;
  const normalized = [];
  const within = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
  for (const control of layout) {
    if (!control || typeof control !== "object" || Array.isArray(control)) return null;
    const { type, x, y, size, opacity } = control;
    if (!within(x, 0, 100) || !within(y, 0, 100) || !within(size, 44, 168) || !within(opacity, 20, 100)) return null;
    if (type === "stick") {
      if (!within(control.deadzone, 5, 75) || ![4, 8].includes(control.directions)) return null;
      normalized.push({ type, x, y, size, opacity, deadzone: control.deadzone, directions: control.directions });
    } else if (type === "button") {
      if (typeof control.action !== "string" || !Object.hasOwn(touchActions, control.action) || typeof control.label !== "string" ||
          control.label.length > 12 || /\p{C}/u.test(control.label)) return null;
      normalized.push({ type, x, y, size, opacity, action: control.action, label: control.label.trim() });
    } else {
      return null;
    }
    for (const key of ["background", "foreground"]) {
      if (control[key] === undefined) continue;
      if (typeof control[key] !== "string" || !/^#[0-9a-f]{6}$/i.test(control[key])) return null;
      normalized.at(-1)[key] = control[key].toLowerCase();
    }
  }
  return normalized;
}

export function touchStickDirections(x, y, deadzone, directions) {
  if (Math.hypot(x, y) <= deadzone / 100) return [];
  const sectors = directions === 4
    ? [["right"], ["down"], ["left"], ["up"]]
    : [["right"], ["right", "down"], ["down"], ["left", "down"], ["left"], ["left", "up"], ["up"], ["right", "up"]];
  const sector = Math.round(Math.atan2(y, x) * sectors.length / (Math.PI * 2));
  return sectors[(sector + sectors.length) % sectors.length];
}

export function positionTouchControl(node, control, scale = 1) {
  const size = control.size * scale;
  node.style.setProperty("--control-size", `${size}px`);
  node.style.setProperty("--control-x", `${control.x}%`);
  node.style.setProperty("--control-y", `${control.y}%`);
  node.style.setProperty("--control-dx", `${size * control.x / 100}px`);
  node.style.setProperty("--control-dy", `${size * control.y / 100}px`);
  node.style.setProperty("--control-opacity", control.opacity / 100);
  node.style.setProperty("--control-bg", control.background || "#202838");
  node.style.setProperty("--control-fg", control.foreground || (control.type === "stick" ? "#8194bd" : "#ffffff"));
}
