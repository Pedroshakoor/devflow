#!/usr/bin/env node
/**
 * DevFlow MCP — AI-powered senior dev teammate
 * https://github.com/devflow-mcp/devflow-mcp
 */

import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { logger } from "./logger.js";
import { getDb } from "./db.js";
import { loadConfig } from "./config.js";

// ─── Tool Registries ──────────────────────────────────────────────────────────

import { registerProjectTools } from "./tools/project.js";
import { registerMemoryTools } from "./tools/memory.js";
import { registerWorkflowTools } from "./tools/workflows.js";
import { registerGitTools, registerCommandTools } from "./tools/git.js";
import { registerSafetyTools } from "./tools/safety.js";
import { registerTemplateTools } from "./tools/templates.js";

// ─── Server Bootstrap ─────────────────────────────────────────────────────────

async function main() {
  const config = loadConfig();

  logger.info({
    projectName: config.projectName,
    stack: config.stack,
    rootDir: config.rootDir,
  }, "🚀 DevFlow MCP starting");

  // Warm up DB
  getDb();

  // Create MCP server
  const server = new McpServer({
    name: "devflow-mcp",
    version: "0.1.0",
  });

  // Register all tools
  registerProjectTools(server);
  registerMemoryTools(server);
  registerWorkflowTools(server);
  registerGitTools(server);
  registerCommandTools(server);
  registerSafetyTools(server);
  registerTemplateTools(server);

  logger.info("✅ All tools registered");

  // Transport
  const transport = new StdioServerTransport();

  await server.connect(transport);

  logger.info("🔌 DevFlow MCP connected via stdio — ready to ship!");

  // Graceful shutdown
  process.on("SIGINT", async () => {
    logger.info("Shutting down gracefully...");
    await server.close();
    process.exit(0);
  });

  process.on("SIGTERM", async () => {
    await server.close();
    process.exit(0);
  });
}

main().catch((err) => {
  logger.error({ err }, "Fatal error starting DevFlow MCP");
  process.exit(1);
});
