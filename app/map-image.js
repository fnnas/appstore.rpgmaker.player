// Uses the running game's own tile functions for autotiles, tables and shadows.
export function createMapImageTools(game, t = key => key) {
  const prototype = () => game.Tilemap?.prototype;
  const supports = map => {
    const area = map.width * map.height;
    return area <= 65536 && Array.isArray(map.data) && map.data.length >= area * 4 &&
      game.$dataTilesets?.[map.tilesetId]?.tilesetNames?.some(Boolean) &&
      typeof game.ImageManager?.loadTileset === "function" &&
      (typeof prototype()?._addSpot === "function" || typeof prototype()?._paintTiles === "function");
  };

  async function waitForTilesets(sets) {
    const deadline = Date.now() + 6500;
    while (sets.some(bitmap => bitmap && !bitmap.isReady() && !bitmap.isError?.())) {
      if (Date.now() >= deadline) throw new Error(t("图块加载超时，可以重试"));
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return sets.map(bitmap => bitmap?.isReady() ? bitmap._image || bitmap.canvas : null);
  }

  async function render(map) {
    if (!supports(map)) throw new Error(t("当前地图无法绘制图块"));
    const tileset = game.$dataTilesets[map.tilesetId];
    const sets = tileset.tilesetNames.slice(0, 9).map(name => name ? game.ImageManager.loadTileset(name) : null);
    const images = await waitForTilesets(sets);
    if (!images.some(Boolean)) throw new Error(t("找不到该地图的图块图片"));

    const tileWidth = game.$gameMap?.tileWidth?.() || 48;
    const tileHeight = game.$gameMap?.tileHeight?.() || 48;
    const scale = Math.min(1, 1024 / (map.width * tileWidth), 1024 / (map.height * tileHeight));
    const width = Math.max(1, Math.round(map.width * tileWidth * scale));
    const height = Math.max(1, Math.round(map.height * tileHeight * scale));
    function layer() {
      const canvas = game.document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      context.imageSmoothingEnabled = false;
      context.setTransform(width / (map.width * tileWidth), 0, 0, height / (map.height * tileHeight), 0, 0);
      return { canvas, context };
    }
    const lower = layer();
    const upper = layer();
    const painter = Object.assign(Object.create(prototype()), {
      _mapWidth: map.width,
      _mapHeight: map.height,
      _mapData: map.data,
      _tileWidth: tileWidth,
      _tileHeight: tileHeight,
      flags: tileset.flags || [],
      horizontalWrap: map.scrollType === 2 || map.scrollType === 3,
      verticalWrap: map.scrollType === 1 || map.scrollType === 3,
      animationFrame: 0,
      _isOverpassPosition: () => false
    });
    let paint;
    if (typeof painter._addSpot === "function") {
      painter.tileWidth = tileWidth;
      painter.tileHeight = tileHeight;
      function canvasLayer(context) {
        return { addRect(index, sx, sy, dx, dy, w, h) {
          if (index < 0) {
            context.fillStyle = "rgba(0,0,0,.5)";
            context.fillRect(dx, dy, w, h);
          } else if (images[index]) {
            context.drawImage(images[index], sx, sy, w, h, dx, dy, w, h);
          }
        } };
      }
      painter._lowerLayer = canvasLayer(lower.context);
      painter._upperLayer = canvasLayer(upper.context);
      paint = (x, y) => painter._addSpot(0, 0, x, y);
    } else {
      painter.bitmaps = images;
      painter._layerWidth = map.width * tileWidth;
      painter._layerHeight = map.height * tileHeight;
      painter._readLastTiles = () => [];
      painter._writeLastTiles = () => {};
      function canvasBitmap(context) {
        const blt = (source, ...args) => context.drawImage(source, ...args);
        return {
          blt, bltImage: blt, clearRect: (...args) => context.clearRect(...args),
          fillRect(x, y, w, h, color) {
            context.fillStyle = color;
            context.fillRect(x, y, w, h);
          }
        };
      }
      painter._lowerBitmap = canvasBitmap(lower.context);
      painter._upperBitmap = canvasBitmap(upper.context);
      paint = (x, y) => painter._paintTiles(0, 0, x, y);
    }
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) paint(x, y);
      if (y % 16 === 15) await new Promise(resolve => setTimeout(resolve, 0));
    }
    lower.context.resetTransform();
    lower.context.drawImage(upper.canvas, 0, 0);
    return new Promise((resolve, reject) => lower.canvas.toBlob(
      blob => blob ? resolve({ image: blob }) : reject(new Error(t("无法生成地图预览"))), "image/png"
    ));
  }
  return { supports, render };
}
