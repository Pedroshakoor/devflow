import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { addMemory, queryMemory, listMemories, deleteMemory, type MemoryType } from "../memory/index.js";
import { audit } from "../audit.js";

const MEMORY_TYPE_EMOJI: Record<string, string> = {
  decision: "🏛️",
  "tech-debt": "💳",
  architecture: "🏗️",
  bug: "🐛",
  feature: "✨",
  general: "📝",
  context: "🗺️",
};

export function registerMemoryTools(server: McpServer) {

  // ─── addMemory ───────────────────────────────────────────────────────────────

  server.tool(
    "addMemory",
    "Store a piece of project knowledge in DevFlow's persistent memory. Use this to record architectural decisions, tech debt, bug root causes, feature context, or any information that should persist across AI sessions.",
    {
      content: z.string().min(1).max(4000).describe("The memory content to store"),
      type: z.enum(["decision", "tech-debt", "architecture", "bug", "feature", "general", "context"])
        .default("general")
        .describe("Category: decision=arch choices, tech-debt=known issues, architecture=system design, bug=bug notes, feature=feature context"),
      tags: z.array(z.string()).max(10).default([])
        .describe("Tags for filtering/retrieval, e.g. ['auth', 'database', 'performance']"),
    },
    async ({ content, type, tags }) => {
      const memory = addMemory({ content, type: type as MemoryType, tags });

      audit({ action: "addMemory", tool: "memory", input: { type, tags }, status: "ok" });

      const emoji = MEMORY_TYPE_EMOJI[type] ?? "📝";

      return {
        content: [{
          type: "text",
          text: `${emoji} **Memory stored** (id: ${memory.id})

**Type:** ${type}
**Tags:** ${tags.length > 0 ? tags.map(t => `\`${t}\``).join(" ") : "none"}
**Content:** ${content}

💡 Retrieve this with \`queryMemory\` — it's now part of your project's brain!`
        }]
      };
    }
  );

  // ─── queryMemory ─────────────────────────────────────────────────────────────

  server.tool(
    "queryMemory",
    "Search the project's persistent memory using full-text search. Use this to recall past decisions, find relevant context, look up tech debt, or retrieve architectural notes before making changes.",
    {
      query: z.string().min(1).describe("Natural language search query"),
      type: z.enum(["decision", "tech-debt", "architecture", "bug", "feature", "general", "context"]).optional()
        .describe("Filter by memory type"),
      limit: z.number().min(1).max(50).default(10).describe("Max results to return"),
    },
    async ({ query, type, limit }) => {
      const memories = queryMemory(query, { type: type as MemoryType | undefined, limit });

      audit({ action: "queryMemory", tool: "memory", input: { query, type }, output: { count: memories.length }, status: "ok" });

      if (memories.length === 0) {
        return {
          content: [{
            type: "text",
            text: `🔍 **No memories found** for: "${query}"${type ? ` (type: ${type})` : ""}

💡 Use \`addMemory\` to start building your project's knowledge base!`
          }]
        };
      }

      const formatted = memories.map((m, i) => {
        const emoji = MEMORY_TYPE_EMOJI[m.type] ?? "📝";
        const date = new Date(m.created_at).toLocaleDateString();
        const tags = m.tags.length > 0 ? ` | Tags: ${m.tags.join(", ")}` : "";
        return `**${i + 1}.** ${emoji} [${m.type}] — *${date}*${tags}\n${m.content}`;
      }).join("\n\n---\n\n");

      return {
        content: [{
          type: "text",
          text: `🔍 **Memory Search Results** (${memories.length} found for: "${query}")

${formatted}`
        }]
      };
    }
  );

  // ─── listMemories ────────────────────────────────────────────────────────────

  server.tool(
    "listMemories",
    "List stored memories, optionally filtered by type. Use to review all stored knowledge for a particular category.",
    {
      type: z.enum(["decision", "tech-debt", "architecture", "bug", "feature", "general", "context"]).optional()
        .describe("Filter by memory type"),
      limit: z.number().min(1).max(100).default(20).describe("Max memories to return"),
    },
    async ({ type, limit }) => {
      const memories = listMemories({ type: type as MemoryType | undefined, limit });

      if (memories.length === 0) {
        return {
          content: [{
            type: "text",
            text: `📭 **No memories stored yet**${type ? ` of type "${type}"` : ""}\n\nUse \`addMemory\` to start building your project knowledge base!`
          }]
        };
      }

      const byType = memories.reduce((acc, m) => {
        acc[m.type] = (acc[m.type] ?? 0) + 1;
        return acc;
      }, {} as Record<string, number>);

      const summary = Object.entries(byType).map(([t, c]) => `${MEMORY_TYPE_EMOJI[t] ?? "📝"} ${t}: ${c}`).join(" | ");

      const formatted = memories.map((m) => {
        const emoji = MEMORY_TYPE_EMOJI[m.type] ?? "📝";
        const date = new Date(m.created_at).toLocaleDateString();
        const tags = m.tags.length > 0 ? ` [${m.tags.join(", ")}]` : "";
        return `**#${m.id}** ${emoji} ${m.type}${tags} — *${date}*\n${m.content.slice(0, 120)}${m.content.length > 120 ? "…" : ""}`;
      }).join("\n\n");

      return {
        content: [{
          type: "text",
          text: `🧠 **Project Memory** (${memories.length} entries${type ? ` of type "${type}"` : ""})

${summary}

---

${formatted}`
        }]
      };
    }
  );

  // ─── deleteMemory ────────────────────────────────────────────────────────────

  server.tool(
    "deleteMemory",
    "Delete a specific memory entry by ID. Use when a decision has been superseded or information is no longer relevant.",
    {
      id: z.number().int().positive().describe("Memory ID to delete (get IDs from listMemories)"),
    },
    async ({ id }) => {
      const deleted = deleteMemory(id);

      audit({ action: "deleteMemory", tool: "memory", input: { id }, status: deleted ? "ok" : "error" });

      return {
        content: [{
          type: "text",
          text: deleted
            ? `🗑️ Memory #${id} deleted successfully.`
            : `❌ Memory #${id} not found.`
        }]
      };
    }
  );
}
