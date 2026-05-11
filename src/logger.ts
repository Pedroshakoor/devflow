import pino from "pino";
import { existsSync, mkdirSync } from "fs";
import { join } from "path";

const LOG_DIR = join(process.cwd(), ".devflow", "logs");

if (!existsSync(LOG_DIR)) {
  try { mkdirSync(LOG_DIR, { recursive: true }); } catch {}
}

// Use pretty-printing only when explicitly requested via env var or not in production.
// Default: structured JSON (friendly for log aggregators like Datadog, CloudWatch).
// Set DEVFLOW_PRETTY=1 to enable colorized output for local development.
const usePretty = process.env.DEVFLOW_PRETTY === "1" ||
  (process.env.NODE_ENV !== "production" && process.env.DEVFLOW_PRETTY !== "0");

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  transport: usePretty
    ? {
        target: "pino-pretty",
        options: {
          colorize: true,
          translateTime: "SYS:HH:MM:ss",
          ignore: "pid,hostname",
          messageFormat: "🔧 {msg}",
        },
      }
    : undefined,
});

export function devlog(msg: string, data?: Record<string, unknown>) {
  if (process.env.DEVFLOW_DEBUG === "1") {
    logger.debug(data ?? {}, msg);
  }
}
