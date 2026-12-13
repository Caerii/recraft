import { resolve, dirname } from "node:path";
import { readProjectJson, writeProjectJson, getProjectDir, resolveSourceJar } from "../lib/project";
import { compileJava, findLibraries } from "../lib/javac";
import { createJar, extractJar } from "../lib/jar";
import { copyInto, copyTree, exists, mkdirp, rmrf } from "../lib/fsx";

export interface CompileFlags {
  /** When javac rejects a file, add it to the preserve list and try again. */
  autoPreserve?: boolean;
}

const MAX_ATTEMPTS = 10;

export async function compile(projectName: string, outputPath?: string, flags: CompileFlags = {}) {
  const projectDir = await getProjectDir(projectName);
  let metadata = await readProjectJson(projectDir);
  const sourceJar = resolveSourceJar(metadata);

  console.log(`Compiling project: ${metadata.name}`);

  const srcDir = resolve(projectDir, "src");
  const resourcesDir = resolve(projectDir, "resources");
  const libsDir = resolve(projectDir, "libs");
  const tempDir = resolve(projectDir, ".build");
  const classesDir = resolve(tempDir, "classes");

  await rmrf(tempDir);

  const libraries = await findLibraries(libsDir);
  if (libraries.length > 0) {
    console.log(`Using ${libraries.length} library JARs in classpath`);
  }
  const jarExtractDir = resolve(tempDir, "original-classes");
  let extracted = false;
  let preserveClasses: string[] = [];

  for (let attempt = 1; ; attempt++) {
    await rmrf(classesDir);
    await mkdirp(classesDir);

    // Files on the preserve list are not recompiled; their original .class files are used instead.
    preserveClasses = metadata.preserveOriginalClasses ?? [];
    const excludeJavaFiles = new Set(preserveClasses.map((c) => c.replace(/\.class$/, ".java")));

    // The original jar goes on the classpath so preserved classes and their inner classes resolve.
    const classpath = [...libraries];
    if (preserveClasses.length > 0) {
      console.log(`Preserving ${preserveClasses.length} original .class files`);
      classpath.push(sourceJar);
      if (!extracted) {
        await extractJar(sourceJar, jarExtractDir);
        extracted = true;
      }
    }

    const failed = await compileJava(
      {
        sourceDir: srcDir,
        outputDir: classesDir,
        classpath,
        release: metadata.javaRelease,
        enablePreview: metadata.enablePreview,
        excludeFiles: excludeJavaFiles,
      },
      flags.autoPreserve,
    );
    if (failed.length === 0) break;
    if (attempt >= MAX_ATTEMPTS) throw new Error(`Still failing after ${MAX_ATTEMPTS} attempts`);

    const preserve = new Set(preserveClasses);
    for (const file of failed) preserve.add(file.replace(/\.java$/, ".class"));
    metadata = { ...metadata, preserveOriginalClasses: Array.from(preserve).sort() };
    await writeProjectJson(projectDir, metadata);
    console.log(`Added ${failed.length} files to the preserve list (${preserve.size} total); compiling again...`);
  }

  if (preserveClasses.length > 0) {
    console.log("Copying preserved .class files to output...");
    for (const classFile of preserveClasses) {
      const srcPath = resolve(jarExtractDir, classFile);
      const classDir = dirname(classFile);
      const className = classFile.replace(/\.class$/, "").split("/").pop()!;

      if (await exists(srcPath)) {
        await copyInto(srcPath, resolve(classesDir, classFile));
      }

      // Inner classes travel with their outer class.
      const innerGlob = new Bun.Glob(`${className}$*.class`);
      const classSourceDir = resolve(jarExtractDir, classDir);
      try {
        for await (const innerFile of innerGlob.scan({ cwd: classSourceDir, onlyFiles: true })) {
          await copyInto(resolve(classSourceDir, innerFile), resolve(classesDir, classDir, innerFile));
        }
      } catch {
        // Directory might not exist
      }
    }
  }

  console.log("Copying resources...");
  if (await exists(resourcesDir)) {
    await copyTree(resourcesDir, classesDir);
  }

  const output = outputPath ? resolve(outputPath) : resolve(projectDir, `${metadata.name}-modded.jar`);
  const manifestPath = resolve(classesDir, "META-INF/MANIFEST.MF");
  const hasManifest = await exists(manifestPath);

  console.log(`Creating JAR: ${output}`);
  await mkdirp(dirname(output));
  await createJar(classesDir, output, hasManifest ? manifestPath : undefined);

  await rmrf(tempDir);

  console.log(`\nCompilation complete: ${output}`);
}
