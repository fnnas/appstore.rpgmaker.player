export function fontFamilyName(value) {
  if (typeof value !== "string") return null;
  const family = value.trim().normalize("NFC");
  return /^[\p{L}\p{M}\p{N} _.-]{1,80}$/u.test(family) ? family : null;
}
