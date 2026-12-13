import { dirname } from "node:path";
import { exists, mkdirp } from "./fsx";
import { rulesAllow, type McOs, type Rule } from "./platform";

export const VERSION_MANIFEST = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";

// Downloads are only ever taken from Mojang's own hosts.
const ALLOWED_HOSTS = /(^|\.)(mojang\.com|minecraft\.net)$/;

export interface Artifact {
  path?: string;
  url: string;
  sha1: string;
  size: number;
}

export interface Library {
  name: string;
  downloads?: { artifact?: Artifact };
  rules?: Rule[];
}

export interface VersionJson {
  id: string;
  mainClass?: string;
  javaVersion?: { majorVersion: number };
  assetIndex?: { id: string };
  downloads?: { client?: Artifact; server?: Artifact };
  libraries: Library[];
}

export interface ManifestEntry {
  id: string;
  type: string;
  url: string;
  releaseTime: string;
}

export interface Manifest {
  latest: { release: string; snapshot: string };
  versions: ManifestEntry[];
}

// `want` is a version id, "latest" (newest release) or "latest-snapshot".
export function pickVersion(manifest: Manifest, want: string): ManifestEntry {
  const id = want === "latest" ? manifest.latest.release : want === "latest-snapshot" ? manifest.latest.snapshot : want;
  const entry = manifest.versions.find((v) => v.id === id);
  if (!entry) throw new Error(`Minecraft version not found in Mojang's manifest: ${id}`);
  return entry;
}

// Library jars this host needs, once each.
export function libraryArtifacts(version: VersionJson, os: McOs, arch: string = process.arch): Required<Artifact>[] {
  const seen = new Set<string>();
  const out: Required<Artifact>[] = [];
  for (const lib of version.libraries) {
    const artifact = lib.downloads?.artifact;
    if (!artifact?.path || !rulesAllow(lib.rules, os, arch) || seen.has(artifact.path)) continue;
    seen.add(artifact.path);
    out.push(artifact as Required<Artifact>);
  }
  return out;
}

// The server jar is a bundle. META-INF/versions.list and META-INF/libraries.list name what is inside:
// one `<sha256>\t<id>\t<path>` line per entry.
export function parseBundleList(text: string): { hash: string; id: string; path: string }[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.split("\t"))
    .filter((parts) => parts.length === 3)
    .map(([hash, id, path]) => ({ hash, id, path }));
}

export function assertMojangUrl(url: string): URL {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.test(parsed.hostname)) {
    throw new Error(`Refusing to download from a host that is not Mojang's: ${url}`);
  }
  return parsed;
}

async function sha1Of(path: string): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha1");
  hasher.update(await Bun.file(path).arrayBuffer());
  return hasher.digest("hex");
}

export async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(assertMojangUrl(url));
  if (!response.ok) throw new Error(`GET ${url} failed: ${response.status}`);
  return (await response.json()) as T;
}

// Downloads to `dest` unless a file with the expected hash is already there. Returns true if it downloaded.
export async function download(artifact: { url: string; sha1: string }, dest: string): Promise<boolean> {
  if ((await exists(dest)) && (await sha1Of(dest)) === artifact.sha1) return false;
  const response = await fetch(assertMojangUrl(artifact.url));
  if (!response.ok) throw new Error(`GET ${artifact.url} failed: ${response.status}`);
  await mkdirp(dirname(dest));
  await Bun.write(dest, response);
  const got = await sha1Of(dest);
  if (got !== artifact.sha1) throw new Error(`Hash mismatch for ${artifact.url}: expected ${artifact.sha1}, got ${got}`);
  return true;
}
