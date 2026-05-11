import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  createWorkflow,
  getWorkflow,
  listWorkflows,
  executeNextStep,
  approveStep,
  skipStep,
  type WorkflowStep,
} from "../workflows/orchestrator.js";
import { getTemplate } from "../templates/index.js";
import { loadConfig } from "../config.js";
import { audit } from "../audit.js";

const STATUS_EMOJI: Record<string, string> = {
  pending: "⏳",
  running: "🔄",
  completed: "✅",
  failed: "❌",
  paused: "⏸️",
  awaiting_approval: "👋",
  skipped: "⏭️",
};

function formatWorkflow(workflow: ReturnType<typeof getWorkflow>) {
  if (!workflow) return "Workflow not found";

  const stepLines = workflow.steps.map((s, i) => {
    const isCurrent = i === workflow.currentStep && workflow.status !== "completed";
    const emoji = STATUS_EMOJI[s.status] ?? "○";
    const marker = isCurrent ? " ← current" : "";
    const output = s.output ? `\n     Output: ${s.output.slice(0, 100)}${s.output.length > 100 ? "…" : ""}` : "";
    const error = s.error ? `\n     ⚠️ Error: ${s.error.slice(0, 100)}` : "";
    return `  ${emoji} **${i + 1}.** ${s.name}${marker}${output}${error}`;
  }).join("\n");

  return `**${STATUS_EMOJI[workflow.status] ?? "○"} Workflow: ${workflow.name}**
ID: \`${workflow.id}\`
Status: ${workflow.status.toUpperCase()} | Stack: ${workflow.stack || "generic"} | Dry Run: ${workflow.dryRun ? "Yes" : "No"}
Progress: ${workflow.currentStep}/${workflow.steps.length} steps

**Steps:**
${stepLines}`;
}

export function registerWorkflowTools(server: McpServer) {

  // ─── startWorkflow ───────────────────────────────────────────────────────────

  server.tool(
    "startWorkflow",
    "Start a multi-step development workflow. Use built-in stack templates (auth, api-routes, etc.) or define custom steps. The workflow will execute steps sequentially, pausing for approval on destructive operations.",
    {
      name: z.string().min(1).describe("Descriptive name for this workflow, e.g. 'Implement user authentication'"),
      description: z.string().optional().describe("What this workflow accomplishes"),
      template: z.object({
        stack: z.enum(["nextjs-ts", "fastapi-python", "express-ts"]).describe("Stack template to use"),
        feature: z.string().describe("Feature to implement, e.g. 'auth', 'api-routes', 'endpoint', 'model'"),
      }).optional().describe("Use a pre-built stack template"),
      customSteps: z.array(z.object({
        name: z.string(),
        description: z.string(),
        type: z.enum(["command", "file_write", "file_read", "git", "approval", "info"]),
        command: z.string().optional(),
        args: z.array(z.string()).optional(),
        filePath: z.string().optional(),
        fileContent: z.string().optional(),
        requiresApproval: z.boolean().default(false),
      })).optional().describe("Custom steps to execute"),
      dryRun: z.boolean().default(false).describe("Simulate without making real changes — great for previewing what would happen"),
      autoExecute: z.boolean().default(false).describe("Automatically execute non-approval steps (skips manual step-by-step)"),
    },
    async ({ name, description, template, customSteps, dryRun, autoExecute }) => {
      let steps: Omit<WorkflowStep, "id" | "status">[] = [];
      let stack: string | undefined;

      if (template) {
        const tmpl = getTemplate(template.stack);
        if (!tmpl) throw new Error(`Template not found: ${template.stack}`);
        steps = tmpl.steps(template.feature);
        stack = template.stack;
      } else if (customSteps) {
        steps = customSteps;
      } else {
        throw new Error("Provide either `template` or `customSteps`");
      }

      const config = loadConfig();
      if (config.approvalRequired && !dryRun) {
        steps = steps.map(s =>
          s.type === "command" || s.type === "file_write"
            ? { ...s, requiresApproval: true }
            : s
        );
      }

      const workflow = createWorkflow({ name, description, steps, stack, dryRun });

      audit({ action: "startWorkflow", tool: "workflow", input: { name, template, dryRun }, status: "ok" });

      // Auto-execute if requested
      if (autoExecute) {
        let current = workflow;
        const maxIterations = current.steps.length + 1; // safety cap — never loop more than step count
        let iterations = 0;
        while ((current.status === "pending" || current.status === "running") && iterations < maxIterations) {
          iterations++;
          const step = current.steps[current.currentStep];
          if (!step || step.status === "awaiting_approval") break;
          const result = await executeNextStep(current.id);
          current = result.workflow;
          if (current.status === "completed" || current.status === "failed") break;
        }
        return {
          content: [{
            type: "text",
            text: formatWorkflow(getWorkflow(workflow.id)) + "\n\n💡 Use `approveStep` to approve pending steps, `executeStep` to advance manually."
          }]
        };
      }

      return {
        content: [{
          type: "text",
          text: `${formatWorkflow(workflow)}

🚀 **Workflow created!**
${dryRun ? "🔬 DRY RUN MODE — no real changes will be made\n" : ""}
Next: use \`executeStep\` with id \`${workflow.id}\` to run the first step.`
        }]
      };
    }
  );

  // ─── executeStep ─────────────────────────────────────────────────────────────

  server.tool(
    "executeStep",
    "Execute the next step in a workflow. Steps requiring approval will pause and wait for `approveStep` to be called first.",
    {
      workflowId: z.string().uuid().describe("Workflow ID from startWorkflow"),
    },
    async ({ workflowId }) => {
      const { step, workflow } = await executeNextStep(workflowId);

      const emoji = STATUS_EMOJI[step.status] ?? "○";

      return {
        content: [{
          type: "text",
          text: `${emoji} **Step executed: ${step.name}**

**Status:** ${step.status.toUpperCase()}
${step.output ? `**Output:**\n\`\`\`\n${step.output.slice(0, 1000)}\n\`\`\`` : ""}
${step.error ? `**Error:** ${step.error}` : ""}

${formatWorkflow(workflow)}

${workflow.status === "completed" ? "🎉 Workflow complete! Great work." :
  workflow.status === "failed" ? "💥 Step failed. Fix the issue and use `executeStep` again, or use `skipStep` to skip." :
  step.status === "awaiting_approval" ? `👋 Waiting for approval. Use \`approveStep\` with stepId \`${step.id}\` to continue.` :
  `▶️ Use \`executeStep\` with id \`${workflowId}\` to run the next step.`}`
        }]
      };
    }
  );

  // ─── approveStep ─────────────────────────────────────────────────────────────

  server.tool(
    "approveStep",
    "Approve a workflow step that is awaiting approval. After approval, call `executeStep` to actually execute the step.",
    {
      workflowId: z.string().uuid().describe("Workflow ID"),
      stepId: z.string().uuid().describe("Step ID to approve (from getWorkflowStatus)"),
    },
    async ({ workflowId, stepId }) => {
      const workflow = approveStep(workflowId, stepId);

      audit({ action: "approveStep", tool: "workflow", input: { workflowId, stepId }, status: "approved" });

      return {
        content: [{
          type: "text",
          text: `✅ **Step approved!**

${formatWorkflow(workflow)}

▶️ Now use \`executeStep\` with id \`${workflowId}\` to run the approved step.`
        }]
      };
    }
  );

  // ─── skipStep ────────────────────────────────────────────────────────────────

  server.tool(
    "skipStep",
    "Skip the current workflow step. Useful when a step isn't applicable or you want to handle it manually.",
    {
      workflowId: z.string().uuid().describe("Workflow ID"),
      stepId: z.string().uuid().describe("Step ID to skip"),
    },
    async ({ workflowId, stepId }) => {
      const workflow = skipStep(workflowId, stepId);

      return {
        content: [{
          type: "text",
          text: `⏭️ **Step skipped.**\n\n${formatWorkflow(workflow)}`
        }]
      };
    }
  );

  // ─── getWorkflowStatus ───────────────────────────────────────────────────────

  server.tool(
    "getWorkflowStatus",
    "Get the current status of a workflow including all steps, outputs, and errors.",
    {
      workflowId: z.string().uuid().describe("Workflow ID to inspect"),
    },
    async ({ workflowId }) => {
      const workflow = getWorkflow(workflowId);
      if (!workflow) {
        return { content: [{ type: "text", text: `❌ Workflow \`${workflowId}\` not found.` }] };
      }

      return {
        content: [{
          type: "text",
          text: formatWorkflow(workflow)
        }]
      };
    }
  );

  // ─── listWorkflows ───────────────────────────────────────────────────────────

  server.tool(
    "listWorkflows",
    "List all workflows, showing their names, status, and progress.",
    {
      limit: z.number().min(1).max(50).default(20).describe("Max workflows to return"),
    },
    async ({ limit }) => {
      const workflows = listWorkflows(limit);

      if (workflows.length === 0) {
        return {
          content: [{
            type: "text",
            text: "📭 No workflows yet. Use `startWorkflow` to kick one off!"
          }]
        };
      }

      const lines = workflows.map(w => {
        const emoji = STATUS_EMOJI[w.status] ?? "○";
        const progress = `${w.currentStep}/${w.steps.length}`;
        const date = new Date(w.updatedAt).toLocaleDateString();
        return `${emoji} **${w.name}** | ${w.status} | Step ${progress} | ${date}\n   ID: \`${w.id}\``;
      }).join("\n\n");

      return {
        content: [{
          type: "text",
          text: `⚡ **Workflows** (${workflows.length} total)\n\n${lines}`
        }]
      };
    }
  );
}
