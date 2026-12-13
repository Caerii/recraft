import { delimiter } from "node:path";

export type McOs = "windows" | "osx" | "linux";

export interface Rule {
  action: "allow" | "disallow";
  os?: { name?: string; arch?: string };
  features?: Record<string, boolean>;
}

export function hostOs(platform: string = process.platform): McOs {
  if (platform === "win32") return "windows";
  if (platform === "darwin") return "osx";
  return "linux";
}

// Mojang's rule semantics: no rules means allowed; otherwise the last rule that applies wins,
// and a library with rules but no applicable one is not allowed.
export function rulesAllow(rules: Rule[] | undefined, os: McOs, arch: string = process.arch): boolean {
  if (!rules || rules.length === 0) return true;
  let allowed = false;
  for (const rule of rules) {
    if (rule.features) continue;
    if (rule.os?.name && rule.os.name !== os) continue;
    if (rule.os?.arch === "x86" && arch !== "ia32") continue;
    allowed = rule.action === "allow";
  }
  return allowed;
}

export const joinClasspath = (entries: string[], sep: string = delimiter) => entries.join(sep);

// Where the official launcher keeps its files. The client needs its assets directory to start.
export function defaultLauncherDir(os: McOs = hostOs(), env: Record<string, string | undefined> = process.env): string {
  const home = env.HOME ?? env.USERPROFILE ?? "";
  if (os === "windows") return `${env.APPDATA ?? `${home}/AppData/Roaming`}/.minecraft`;
  if (os === "osx") return `${home}/Library/Application Support/minecraft`;
  return `${home}/.minecraft`;
}
