import { readdir } from "node:fs/promises";
import { resolve, basename } from "node:path";
import { copyInto, exists, mkdirp } from "../lib/fsx";
import { libraryArtifacts, type VersionJson } from "../lib/mojang";
import { hostOs } from "../lib/platform";
import { readProjectJson, writeProjectJson, getProjectDir, repoRoot, resolveSourceJar } from "../lib/project";

export async function setupLibs(projectName: string, minecraftDir?: string) {
  const projectDir = await getProjectDir(projectName);
  const metadata = await readProjectJson(projectDir);
  const libsDir = resolve(projectDir, "libs");

  // Default: the directory `fetch` fills. Pass a launcher's .minecraft directory to use an installed game.
  const mcDir = resolve(minecraftDir ?? resolve(repoRoot(), "minecraft"));

  console.log(`Setting up libraries for ${metadata.name}`);
  console.log(`Minecraft directory: ${mcDir}`);

  const jarName = basename(resolveSourceJar(metadata), ".jar");
  const versionJsonPath = resolve(mcDir, "versions", jarName, `${jarName}.json`);
  const versionFile = Bun.file(versionJsonPath);
  if (!(await versionFile.exists())) {
    console.error(`Version JSON not found: ${versionJsonPath}`);
    console.error(`Run 'fetch' for this version, or point at a launcher directory that has it installed.`);
    process.exit(1);
  }

  const versionJson: VersionJson = await versionFile.json();
  const wanted = libraryArtifacts(versionJson, hostOs());
  console.log(`Found ${versionJson.libraries.length} libraries in version JSON, ${wanted.length} for ${hostOs()}`);

  await mkdirp(libsDir);
  let copied = 0;
  let present = 0;
  let missing = 0;
  for (const lib of wanted) {
    const libPath = resolve(mcDir, "libraries", lib.path);
    if (!(await exists(libPath))) {
      console.log(`  Missing: ${lib.path}`);
      missing++;
      continue;
    }
    const destPath = resolve(libsDir, basename(lib.path));
    if (await exists(destPath)) {
      present++;
      continue;
    }
    await copyInto(libPath, destPath);
    copied++;
  }

  // Record what the version needs so compile and run do not guess.
  await writeProjectJson(projectDir, {
    ...metadata,
    javaRelease: versionJson.javaVersion?.majorVersion ?? metadata.javaRelease,
    mainClass: versionJson.mainClass ?? metadata.mainClass,
    assetIndex: versionJson.assetIndex?.id ?? metadata.assetIndex,
  });

  console.log(`\nLibraries setup complete:`);
  console.log(`  Copied: ${copied}`);
  console.log(`  Already present: ${present}`);
  if (missing > 0) {
    console.log(`  Missing: ${missing} (run 'fetch' to download them)`);
  }
  const total = (await readdir(libsDir)).filter((f) => f.endsWith(".jar")).length;
  console.log(`\nTotal JARs in libs/: ${total}`);
}
