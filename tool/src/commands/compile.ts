import { resolve, dirname } from "node:path";
import { readProjectJson, getProjectDir, resolveSourceJar } from "../lib/project";
import { compileJava, findLibraries } from "../lib/javac";
import { createJar, extractJar } from "../lib/jar";
import { copyInto, copyTree, exists, mkdirp, rmrf } from "../lib/fsx";

export async function compile(projectName: string, outputPath?: string) {
  const projectDir = await getProjectDir(projectName);
  const metadata = await readProjectJson(projectDir);
  const sourceJar = resolveSourceJar(metadata);

  console.log(`Compiling project: ${metadata.name}`);

  const srcDir = resolve(projectDir, "src");
  const resourcesDir = resolve(projectDir, "resources");
  const libsDir = resolve(projectDir, "libs");
  const tempDir = resolve(projectDir, ".build");
  const classesDir = resolve(tempDir, "classes");

  await rmrf(tempDir);
  await mkdirp(classesDir);

  const classpath = await findLibraries(libsDir);
  if (classpath.length > 0) {
    console.log(`Using ${classpath.length} library JARs in classpath`);
  }

  // Files on the preserve list are not recompiled; their original .class files are used instead.
  const preserveClasses = metadata.preserveOriginalClasses ?? [];
  const excludeJavaFiles = new Set(preserveClasses.map((c) => c.replace(/\.class$/, ".java")));

  // The original jar goes on the classpath so preserved classes and their inner classes resolve.
  const jarExtractDir = resolve(tempDir, "original-classes");
  if (preserveClasses.length > 0) {
    console.log(`Preserving ${preserveClasses.length} original .class files`);
    console.log("Adding original JAR to classpath...");
    classpath.push(sourceJar);
    await extractJar(sourceJar, jarExtractDir);
  }

  await compileJava({
    sourceDir: srcDir,
    outputDir: classesDir,
    classpath,
    release: metadata.javaRelease,
    enablePreview: metadata.enablePreview,
    excludeFiles: excludeJavaFiles,
  });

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
