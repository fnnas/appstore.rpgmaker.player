// This function is also embedded in the game iframe.
export function createMapCache(load, byteLimit = 32 * 1024 * 1024) {
  const assets = new Map();
  let bytes = 0;
  let task = { running: false, total: 0, checked: 0, skipped: 0 };
  const status = () => ({ ...task, cached: assets.size, bytes });
  return {
    get: file => assets.get(file),
    status,
    start(files) {
      if (task.running) return status();
      const current = task = { running: true, total: files.length, checked: 0, skipped: 0 };
      void (async () => {
        for (const file of files) {
          if (task !== current || !current.running) break;
          if (!assets.has(file)) {
            let asset;
            try { asset = await load(file); }
            catch { /* unreadable maps are skipped */ }
            if (task !== current || !current.running) return;
            if (asset?.bytes.byteLength && bytes + asset.bytes.byteLength <= byteLimit) {
              assets.set(file, asset);
              bytes += asset.bytes.byteLength;
            } else {
              current.skipped++;
            }
          }
          current.checked++;
        }
        current.running = false;
      })();
      return status();
    },
    stop() { task.running = false; return status(); },
    clear() {
      assets.clear();
      bytes = 0;
      task = { running: false, total: 0, checked: 0, skipped: 0 };
      return status();
    }
  };
}
