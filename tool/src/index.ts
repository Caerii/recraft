#!/usr/bin/env bun
import { program } from "commander";
import { decompile } from "./commands/decompile";
import { compile } from "./commands/compile";
import { update } from "./commands/update";
import { setupLibs } from "./commands/setup-libs";
import { checkDecompile } from "./commands/check-decompile";
import { addPreserve } from "./commands/add-preserve";
import { fetchVersion } from "./commands/fetch";
import { run } from "./commands/run";

program
  .name("mcmod")
  .description("Minecraft Java Edition modding toolchain")
  .version("0.2.0");

program
  .command("fetch")
  .description("Download a Minecraft version and its libraries from Mojang")
  .argument("<version>", 'Version id, "latest" or "latest-snapshot"')
  .option("--side <side>", "client or server", "client")
  .option("--minecraft-dir <dir>", "Where to put versions/ and libraries/ (default: ./minecraft)")
  .action((version, options) => fetchVersion(version, options));

program
  .command("decompile")
  .description("Decompile a Minecraft JAR to Java source")
  .argument("<jar>", "Path to the Minecraft JAR file")
  .argument("[project-name]", "Name for the project directory")
  .action(decompile);

program
  .command("compile")
  .description("Compile Java source back to a JAR")
  .argument("<project>", "Project directory name")
  .argument("[output]", "Output JAR path")
  .option("--auto-preserve", "When javac rejects a file, keep its original .class and try again")
  .action((project, output, options) => compile(project, output, options));

program
  .command("update")
  .description("Update project source from a new JAR version, keeping local edits")
  .argument("<project>", "Project directory name")
  .argument("<jar>", "Path to the new Minecraft JAR")
  .action(update);

program
  .command("setup-libs")
  .description("Copy this host's libraries from a Minecraft directory into the project")
  .argument("<project>", "Project directory name")
  .argument("[minecraft-dir]", "Directory with versions/ and libraries/ (default: ./minecraft)")
  .action(setupLibs);

program
  .command("check")
  .description("Check for decompilation artifacts and mark files for .class preservation")
  .argument("<project>", "Project directory name")
  .action(checkDecompile);

program
  .command("add-preserve")
  .description("Add Java files to the preservation list (use original .class instead of recompiling)")
  .argument("<project>", "Project directory name")
  .argument("<files...>", "Java files to preserve")
  .action((project, files) => addPreserve(project, ...files));

program
  .command("run")
  .description("Run the compiled jar with the project's libraries (for the server: run <project> --nogui)")
  .argument("<project>", "Project directory name")
  .argument("[args...]", "Arguments passed to Minecraft")
  .allowUnknownOption()
  .action(run);

program.parse();
