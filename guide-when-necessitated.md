# Recraft - Minecraft Java Edition Modding Toolchain

A toolchain for decompiling, modifying, and recompiling Minecraft Java Edition. It runs on Linux, macOS and Windows.

Minecraft's code and assets belong to Mojang. This repository holds the tool and each project's `project.json` only; `.gitignore` keeps decompiled source, resources, libraries and jars out. Do not commit or share them.

## Prerequisites

- [Bun](https://bun.sh/) runtime
- A JDK matching the Minecraft version (26.x needs Java 25). `java`, `javac` and `jar` must be on `PATH`.
- [Vineflower](https://github.com/Vineflower/vineflower), found in this order:
  - `VINEFLOWER_JAR`: path to a Vineflower jar, run with `java -jar`
  - `VINEFLOWER`: path to an executable
  - the Homebrew install at `/opt/homebrew/bin/vineflower`
  - `vineflower` on `PATH`

No launcher install is needed for the server, or to decompile and compile the client. Starting the client needs the launcher's assets (see step 8).

## Installation

```bash
cd tool
bun install
bun test
```

## Workflow

Commands are run from `tool/` as `bun run src/index.ts <command>`.

### 1. Get a Minecraft jar

```bash
bun run src/index.ts fetch 26.4                  # client jar and this host's libraries
bun run src/index.ts fetch 26.4 --side server    # server jar, unpacked from Mojang's bundle with its libraries
bun run src/index.ts fetch latest
```

Files go to `minecraft/` at the repository root, in the launcher's layout (`versions/`, `libraries/`). Downloads come only from Mojang's hosts and are checked against the hashes in Mojang's version file. You can skip this step and point the later commands at a jar and a launcher directory you already have.

### 2. Decompile

```bash
bun run src/index.ts decompile ../minecraft/versions/26.4/26.4.jar mc-26.4
```

This creates a project directory beside `tool/` with:
- `src/` - decompiled Java source
- `resources/` - non-class files (assets, data, etc.)
- `libs/` - library jars (filled in the next step)
- `project.json` - project metadata
- `.pristine.json` - hashes of the decompiler's output, used by `update`

### 3. Set up libraries

```bash
bun run src/index.ts setup-libs mc-26.4 [minecraft-dir]
```

Copies the libraries this host needs and records the Java release, main class and asset index in `project.json`. The default `minecraft-dir` is `minecraft/` at the repository root; pass a launcher directory to use an installed game:

| OS | Launcher directory |
|----|--------------------|
| Windows | `%APPDATA%\.minecraft` |
| macOS | `~/Library/Application Support/minecraft` |
| Linux | `~/.minecraft` |

### 4. Check for decompilation artifacts

```bash
bun run src/index.ts check mc-26.4
```

Files that did not decompile cleanly are added to `preserveOriginalClasses`; their original `.class` files are used instead of being recompiled.

### 5. Make your modifications

Edit the Java source in `<project>/src/`.

### 6. Manually preserve files (optional)

If compilation fails on specific files:

```bash
bun run src/index.ts add-preserve mc-26.4 <java-files...>
```

### 7. Compile

```bash
bun run src/index.ts compile mc-26.4 [output.jar]
```

Compiles all source except preserved files, copies the preserved classes (with their inner classes) from the original jar, copies resources, and writes `<project>/<project>-modded.jar`.

`check` only knows a few artifact patterns, and a fresh decompile usually has more files javac rejects (mostly generics the decompiler could not recover). `--auto-preserve` handles those: each file javac reports an error in is added to the preserve list and the compile is retried, up to 10 times.

```bash
bun run src/index.ts compile mc-26.4 --auto-preserve
```

Use it once on a fresh decompile, before you edit anything. After that, compile without it, so an error in your own change is reported instead of being silently replaced by the original class.

Settings in `project.json`: `javaRelease` (passed to `javac --release`), `enablePreview` (default `true`). `RECRAFT_JAVAC_ARGS` adds javac options, for example `-J-Xmx4g`.

### 8. Run

```bash
bun run src/index.ts run mc-26.4-server --nogui   # server
bun run src/index.ts run mc-26.4                  # client
```

Runs in `<project>/run`.
- **Server:** it stops at Mojang's EULA until you accept it yourself in `run/eula.txt`.
- **Client:** needs the official launcher to have downloaded this version's assets. Set `MINECRAFT_DIR` if the launcher is not in the directory from the table above. `launch-modded.sh` is the original macOS-only script and is kept for reference.

### 9. Move to a new Minecraft version

```bash
bun run src/index.ts fetch 26.5
bun run src/index.ts update mc-26.4 ../minecraft/versions/26.5/26.5.jar
bun run src/index.ts check mc-26.4
```

`update` keeps your edits:
- a file you did not touch is replaced with the new decompile
- a file you edited that did not change upstream is left alone
- a file you edited that also changed upstream is written with both versions between `<<<<<<< LOCAL` and `>>>>>>> UPSTREAM`
- files that no longer exist upstream are reported, not removed

A project made before `.pristine.json` existed has no baseline, so every differing file is treated as a conflict.

## Commands Reference

| Command | Description |
|---------|-------------|
| `fetch <version> [--side client\|server]` | Download a version and its libraries from Mojang |
| `decompile <jar> [name]` | Decompile a Minecraft jar to a new project |
| `setup-libs <project> [mc-dir]` | Copy this host's library jars into the project |
| `check <project>` | Find files with decompilation artifacts |
| `add-preserve <project> <files...>` | Manually mark files to use original .class |
| `compile <project> [output] [--auto-preserve]` | Compile project back to a jar |
| `run <project> [args...]` | Run the compiled jar |
| `update <project> <jar>` | Update project from a new Minecraft version, keeping edits |

`<project>` is a directory name beside `tool/`, or a path.

## Project Structure

```
recraft/
+-- tool/                    # The mcmod toolchain
|   +-- src/
|   |   +-- index.ts         # CLI entry point
|   |   +-- commands/        # Command implementations
|   |   +-- lib/             # Shared utilities
|   +-- test/                # bun test
+-- minecraft/               # Filled by fetch (not committed)
+-- mc-26.4/                 # Client project for Minecraft 26.4
+-- mc-26.4-server/          # Server project for Minecraft 26.4
+-- mc-26.1/                 # Original example project (26.1-snapshot-1)
|   +-- project.json         # Project metadata (the only committed file in a project)
+-- launch-modded.sh         # Original macOS client launch script
```

## How Preservation Works

Some Java files don't decompile perfectly. They may contain artifacts like:
- `SwitchBootstraps.typeSwitch`
- `LambdaMetafactory`
- Nameless variables

These files are added to `preserveOriginalClasses` in `project.json`. During compilation:
1. The file is excluded from javac
2. The original `.class` is copied from the source jar

The list belongs to one Minecraft version and one Vineflower version. Run `check` again after `update`.
