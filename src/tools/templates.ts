import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { listTemplates, getTemplate } from "../templates/index.js";

export function registerTemplateTools(server: McpServer) {

  // ─── listTemplates ───────────────────────────────────────────────────────────

  server.tool(
    "listTemplates",
    "List all available stack templates with their supported features. Use before `startWorkflow` to pick the right template.",
    {},
    async () => {
      const templates = listTemplates();

      const formatted = templates.map(t =>
        `**${t.name}** (\`${t.id}\`)
${t.description}
**Features:** ${t.features.map(f => `\`${f}\``).join(", ")}`
      ).join("\n\n---\n\n");

      return {
        content: [{
          type: "text",
          text: `📚 **Available Stack Templates**

${formatted}

💡 Use with \`startWorkflow\` like:
\`\`\`
startWorkflow({ template: { stack: "nextjs-ts", feature: "auth" } })
\`\`\``
        }]
      };
    }
  );

  // ─── previewTemplate ─────────────────────────────────────────────────────────

  server.tool(
    "previewTemplate",
    "Preview all steps that a stack template would generate for a given feature, without creating a workflow.",
    {
      stack: z.enum(["nextjs-ts", "fastapi-python", "express-ts"]).describe("Stack template"),
      feature: z.string().describe("Feature to preview, e.g. 'auth', 'endpoint', 'model'"),
    },
    async ({ stack, feature }) => {
      const template = getTemplate(stack);
      if (!template) {
        return { content: [{ type: "text", text: `❌ Template not found: ${stack}` }] };
      }

      const steps = template.steps(feature);

      const formatted = steps.map((s, i) => {
        const typeIcon: Record<string, string> = {
          command: "⚡",
          file_write: "✍️",
          file_read: "📖",
          git: "🌿",
          approval: "👋",
          info: "ℹ️",
        };
        const approval = s.requiresApproval ? " *(requires approval)*" : "";
        const extra = s.command ? `\n   Command: \`${s.command} ${(s.args ?? []).join(" ")}\`` :
                      s.filePath ? `\n   File: \`${s.filePath}\`` : "";
        return `**${i + 1}.** ${typeIcon[s.type] ?? "○"} **${s.name}**${approval}\n   ${s.description}${extra}`;
      }).join("\n\n");

      return {
        content: [{
          type: "text",
          text: `🔬 **Template Preview: ${stack} / ${feature}**

${template.description}

**Steps (${steps.length} total):**

${formatted}

💡 Create this workflow with:
\`startWorkflow({ name: "Implement ${feature}", template: { stack: "${stack}", feature: "${feature}" } })\``
        }]
      };
    }
  );
}
