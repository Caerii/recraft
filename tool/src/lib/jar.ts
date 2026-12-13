import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { mkdirp, rmrf } from "./fsx";

async function run(argv: string[], cwd?: string): Promise<void> {
  const proc = Bun.spawn(argv, { cwd, stdout: "inherit", stderr: "inherit" });
  const exitCode = await proc.exited;
  if (exitCode !== 0) throw new Error(`${argv[0]} exited with code ${exitCode}`);
}

// Uses the JDK's own jar tool, which is present wherever javac is.
export async function extractJar(jarPath: string, destDir: string, entries: string[] = []): Promise<void> {
  await mkdirp(destDir);
  await run(["jar", "xf", resolve(jarPath), ...entries], destDir);
}

export async function createJar(sourceDir: string, outputJar: string, manifestPath?: string): Promise<void> {
  // Signature files are invalid once the jar's contents change.
  const metaInf = resolve(sourceDir, "META-INF");
  try {
    for (const file of await readdir(metaInf)) {
      if (/\.(SF|RSA|DSA|EC)$/.test(file)) await rmrf(resolve(metaInf, file));
    }
  } catch {
    // No META-INF yet.
  }
  const args = manifestPath ? ["jar", "cfm", outputJar, manifestPath] : ["jar", "cf", outputJar];
  await run([...args, "-C", sourceDir, "."]);
}

export async function readEntryText(jarPath: string, entry: string, scratchDir: string): Promise<string | null> {
  await rmrf(scratchDir);
  try {
    await extractJar(jarPath, scratchDir, [entry]);
    const file = Bun.file(resolve(scratchDir, entry));
    return (await file.exists()) ? await file.text() : null;
  } catch {
    return null;
  } finally {
    await rmrf(scratchDir);
  }
}
