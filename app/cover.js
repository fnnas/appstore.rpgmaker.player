import path from "node:path";

export const coverLimit = 6 * 1024 * 1024;

const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const encryptedHeader = Buffer.from("5250474d560000000003010000000000", "hex");

export function coverType(bytes) {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(pngHeader) &&
      bytes.toString("ascii", 12, 16) === "IHDR") return "image/png";
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
      bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9) return "image/jpeg";
  if (bytes.length >= 20 && bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP" &&
      ["VP8 ", "VP8L", "VP8X"].includes(bytes.toString("ascii", 12, 16))) return "image/webp";
  return null;
}

function decodeTitleImage(bytes, key) {
  const headerLength = encryptedHeader.length;
  if (!key || bytes.length < headerLength + 24 ||
      !bytes.subarray(0, headerLength).equals(encryptedHeader)) return null;

  // MV and MZ encrypt only the first 16 bytes of the payload.
  const image = bytes.subarray(headerLength);
  for (let index = 0; index < headerLength; index++) image[index] ^= key[index];
  return image;
}

async function readCoverAsset(scope, root, relative, limit) {
  try {
    return await scope.readAsset(root, path.join(root, relative), limit);
  } catch (error) {
    if (["authorization", "missing", "too-large", "ENOENT", "ENOTDIR", "EACCES", "ELOOP", "path"].includes(error.code)) {
      return null;
    }
    throw error;
  }
}

async function coverSystem(scope, root) {
  const data = await readCoverAsset(scope, root, "data/System.json", 8 * 1024 * 1024);
  try { return data ? JSON.parse(data.toString("utf8").replace(/^\uFEFF/, "")) : null; }
  catch { return null; }
}

const coverKey = system => typeof system?.encryptionKey === "string" && /^[0-9a-f]{32}$/i.test(system.encryptionKey)
  ? Buffer.from(system.encryptionKey, "hex") : null;

export async function chosenGameCover(game, scope, file) {
  const extension = path.extname(file).toLowerCase();
  const encrypted = extension === (game.engine === "MZ" ? ".png_" : ".rpgmvp");
  if (!encrypted && ![".png", ".jpg", ".jpeg", ".webp"].includes(extension)) return null;
  const bytes = await scope.read(file, coverLimit + (encrypted ? encryptedHeader.length : 0));
  const image = encrypted ? decodeTitleImage(bytes, coverKey(await coverSystem(scope, game.root))) : bytes;
  const type = image && coverType(image);
  return type && (!encrypted || type === "image/png") ? image : null;
}

export async function* gameTitleImages(game, scope, layers = [1, 2]) {
  const system = await coverSystem(scope, game.root);
  const encryptedExt = game.engine === "MZ" ? ".png_" : ".rpgmvp";
  const key = coverKey(system);
  const extensions = key && system?.hasEncryptedImages ? [encryptedExt, ".png"] : [".png"];
  if (key && !system?.hasEncryptedImages) extensions.push(encryptedExt);
  for (const number of layers) {
    const name = system?.[`title${number}Name`];
    let image = null;
    if (typeof name === "string" && name && name.length <= 200 && !name.startsWith(".") && !/[/:\\\p{C}]/u.test(name)) {
      for (const extension of extensions) {
        const encrypted = extension === encryptedExt;
        const relative = `img/titles${number}/${name}${extension}`;
        const bytes = await readCoverAsset(scope, game.root, relative, coverLimit + (encrypted ? encryptedHeader.length : 0));
        if (!bytes) continue;
        const candidate = encrypted ? decodeTitleImage(bytes, key) : bytes;
        if (candidate && coverType(candidate) === "image/png") {
          image = candidate;
          break;
        }
      }
    }
    yield { number, image };
  }
}
