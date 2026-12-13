import { resolve } from "node:path";
import { toPosix } from "../lib/fsx";
import { getProjectDir, readProjectJson, writeProjectJson } from "../lib/project";

// Patterns that indicate decompilation artifacts that won't compile
const DECOMPILE_ARTIFACTS = [
  /SwitchBootstraps\.typeSwitch</,
  /<VAR_NAMELESS/,
  /StringConcatFactory\.</,
  /LambdaMetafactory\.</,
  /\.<[A-Z]\s*>/, // Suspicious single-letter generic like .<E> or .<T>
  /\.<Collection<\? extends [A-Z]>>/, // Generic with unbound type param
];

export const hasDecompileArtifact = (source: string) => DECOMPILE_ARTIFACTS.some((pattern) => pattern.test(source));

export async function checkDecompile(projectName: string) {
  const projectDir = await getProjectDir(projectName);
  const metadata = await readProjectJson(projectDir);
  const srcDir = resolve(projectDir, "src");

  console.log(`Checking decompiled source for artifacts in ${metadata.name}...`);

  const glob = new Bun.Glob("**/*.java");
  const problematicFiles: string[] = [];
  for await (const file of glob.scan({ cwd: srcDir, onlyFiles: true })) {
    if (hasDecompileArtifact(await Bun.file(resolve(srcDir, file)).text())) {
      problematicFiles.push(toPosix(file));
    }
  }
  problematicFiles.sort();

  if (problematicFiles.length === 0) {
    console.log("\nNo decompilation artifacts found! All files should compile.");
    return;
  }

  console.log(`\nFound ${problematicFiles.length} files with decompilation artifacts:`);
  for (const file of problematicFiles) {
    console.log(`  - ${file}`);
  }

  // Keep entries added by hand with add-preserve.
  const preserve = new Set(metadata.preserveOriginalClasses ?? []);
  for (const file of problematicFiles) preserve.add(file.replace(/\.java$/, ".class"));
  await writeProjectJson(projectDir, { ...metadata, preserveOriginalClasses: Array.from(preserve).sort() });

  console.log(`\nSaved to project.json: ${preserve.size} files use their original .class.`);
  console.log(`These will be copied from the original JAR during compilation.`);
}
