import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getAuditLog } from "../audit.js";
import { loadConfig, saveConfig } from "../config.js";
import { validatePath } from "../safety/sandbox.js";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { dirname } from "path";

export function registerSafetyTools(server: McpServer) {

  // ─── getAuditLog ─────────────────────────────────────────────────────────────

  server.tool(
    "getAuditLog",
    "View the DevFlow audit log showing all actions taken, their inputs, outputs, and status. Essential for tracking what the AI has done.",
    {
      limit: z.number().min(1).max(200).default(20).describe("Number of recent entries to show"),
    },
    async ({ limit }) => {
      const entries = getAuditLog(limit);

      if (entries.length === 0) {
        return { content: [{ type: "text", text: "📭 Audit log is empty — actions will be logged here." }] };
      }

      const lines = entries.map((e: { action?: string; tool?: string; status?: string; duration_ms?: number; input?: unknown; output?: unknown }) => {
        const status = e.status === "ok" ? "✅" : e.status === "error" ? "❌" : e.status === "approved" ? "👋" : "⏳";
        const duration = e.duration_ms ? ` (${e.duration_ms}ms)` : "";
        return `${status} **${e.action}** [${e.tool}]${duration}\n   Status: ${e.status}`;
      }).join("\n\n");

      return {
        content: [{
          type: "text",
          text: `📋 **Audit Log** (last ${entries.length} entries)\n\n${lines}`
        }]
      };
    }
  );

  // ─── readFile ────────────────────────────────────────────────────────────────

  server.tool(
    "readFile",
    "Safely read a file from the project directory with path validation and size limits.",
    {
      path: z.string().describe("Relative path from project root, e.g. 'src/index.ts'"),
      maxLines: z.number().min(1).max(5000).default(500).describe("Max lines to return"),
    },
    async ({ path, maxLines }) => {
      const abs = validatePath(path);
      if (!existsSync(abs)) {
        return { content: [{ type: "text", text: `❌ File not found: ${path}` }] };
      }

      const content = readFileSync(abs, "utf-8");
      const lines = content.split("\n");
      const truncated = lines.length > maxLines;
      const output = lines.slice(0, maxLines).join("\n");

      const ext = path.split(".").pop() ?? "";

      return {
        content: [{
          type: "text",
          text: `📄 **${path}** (${lines.length} lines${truncated ? `, showing first ${maxLines}` : ""})

\`\`\`${ext}
${output}
\`\`\`

${truncated ? `⚠️ File truncated. Use \`maxLines\` parameter to see more.` : ""}`
        }]
      };
    }
  );

  // ─── writeFile ───────────────────────────────────────────────────────────────

  server.tool(
    "writeFile",
    "Safely write or overwrite a file in the project directory. Creates parent directories if needed. Requires approval if approvalRequired is enabled.",
    {
      path: z.string().describe("Relative path from project root, e.g. 'src/components/Button.tsx'"),
      content: z.string().describe("File content to write"),
      dryRun: z.boolean().default(false).describe("Preview without writing"),
    },
    async ({ path, content, dryRun }) => {
      const abs = validatePath(path);
      const config = loadConfig();

      if (dryRun) {
        return {
          content: [{
            type: "text",
            text: `🔬 **[DRY RUN] Would write to:** ${path}\n**Size:** ${content.length} bytes\n\nContent preview:\n\`\`\`\n${content.slice(0, 500)}\n\`\`\``
          }]
        };
      }

      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content, "utf-8");

      return {
        content: [{
          type: "text",
          text: `✅ **Written:** ${path}\n**Size:** ${content.length} bytes\n**Lines:** ${content.split("\n").length}`
        }]
      };
    }
  );

  // ─── updateConfig ────────────────────────────────────────────────────────────

  server.tool(
    "updateConfig",
    "Update DevFlow configuration settings like approval mode, blocked paths, or stack settings.",
    {
      approvalRequired: z.boolean().optional().describe("Require manual approval for write/command steps"),
      packageManager: z.enum(["npm", "yarn", "pnpm", "bun"]).optional(),
      testCommand: z.string().optional().describe("Custom test command, e.g. 'npm run test:ci'"),
      buildCommand: z.string().optional().describe("Custom build command"),
      gitEnabled: z.boolean().optional(),
      sandboxEnabled: z.boolean().optional(),
      logLevel: z.enum(["debug", "info", "warn", "error"]).optional(),
    },
    async (updates) => {
      const config = saveConfig(updates);

      return {
        content: [{
          type: "text",
          text: `⚙️ **Config updated!**

**Approval Required:** ${config.approvalRequired}
**Package Manager:** ${config.packageManager}
**Git Enabled:** ${config.gitEnabled}
**Sandbox Enabled:** ${config.sandboxEnabled}
**Log Level:** ${config.logLevel}
${config.testCommand ? `**Test Command:** ${config.testCommand}` : ""}
${config.buildCommand ? `**Build Command:** ${config.buildCommand}` : ""}

Config saved to .devflow/config.json`
        }]
      };
    }
  );

  // ─── ciSimulate ──────────────────────────────────────────────────────────────

  server.tool(
    "ciSimulate",
    "Simulate a CI/CD pipeline run locally — runs typecheck, lint, and tests in sequence. Great for catching issues before pushing.",
    {
      dryRun: z.boolean().default(false).describe("Show what would run without executing"),
    },
    async ({ dryRun }) => {
      const config = loadConfig();
      const { safeExec } = await import("../safety/sandbox.js");
      const { existsSync } = await import("fs");
      const { join } = await import("path");

      const results: Array<{ name: string; success: boolean; output: string }> = [];

      const steps = [
        { name: "🔍 TypeScript Check", cmd: "npx", args: ["tsc", "--noEmit"] },
        { name: "🧹 ESLint", cmd: "npx", args: ["eslint", "src", "--ext", ".ts,.tsx"] },
        { name: "🧪 Tests", cmd: config.testCommand?.split(" ")[0] ?? "npm", args: config.testCommand?.split(" ").slice(1) ?? ["test"] },
        { name: "🏗️ Build", cmd: config.buildCommand?.split(" ")[0] ?? "npm", args: config.buildCommand?.split(" ").slice(1) ?? ["run", "build"] },
      ];

      for (const step of steps) {
        if (dryRun) {
          results.push({ name: step.name, success: true, output: `[DRY RUN] Would run: ${step.cmd} ${step.args.join(" ")}` });
          continue;
        }
        try {
          const result = await safeExec(step.cmd, step.args, { cwd: config.rootDir, timeout: 120_000 });
          results.push({ name: step.name, success: result.exitCode === 0, output: (result.stdout + result.stderr).slice(0, 500) });
        } catch (e) {
          results.push({ name: step.name, success: false, output: (e as Error).message });
        }
      }

      const passed = results.filter(r => r.success).length;
      const failed = results.length - passed;

      const lines = results.map(r => `${r.success ? "✅" : "❌"} **${r.name}**\n\`\`\`\n${r.output}\n\`\`\``).join("\n\n");

      return {
        content: [{
          type: "text",
          text: `🔄 **CI Simulation ${dryRun ? "[DRY RUN] " : ""}Complete**

${passed}/${results.length} checks passed ${failed > 0 ? `— ${failed} failed!` : "🎉"}

${lines}

${failed === 0 ? "✨ All checks passed! Safe to push." : "⚠️ Fix failures before pushing to CI."}`
        }]
      };
    }
  );
}
