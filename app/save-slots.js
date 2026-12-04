export const maxProgressSlot = 1001;
const progressSlot = /^file(?:0|[1-9]\d{0,3})$/;

export function isProgressSlot(key) {
  return typeof key === "string" && progressSlot.test(key) && Number(key.slice(4)) <= maxProgressSlot;
}

export function isSaveSlot(key, engine) {
  return key === "config" || key === "global" ||
    (isProgressSlot(key) && (key !== "file0" || engine === "MZ"));
}
