import { isAbsolute, relative, resolve } from "node:path";
import { toPosix } from "./fsx";

export interface ProjectMetadata {
  name: string;
  /** Path of the jar the project was decompiled from. Relative paths are relative to the repository root. */
  sourceJar: string;
  sourceJarHash: string;
  decompileDate: string;
  vineflowerVersion: string;
  /** Java release to compile for. Taken from Mojang's version file by setup-libs. */
  javaRelease?: number;
  /** Compile and run with --enable-preview. Defaults to true, as the original toolchain did. */
  enablePreview?: boolean;
  mainClass?: string;
  /** Asset index id the client is started with. */
  assetIndex?: string;
  preserveOriginalClasses?: string[];
}

export const repoRoot = () => resolve(import.meta.dir, "../../..");

// Paths inside the repository are stored relative to it, so a project file carries no machine path.
export function storeJarPath(absoluteJar: string, root: string = repoRoot()): string {
  const rel = relative(root, absoluteJar);
  return rel.startsWith("..") || isAbsolute(rel) ? absoluteJar : toPosix(rel);
}

export function resolveSourceJar(metadata: ProjectMetadata, root: string = repoRoot()): string {
  return isAbsolute(metadata.sourceJar) ? metadata.sourceJar : resolve(root, metadata.sourceJar);
}

export async function writeProjectJson(projectDir: string, metadata: ProjectMetadata): Promise<void> {
  await Bun.write(resolve(projectDir, "project.json"), JSON.stringify(metadata, null, 2) + "\n");
}

export async function readProjectJson(projectDir: string): Promise<ProjectMetadata> {
  const file = Bun.file(resolve(projectDir, "project.json"));
  if (!(await file.exists())) {
    throw new Error(`Project not found: ${projectDir}`);
  }
  return file.json();
}

// A bare name is a directory beside tool/. A path (absolute, or containing a separator) is used as given.
export async function getProjectDir(projectName: string): Promise<string> {
  if (isAbsolute(projectName) || /[\\/]/.test(projectName)) return resolve(projectName);
  return resolve(repoRoot(), projectName);
}
