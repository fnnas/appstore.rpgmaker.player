import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import path from "node:path";

export class AppError extends Error {
  constructor(code, status = 400, details) {
    super(code);
    this.code = code;
    this.status = status;
    if (details) this.details = details;
  }
}

export function inside(root, file) {
  const rel = path.relative(root, file);
  return !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`);
}

export function absolute(input) {
  if (typeof input !== "string" || input.length > 4096 || /[\x00-\x1f]/.test(input) || !path.isAbsolute(input)) {
    throw new AppError("path");
  }
  const clean = path.resolve(input);
  if (clean === path.parse(clean).root || input.split(path.sep).some(part => part === ".." || part === ".")) {
    throw new AppError("path");
  }
  return clean;
}

export function relativeAsset(input) {
  if (typeof input !== "string" || input.length > 2048 || /[\\\x00-\x1f]/.test(input) ||
    input.split("/").some(part => !part || part === "." || part === ".." || part.startsWith("."))) {
    throw new AppError("asset-path");
  }
  return input;
}

const linux = process.platform === "linux";
const O_PATH = 0o10000000;
const parentFd = fd => `/proc/self/fd/${fd}`;

// Keep each ancestor pinned while opening its child. Authorizations refer to path names,
// so symbolic links are refused even when they point inside an authorized directory.
function requireEntryType(stat, expectDirectory) {
  if (stat.isSymbolicLink()) throw new AppError("path", 400, { reason: "symbolic-link" });
  if (expectDirectory ? !stat.isDirectory() : !stat.isFile()) {
    throw new AppError("path", 400, { reason: expectDirectory ? "not-a-directory" : "not-a-regular-file" });
  }
}

async function withEntry(file, expectDirectory, use) {
  if (!linux) {
    const actual = await realpath(file);
    if (actual !== file) {
      const caseMismatch = process.platform === "win32" && actual.toLowerCase() === file.toLowerCase();
      throw new AppError("path", 400, { reason: caseMismatch ? "case-mismatch" : "symbolic-link" });
    }
    const stat = await lstat(file);
    requireEntryType(stat, expectDirectory);
    return use(file, stat);
  }
  const { root } = path.parse(file);
  const parts = file.slice(root.length).split(path.sep);
  const dirFlags = O_PATH | constants.O_NOFOLLOW | constants.O_DIRECTORY;
  let handle = await open(root, dirFlags);
  try {
    for (const [index, part] of parts.entries()) {
      const flags = index === parts.length - 1 && !expectDirectory ? O_PATH | constants.O_NOFOLLOW : dirFlags;
      const child = await open(path.join(parentFd(handle.fd), part), flags);
      const previous = handle;
      handle = child;
      await previous.close();
    }
    const stat = await handle.stat();
    requireEntryType(stat, expectDirectory);
    return await use(parentFd(handle.fd), stat);
  } finally {
    await handle.close();
  }
}

export async function kind(file, reportAccessErrors = false) {
  for (const [directory, name] of [[false, "file"], [true, "directory"]]) {
    try {
      return await withEntry(file, directory, () => name);
    } catch (error) {
      if (reportAccessErrors && (["EACCES", "EPERM", "ELOOP"].includes(error.code) || error.details?.reason === "symbolic-link")) {
        throw error;
      }
      if (!["ENOENT", "ENOTDIR", "ELOOP", "EACCES", "path"].includes(error.code)) throw error;
    }
  }
  return null;
}

export const readDirectory = file => withEntry(file, true, opened => readdir(opened, { withFileTypes: true }));

export async function readFile(file, limit) {
  return withEntry(file, false, async (opened, stat) => {
    if (stat.size > limit) throw new AppError("too-large", 413, { reason: "size-limit", limit, size: stat.size });
    const reader = await open(opened, "r");
    try {
      const buffer = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await reader.read(buffer, offset, buffer.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      return buffer.subarray(0, offset);
    } finally {
      await reader.close();
    }
  });
}
