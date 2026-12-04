// Shared by the shell, the text extractor, and the isolated game frame.
export function createDialogueTextTools() {
  const code = String.raw`\\(?:(?:[CNVPI]|FS|PX|PY)\[\d{1,8}\]|G(?![A-Za-z])|[.!|^><{}])`;
  const start = new RegExp(String.raw`^(?:\s|${code})+`, "i");
  const runs = new RegExp(String.raw`(?:\s|${code})+`, "gi");

  function split(text) {
    const normalized = text.replace(/\r\n?/g, "\n");
    const prefix = normalized.match(start)?.[0] || "";
    const afterPrefix = normalized.slice(prefix.length);
    let suffix = "";
    for (const run of afterPrefix.matchAll(runs)) {
      if (run.index + run[0].length === afterPrefix.length) suffix = run[0];
    }
    const body = afterPrefix.slice(0, afterPrefix.length - suffix.length);
    return { normalized, prefix, body, suffix };
  }

  function lookup(text, dictionary) {
    if (typeof text !== "string") return text;
    const normalized = text.replace(/\r\n?/g, "\n");
    if (dictionary.has(normalized)) return dictionary.get(normalized) || text;
    const parts = split(normalized);
    if (parts.body && parts.body !== parts.normalized && dictionary.get(parts.body)) {
      return parts.prefix + dictionary.get(parts.body) + parts.suffix;
    }
    return text;
  }

  function visitCommands(list, visitText, visitBlock) {
    let lines = [];
    let continuation;
    const flush = () => {
      if (lines.length > 1) visitBlock(lines.join("\n"));
      lines = [];
      continuation = undefined;
    };
    for (const command of Array.isArray(list) ? list : []) {
      const parameters = command?.parameters;
      if (command?.code === continuation && continuation !== undefined && typeof parameters?.[0] === "string") {
        lines.push(parameters[0]);
        visitText(parameters[0]);
        continue;
      }
      flush();
      if (!Array.isArray(parameters)) continue;
      switch (command.code) {
        case 101:
          continuation = 401;
          visitText(parameters[4]);
          break;
        case 105:
          continuation = 405;
          break;
        case 401:
        case 405:
          visitText(parameters[0]);
          break;
        case 102:
          if (Array.isArray(parameters[0])) parameters[0].forEach(visitText);
          break;
      }
    }
    flush();
  }

  return { lookup, split, visitCommands };
}
