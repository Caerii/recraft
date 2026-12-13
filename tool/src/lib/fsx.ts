import { mkdir, cp, rm, copyFile, stat } from "node:fs/promises";
import { dirname } from "node:path";

// File operations through node:fs so the tool behaves the same on Linux, macOS and Windows.
export const mkdirp = (dir: string) => mkdir(dir, { recursive: true });
export const rmrf = (path: string) => rm(path, { recursive: true, force: true });
export const copyTree = (src: string, dest: string) => cp(src, dest, { recursive: true, force: true });
export const toPosix = (path: string) => path.replaceAll("\\", "/");

export async function copyInto(src: string, dest: string): Promise<void> {
  await mkdirp(dirname(dest));
  await copyFile(src, dest);
}

export async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
