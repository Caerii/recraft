import { resolve } from "node:path";
import { readProjectJson, writeProjectJson, getProjectDir, storeJarPath } from "../lib/project";
import { extractJar } from "../lib/jar";
import { decompileClasses } from "../lib/vineflower";
import { hashFile, hashString } from "../lib/hash";
import { copyInto, mkdirp, rmrf, toPosix } from "../lib/fsx";
import { classifyChange, hashSources, readPristine, writePristine, type ChangeType } from "../lib/pristine";

// Moves a project to a new Minecraft jar without losing local edits.
//   a file you did not touch            -> replaced with the new decompile
//   a file you edited, unchanged upstream -> left alone
//   a file you edited that also changed upstream -> written with both versions between conflict markers
export async function update(projectName: string, newJarPath: string) {
  const projectDir = await getProjectDir(projectName);
  const metadata = await readProjectJson(projectDir);
  const resolvedJar = resolve(newJarPath);

  console.log(`Updating project ${metadata.name} from ${resolvedJar}`);

  const srcDir = resolve(projectDir, "src");
  const tempDir = resolve(projectDir, ".update-temp");
  const newSrcDir = resolve(tempDir, "src");

  await rmrf(tempDir);
  await mkdirp(newSrcDir);

  console.log("Extracting new JAR...");
  await extractJar(resolvedJar, resolve(tempDir, "extracted"));

  console.log("Decompiling new JAR...");
  const vineflowerVersion = await decompileClasses(resolve(tempDir, "extracted"), newSrcDir);

  console.log("\nComparing files...");
  const pristine = await readPristine(projectDir);
  if (!pristine) {
    console.log("No recorded baseline (.pristine.json). Every file that differs is treated as a conflict.");
  }
  const nextPristine = await hashSources(newSrcDir);
  const counts: Record<ChangeType | "deleted", number> = {
    unchanged: 0,
    added: 0,
    modified: 0,
    "kept-local": 0,
    conflict: 0,
    deleted: 0,
  };

  for (const [file, nextHash] of Object.entries(nextPristine)) {
    const localFile = Bun.file(resolve(srcDir, file));
    const localText = (await localFile.exists()) ? await localFile.text() : undefined;
    const localHash = localText === undefined ? undefined : await hashString(localText);
    const change = classifyChange(localHash, pristine?.[file], nextHash);
    counts[change]++;
    if (change === "added" || change === "modified") {
      await copyInto(resolve(newSrcDir, file), resolve(srcDir, file));
      console.log(`  ${change === "added" ? "+" : "M"} ${file}`);
    } else if (change === "conflict") {
      const upstream = await Bun.file(resolve(newSrcDir, file)).text();
      await Bun.write(resolve(srcDir, file), `<<<<<<< LOCAL\n${localText}=======\n${upstream}>>>>>>> UPSTREAM\n`);
      console.log(`  C ${file} (conflict markers added)`);
    } else if (change === "kept-local") {
      console.log(`  = ${file} (your edit kept)`);
    }
  }

  // Files the new version no longer has are reported, never removed.
  const glob = new Bun.Glob("**/*.java");
  for await (const found of glob.scan({ cwd: srcDir, onlyFiles: true })) {
    const file = toPosix(found);
    if (!(file in nextPristine)) {
      counts.deleted++;
      console.log(`  - ${file} (gone upstream, still present locally)`);
    }
  }

  console.log(`\nChanges:`);
  console.log(`  Added: ${counts.added}`);
  console.log(`  Replaced (no local edits): ${counts.modified}`);
  console.log(`  Kept (local edits, unchanged upstream): ${counts["kept-local"]}`);
  console.log(`  Conflicts: ${counts.conflict}`);
  console.log(`  Gone upstream: ${counts.deleted}`);

  await writeProjectJson(projectDir, {
    ...metadata,
    sourceJar: storeJarPath(resolvedJar),
    sourceJarHash: await hashFile(resolvedJar),
    decompileDate: new Date().toISOString(),
    vineflowerVersion,
  });
  await writePristine(projectDir, nextPristine);

  await rmrf(tempDir);

  console.log(`\nUpdate complete! Run 'check' again: the preserve list belongs to the old version.`);
  if (counts.conflict > 0) {
    console.log(`\nWARNING: ${counts.conflict} files have conflicts that need manual resolution.`);
    console.log(`Search for "<<<<<<< LOCAL" in your source files.`);
  }
}
