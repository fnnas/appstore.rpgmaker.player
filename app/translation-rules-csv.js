import { AppError } from "./files.js";

function parseRows(text) {
  if (typeof text !== "string" || text.length > 100000) throw new AppError("translation-rules");
  text = text.replace(/^\uFEFF/, "");
  if (!text) return [];
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let closed = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character !== '"') field += character;
      else if (text[index + 1] === '"') { field += '"'; index++; }
      else { quoted = false; closed = true; }
    } else if (character === "," || character === "\r" || character === "\n") {
      row.push(field);
      field = "";
      closed = false;
      if (character !== ",") {
        if (character === "\r" && text[index + 1] === "\n") index++;
        rows.push(row);
        row = [];
      }
    } else if (closed || (character === '"' && field)) {
      throw new AppError("translation-rules");
    } else if (character === '"') {
      quoted = true;
    } else {
      field += character;
    }
  }
  if (quoted) throw new AppError("translation-rules");
  if (field || row.length || closed) rows.push([...row, field]);
  return rows.filter(columns => columns.some(column => column !== ""));
}

function parsePattern(text, key) {
  const match = /^\/(.+)\/([a-z]*)$/s.exec(text);
  if (!match) return { [key]: text };
  const [, pattern, flags] = match;
  return { [key]: pattern, [`${key}Regex`]: true, [`${key}Flags`]: flags || "gi" };
}

export function ruleFromMToolRow(row) {
  if (!Array.isArray(row) || row.length !== 3 || !row.every(value => typeof value === "string")) return null;
  const [original, find, replacement] = row;
  return { ...parsePattern(original, "original"), ...parsePattern(find, "find"), replacement };
}

export function importRulesCsv(text, validate) {
  const rows = parseRows(text);
  if (rows[0]?.map(field => field.trim().toUpperCase()).join(",") === "A,B,C") rows.shift();
  if (rows.some(row => row.length !== 3)) throw new AppError("translation-rules");
  const rules = validate(rows.map(ruleFromMToolRow));
  if (!rules) throw new AppError("translation-rules");
  return rules;
}

export function exportRulesCsv(rules, validate) {
  rules = validate(rules);
  if (!rules) throw new AppError("translation-rules");
  function pattern(rule, key) {
    if (!rule[`${key}Regex`]) {
      if (/^\/.+\/[a-z]*$/s.test(rule[key])) throw new AppError("translation-rules-csv");
      return rule[key];
    }
    const flags = rule[`${key}Flags`] ?? "g";
    return `/${rule[key]}/${flags || "u"}`;
  }
  const rows = rules.map(rule => [pattern(rule, "original"), pattern(rule, "find"), rule.replacement]);
  return "\uFEFFA,B,C\r\n" + rows.map(row => row.map(field => `"${field.replaceAll('"', '""')}"`).join(",")).join("\r\n");
}
