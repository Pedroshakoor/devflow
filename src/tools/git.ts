import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  getGitStatus,
  getGitDiff,
  gitCommit,
  getGitLog,
  createBranch,
  generateCommitMessage,
} from "../git/index.js";
import { safeExec } from "../safety/sandbox.js";
import { loadConfig } from "../config.js";
import { audit } from "../audit.js";

export function registerGitTools(server: McpServer) {

  // ─── gitStatus ───────────────────────────────────────────────────────────────

  server.tool(
    "gitStatus",
    "Get the current git repository status including branch, modified files, staged changes, and sync status with remote.",
    {},
    async () => {
      const status = await getGitStatus();

      const modified = status.modified.length > 0 ? status.modified.map(f => `  M  ${f}`).join("\n") : "  (none)";
      const staged = status.staged.length > 0 ? status.staged.map(f => `  S  ${f}`).join("\n") : "  (none)";
      const untracked = status.untracked.length > 0 ? status.untracked.map(f => `  ?  ${f}`).join("\n") : "  (none)";

      audit({ action: "gitStatus", tool: "git", status: "ok" });

      return {
        content: [{
          type: "text",
          text: `🌿 **Git Status**

**Branch:** ${status.branch}  ↑${status.ahead} ↓${status.behind}
**Working tree:** ${status.isClean ? "✅ Clean" : "🔧 Has changes"}

**Staged (ready to commit):**
${staged}

**Modified (unstaged):**
${modified}

**Untracked:**
${untracked}

${status.staged.length > 0 ? `💡 Ready to commit! Use \`gitCommit\` to commit staged files.` :
  status.modified.length > 0 ? `💡 Use \`gitCommit\` with stageAll=true to commit all changes.` :
  status.isClean ? `✨ Nothing to commit — working tree clean.` : ""}`
        }]
      };
    }
  );

  // ─── gitDiff ─────────────────────────────────────────────────────────────────

  server.tool(
    "gitDiff",
    "Show git diff for the working tree or staged changes. Use to review changes before committing.",
    {
      staged: z.boolean().default(false).describe("Show staged changes (--cached). Default shows unstaged."),
      file: z.string().optional().describe("Specific file to diff"),
    },
    async ({ staged, file }) => {
      const diff = await getGitDiff({ staged, file });

      audit({ action: "gitDiff", tool: "git", input: { staged, file }, status: "ok" });

      if (!diff) {
        return { content: [{ type: "text", text: "No differences found." }] };
      }

      const lines = diff.split("\n").length;
      const truncated = diff.length > 4000 ? diff.slice(0, 4000) + "\n\n… (truncated)" : diff;

      return {
        content: [{
          type: "text",
          text: `📝 **Git Diff** (${lines} lines${file ? ` — ${file}` : ""}${staged ? " — staged" : ""})

\`\`\`diff
${truncated}
\`\`\``
        }]
      };
    }
  );

  // ─── gitCommit ───────────────────────────────────────────────────────────────

  server.tool(
    "gitCommit",
    "Create a git commit with the staged changes. Can auto-generate a conventional commit message from the diff.",
    {
      message: z.string().optional().describe("Commit message. If omitted, one is auto-generated from the diff."),
      stageAll: z.boolean().default(false).describe("Stage all modified files before committing (git add .)"),
    },
    async ({ message, stageAll }) => {
      const commitMsg = message ?? await generateCommitMessage();
      const result = await gitCommit(commitMsg, stageAll);

      audit({ action: "gitCommit", tool: "git", input: { message: commitMsg, stageAll }, status: "ok" });

      return {
        content: [{
          type: "text",
          text: `✅ **Committed!**

**Hash:** \`${result.hash}\`
**Message:** ${result.message}
${message ? "" : "\n💡 Commit message was auto-generated from the diff."}

Use \`gitStatus\` to verify the working tree is clean.`
        }]
      };
    }
  );

  // ─── gitLog ──────────────────────────────────────────────────────────────────

  server.tool(
    "gitLog",
    "Show recent git commit history.",
    {
      limit: z.number().min(1).max(50).default(10).describe("Number of commits to show"),
    },
    async ({ limit }) => {
      const log = await getGitLog(limit);

      if (log.length === 0) {
        return { content: [{ type: "text", text: "No commits yet." }] };
      }

      const lines = log.map((c, i) =>
        `**${i + 1}.** \`${c.hash}\` ${c.message}\n   by ${c.author} on ${new Date(c.date).toLocaleDateString()}`
      ).join("\n\n");

      return {
        content: [{
          type: "text",
          text: `📜 **Git Log** (last ${log.length} commits)\n\n${lines}`
        }]
      };
    }
  );

  // ─── gitBranch ───────────────────────────────────────────────────────────────

  server.tool(
    "gitBranch",
    "Create a new git branch and check it out. Use before starting a new feature or fix.",
    {
      name: z.string().min(1).describe("Branch name, e.g. 'feat/user-auth' or 'fix/login-bug'"),
    },
    async ({ name }) => {
      await createBranch(name, true);

      audit({ action: "gitBranch", tool: "git", input: { name }, status: "ok" });

      return {
        content: [{
          type: "text",
          text: `🌿 **Branch created and checked out:** \`${name}\`\n\nYou're now working on \`${name}\`. Happy shipping! 🚀`
        }]
      };
    }
  );
}

export function registerCommandTools(server: McpServer) {

  // ─── runCommand ──────────────────────────────────────────────────────────────

  server.tool(
    "runCommand",
    "Safely execute a shell command in the project directory. Only commands in the allowlist are permitted. Use for npm scripts, tests, builds, linting, migrations, etc.",
    {
      command: z.string().describe("The command to run, e.g. 'npm' or 'python'"),
      args: z.array(z.string()).default([]).describe("Arguments, e.g. ['run', 'test'] or ['-m', 'pytest']"),
      dryRun: z.boolean().default(false).describe("Preview command without executing"),
      timeout: z.number().min(1000).max(300_000).default(60_000).describe("Timeout in ms (max 5 min)"),
    },
    async ({ command, args, dryRun, timeout }) => {
      const config = loadConfig();
      const start = Date.now();

      const result = await safeExec(command, args, {
        cwd: config.rootDir,
        timeout,
        dryRun,
      });

      const duration = Date.now() - start;

      audit({
        action: "runCommand",
        tool: "command",
        input: { command, args, dryRun },
        output: { exitCode: result.exitCode },
        status: result.exitCode === 0 ? "ok" : "error",
        duration_ms: duration,
      });

      const success = result.exitCode === 0;
      const icon = dryRun ? "🔬" : success ? "✅" : "❌";

      return {
        content: [{
          type: "text",
          text: `${icon} **Command ${dryRun ? "[DRY RUN] " : ""}${success ? "succeeded" : "failed"}:** \`${command} ${args.join(" ")}\`
**Exit code:** ${result.exitCode} | **Duration:** ${duration}ms

${result.stdout ? `**stdout:**\n\`\`\`\n${result.stdout.slice(0, 2000)}\n\`\`\`` : ""}
${result.stderr ? `**stderr:**\n\`\`\`\n${result.stderr.slice(0, 1000)}\n\`\`\`` : ""}
${!result.stdout && !result.stderr ? "(no output)" : ""}
${!success ? "\n💡 Check the stderr above for hints. Common fixes: missing deps (npm install), wrong args, permission issues." : ""}`
        }]
      };
    }
  );

  // ─── runTests ────────────────────────────────────────────────────────────────

  server.tool(
    "runTests",
    "Run the project's test suite. Auto-detects the test runner (jest, vitest, pytest) or uses the configured testCommand.",
    {
      pattern: z.string().optional().describe("File or pattern to test, e.g. 'src/auth' or 'tests/test_api.py'"),
      watch: z.boolean().default(false).describe("Run in watch mode (not recommended for CI)"),
      dryRun: z.boolean().default(false),
    },
    async ({ pattern, watch, dryRun }) => {
      const config = loadConfig();
      const { existsSync } = await import("fs");
      const { join } = await import("path");

      // Auto-detect test runner
      let cmd: string;
      let args: string[];

      if (config.testCommand) {
        const parts = config.testCommand.split(" ");
        cmd = parts[0]!;
        args = parts.slice(1);
      } else if (existsSync(join(config.rootDir, "vitest.config.ts")) || existsSync(join(config.rootDir, "vitest.config.js"))) {
        cmd = "npx"; args = ["vitest", "run", ...(pattern ? [pattern] : [])];
      } else if (existsSync(join(config.rootDir, "jest.config.js")) || existsSync(join(config.rootDir, "jest.config.ts"))) {
        cmd = "npx"; args = ["jest", ...(pattern ? [pattern] : []), "--passWithNoTests"];
      } else if (existsSync(join(config.rootDir, "pyproject.toml")) || existsSync(join(config.rootDir, "pytest.ini"))) {
        cmd = "python"; args = ["-m", "pytest", "-v", ...(pattern ? [pattern] : [])];
      } else {
        cmd = "npm"; args = ["test", "--", ...(pattern ? [pattern] : [])];
      }

      if (watch) args.push("--watch");

      const result = await safeExec(cmd, args, { cwd: config.rootDir, dryRun, timeout: 120_000 });

      const passed = result.stdout.includes("passed") || result.stdout.includes("PASS") || result.exitCode === 0;

      return {
        content: [{
          type: "text",
          text: `${passed ? "✅" : "❌"} **Tests ${dryRun ? "[DRY RUN] " : ""}${passed ? "passed" : "failed"}**

**Command:** \`${cmd} ${args.join(" ")}\`

\`\`\`
${(result.stdout + result.stderr).slice(0, 3000)}
\`\`\`

${!passed ? "💡 Fix failing tests before committing. Check the output above for specific failures." : "🎉 All tests green!"}`
        }]
      };
    }
  );
}
