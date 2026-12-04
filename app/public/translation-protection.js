import { createDialogueTextTools } from "./dialogue-text.js";

const controlCodes = /\\(?:[A-Za-z]+(?:\[[^\]\r\n]{1,128}\])?|[!><|.^$\\{}])|%\d+/g;
const dialogue = createDialogueTextTools();

// Keep all controls in their original order before accepting provider output.
export function matchingControlCodes(original, translated) {
  return typeof translated === "string" && translated.length > 0 && translated.length <= 4096 &&
    JSON.stringify([...translated.matchAll(controlCodes)].map(match => match[0])) ===
    JSON.stringify([...original.matchAll(controlCodes)].map(match => match[0]));
}

export async function translateProtected(texts, translate) {
  const originals = [];
  const prepared = texts.map(text => {
    const { prefix, body, suffix } = dialogue.split(text);
    if (!body || !/\p{L}/u.test(body)) return null;
    const markerLength = Math.max(0, ...[...body.matchAll(/\uE000+/g)].map(match => match[0].length));
    const mark = "\uE000".repeat(markerLength + 1);
    const codes = [];
    const sent = body.replace(controlCodes, code => {
      const token = `${mark}${codes.length}\uE001`;
      codes.push(code);
      return token;
    });
    if (sent.length > 4096) return null;
    const index = originals.length;
    originals.push(sent);
    return { prefix, suffix, mark, codes, index };
  });
  if (!originals.length) return texts.map(() => null);
  const translated = await translate(originals);
  return prepared.map((line, index) => {
    if (!line || typeof translated?.[line.index] !== "string" || !translated[line.index] ||
      translated[line.index].length > 4096) return null;
    const { prefix, suffix, mark, codes } = line;
    let restored = translated[line.index];
    let offset = 0;
    for (const [ordinal, code] of codes.entries()) {
      const token = `${mark}${ordinal}\uE001`;
      const location = restored.indexOf(token, offset);
      if (location === -1 || restored.indexOf(token, location + token.length) !== -1) return null;
      restored = restored.slice(0, location) + code + restored.slice(location + token.length);
      offset = location + code.length;
    }
    if (restored.includes(mark)) return null;
    const result = prefix + restored + suffix;
    return matchingControlCodes(texts[index], result) ? result : null;
  });
}
