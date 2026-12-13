import { resolve } from "node:path";
import { mkdirp, rmrf, toPosix } from "./fsx";
import { joinClasspath } from "./platform";

export interface CompileOptions {
  sourceDir: string;
  outputDir: string;
  classpath?: string[];
  release?: number;
  enablePreview?: boolean;
  /** Source files to skip, as forward-slash paths relative to sourceDir. */
  excludeFiles?: Set<string>;
}

export function javacArgs(options: CompileOptions, fileListPath: string, env = process.env): string[] {
  const { outputDir, classpath = [], release = 25, enablePreview = true } = options;
  const args = ["javac", "--release", String(release)];
  if (enablePreview) args.push("--enable-preview");
  args.push(...(env.RECRAFT_JAVAC_ARGS ?? "").split(/\s+/).filter(Boolean));
  args.push("-d", outputDir);
  if (classpath.length > 0) args.push("-cp", joinClasspath(classpath));
  args.push(`@${fileListPath}`);
  return args;
}

export async function compileJava(options: CompileOptions): Promise<void> {
  const { sourceDir, outputDir, excludeFiles = new Set() } = options;
  const glob = new Bun.Glob("**/*.java");
  const javaFiles: string[] = [];
  let excluded = 0;
  for await (const file of glob.scan({ cwd: sourceDir, onlyFiles: true })) {
    if (excludeFiles.has(toPosix(file))) {
      excluded++;
      continue;
    }
    javaFiles.push(resolve(sourceDir, file));
  }
  if (excluded > 0) {
    console.log(`Excluded ${excluded} files from compilation`);
  }
  if (javaFiles.length === 0) {
    throw new Error("No .java files found to compile");
  }
  console.log(`Compiling ${javaFiles.length} Java files...`);

  await mkdirp(outputDir);
  // javac reads the file list from an argument file. Inside one, a backslash is an escape,
  // so paths are written quoted with forward slashes.
  const fileListPath = resolve(outputDir, ".javac-files");
  await Bun.write(fileListPath, javaFiles.map((f) => `"${toPosix(f)}"`).join("\n"));

  const proc = Bun.spawn(javacArgs(options, fileListPath), { stdout: "inherit", stderr: "inherit" });
  const exitCode = await proc.exited;
  await rmrf(fileListPath);
  if (exitCode !== 0) {
    throw new Error(`javac exited with code ${exitCode}`);
  }
}

export async function findLibraries(libsDir: string): Promise<string[]> {
  const glob = new Bun.Glob("**/*.jar");
  const jars: string[] = [];
  try {
    for await (const file of glob.scan({ cwd: libsDir, onlyFiles: true })) {
      jars.push(resolve(libsDir, file));
    }
  } catch {
    // libs directory may not exist
  }
  return jars.sort();
}
