const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const MAX_OUTPUT = 16 * 1024 * 1024;

// Decode the LZString container with an output limit.
export function readMvSaveText(encoded, limit = MAX_OUTPUT) {
  if (!/^[A-Za-z0-9+/]+={0,3}$/.test(encoded)) return null;
  const characters = encoded.replace(/=+$/, "");
  let position = 0;
  function bits(width) {
    let value = 0;
    for (let offset = 0; offset < width; offset++, position++) {
      if (position >= characters.length * 6) throw new Error("truncated MV save");
      const block = alphabet.indexOf(characters[Math.floor(position / 6)]);
      value |= ((block >> (5 - position % 6)) & 1) << offset;
    }
    return value;
  }
  try {
    const first = bits(2);
    if (first > 1) return null;
    let previous = String.fromCharCode(bits(first ? 16 : 8));
    const dictionary = [null, null, null, previous];
    const result = [previous];
    let outputLength = 1;
    let width = 3;
    let remaining = 4;
    for (;;) {
      let code = bits(width);
      if (code === 2) return result.join("");
      if (code < 2) {
        dictionary.push(String.fromCharCode(bits(code ? 16 : 8)));
        code = dictionary.length - 1;
        remaining--;
      }
      if (!remaining) remaining = 2 ** width++;
      const word = dictionary[code] || (code === dictionary.length ? previous + previous[0] : null);
      if (!word || outputLength + word.length > limit) return null;
      result.push(word);
      outputLength += word.length;
      dictionary.push(previous + word[0]);
      previous = word;
      if (!--remaining) remaining = 2 ** width++;
    }
  } catch {
    return null;
  }
}

export function readMvSave(encoded) {
  try {
    const json = JSON.parse(readMvSaveText(encoded));
    return json !== null && typeof json === "object" ? json : null;
  } catch {
    return null;
  }
}

export const isMvSave = encoded => readMvSave(encoded) !== null;
