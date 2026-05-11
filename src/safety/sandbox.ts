import { resolve, relative } from "path";
import { spawn } from "child_process";
import { loadConfig } from "../config.js";
import { logger } from "../logger.js";

export class SafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SafetyError";
  }
}

// ─── Path Safety ──────────────────────────────────────────────────────────────

export function validatePath(targetPath: string): string {
  const config = loadConfig();
  const root = config.rootDir;
  const abs = resolve(root, targetPath);
  const rel = relative(root, abs);

  // Prevent path traversal
  if (rel.startsWith("..")) {
    throw new SafetyError(
      `🚫 Path traversal blocked: "${targetPath}" is outside the project root.\n` +
      `   Root: ${root}\n   Resolved: ${abs}`
    );
  }

  // Check blocked paths
  for (const blocked of config.blockedPaths) {
    if (rel.startsWith(blocked) || abs.includes(`/${blocked}/`)) {
      throw new SafetyError(
        `🚫 Blocked path: "${targetPath}" matches blocked pattern "${blocked}".\n` +
        `   To allow this, remove it from blockedPaths in .devflow/config.json`
      );
    }
  }

  return abs;
}

// ─── Command Safety ───────────────────────────────────────────────────────────

const SAFE_COMMANDS = new Set([
  "npm", "npx", "yarn", "pnpm", "bun",
  "node", "python", "python3", "pip", "pip3",
  "git", "tsc", "eslint", "prettier",
  "jest", "vitest", "pytest", "cargo", "go",
  "docker", "docker-compose",
  "ls", "cat", "echo", "mkdir", "cp", "mv", "rm",
  "find", "grep", "sed", "awk", "curl", "wget",
]);

const DANGEROUS_PATTERNS = [
  /rm\s+-rf\s+\/(?!tmp)/i,      // rm -rf / but allow /tmp
  />\s*\/dev\/sd[a-z]/i,         // writing to disk devices
  /mkfs/i,                         // formatting filesystem
  /dd\s+if=/i,                     // disk duplication
  /curl.*\|\s*bash/i,             // curl pipe to bash
  /wget.*\|\s*sh/i,               // wget pipe to sh
  /chmod\s+777\s+\//i,           // world-writable root
  /eval\s*\(/i,                    // eval execution
  /\$\(.*\)/,                      // command substitution (basic check)
];

export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  duration_ms: number;
}

export function validateCommand(cmd: string, args: string[]): void {
  const fullCmd = [cmd, ...args].join(" ");
  const base = cmd.split("/").pop() ?? cmd;

  if (!SAFE_COMMANDS.has(base)) {
    throw new SafetyError(
      `🚫 Command not in allowlist: "${cmd}"\n` +
      `   Allowed commands: ${[...SAFE_COMMANDS].join(", ")}\n` +
      `   If you need to run this, add it via DEVFLOW_ALLOW_CMD env var`
    );
  }

  for (const pattern of DANGEROUS_PATTERNS) {
    if (pattern.test(fullCmd)) {
      throw new SafetyError(
        `🚫 Dangerous command pattern detected: "${fullCmd}"\n` +
        `   Pattern: ${pattern}\n` +
        `   This command has been blocked for safety.`
      );
    }
  }
}

export async function safeExec(
  cmd: string,
  args: string[],
  options: {
    cwd?: string;
    timeout?: number;
    env?: Record<string, string>;
    dryRun?: boolean;
  } = {}
): Promise<CommandResult> {
  const { cwd = process.cwd(), timeout = 60_000, dryRun = false } = options;

  validateCommand(cmd, args);

  if (dryRun) {
    logger.info({ cmd, args, cwd }, "[DRY RUN] Would execute");
    return { stdout: `[DRY RUN] Would execute: ${cmd} ${args.join(" ")}`, stderr: "", exitCode: 0, duration_ms: 0 };
  }

  const start = Date.now();
  logger.info({ cmd, args, cwd }, "Executing command");

  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, ...options.env },
      shell: false, // No shell to prevent injection
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
    child.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new SafetyError(`⏱️ Command timed out after ${timeout}ms: ${cmd} ${args.join(" ")}`));
    }, timeout);

    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, exitCode: exitCode ?? 1, duration_ms: Date.now() - start });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new SafetyError(`💥 Command failed to start: ${err.message}`));
    });
  });
}
