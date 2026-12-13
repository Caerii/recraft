import { resolve } from "node:path";
import { exists, mkdirp } from "../lib/fsx";
import { findLibraries } from "../lib/javac";
import { defaultLauncherDir, hostOs, joinClasspath, type McOs } from "../lib/platform";
import { getProjectDir, readProjectJson, type ProjectMetadata } from "../lib/project";

export interface RunContext {
  os: McOs;
  /** Launcher directory holding assets/. Only the client uses it. */
  launcherDir: string;
  runDir: string;
}

const isClient = (metadata: ProjectMetadata) => (metadata.mainClass ?? "").includes(".client.");

export function runArgs(
  metadata: ProjectMetadata,
  jar: string,
  libraries: string[],
  gameArgs: string[],
  context?: RunContext,
): string[] {
  if (!metadata.mainClass) throw new Error("project.json has no mainClass; run setup-libs first");
  const args = ["java"];
  if (metadata.enablePreview ?? true) args.push("--enable-preview");
  const client = isClient(metadata) && context;
  if (client) {
    // The game window must be created on the first thread on macOS only.
    if (context.os === "osx") args.push("-XstartOnFirstThread");
    if ((metadata.javaRelease ?? 25) >= 24) {
      args.push("--sun-misc-unsafe-memory-access=allow", "--enable-native-access=ALL-UNNAMED");
    }
    args.push("-Dminecraft.launcher.brand=mcmod", "-Dminecraft.launcher.version=0.2.0");
  }
  args.push("-cp", joinClasspath([jar, ...libraries]), metadata.mainClass);
  if (client) {
    args.push(
      "--username", "Dev",
      "--version", metadata.name,
      "--gameDir", context.runDir,
      "--assetsDir", resolve(context.launcherDir, "assets"),
      "--accessToken", "0",
    );
    if (metadata.assetIndex) args.push("--assetIndex", metadata.assetIndex);
  }
  args.push(...gameArgs);
  return args;
}

// Runs the compiled jar with the project's libraries, in <project>/run.
//   server: `run <project> --nogui`. It will not start a world until you accept Mojang's EULA in run/eula.txt.
//   client: needs the official launcher's assets for this version (set MINECRAFT_DIR if it is not in the usual place).
//           Native libraries are loaded from the jars setup-libs copied for this host.
export async function run(projectName: string, gameArgs: string[] = []) {
  const projectDir = await getProjectDir(projectName);
  const metadata = await readProjectJson(projectDir);
  const jar = resolve(projectDir, `${metadata.name}-modded.jar`);
  if (!(await exists(jar))) throw new Error(`No compiled jar at ${jar}; run compile first`);
  const runDir = resolve(projectDir, "run");
  await mkdirp(runDir);
  const context: RunContext = {
    os: hostOs(),
    launcherDir: process.env.MINECRAFT_DIR ?? defaultLauncherDir(),
    runDir,
  };
  const argv = runArgs(metadata, jar, await findLibraries(resolve(projectDir, "libs")), gameArgs, context);
  const proc = Bun.spawn(argv, { cwd: runDir, stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  process.exit(await proc.exited);
}
