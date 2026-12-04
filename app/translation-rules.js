export function createTranslationRules(compileRegex) {
  const escapes = /\\(?:[a-z]+(?:\[[^\]\r\n]{0,96}\])?|[^\r\n])/gi;
  const compiled = new WeakMap();

  function mapVisible(text, transform) {
    const parts = [];
    let offset = 0;
    for (const match of text.matchAll(escapes)) {
      parts.push(transform(text.slice(offset, match.index)), match[0]);
      offset = match.index + match[0].length;
    }
    parts.push(transform(text.slice(offset)));
    return parts.join("");
  }

  function validate(rules, limit = 48) {
    if (!Array.isArray(rules) || rules.length > limit) return null;
    const normalized = [];
    for (const rule of rules) {
      if (!rule || typeof rule !== "object") return null;
      const { original, find, replacement, originalRegex = false, findRegex = false,
        originalFlags = "g", findFlags = "g", first = false } = rule;
      if (typeof original !== "string" || original.length > 150 ||
          typeof find !== "string" || !find || find.length > 150 ||
          typeof replacement !== "string" || replacement.length > 150 ||
          typeof originalRegex !== "boolean" || typeof findRegex !== "boolean" ||
          typeof first !== "boolean" || (originalRegex && !original)) return null;
      const entry = { original, find, replacement };
      if (originalRegex) entry.originalRegex = true;
      if (findRegex) entry.findRegex = true;
      if (first) entry.first = true;
      try {
        function compile(pattern, flags, name) {
          if (typeof flags !== "string" || !/^[gimsu]*$/.test(flags) || new Set(flags).size !== flags.length) throw new Error();
          if (flags !== "g") entry[name] = flags;
          const inline = flags.replace(/[gu]/g, "");
          return compileRegex(inline ? `(?${inline})${pattern}` : pattern);
        }
        if (originalRegex || findRegex) compiled.set(entry, {
          original: originalRegex ? compile(original, originalFlags, "originalFlags") : null,
          find: findRegex ? compile(find, findFlags, "findFlags") : null
        });
      } catch { return null; }
      normalized.push(entry);
    }
    return normalized;
  }

  function apply(rules, original, translated, trace) {
    if (typeof original !== "string" || typeof translated !== "string" || original.length > 4096 || translated.length > 4096) {
      return translated;
    }
    function record(index, rule, status, before) {
      trace({ index: index + 1, status, original: rule.original, find: rule.find, replacement: rule.replacement,
        originalFlags: rule.originalRegex ? rule.originalFlags ?? "g" : null,
        findFlags: rule.findRegex ? rule.findFlags ?? "g" : null, before, after: translated });
    }
    for (const [index, rule] of rules.entries()) {
      const regex = compiled.get(rule);
      const before = translated;
      if (rule.original && !(regex?.original ? regex.original.test(original) : original.includes(rule.original))) {
        if (trace) record(index, rule, "original-mismatch", before);
        continue;
      }
      if (!regex?.find && !translated.includes(rule.find)) {
        if (trace) record(index, rule, "translation-mismatch", before);
        continue;
      }
      const replaceAll = regex?.find ? (rule.findFlags ?? "g").includes("g") : !rule.first;
      let replaced = false;
      let matched = false;
      function replace(text) {
        if (!text || replaced) return text;
        if (!regex?.find) {
          if (replaceAll) {
            if (trace && text.includes(rule.find)) matched = true;
            return text.replaceAll(rule.find, () => rule.replacement);
          }
          if (!text.includes(rule.find)) return text;
          matched = replaced = true;
          return text.replace(rule.find, () => rule.replacement);
        }
        const matches = regex.find.matcher(text);
        if (replaceAll) {
          if (trace && regex.find.test(text)) matched = true;
          return matches.replaceAll(rule.replacement);
        }
        if (!regex.find.test(text)) return text;
        matched = replaced = true;
        return matches.replaceFirst(rule.replacement);
      }
      let next;
      try { next = mapVisible(translated, replace); }
      catch {
        if (trace) record(index, rule, "error", before);
        continue;
      }
      if (next.length <= 4096) {
        translated = next;
        if (trace) record(index, rule, before !== next ? "applied" : matched ? "unchanged" : "translation-mismatch", before);
      } else if (trace) record(index, rule, "too-long", before);
    }
    return translated;
  }

  return { apply, validate, mapVisible };
}

export function createTranslationCorrections(dialogue, engine, settings, centerLimit) {
  const local = engine.validate(settings?.rules) || [];
  const center = engine.validate(settings?.mcenterRules, centerLimit) || [];
  const terms = settings?.terms || [];
  const names = new Map(terms.map(({ original, replacement }) => [original, replacement]));
  const hasAliases = terms.some(term => term.aliases?.length);
  const legacy = hasAliases ? [] : engine.validate(terms.filter(term => term.previous && term.previous !== term.replacement)
    .sort((a, b) => b.previous.length - a.previous.length)
    .map(({ original, previous, replacement }) => ({ original, find: previous, replacement })), 120) || [];
  const contextual = hasAliases ? terms.flatMap(({ original, previous, aliases = [], replacement }) => {
    const choices = [previous, ...aliases].filter(Boolean);
    if (choices.some(find => find !== replacement && replacement.includes(find))) choices.push(replacement);
    return choices.map(find => ({ original, find, replacement }));
  }).sort((a, b) => b.find.length - a.find.length) : [];

  function applyNames(original, translated) {
    if (!contextual.length || typeof original !== "string" || typeof translated !== "string" ||
        original.length > 4096 || translated.length > 4096) return translated;
    const matches = new Map();
    const contexts = new Map();
    for (const { original: name, find, replacement } of contextual) {
      if (!contexts.has(name)) contexts.set(name, original.includes(name));
      if (contexts.get(name) && !matches.has(find) && translated.includes(find)) matches.set(find, replacement);
    }
    if (!matches.size) return translated;
    const pattern = new RegExp([...matches.keys()].map(find => find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
    const next = engine.mapVisible(translated, segment => segment.replace(pattern, match => matches.get(match)));
    return next.length <= 4096 ? next : translated;
  }

  return {
    hasName: body => names.has(body),
    name(text) {
      if (!names.size || typeof text !== "string") return undefined;
      const { prefix, body, suffix } = dialogue.split(text);
      const replacement = names.get(body);
      if (replacement !== undefined) return prefix + replacement + suffix;
    },
    apply(original, translated, withTerms = true) {
      if (center.length) translated = engine.apply(center, original, translated);
      if (local.length) translated = engine.apply(local, original, translated);
      if (withTerms) translated = hasAliases ? applyNames(original, translated) : engine.apply(legacy, original, translated);
      return translated;
    }
  };
}
