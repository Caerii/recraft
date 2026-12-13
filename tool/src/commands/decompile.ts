import { resolve, basename } from "node:path";
import { copyInto, mkdirp, rmrf } from "../lib/fsx";
import { extractJar } from "../lib/jar";
import { decompileClasses } from "../lib/vineflower";
import { getProjectDir, storeJarPath, writeProjectJson, type ProjectMetadata } from "../lib/project";
import { hashFile } from "../lib/hash";
import { hashSources, writePristine } from "../lib/pristine";

export async function decompile(jarPath: string, projectName?: string) {
  const resolvedJar = resolve(jarPath);
  const name = projectName ?? basename(jarPath, ".jar");
  const projectDir = await getProjectDir(name);

  console.log(`Decompiling ${resolvedJar} to ${projectDir}`);

  const projectExists = await Bun.file(resolve(projectDir, "project.json")).exists();
  if (projectExists) {
    console.error(`Project ${name} already exists. Use 'mcmod update' to update it.`);
    process.exit(1);
  }

  const srcDir = resolve(projectDir, "src");
  for (const dir of ["src", "resources", "libs"]) await mkdirp(resolve(projectDir, dir));

  const tempDir = resolve(projectDir, ".temp");
  await rmrf(tempDir);
  console.log("Extracting JAR...");
  await extractJar(resolvedJar, tempDir);

  console.log("Decompiling classes with Vineflower...");
  const vineflowerVersion = await decompileClasses(tempDir, srcDir);

  console.log("Copying resources...");
  await copyResources(tempDir, resolve(projectDir, "resources"));

  const metadata: ProjectMetadata = {
    name: basename(projectDir),
    sourceJar: storeJarPath(resolvedJar),
    sourceJarHash: await hashFile(resolvedJar),
    decompileDate: new Date().toISOString(),
    vineflowerVersion,
  };
  await writeProjectJson(projectDir, metadata);
  await writePristine(projectDir, await hashSources(srcDir));

  await rmrf(tempDir);

  console.log(`\nProject ${metadata.name} created successfully!`);
  console.log(`  Source: ${srcDir}`);
  console.log(`  Resources: ${resolve(projectDir, "resources")}`);
}

async function copyResources(extractedDir: string, resourcesDir: string) {
  // Everything that is not a class file, dotfiles included (for example .mcassetsroot).
  const glob = new Bun.Glob("**/*");
  for await (const file of glob.scan({ cwd: extractedDir, onlyFiles: true, dot: true })) {
    if (file.endsWith(".class")) continue;
    await copyInto(resolve(extractedDir, file), resolve(resourcesDir, file));
  }
}
