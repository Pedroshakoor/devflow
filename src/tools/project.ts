import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { loadConfig, saveConfig } from "../config.js";
import { getDb } from "../db.js";
import { isGitRepo } from "../git/index.js";
import { audit } from "../audit.js";
import { addMemory } from "../memory/index.js";
import { existsSync, readdirSync, statSync } from "fs";
import { join, relative } from "path";
import { logger } from "../logger.js";

export function registerProjectTools(server: McpServer) {

  // ─── initializeProject ──────────────────────────────────────────────────────

  server.tool(
    "initializeProject",
    "Initialize DevFlow for the current project. Sets up project context, detects the stack, and configures memory + workflows. Run this FIRST before any other DevFlow operations.",
    {
      projectName: z.string().min(1).describe("The name of the project"),
      stack: z.enum(["nextjs-ts", "fastapi-python", "express-ts", "generic"]).optional()
        .describe("Tech stack. Auto-detected if not provided."),
      rootDir: z.string().optional().describe("Absolute path to project root. Defaults to current working directory."),
      packageManager: z.enum(["npm", "yarn", "pnpm", "bun"]).optional().describe("Package manager in use"),
    },
    async ({ projectName, stack, rootDir, packageManager }) => {
      const start = Date.now();

      // Auto-detect stack if not provided
      let detectedStack = stack;
      const root = rootDir ?? process.cwd();

      if (!detectedStack) {
        if (existsSync(join(root, "next.config.js")) || existsSync(join(root, "next.config.ts"))) {
          detectedStack = "nextjs-ts";
        } else if (existsSync(join(root, "main.py")) || existsSync(join(root, "pyproject.toml"))) {
          detectedStack = "fastapi-python";
        } else if (existsSync(join(root, "package.json"))) {
          detectedStack = "express-ts";
        } else {
          detectedStack = "generic";
        }
      }

      const config = saveConfig({
        projectName,
        stack: detectedStack,
        rootDir: root,
        packageManager: packageManager ?? "npm",
      });

      const hasGit = await isGitRepo();

      // Store initial memory
      addMemory({
        type: "context",
        content: `Project "${projectName}" initialized with stack: ${detectedStack}. Root: ${root}. Git: ${hasGit ? "yes" : "no"}.`,
        tags: ["initialization", detectedStack, projectName],
      });

      // Persist context in DB
      const db = getDb();
      const upsert = db.prepare(`
        INSERT INTO project_context (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
      `);
      upsert.run("projectName", projectName);
      upsert.run("stack", detectedStack);
      upsert.run("rootDir", root);
      upsert.run("initializedAt", new Date().toISOString());

      audit({ action: "initializeProject", tool: "project", input: { projectName, stack: detectedStack }, status: "ok", duration_ms: Date.now() - start });

      return {
        content: [{
          type: "text",
          text: `✅ **DevFlow initialized!**

**Project:** ${projectName}
**Stack:** ${detectedStack} ${stack ? "" : "(auto-detected)"}
**Root:** ${root}
**Package Manager:** ${packageManager ?? "npm"}
**Git:** ${hasGit ? "✓ detected" : "✗ not a git repo"}
**Memory:** enabled
**Config:** ${root}/.devflow/config.json

💡 **Next steps:**
- Use \`getProjectContext\` to review your setup
- Use \`indexRepo\` to index your codebase for RAG memory
- Use \`startWorkflow\` to begin a development task
- Use \`queryMemory\` to recall past decisions

🎉 Your AI senior dev teammate is ready to ship!`
        }]
      };
    }
  );

  // ─── getProjectContext ───────────────────────────────────────────────────────

  server.tool(
    "getProjectContext",
    "Get the full project context including config, recent memories, git status, and workflow summary. Call this to understand the current state of the project before planning work.",
    {},
    async () => {
      const config = loadConfig();
      const db = getDb();

      const contextRows = db.prepare(`SELECT key, value FROM project_context`).all() as { key: string; value: string }[];
      const context = Object.fromEntries(contextRows.map(r => [r.key, r.value]));

      const recentMemories = db.prepare(`SELECT type, content, created_at FROM memories ORDER BY id DESC LIMIT 5`).all() as { type: string; content: string; created_at: string }[];
      const activeWorkflows = db.prepare(`SELECT id, name, status, current_step FROM workflows WHERE status NOT IN ('completed','failed') ORDER BY updated_at DESC LIMIT 5`).all() as { id: string; name: string; status: string; current_step: number }[];
      const totalMemories = (db.prepare(`SELECT COUNT(*) as c FROM memories`).get() as { c: number }).c;

      let gitInfo = "N/A (not a git repo or git disabled)";
      if (config.gitEnabled) {
        try {
          const { getGitStatus } = await import("../git/index.js");
          const status = await getGitStatus();
          gitInfo = `Branch: ${status.branch} | ${status.isClean ? "✓ Clean" : `${status.modified.length} modified, ${status.staged.length} staged, ${status.untracked.length} untracked`} | ↑${status.ahead} ↓${status.behind}`;
        } catch { gitInfo = "Git error — is this a git repo?"; }
      }

      const workflowSummary = activeWorkflows.length > 0
        ? activeWorkflows.map(w => `  • [${w.status.toUpperCase()}] ${w.name} (step ${w.current_step + 1})`).join("\n")
        : "  None active";

      const memorySummary = recentMemories.length > 0
        ? recentMemories.map(m => `  • [${m.type}] ${m.content.slice(0, 80)}${m.content.length > 80 ? "…" : ""}`).join("\n")
        : "  No memories yet — use addMemory to record decisions!";

      return {
        content: [{
          type: "text",
          text: `📊 **DevFlow Project Context**

**Project:** ${config.projectName}
**Stack:** ${config.stack}
**Root:** ${config.rootDir}
**Package Manager:** ${config.packageManager}
**Approval Required:** ${config.approvalRequired ? "Yes (safe mode)" : "No (auto mode)"}

**🌿 Git Status**
${gitInfo}

**🧠 Memory** (${totalMemories} total entries)
${memorySummary}

**⚡ Active Workflows**
${workflowSummary}

**🛡️ Safety Config**
- Blocked paths: ${config.blockedPaths.join(", ")}
- Sandbox: ${config.sandboxEnabled ? "enabled" : "disabled"}

**Initialized:** ${context.initializedAt ?? "unknown"}

💡 Use \`queryMemory\` to search past decisions, \`listWorkflows\` to see all workflows.`
        }]
      };
    }
  );

  // ─── indexRepo ───────────────────────────────────────────────────────────────

  server.tool(
    "indexRepo",
    "Index the repository files for RAG-powered memory and context retrieval. Scans source files, extracts metadata, and enables smart code search. Run after initialization or when adding major new files.",
    {
      maxFiles: z.number().min(1).max(500).default(100).describe("Max files to index"),
      extensions: z.array(z.string()).default([".ts", ".tsx", ".js", ".py", ".md", ".json"])
        .describe("File extensions to index"),
    },
    async ({ maxFiles, extensions }) => {
      const config = loadConfig();
      const { indexRepoFile } = await import("../memory/index.js");

      const indexed: string[] = [];
      const skipped: string[] = [];

      function scanDir(dir: string, depth = 0) {
        if (depth > 5 || indexed.length >= maxFiles) return;

        let entries: string[];
        try { entries = readdirSync(dir); } catch { return; }

        for (const entry of entries) {
          if (indexed.length >= maxFiles) break;
          if (config.blockedPaths.some(b => entry === b)) continue;

          const full = join(dir, entry);
          let stat;
          try { stat = statSync(full); } catch { continue; }

          if (stat.isDirectory()) {
            scanDir(full, depth + 1);
          } else if (extensions.some(ext => entry.endsWith(ext))) {
            if (stat.size > config.maxFileSize) {
              skipped.push(relative(config.rootDir, full));
              continue;
            }
            const rel = relative(config.rootDir, full);
            const lang = full.split(".").pop() ?? "unknown";
            const summary = `${lang} file, ${Math.round(stat.size / 1024 * 10) / 10}KB`;
            indexRepoFile(rel, lang, summary, stat.size);
            indexed.push(rel);
          }
        }
      }

      scanDir(config.rootDir);

      const db = getDb();
      const total = (db.prepare(`SELECT COUNT(*) as c FROM repo_index`).get() as { c: number }).c;

      audit({ action: "indexRepo", tool: "project", input: { maxFiles, extensions }, output: { indexed: indexed.length }, status: "ok" });

      return {
        content: [{
          type: "text",
          text: `📁 **Repo Index Updated**

**Indexed this run:** ${indexed.length} files
**Skipped (too large):** ${skipped.length} files
**Total in index:** ${total} files

**Sample indexed:**
${indexed.slice(0, 10).map(f => `  • ${f}`).join("\n")}${indexed.length > 10 ? `\n  … and ${indexed.length - 10} more` : ""}

💡 Your codebase is now searchable via \`queryMemory\`!`
        }]
      };
    }
  );
}
