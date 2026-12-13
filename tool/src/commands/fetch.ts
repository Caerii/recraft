import { resolve } from "node:path";
import { copyInto, mkdirp, rmrf } from "../lib/fsx";
import { extractJar } from "../lib/jar";
import {
  VERSION_MANIFEST,
  download,
  fetchJson,
  libraryArtifacts,
  parseBundleList,
  pickVersion,
  type Manifest,
  type VersionJson,
} from "../lib/mojang";
import { hostOs } from "../lib/platform";
import { repoRoot } from "../lib/project";

export interface FetchOptions {
  side?: string;
  minecraftDir?: string;
}

// Downloads a Minecraft version from Mojang into a launcher-shaped directory (versions/, libraries/),
// so `decompile` and `setup-libs` work on a machine with no launcher installed.
//   client: versions/<id>/<id>.jar and <id>.json, plus this host's libraries
//   server: versions/<id>-server/<id>-server.jar and .json, unpacked from the server bundle with its libraries
export async function fetchVersion(want: string, options: FetchOptions = {}) {
  const side = options.side ?? "client";
  if (side !== "client" && side !== "server") throw new Error(`--side must be client or server, not ${side}`);
  const mcDir = resolve(options.minecraftDir ?? resolve(repoRoot(), "minecraft"));

  const entry = pickVersion(await fetchJson<Manifest>(VERSION_MANIFEST), want);
  const version = await fetchJson<VersionJson>(entry.url);
  console.log(`Minecraft ${version.id} (${entry.type}, released ${entry.releaseTime.slice(0, 10)}), ${side}`);

  const jarPath = side === "client" ? await fetchClient(version, mcDir) : await fetchServer(version, mcDir);
  console.log(`\nJar: ${jarPath}`);
  console.log(`Next: bun run src/index.ts decompile ${jarPath} mc-${version.id}${side === "server" ? "-server" : ""}`);
}

async function fetchClient(version: VersionJson, mcDir: string): Promise<string> {
  const client = version.downloads?.client;
  if (!client) throw new Error(`Version ${version.id} has no client download`);
  const versionDir = resolve(mcDir, "versions", version.id);
  const jarPath = resolve(versionDir, `${version.id}.jar`);
  await mkdirp(versionDir);
  await Bun.write(resolve(versionDir, `${version.id}.json`), JSON.stringify(version, null, 2));
  await download(client, jarPath);

  const libraries = libraryArtifacts(version, hostOs());
  let fetched = 0;
  for (const lib of libraries) {
    if (await download(lib, resolve(mcDir, "libraries", lib.path))) fetched++;
  }
  console.log(`Libraries: ${libraries.length} needed on ${hostOs()}, ${fetched} downloaded`);
  return jarPath;
}

async function fetchServer(version: VersionJson, mcDir: string): Promise<string> {
  const server = version.downloads?.server;
  if (!server) throw new Error(`Version ${version.id} has no server download`);
  const id = `${version.id}-server`;
  const versionDir = resolve(mcDir, "versions", id);
  const bundlePath = resolve(versionDir, "bundle.jar");
  const scratch = resolve(versionDir, ".bundle");
  await download(server, bundlePath);
  await rmrf(scratch);
  await extractJar(bundlePath, scratch);

  const read = async (name: string) => {
    const file = Bun.file(resolve(scratch, "META-INF", name));
    return (await file.exists()) ? (await file.text()).trim() : "";
  };
  const inner = parseBundleList(await read("versions.list"))[0];
  if (!inner) throw new Error("Server jar is not a bundle (no META-INF/versions.list); decompile it directly instead");
  const jarPath = resolve(versionDir, `${id}.jar`);
  await copyInto(resolve(scratch, "META-INF/versions", inner.path), jarPath);

  const bundled = parseBundleList(await read("libraries.list"));
  for (const lib of bundled) {
    await copyInto(resolve(scratch, "META-INF/libraries", lib.path), resolve(mcDir, "libraries", lib.path));
  }
  // Same shape as a launcher version file, so setup-libs needs no special case for the server.
  const serverJson = {
    id,
    mainClass: (await read("main-class")) || "net.minecraft.server.Main",
    javaVersion: version.javaVersion,
    libraries: bundled.map((lib) => ({ name: lib.id, downloads: { artifact: { path: lib.path } } })),
  };
  await Bun.write(resolve(versionDir, `${id}.json`), JSON.stringify(serverJson, null, 2));
  await rmrf(scratch);
  console.log(`Libraries: ${bundled.length} unpacked from the server bundle`);
  return jarPath;
}
