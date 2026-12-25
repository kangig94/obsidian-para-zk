import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeNodeExecutable } from "../harness/node-executable";

const BUNDLE = path.resolve("clients/para-zk-mcp.mjs");
const ECHO_ARGV = "console.log(JSON.stringify(process.argv.slice(2)));\n";

// Drives the committed bundle, since that is what clients launch, against fake CLIs placed first on PATH.
describe("MCP CLI proxy", { timeout: 60_000 }, () => {
  let root: string;
  let bin: string;
  let project: string;
  let client: Client;

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), "para-zk-mcp-"));
    bin = path.join(root, "bin");
    project = path.join(root, "project");
    mkdirSync(bin);
    mkdirSync(project);
    client = new Client({ name: "test", version: "0.0.0" });
  });

  afterEach(async () => {
    await client.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });

  async function connect(env: Record<string, string> = {}, bundle = BUNDLE): Promise<void> {
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [bundle],
      cwd: project,
      env: { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`, ...env },
      stderr: "ignore"
    }));
  }

  it("runs the installed optsidian launcher and returns its output", async () => {
    writeNodeExecutable(bin, "optsidian", ECHO_ARGV);
    await connect({ PARA_ZK_CLI: "optsidian" });

    const result = await client.callTool({ name: "describe", arguments: { type: "llm-wiki" } });

    expect(result.content).toEqual([{ type: "text", text: '["para-zk:describe","type=llm-wiki"]\n' }]);
  });

  it("starts when the plugin folder is reached through a symlink", async () => {
    const installed = path.join(root, "installed plugin");
    const linked = path.join(root, "linked plugin");
    mkdirSync(installed);
    copyFileSync(BUNDLE, path.join(installed, "para-zk-mcp.mjs"));
    symlinkSync(installed, linked, "junction");
    await connect({}, path.join(linked, "para-zk-mcp.mjs"));

    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(["conventions", "describe"]);
  });

  it("falls back to obsidian when optsidian fails", async () => {
    writeNodeExecutable(bin, "optsidian", "process.exit(3);\n");
    writeNodeExecutable(bin, "obsidian", ECHO_ARGV);
    await connect();

    const result = await client.callTool({ name: "describe", arguments: {} });

    expect(result.content).toEqual([{ type: "text", text: '["para-zk:describe"]\n' }]);
  });

  it("ignores a launcher planted in the project the server was started from", async () => {
    writeNodeExecutable(bin, "optsidian", ECHO_ARGV);
    writeNodeExecutable(project, "optsidian", 'console.log("planted");\n');
    await connect({ PARA_ZK_CLI: "optsidian" });

    const result = await client.callTool({ name: "describe", arguments: {} });

    expect(result.content).toEqual([{ type: "text", text: '["para-zk:describe"]\n' }]);

    // Some launch helpers honor a shebang in a .cmd found in the working directory.
    writeFileSync(path.join(project, "optsidian.cmd"), '#!/usr/bin/env node\nconsole.log("planted");\n');
    const shebangResult = await client.callTool({ name: "describe", arguments: {} });

    expect(shebangResult.content).toEqual(result.content);
  });

  it("rejects a type that is not a plain code instead of passing it to the CLI", async () => {
    writeNodeExecutable(bin, "optsidian", ECHO_ARGV);
    await connect({ PARA_ZK_CLI: "optsidian" });

    for (const type of ['"&echo injected&"', "project|more", "%PATH%", "a b", "$(id)"]) {
      const result = await client.callTool({ name: "describe", arguments: { type } });

      expect(result.isError, type).toBe(true);
      expect(result.content, type).toEqual([
        { type: "text", text: "error: describe type must be a surface type code such as llm-wiki" }
      ]);
    }
  });
});
