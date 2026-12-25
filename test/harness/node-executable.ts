import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";

// Installs a Node script as a command the current OS can execute, and returns the command's path.
// Windows ignores shebangs and only runs files with an executable extension, so it gets a .cmd launcher.
export function writeNodeExecutable(dir: string, name: string, source: string): string {
  if (process.platform === "win32") {
    writeFileSync(path.join(dir, `${name}.mjs`), source);
    const launcher = path.join(dir, `${name}.cmd`);
    writeFileSync(launcher, `@"${process.execPath}" "%~dp0${name}.mjs" %*\r\n`);
    return launcher;
  }

  const command = path.join(dir, name);
  writeFileSync(command, `#!/usr/bin/env node\n${source}`);
  chmodSync(command, 0o755);
  return command;
}
