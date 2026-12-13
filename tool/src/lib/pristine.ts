import { resolve } from "node:path";
import { toPosix } from "./fsx";
import { hashString } from "./hash";

// Hashes of the decompiler's output, per source file, taken before anyone edits it.
// `update` uses them to tell a file you changed from one you did not.
export type PristineHashes = Record<string, string>;

const FILE = ".pristine.json";

export async function hashSources(srcDir: string): Promise<PristineHashes> {
  const hashes: PristineHashes = {};
  const glob = new Bun.Glob("**/*.java");
  for await (const file of glob.scan({ cwd: srcDir, onlyFiles: true })) {
    hashes[toPosix(file)] = await hashString(await Bun.file(resolve(srcDir, file)).text());
  }
  return hashes;
}

export async function readPristine(projectDir: string): Promise<PristineHashes | null> {
  const file = Bun.file(resolve(projectDir, FILE));
  return (await file.exists()) ? await file.json() : null;
}

export async function writePristine(projectDir: string, hashes: PristineHashes): Promise<void> {
  await Bun.write(resolve(projectDir, FILE), JSON.stringify(hashes));
}

export type ChangeType = "unchanged" | "added" | "modified" | "kept-local" | "conflict";

// local: the file in src/ now (undefined if absent). pristine: what the decompiler wrote last time
// (undefined if unknown). next: what the decompiler writes for the new jar.
export function classifyChange(local: string | undefined, pristine: string | undefined, next: string): ChangeType {
  if (local === undefined) return "added";
  if (local === next) return "unchanged";
  // Without a recorded baseline, a differing file may hold local edits. Never overwrite it silently.
  if (pristine === undefined) return "conflict";
  if (local === pristine) return "modified";
  if (next === pristine) return "kept-local";
  return "conflict";
}
