// Embedded in the game iframe. The facade exposes only the extraction pipeline.
export function createMCenterTextFilters() {
  const filters = new Map();
  let busy = false;
  function verify(texts, limit) {
    if (!Array.isArray(texts) || texts.length > limit ||
        texts.some(text => typeof text !== "string" || text.length > 4096) ||
        texts.reduce((count, text) => count + text.length, 0) > 1024 * 1024) {
      throw new Error("MCenter 文本提取脚本返回了无效的词条");
    }
    return texts;
  }
  function bounded(operation, ms) {
    let timer;
    return Promise.race([Promise.resolve().then(operation), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("MCenter 文本提取脚本运行超时")), ms);
    })]).finally(() => clearTimeout(timer));
  }
  return {
    get size() { return filters.size; },
    async install(id, source) {
      if (!filters.has(id) && filters.size >= 12) throw new Error("MCenter 文本提取脚本数量超出限制");
      let input = [];
      const getStrings = async () => input.slice();
      const procTrsStrings = texts => texts;
      const translate = { getStrings };
      const tEnv = { procTrsStrings, Impl: { Translate: { instance: translate } } };
      const evaluate = new Function("tEnv", "source", "return eval(source);");
      await bounded(() => evaluate(tEnv, source), 3000);
      if (typeof translate.getStrings !== "function" || typeof tEnv.procTrsStrings !== "function" ||
          (translate.getStrings === getStrings && tEnv.procTrsStrings === procTrsStrings)) {
        throw new Error("脚本未注册可用的 MCenter 文本提取处理");
      }
      filters.set(id, async texts => {
        input = texts;
        try {
          const collected = verify(await translate.getStrings(), 1000);
          return verify(await tEnv.procTrsStrings(collected), 1000);
        } finally {
          input = [];
        }
      });
    },
    retain(ids) {
      if (Array.isArray(ids)) for (const id of filters.keys()) if (!ids.includes(id)) filters.delete(id);
    },
    async apply(texts) {
      verify(texts, 200);
      if (busy) throw new Error("已有文本提取任务正在运行");
      busy = true;
      try {
        let result = texts.map(text => text.replace(/\r\n?|\n/g, "\r\n"));
        const deadline = performance.now() + 7000;
        for (const [id, filter] of filters) {
          try { result = await bounded(() => filter(result), Math.max(1, deadline - performance.now())); }
          catch (error) { filters.delete(id); throw error; }
        }
        return result.map(text => text.replace(/\r\n?/g, "\n"));
      } finally { busy = false; }
    }
  };
}
