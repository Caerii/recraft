import { expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile } from "../src/commands/compile";
import { addPreserve } from "../src/commands/add-preserve";
import { checkDecompile } from "../src/commands/check-decompile";
import { extractJar } from "../src/lib/jar";

async function sh(argv: string[], cwd?: string): Promise<string> {
  const proc = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) throw new Error(`${argv.join(" ")} failed: ${err}`);
  return out + err;
}

// The real toolchain on a tiny jar: build an "original" jar, treat it as a decompiled project where one
// file cannot be recompiled, edit another file, compile, and run the result.
test("compile recompiles edited sources and carries preserved classes from the original jar", async () => {
  const major = Number((await sh(["javac", "-version"])).match(/javac (\d+)/)![1]);
  const dir = await mkdtemp(join(tmpdir(), "recraft-test-"));
  try {
    // Original jar: Main prints "original", Helper (with an inner class) returns "helper".
    const orig = join(dir, "orig");
    await mkdir(join(orig, "pkg"), { recursive: true });
    await writeFile(join(orig, "pkg/Main.java"), `package pkg; public class Main { public static void main(String[] a) { System.out.println("original " + Helper.value()); } }`);
    await writeFile(join(orig, "pkg/Tricky.java"), `package pkg; public class Tricky { int x = 1; }`);
    await writeFile(join(orig, "pkg/Helper.java"), `package pkg; public class Helper { static class Inner { String v() { return "helper"; } } public static String value() { return new Inner().v(); } }`);
    await mkdir(join(dir, "classes"));
    await sh(["javac", "-d", join(dir, "classes"), join(orig, "pkg/Main.java"), join(orig, "pkg/Helper.java"), join(orig, "pkg/Tricky.java")]);
    await writeFile(join(dir, "classes/data.txt"), "resource");
    const jar = join(dir, "original.jar");
    await sh(["jar", "cf", jar, "-C", join(dir, "classes"), "."]);

    // Project: Main is edited; Helper's source is a decompile artifact that javac would reject.
    const project = join(dir, "proj");
    await mkdir(join(project, "src/pkg"), { recursive: true });
    await mkdir(join(project, "resources"), { recursive: true });
    await writeFile(join(project, "resources/data.txt"), "resource");
    await writeFile(join(project, "src/pkg/Main.java"), `package pkg; public class Main { public static void main(String[] a) { System.out.println("modded " + Helper.value()); } }`);
    await writeFile(join(project, "src/pkg/Helper.java"), `package pkg; public class Helper { Object o = SwitchBootstraps.typeSwitch<"broken">; }`);
    await writeFile(
      join(project, "project.json"),
      JSON.stringify({ name: "proj", sourceJar: jar, sourceJarHash: "", decompileDate: "", vineflowerVersion: "test", javaRelease: major, enablePreview: false }),
    );

    await checkDecompile(project);
    const meta = await Bun.file(join(project, "project.json")).json();
    expect(meta.preserveOriginalClasses).toEqual(["pkg/Helper.class"]);

    await addPreserve(project, join(project, "src", "pkg", "Helper.java"));
    expect((await Bun.file(join(project, "project.json")).json()).preserveOriginalClasses).toEqual(["pkg/Helper.class"]);

    // Tricky compiled fine originally; its "decompiled" source does not, and check has no pattern for it.
    await writeFile(join(project, "src/pkg/Tricky.java"), `package pkg; public class Tricky { int x = "not an int"; }`);
    const out = join(dir, "out", "modded.jar");
    await expect(compile(project, out)).rejects.toThrow();
    await compile(project, out, { autoPreserve: true });
    expect((await Bun.file(join(project, "project.json")).json()).preserveOriginalClasses).toEqual(["pkg/Helper.class", "pkg/Tricky.class"]);

    expect((await sh(["java", "-cp", out, "pkg.Main"])).trim()).toBe("modded helper");
    const unpacked = join(dir, "unpacked");
    await extractJar(out, unpacked);
    expect(await Bun.file(join(unpacked, "pkg/Helper$Inner.class")).exists()).toBe(true);
    expect(await Bun.file(join(unpacked, "pkg/Tricky.class")).exists()).toBe(true);
    expect(await Bun.file(join(unpacked, "data.txt")).text()).toBe("resource");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);
