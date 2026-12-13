import { toPosix } from "../lib/fsx";
import { getProjectDir, readProjectJson, writeProjectJson } from "../lib/project";

// Accepts a path into src/ or a package-relative path, with either kind of slash.
export const toClassEntry = (javaFile: string) =>
  toPosix(javaFile)
    .replace(/^.*\/src\//, "")
    .replace(/\.java$/, ".class");

export async function addPreserve(projectName: string, ...javaFiles: string[]) {
  const projectDir = await getProjectDir(projectName);
  const metadata = await readProjectJson(projectDir);

  const existing = new Set(metadata.preserveOriginalClasses ?? []);
  let added = 0;
  for (const javaFile of javaFiles.flat()) {
    const classFile = toClassEntry(javaFile);
    if (!existing.has(classFile)) {
      existing.add(classFile);
      added++;
      console.log(`  + ${classFile}`);
    }
  }

  await writeProjectJson(projectDir, { ...metadata, preserveOriginalClasses: Array.from(existing).sort() });
  console.log(`\nAdded ${added} files. Total preserved: ${existing.size}`);
}
