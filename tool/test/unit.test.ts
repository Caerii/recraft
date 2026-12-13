import { expect, test } from "bun:test";
import { defaultLauncherDir, hostOs, joinClasspath, rulesAllow } from "../src/lib/platform";
import { assertMojangUrl, libraryArtifacts, parseBundleList, pickVersion, type VersionJson } from "../src/lib/mojang";
import { classifyChange } from "../src/lib/pristine";
import { resolveSourceJar, storeJarPath, type ProjectMetadata } from "../src/lib/project";
import { failedSources, javacArgs } from "../src/lib/javac";
import { resolveVineflower } from "../src/lib/vineflower";
import { toClassEntry } from "../src/commands/add-preserve";
import { hasDecompileArtifact } from "../src/commands/check-decompile";
import { runArgs } from "../src/commands/run";

test("host os maps node platforms to Mojang names", () => {
  expect(hostOs("win32")).toBe("windows");
  expect(hostOs("darwin")).toBe("osx");
  expect(hostOs("linux")).toBe("linux");
});

test("library rules: last applicable rule wins, rules with no match disallow", () => {
  expect(rulesAllow(undefined, "linux")).toBe(true);
  expect(rulesAllow([{ action: "allow", os: { name: "osx" } }], "linux")).toBe(false);
  expect(rulesAllow([{ action: "allow", os: { name: "osx" } }], "osx")).toBe(true);
  expect(rulesAllow([{ action: "allow" }, { action: "disallow", os: { name: "windows" } }], "windows")).toBe(false);
  expect(rulesAllow([{ action: "allow" }, { action: "disallow", os: { name: "windows" } }], "linux")).toBe(true);
  expect(rulesAllow([{ action: "allow", os: { name: "windows", arch: "x86" } }], "windows", "x64")).toBe(false);
});

const version: VersionJson = {
  id: "26.4",
  libraries: [
    { name: "a", downloads: { artifact: { path: "a/a.jar", url: "https://libraries.minecraft.net/a/a.jar", sha1: "1", size: 1 } } },
    { name: "a-dup", downloads: { artifact: { path: "a/a.jar", url: "https://libraries.minecraft.net/a/a.jar", sha1: "1", size: 1 } } },
    {
      name: "natives-macos",
      downloads: { artifact: { path: "n/mac.jar", url: "https://libraries.minecraft.net/n/mac.jar", sha1: "2", size: 1 } },
      rules: [{ action: "allow", os: { name: "osx" } }],
    },
    { name: "no-artifact" },
  ],
};

test("library artifacts are filtered by host and listed once", () => {
  expect(libraryArtifacts(version, "linux").map((a) => a.path)).toEqual(["a/a.jar"]);
  expect(libraryArtifacts(version, "osx").map((a) => a.path)).toEqual(["a/a.jar", "n/mac.jar"]);
});

test("version lookup understands latest and rejects unknown ids", () => {
  const manifest = {
    latest: { release: "26.4", snapshot: "26.4.1-rc-1" },
    versions: [
      { id: "26.4.1-rc-1", type: "snapshot", url: "u2", releaseTime: "2026-12-10" },
      { id: "26.4", type: "release", url: "u1", releaseTime: "2026-12-08" },
    ],
  };
  expect(pickVersion(manifest, "latest").url).toBe("u1");
  expect(pickVersion(manifest, "latest-snapshot").url).toBe("u2");
  expect(pickVersion(manifest, "26.4").id).toBe("26.4");
  expect(() => pickVersion(manifest, "1.0")).toThrow();
});

test("server bundle lists parse, blank lines ignored", () => {
  expect(parseBundleList("abc\t26.4\t26.4/server-26.4.jar\r\n\n")).toEqual([
    { hash: "abc", id: "26.4", path: "26.4/server-26.4.jar" },
  ]);
});

test("downloads are refused from hosts that are not Mojang's", () => {
  expect(assertMojangUrl("https://piston-data.mojang.com/v1/x.jar").hostname).toBe("piston-data.mojang.com");
  expect(assertMojangUrl("https://libraries.minecraft.net/x.jar").hostname).toBe("libraries.minecraft.net");
  expect(() => assertMojangUrl("https://evil-mojang.com/x.jar")).toThrow();
  expect(() => assertMojangUrl("http://piston-data.mojang.com/x.jar")).toThrow();
  expect(() => assertMojangUrl("https://mojang.com.example.org/x.jar")).toThrow();
});

test("update never overwrites a local edit", () => {
  expect(classifyChange(undefined, undefined, "n")).toBe("added");
  expect(classifyChange("n", "p", "n")).toBe("unchanged");
  expect(classifyChange("p", "p", "n")).toBe("modified"); // untouched locally: take the new decompile
  expect(classifyChange("mine", "p", "p")).toBe("kept-local"); // edited locally, same upstream: keep
  expect(classifyChange("mine", "p", "n")).toBe("conflict"); // edited locally and changed upstream
  expect(classifyChange("x", undefined, "n")).toBe("conflict"); // no baseline: assume it may be an edit
});

test("jar paths inside the repository are stored relative, with forward slashes", () => {
  const root = process.platform === "win32" ? "C:\\repo" : "/repo";
  const inside = process.platform === "win32" ? "C:\\repo\\minecraft\\versions\\26.4\\26.4.jar" : "/repo/minecraft/versions/26.4/26.4.jar";
  const outside = process.platform === "win32" ? "D:\\jars\\26.4.jar" : "/jars/26.4.jar";
  expect(storeJarPath(inside, root)).toBe("minecraft/versions/26.4/26.4.jar");
  expect(storeJarPath(outside, root)).toBe(outside);
  const meta = { sourceJar: "minecraft/versions/26.4/26.4.jar" } as ProjectMetadata;
  expect(resolveSourceJar(meta, root)).toBe(inside);
  expect(resolveSourceJar({ sourceJar: outside } as ProjectMetadata, root)).toBe(outside);
});

test("classpath uses the host separator", () => {
  expect(joinClasspath(["a.jar", "b.jar"], ";")).toBe("a.jar;b.jar");
  expect(joinClasspath(["a.jar", "b.jar"], ":")).toBe("a.jar:b.jar");
});

test("javac arguments follow the project settings", () => {
  const base = { sourceDir: "s", outputDir: "o" };
  expect(javacArgs(base, "list", {})).toEqual(["javac", "--release", "25", "--enable-preview", "-d", "o", "@list"]);
  expect(javacArgs({ ...base, release: 21, enablePreview: false }, "list", { RECRAFT_JAVAC_ARGS: "-J-Xmx4g" })).toEqual([
    "javac", "--release", "21", "-J-Xmx4g", "-d", "o", "@list",
  ]);
});

test("vineflower comes from the environment before any fixed path", async () => {
  const fromJar = await resolveVineflower({ VINEFLOWER_JAR: "/tools/vineflower-1.11.2.jar", VINEFLOWER_ARGS: "-thr=4" });
  expect(fromJar.argv).toEqual(["java", "-jar", "/tools/vineflower-1.11.2.jar", "-thr=4"]);
  expect(fromJar.version).toBe("1.11.2");
  expect((await resolveVineflower({ VINEFLOWER: "/bin/vf" })).argv).toEqual(["/bin/vf"]);
});

test("preserve entries accept either slash", () => {
  expect(toClassEntry("mc-26.4\\src\\net\\minecraft\\Foo.java")).toBe("net/minecraft/Foo.class");
  expect(toClassEntry("/x/mc-26.4/src/net/minecraft/Foo.java")).toBe("net/minecraft/Foo.class");
  expect(toClassEntry("net/minecraft/Foo.java")).toBe("net/minecraft/Foo.class");
});

test("decompile artifacts are detected", () => {
  expect(hasDecompileArtifact("int x = SwitchBootstraps.typeSwitch<...>")).toBe(true);
  expect(hasDecompileArtifact("class Plain { void f() {} }")).toBe(false);
});

test("run builds a java command from the project file", () => {
  const meta = { name: "p", mainClass: "net.minecraft.server.Main", enablePreview: false } as ProjectMetadata;
  expect(runArgs(meta, "p.jar", ["a.jar"], ["--nogui"])).toEqual([
    "java", "-cp", joinClasspath(["p.jar", "a.jar"]), "net.minecraft.server.Main", "--nogui",
  ]);
  expect(() => runArgs({ name: "p" } as ProjectMetadata, "p.jar", [], [])).toThrow();
});

test("client launch differs by host only where it must", () => {
  const meta = { name: "mc-26.4", mainClass: "net.minecraft.client.main.Main", javaRelease: 25, assetIndex: "30" } as ProjectMetadata;
  const on = (os: "windows" | "osx" | "linux") => runArgs(meta, "p.jar", [], [], { os, launcherDir: "L", runDir: "R" });
  expect(on("osx")).toContain("-XstartOnFirstThread");
  expect(on("linux")).not.toContain("-XstartOnFirstThread");
  expect(on("windows")).not.toContain("-XstartOnFirstThread");
  const linux = on("linux");
  expect(linux.slice(linux.indexOf("--assetIndex"), linux.indexOf("--assetIndex") + 2)).toEqual(["--assetIndex", "30"]);
  expect(linux).toContain("--enable-preview");
});

test("launcher directory follows the convention of each platform", () => {
  expect(defaultLauncherDir("windows", { APPDATA: "C:/Users/u/AppData/Roaming" })).toBe("C:/Users/u/AppData/Roaming/.minecraft");
  expect(defaultLauncherDir("osx", { HOME: "/Users/u" })).toBe("/Users/u/Library/Application Support/minecraft");
  expect(defaultLauncherDir("linux", { HOME: "/home/u" })).toBe("/home/u/.minecraft");
});

test("javac errors are mapped back to source files on either platform", () => {
  const unix = "/p/src/net/A.java:12: error: incompatible types\n  x\n/p/src/net/A.java:30: error: again\n/p/src/net/B.java:3: warning: w\n/p/src/C.java:1: error: e\n/other/D.java:1: error: e";
  expect(failedSources(unix, "/p/src")).toEqual(["C.java", "net/A.java"]);
  if (process.platform === "win32") {
    expect(failedSources("C:\\p\\src\\net\\A.java:12: error: x", "C:\\p\\src")).toEqual(["net/A.java"]);
  }
});
