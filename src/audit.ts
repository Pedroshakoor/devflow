import { getDb } from "./db.js";

export interface AuditEntry {
  action: string;
  tool: string;
  input?: unknown;
  output?: unknown;
  status?: "ok" | "error" | "pending" | "approved" | "rejected";
  duration_ms?: number;
}

export function audit(entry: AuditEntry) {
  try {
    const db = getDb();
    db.prepare(`
      INSERT INTO audit_log (action, tool, input, output, status, duration_ms)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      entry.action,
      entry.tool,
      entry.input ? JSON.stringify(entry.input) : null,
      entry.output ? JSON.stringify(entry.output) : null,
      entry.status ?? "ok",
      entry.duration_ms ?? null,
    );
  } catch {
    // Non-fatal — audit should never crash the main flow
  }
}

export function getAuditLog(limit = 50): AuditEntry[] {
  const db = getDb();
  const rows = db.prepare(`
    SELECT action, tool, input, output, status, duration_ms, created_at
    FROM audit_log ORDER BY id DESC LIMIT ?
  `).all(limit) as Array<{ action: string; tool: string; input: string | null; output: string | null; status: string; duration_ms: number | null; created_at: string }>;

  return rows.map((row) => ({
    action: row.action,
    tool: row.tool,
    input: row.input ? JSON.parse(row.input) : undefined,
    output: row.output ? JSON.parse(row.output) : undefined,
    status: row.status as AuditEntry["status"],
    duration_ms: row.duration_ms ?? undefined,
  }));
}
