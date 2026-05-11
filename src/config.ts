import { existsSync, readFileSync, writeFileSync, mkdirSync } from "fs";
import { join, resolve } from "path";
import { z } from "zod";
import { logger } from "./logger.js";

// ─── Schema ───────────────────────────────────────────────────────────────────

const StackSchema = z.enum(["nextjs-ts", "fastapi-python", "express-ts", "generic"]);

const DevFlowConfigSchema = z.object({
  projectName: z.string().default("my-project"),
  stack: StackSchema.default("generic"),
  rootDir: z.string().default(process.cwd()),
  allowedPaths: z.array(z.string()).default(["."]),
  blockedPaths: z.array(z.string()).default(["node_modules", ".git", "dist", "build", "__pycache__"]),
  approvalRequired: z.boolean().default(true),
  maxFileSize: z.number().default(1024 * 1024), // 1MB
  gitEnabled: z.boolean().default(true),
  memoryEnabled: z.boolean().default(true),
  sandboxEnabled: z.boolean().default(true),
  logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),
  packageManager: z.enum(["npm", "yarn", "pnpm", "bun"]).default("npm"),
  testCommand: z.string().optional(),
  buildCommand: z.string().optional(),
  devCommand: z.string().optional(),
});

export type DevFlowConfig = z.infer<typeof DevFlowConfigSchema>;
export type Stack = z.infer<typeof StackSchema>;

// ─── Loader ───────────────────────────────────────────────────────────────────

const CONFIG_DIR = join(process.cwd(), ".devflow");
const CONFIG_FILE = join(CONFIG_DIR, "config.json");
const DB_FILE = join(CONFIG_DIR, "devflow.db");

export const PATHS = {
  configDir: CONFIG_DIR,
  configFile: CONFIG_FILE,
  dbFile: DB_FILE,
  logsDir: join(CONFIG_DIR, "logs"),
  auditFile: join(CONFIG_DIR, "audit.jsonl"),
  workflowsDir: join(CONFIG_DIR, "workflows"),
};

let _config: DevFlowConfig | null = null;

export function loadConfig(): DevFlowConfig {
  if (_config) return _config;

  // Ensure config dir exists
  if (!existsSync(CONFIG_DIR)) {
    mkdirSync(CONFIG_DIR, { recursive: true });
  }

  let raw: Record<string, unknown> = {};

  if (existsSync(CONFIG_FILE)) {
    try {
      raw = JSON.parse(readFileSync(CONFIG_FILE, "utf-8"));
    } catch (e) {
      logger.warn("Could not parse .devflow/config.json — using defaults");
    }
  }

  // Merge env overrides
  if (process.env.DEVFLOW_STACK) raw.stack = process.env.DEVFLOW_STACK;
  if (process.env.DEVFLOW_PROJECT_NAME) raw.projectName = process.env.DEVFLOW_PROJECT_NAME;
  if (process.env.DEVFLOW_ROOT_DIR) raw.rootDir = process.env.DEVFLOW_ROOT_DIR;
  if (process.env.LOG_LEVEL) raw.logLevel = process.env.LOG_LEVEL;

  const result = DevFlowConfigSchema.safeParse(raw);
  if (!result.success) {
    logger.warn({ errors: result.error.flatten() }, "Config validation warnings — using defaults for invalid fields");
    _config = DevFlowConfigSchema.parse({});
  } else {
    _config = result.data;
  }

  // Resolve rootDir to absolute
  _config.rootDir = resolve(_config.rootDir);

  return _config;
}

export function saveConfig(updates: Partial<DevFlowConfig>): DevFlowConfig {
  const current = loadConfig();
  const merged = { ...current, ...updates };
  const validated = DevFlowConfigSchema.parse(merged);
  writeFileSync(CONFIG_FILE, JSON.stringify(validated, null, 2));
  _config = validated;
  return validated;
}

export function resetConfigCache() {
  _config = null;
}
