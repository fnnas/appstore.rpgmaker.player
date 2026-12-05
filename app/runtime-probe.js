const expected = process.argv[2];
const bun = process.versions.bun;
const node = process.versions.node;

try {
  if (expected === "bun") {
    if (!bun) throw new Error("The executable did not start Bun.");
    const [major, minor, patch] = bun.split(".").map(Number);
    if (major < 1 || (major === 1 && (minor < 3 || (minor === 3 && patch < 9)))) {
      throw new Error(`Bun ${bun} is installed. Bun 1.3.9 or later is required.`);
    }
  } else {
    const [major, minor] = node.split(".").map(Number);
    if (bun || String(major) !== expected || !["22", "24", "26"].includes(expected)) {
      throw new Error(`Expected Node.js ${expected}, got ${bun ? `Bun ${bun}` : `Node.js ${node}`}.`);
    }
    if (major === 22 && minor < 5) throw new Error(`Node.js ${node} lacks SQLite support. Use 22.5 or later.`);
    await import("./server.js");
    const { useTranslationCache } = await import("./translation-cache.js");
    await useTranslationCache(":memory:", {
      action: "store", profile: "probe", generation: "0", entries: [["probe", "ok"]]
    });
  }

  console.log(bun ? `Bun ${bun}` : `Node.js ${node}`);
  console.log("RPG_RUNTIME_PROBE_OK");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
