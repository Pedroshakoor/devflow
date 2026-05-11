import { randomUUID } from "crypto";
import { getDb } from "../db.js";
import { loadConfig } from "../config.js";
import { logger } from "../logger.js";
import { safeExec } from "../safety/sandbox.js";
import { audit } from "../audit.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export type StepStatus = "pending" | "running" | "completed" | "failed" | "awaiting_approval" | "skipped";
export type WorkflowStatus = "pending" | "running" | "completed" | "failed" | "paused";

export interface WorkflowStep {
  id: string;
  name: string;
  description: string;
  type: "command" | "file_write" | "file_read" | "git" | "approval" | "info";
  command?: string;
  args?: string[];
  filePath?: string;
  fileContent?: string;
  status: StepStatus;
  output?: string;
  error?: string;
  requiresApproval: boolean;
  approvedAt?: string;
}

export interface Workflow {
  id: string;
  name: string;
  description?: string;
  stack?: string;
  status: WorkflowStatus;
  steps: WorkflowStep[];
  currentStep: number;
  dryRun: boolean;
  createdAt: string;
  updatedAt: string;
}

// ─── Create Workflow ──────────────────────────────────────────────────────────

export function createWorkflow(params: {
  name: string;
  description?: string;
  steps: Omit<WorkflowStep, "id" | "status">[];
  stack?: string;
  dryRun?: boolean;
}): Workflow {
  const db = getDb();
  const id = randomUUID();
  const steps: WorkflowStep[] = params.steps.map((s) => ({
    ...s,
    id: randomUUID(),
    status: "pending",
  }));

  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO workflows (id, name, description, stack, status, steps, current_step, dry_run, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, params.name, params.description ?? "", params.stack ?? "", "pending", JSON.stringify(steps), 0, params.dryRun ? 1 : 0, now, now);

  logger.info({ id, name: params.name, steps: steps.length }, "Workflow created");

  return {
    id,
    name: params.name,
    description: params.description,
    stack: params.stack,
    status: "pending",
    steps,
    currentStep: 0,
    dryRun: params.dryRun ?? false,
    createdAt: now,
    updatedAt: now,
  };
}

// ─── Get Workflow ─────────────────────────────────────────────────────────────

export function getWorkflow(id: string): Workflow | null {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM workflows WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return deserializeWorkflow(row);
}

export function listWorkflows(limit = 20): Workflow[] {
  const db = getDb();
  const rows = db.prepare(`SELECT * FROM workflows ORDER BY created_at DESC LIMIT ?`).all(limit) as Record<string, unknown>[];
  return rows.map(deserializeWorkflow);
}

// ─── Execute Next Step ────────────────────────────────────────────────────────

export async function executeNextStep(workflowId: string): Promise<{ step: WorkflowStep; workflow: Workflow }> {
  const workflow = getWorkflow(workflowId);
  if (!workflow) throw new Error(`Workflow ${workflowId} not found`);

  if (workflow.status === "completed" || workflow.status === "failed") {
    throw new Error(`Workflow is already ${workflow.status}`);
  }

  const step = workflow.steps[workflow.currentStep];
  if (!step) throw new Error(`No step at index ${workflow.currentStep}`);

  // Check if approval needed
  if (step.requiresApproval && step.status === "pending") {
    step.status = "awaiting_approval";
    updateWorkflow(workflowId, { status: "paused", steps: workflow.steps });
    return { step, workflow: getWorkflow(workflowId)! };
  }

  // Execute step
  step.status = "running";
  updateWorkflow(workflowId, { status: "running", steps: workflow.steps });

  const start = Date.now();
  try {
    const output = await executeStep(step, workflow.dryRun);
    step.status = "completed";
    step.output = output;

    audit({
      action: `step:${step.type}`,
      tool: "workflow",
      input: { stepId: step.id, workflowId },
      output,
      status: "ok",
      duration_ms: Date.now() - start,
    });
  } catch (err) {
    step.status = "failed";
    step.error = (err as Error).message;

    audit({
      action: `step:${step.type}`,
      tool: "workflow",
      input: { stepId: step.id, workflowId },
      output: step.error,
      status: "error",
      duration_ms: Date.now() - start,
    });
  }

  // Advance or complete
  const nextStep = workflow.currentStep + 1;
  const allDone = nextStep >= workflow.steps.length;
  const hasFailed = step.status === "failed";

  updateWorkflow(workflowId, {
    steps: workflow.steps,
    currentStep: allDone || hasFailed ? workflow.currentStep : nextStep,
    status: hasFailed ? "failed" : allDone ? "completed" : "running",
  });

  return { step, workflow: getWorkflow(workflowId)! };
}

// ─── Approve Step ─────────────────────────────────────────────────────────────

export function approveStep(workflowId: string, stepId: string): Workflow {
  const workflow = getWorkflow(workflowId);
  if (!workflow) throw new Error(`Workflow ${workflowId} not found`);

  const step = workflow.steps.find((s) => s.id === stepId);
  if (!step) throw new Error(`Step ${stepId} not found`);
  if (step.status !== "awaiting_approval") {
    throw new Error(`Step is not awaiting approval (current status: ${step.status})`);
  }

  step.status = "pending";
  step.approvedAt = new Date().toISOString();
  updateWorkflow(workflowId, { status: "running", steps: workflow.steps });

  audit({ action: "step:approved", tool: "workflow", input: { stepId, workflowId }, status: "approved" });

  return getWorkflow(workflowId)!;
}

// ─── Skip Step ────────────────────────────────────────────────────────────────

export function skipStep(workflowId: string, stepId: string): Workflow {
  const workflow = getWorkflow(workflowId);
  if (!workflow) throw new Error(`Workflow ${workflowId} not found`);

  const step = workflow.steps.find((s) => s.id === stepId);
  if (!step) throw new Error(`Step ${stepId} not found`);

  step.status = "skipped";
  const nextStep = workflow.currentStep + 1;
  const allDone = nextStep >= workflow.steps.length;

  updateWorkflow(workflowId, {
    steps: workflow.steps,
    currentStep: allDone ? workflow.currentStep : nextStep,
    status: allDone ? "completed" : "running",
  });

  return getWorkflow(workflowId)!;
}

// ─── Internal Helpers ─────────────────────────────────────────────────────────

async function executeStep(step: WorkflowStep, dryRun: boolean): Promise<string> {
  const config = loadConfig();

  switch (step.type) {
    case "command": {
      if (!step.command) throw new Error("Command step missing `command`");
      const [cmd, ...args] = [step.command, ...(step.args ?? [])];
      const result = await safeExec(cmd, args, { cwd: config.rootDir, dryRun });
      if (result.exitCode !== 0 && !dryRun) {
        throw new Error(`Command failed (exit ${result.exitCode}):\n${result.stderr}`);
      }
      return result.stdout || result.stderr || "(no output)";
    }

    case "file_write": {
      if (!step.filePath || step.fileContent === undefined) throw new Error("file_write missing filePath or fileContent");
      const { validatePath } = await import("../safety/sandbox.js");
      const { writeFileSync, mkdirSync } = await import("fs");
      const { dirname } = await import("path");
      const abs = validatePath(step.filePath); // throws SafetyError on path traversal
      if (!dryRun) {
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, step.fileContent, "utf-8");
      }
      return dryRun ? `[DRY RUN] Would write ${step.fileContent?.length ?? 0} bytes to ${step.filePath}` : `Written: ${step.filePath}`;
    }

    case "file_read": {
      if (!step.filePath) throw new Error("file_read missing filePath");
      const { validatePath } = await import("../safety/sandbox.js");
      const { readFileSync, existsSync } = await import("fs");
      const abs = validatePath(step.filePath); // throws SafetyError on path traversal
      if (!existsSync(abs)) return `File not found: ${step.filePath}`;
      return readFileSync(abs, "utf-8");
    }

    case "git": {
      const { getGitStatus } = await import("../git/index.js");
      const status = await getGitStatus();
      return JSON.stringify(status, null, 2);
    }

    case "approval":
      return "Approval granted — continuing workflow.";

    case "info":
      return step.description;

    default:
      throw new Error(`Unknown step type: ${step.type}`);
  }
}

function updateWorkflow(id: string, updates: Partial<Omit<Workflow, "id">>) {
  const db = getDb();
  const fields: string[] = [];
  const values: unknown[] = [];

  if (updates.status !== undefined) { fields.push("status = ?"); values.push(updates.status); }
  if (updates.steps !== undefined) { fields.push("steps = ?"); values.push(JSON.stringify(updates.steps)); }
  if (updates.currentStep !== undefined) { fields.push("current_step = ?"); values.push(updates.currentStep); }

  fields.push("updated_at = ?");
  values.push(new Date().toISOString());
  values.push(id);

  db.prepare(`UPDATE workflows SET ${fields.join(", ")} WHERE id = ?`).run(...values);
}

function deserializeWorkflow(row: Record<string, unknown>): Workflow {
  return {
    id: row.id as string,
    name: row.name as string,
    description: row.description as string | undefined,
    stack: row.stack as string | undefined,
    status: row.status as WorkflowStatus,
    steps: JSON.parse(row.steps as string) as WorkflowStep[],
    currentStep: row.current_step as number,
    dryRun: Boolean(row.dry_run),
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}
