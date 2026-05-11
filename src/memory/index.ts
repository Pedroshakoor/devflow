import { getDb } from "../db.js";
import { logger } from "../logger.js";

export type MemoryType = "decision" | "tech-debt" | "architecture" | "bug" | "feature" | "general" | "context";

export interface Memory {
  id: number;
  type: MemoryType;
  content: string;
  tags: string[];
  created_at: string;
  relevance?: number;
}

export interface AddMemoryInput {
  type?: MemoryType;
  content: string;
  tags?: string[];
}

// ─── Add Memory ───────────────────────────────────────────────────────────────

export function addMemory(input: AddMemoryInput): Memory {
  const db = getDb();
  const tags = input.tags ?? [];

  const result = db.prepare(`
    INSERT INTO memories (type, content, tags)
    VALUES (?, ?, ?)
    RETURNING id, type, content, tags, created_at
  `).get(
    input.type ?? "general",
    input.content,
    JSON.stringify(tags),
  ) as { id: number; type: string; content: string; tags: string; created_at: string };

  logger.info({ id: result.id, type: result.type }, "Memory stored");

  return {
    ...result,
    type: result.type as MemoryType,
    tags: JSON.parse(result.tags),
  };
}

// ─── Query Memory ─────────────────────────────────────────────────────────────

export function queryMemory(query: string, options: { limit?: number; type?: MemoryType } = {}): Memory[] {
  const db = getDb();
  const { limit = 10, type } = options;

  let rows: Array<{ id: number; type: string; content: string; tags: string; created_at: string; rank?: number }>;

  if (type) {
    // Type-filtered search using FTS
    rows = db.prepare(`
      SELECT m.id, m.type, m.content, m.tags, m.created_at, fts.rank
      FROM memories_fts fts
      JOIN memories m ON fts.rowid = m.id
      WHERE memories_fts MATCH ? AND m.type = ?
      ORDER BY fts.rank
      LIMIT ?
    `).all(sanitizeFts(query), type, limit) as typeof rows;
  } else {
    // Full FTS search
    rows = db.prepare(`
      SELECT m.id, m.type, m.content, m.tags, m.created_at, fts.rank
      FROM memories_fts fts
      JOIN memories m ON fts.rowid = m.id
      WHERE memories_fts MATCH ?
      ORDER BY fts.rank
      LIMIT ?
    `).all(sanitizeFts(query), limit) as typeof rows;
  }

  // Fallback: recent memories if FTS returns nothing
  if (rows.length === 0) {
    const baseQuery = type
      ? `SELECT id, type, content, tags, created_at FROM memories WHERE type = ? ORDER BY id DESC LIMIT ?`
      : `SELECT id, type, content, tags, created_at FROM memories ORDER BY id DESC LIMIT ?`;
    const params = type ? [type, limit] : [limit];
    rows = db.prepare(baseQuery).all(...params) as typeof rows;
  }

  return rows.map((r) => ({
    id: r.id,
    type: r.type as MemoryType,
    content: r.content,
    tags: JSON.parse(r.tags),
    created_at: r.created_at,
  }));
}

// ─── List Memories ────────────────────────────────────────────────────────────

export function listMemories(options: { limit?: number; type?: MemoryType } = {}): Memory[] {
  const db = getDb();
  const { limit = 20, type } = options;

  const rows = type
    ? db.prepare(`SELECT id, type, content, tags, created_at FROM memories WHERE type = ? ORDER BY id DESC LIMIT ?`).all(type, limit)
    : db.prepare(`SELECT id, type, content, tags, created_at FROM memories ORDER BY id DESC LIMIT ?`).all(limit);

  return (rows as Array<{ id: number; type: string; content: string; tags: string; created_at: string }>).map((r) => ({
    id: r.id,
    type: r.type as MemoryType,
    content: r.content,
    tags: JSON.parse(r.tags),
    created_at: r.created_at,
  }));
}

// ─── Delete Memory ────────────────────────────────────────────────────────────

export function deleteMemory(id: number): boolean {
  const db = getDb();
  const result = db.prepare(`DELETE FROM memories WHERE id = ?`).run(id);
  return result.changes > 0;
}

// ─── Index Repo File ──────────────────────────────────────────────────────────

export function indexRepoFile(filePath: string, language: string, summary: string, sizeBytes: number) {
  const db = getDb();
  db.prepare(`
    INSERT INTO repo_index (file_path, language, size_bytes, summary)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(file_path) DO UPDATE SET
      language = excluded.language,
      size_bytes = excluded.size_bytes,
      summary = excluded.summary,
      indexed_at = datetime('now')
  `).run(filePath, language, sizeBytes, summary);
}

export function getRepoIndex(limit = 100) {
  const db = getDb();
  return db.prepare(`SELECT * FROM repo_index ORDER BY indexed_at DESC LIMIT ?`).all(limit);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function sanitizeFts(query: string): string {
  // Strip FTS5 special operators to prevent syntax errors.
  // For multi-word queries, use prefix matching on each token so "auth flow" matches
  // memories containing "auth" OR "flow" rather than requiring exact phrase.
  const stripped = query.replace(/[":*^()]/g, " ").trim();
  const tokens = stripped.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return '""';
  // Each token gets a prefix wildcard (*) for partial matching
  return tokens.map((t) => `"${t.replace(/"/g, '""')}"*`).join(" OR ");
}
