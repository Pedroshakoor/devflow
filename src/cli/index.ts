#!/usr/bin/env node
/**
 * DevFlow MCP CLI entry point
 * Delegates to the MCP server — this file exists so `npx devflow-mcp` works.
 */

import { resolve } from "path";
import { fileURLToPath } from "url";

// Re-export from main server entry
const serverPath = resolve(fileURLToPath(import.meta.url), "../../index.js");

// Dynamic import to run the server
import(serverPath).catch((err) => {
  console.error("❌ Failed to start DevFlow MCP server:", err.message);
  process.exit(1);
});
