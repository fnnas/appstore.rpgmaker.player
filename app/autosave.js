import { maxProgressSlot } from "./save-slots.js";

export function autoSavePolicy(data) {
  const seconds = data?.seconds;
  const mode = data?.mode ?? "slot";
  const slot = data?.slot;
  if (!Number.isInteger(seconds) || (seconds !== 0 && (seconds < 30 || seconds > 3600)) ||
      !["slot", "backup"].includes(mode)) return null;
  if (mode === "backup") return { seconds, mode };
  if (!Number.isInteger(slot) || slot < 1 || slot > maxProgressSlot) return null;
  return { seconds, slot };
}
