import simpleGit, { type SimpleGit, type StatusResult } from "simple-git";
import { loadConfig } from "../config.js";
import { logger } from "../logger.js";

let _git: SimpleGit | null = null;

export function getGit(): SimpleGit {
  if (_git) return _git;
  const config = loadConfig();
  _git = simpleGit(config.rootDir);
  return _git;
}

// ─── Status ───────────────────────────────────────────────────────────────────

export async function getGitStatus(): Promise<{
  branch: string;
  isClean: boolean;
  staged: string[];
  modified: string[];
  untracked: string[];
  ahead: number;
  behind: number;
}> {
  const git = getGit();
  const status: StatusResult = await git.status();

  return {
    branch: status.current ?? "unknown",
    isClean: status.isClean(),
    staged: status.staged,
    modified: status.modified,
    untracked: status.not_added,
    ahead: status.ahead,
    behind: status.behind,
  };
}

// ─── Diff ─────────────────────────────────────────────────────────────────────

export async function getGitDiff(options: { staged?: boolean; file?: string } = {}): Promise<string> {
  const git = getGit();
  try {
    if (options.staged) {
      return await git.diff(["--staged"]);
    }
    if (options.file) {
      return await git.diff([options.file]);
    }
    return await git.diff();
  } catch (e) {
    return `Error getting diff: ${(e as Error).message}`;
  }
}

// ─── Commit ───────────────────────────────────────────────────────────────────

export async function gitCommit(message: string, stageAll = false): Promise<{ hash: string; message: string }> {
  const git = getGit();

  if (stageAll) {
    await git.add(".");
    logger.info("Staged all changes");
  }

  const result = await git.commit(message);
  logger.info({ hash: result.commit, message }, "Committed");

  return { hash: result.commit, message };
}

// ─── Log ──────────────────────────────────────────────────────────────────────

export async function getGitLog(limit = 10): Promise<Array<{
  hash: string;
  message: string;
  author: string;
  date: string;
}>> {
  const git = getGit();
  const log = await git.log({ maxCount: limit });

  return log.all.map((entry) => ({
    hash: entry.hash.slice(0, 8),
    message: entry.message,
    author: entry.author_name,
    date: entry.date,
  }));
}

// ─── Branch ───────────────────────────────────────────────────────────────────

export async function createBranch(name: string, checkout = true): Promise<void> {
  const git = getGit();
  if (checkout) {
    await git.checkoutLocalBranch(name);
  } else {
    await git.branch([name]);
  }
  logger.info({ branch: name, checkout }, "Branch created");
}

// ─── Check if Repo ────────────────────────────────────────────────────────────

export async function isGitRepo(): Promise<boolean> {
  try {
    const git = getGit();
    await git.status();
    return true;
  } catch {
    return false;
  }
}

// ─── Generate AI Commit Message (heuristic) ───────────────────────────────────

export async function generateCommitMessage(): Promise<string> {
  const diff = await getGitDiff({ staged: true });
  if (!diff) return "chore: update files";

  const lines = diff.split("\n");
  const addedFiles = lines.filter(l => l.startsWith("+++ b/")).map(l => l.replace("+++ b/", ""));
  const removedFiles = lines.filter(l => l.startsWith("--- a/")).map(l => l.replace("--- a/", ""));

  const addedCount = lines.filter(l => l.startsWith("+") && !l.startsWith("+++")).length;
  const removedCount = lines.filter(l => l.startsWith("-") && !l.startsWith("---")).length;

  // Heuristic classification
  if (addedFiles.some(f => f.includes("test") || f.includes("spec"))) {
    return `test: add tests for ${addedFiles[0] ?? "components"}`;
  }
  if (addedFiles.some(f => f.includes("README") || f.includes(".md"))) {
    return `docs: update documentation`;
  }
  if (removedCount > addedCount * 2) {
    return `refactor: simplify and remove dead code (${removedCount} lines removed)`;
  }
  if (addedFiles.length > 0) {
    const file = addedFiles[0]?.split("/").pop()?.replace(/\.[^.]+$/, "") ?? "feature";
    return `feat: implement ${file}`;
  }

  return `chore: update ${addedCount + removedCount} lines across ${addedFiles.length} files`;
}
