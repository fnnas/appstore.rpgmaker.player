// Shared by the text extractor and the isolated game frame.
export function createPluginDialogueTools() {
  const fileName = /^(?:battle|gather|idle|result)_talks\.tsv$/i;
  const directory = /(?:^|\/)js\/plugins\/data\/talk\/[^/]+$/i;
  const limit = 2 * 1024 * 1024;

  function visit(text, collect) {
    const rows = text.split(/\r?\n/);
    const header = rows.shift()?.replace(/^\uFEFF/, "").split("\t").map(value => value.trim()) || [];
    const id = header.indexOf("id");
    const actor = header.indexOf("actorId");
    const dialogue = header.indexOf("text");
    if ([id, actor, dialogue].some(index => index < 0)) return false;
    let started = false;
    for (const row of rows) {
      const cells = row.split("\t");
      if (cells[id]?.trim()) started = true;
      if (!started || !cells[actor]?.trim() || !cells[dialogue]?.trim() || cells[dialogue].length > 4096) continue;
      const text = cells[dialogue].replace(/\\n/g, "\n");
      collect(text.trim());
      for (const line of text.split("\n")) if (line.trim()) collect(line.trim());
    }
    return true;
  }

  function configuredPlugins(text) {
    const array = /^\s*(?:\/\/[^\r\n]*[\r\n]+\s*)*(?:var|let|const)\s+\$plugins\s*=\s*(\[[\s\S]*\])\s*;?\s*$/.exec(text)?.[1];
    if (!array) return [];
    try { return JSON.parse(array).filter(item => item?.status === true && typeof item.name === "string"); }
    catch { return []; }
  }

  function externMessageFile(textOrPlugins) {
    const plugins = Array.isArray(textOrPlugins) ? textOrPlugins : configuredPlugins(textOrPlugins);
    const plugin = plugins.find(item => /^ExternMessage$/i.test(item.name));
    if (!plugin) return null;
    const file = plugin.parameters?.["Csv File Path"] || "ExternMessage.csv";
    if (typeof file !== "string" || file.length > 1024 || /[:\x00-\x1f]/.test(file) ||
        !/\.csv$/i.test(file)) return null;
    const parts = file.split(/[\\/]/);
    if (parts.some(part => !part || part.startsWith("."))) return null;
    return `data/${parts.join("/")}`;
  }

  function bundledTranslationFile(plugin) {
    const file = plugin?.parameters?.translationPath || "translations.json";
    return typeof file === "string" && file.length <= 512 && /\.json$/i.test(file) &&
      !/[:\\?#%\x00-\x1f]/.test(file) && file.split("/").every(part => part && !part.startsWith(".")) ? file : null;
  }

  function decodeCsv(bytes) {
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { return new TextDecoder("shift_jis").decode(bytes); }
  }

  function visitExternMessage(text, collect) {
    let columns = [];
    let value = "";
    let quoted = false;
    let count = 0;
    function record() {
      if (columns.length !== 8 || !/^\d+$/.test(columns[0].trim()) ||
          !/^[1-4]$/.test(columns[6].trim())) return;
      count++;
      for (const field of [...columns.slice(1, 6), columns[7]]) {
        const body = field.trim();
        if (!body || body.length > 4096) continue;
        collect(body);
        for (const line of body.split(/\r?\n/)) if (line.trim()) collect(line.trim());
      }
    }
    for (let index = 0; index < text.length; index++) {
      const character = text[index];
      if (quoted) {
        if ((character === '"' && text[index + 1] === '"') ||
            (character === "\\" && text[index + 1] === '"')) {
          value += '"';
          index++;
        } else if (character === '"') quoted = false;
        else value += character;
      } else if (character === '"' && !value) {
        quoted = true;
      } else if (character === ",") {
        columns.push(value);
        value = "";
      } else if (character === "\r" || character === "\n") {
        if (character === "\r" && text[index + 1] === "\n") index++;
        columns.push(value);
        record();
        columns = [];
        value = "";
      } else value += character;
    }
    if (quoted) return false;
    if (columns.length || value) {
      columns.push(value);
      record();
    }
    return count > 0;
  }

  return { fileName, limit, visit, configuredPlugins, externMessageFile, bundledTranslationFile, decodeCsv, visitExternMessage,
    matches: file => directory.test(file) && fileName.test(file.split("/").at(-1)) };
}
