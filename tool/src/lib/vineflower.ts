import { basename } from "node:path";
import { exists } from "./fsx";

const HOMEBREW_PATH = "/opt/homebrew/bin/vineflower";

export interface VineflowerCommand {
  argv: string[];
  version: string;
}

// Where Vineflower comes from, in order:
//   VINEFLOWER_JAR  a vineflower jar, run with `java -jar`
//   VINEFLOWER      an executable
//   the Homebrew install, if present
//   `vineflower` on PATH
// VINEFLOWER_ARGS adds options before the input and output paths (for example a thread limit).
export async function resolveVineflower(env: Record<string, string | undefined> = process.env): Promise<VineflowerCommand> {
  const extra = (env.VINEFLOWER_ARGS ?? "").split(/\s+/).filter(Boolean);
  const versionOf = (path: string) =>
    env.VINEFLOWER_VERSION ?? basename(path).match(/(\d+\.\d+(?:\.\d+)?)/)?.[1] ?? "unknown";
  if (env.VINEFLOWER_JAR) {
    return { argv: ["java", "-jar", env.VINEFLOWER_JAR, ...extra], version: versionOf(env.VINEFLOWER_JAR) };
  }
  if (env.VINEFLOWER) return { argv: [env.VINEFLOWER, ...extra], version: versionOf(env.VINEFLOWER) };
  if (await exists(HOMEBREW_PATH)) return { argv: [HOMEBREW_PATH, ...extra], version: versionOf("") };
  const onPath = Bun.which("vineflower");
  if (onPath) return { argv: [onPath, ...extra], version: versionOf("") };
  throw new Error("Vineflower not found. Set VINEFLOWER_JAR to a vineflower jar, or VINEFLOWER to an executable.");
}

// Decompiles every .class under inputDir (or inside a jar) into outputDir, keeping the package layout.
export async function decompileClasses(inputDir: string, outputDir: string): Promise<string> {
  const { argv, version } = await resolveVineflower();
  const proc = Bun.spawn([...argv, "--folder", inputDir, outputDir], { stdout: "inherit", stderr: "inherit" });
  const exitCode = await proc.exited;
  if (exitCode !== 0) {
    throw new Error(`Vineflower exited with code ${exitCode}`);
  }
  return version;
}

export const decompileJar = decompileClasses;
