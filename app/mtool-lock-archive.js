import path from "node:path";
import { AppError } from "./files.js";
import { saveArchive, saveZipEntries } from "./native-saves.js";
import { exportMToolLocks, importMToolLocks, mtoolLockFiles, mtoolLockLimit } from "./public/mtool-locks.js";

export const mtoolLockArchiveLimit = 2 * mtoolLockLimit + 64 * 1024;

const byFilename = new Map(Object.entries(mtoolLockFiles).map(([section, name]) => [name.toLowerCase(), section]));

export function readMToolLockArchive(bytes) {
  if (bytes.length > mtoolLockArchiveLimit) throw new AppError("mtool-lock-format", 413);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const sections = [];
  const locks = [];
  let directory;
  try {
    for (const { leaf, relative, contents } of saveZipEntries(bytes, name => byFilename.has(name) ? mtoolLockLimit : 0)) {
      const parent = path.posix.dirname(relative);
      if (directory !== undefined && directory !== parent) throw new Error("mixed directories");
      directory = parent;
      const section = byFilename.get(leaf);
      locks.push(...importMToolLocks(decoder.decode(contents), section));
      sections.push(section);
    }
  } catch (error) {
    throw new AppError("mtool-lock-format", error.status === 413 ? 413 : 400);
  }
  if (!sections.length) throw new AppError("mtool-lock-format");
  return { sections, locks };
}

export function exportMToolLockArchive(locks) {
  if (!Array.isArray(locks) || locks.length > 512 ||
      locks.some(lock => !lock || !Object.hasOwn(mtoolLockFiles, lock.section))) throw new AppError("mtool-lock-format");
  try {
    const files = Object.entries(mtoolLockFiles).map(([section, name]) => {
      const text = exportMToolLocks(locks, section);
      importMToolLocks(text, section);
      return [name, Buffer.from(text)];
    });
    return saveArchive(files, true);
  } catch {
    throw new AppError("mtool-lock-format");
  }
}
