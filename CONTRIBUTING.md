# Contributing to DevFlow MCP

Thanks for wanting to contribute! DevFlow is MIT-licensed and community-driven.

## Quick Start

```bash
git clone https://github.com/your-org/devflow-mcp
cd devflow-mcp
npm install
npm run dev       # watch mode with tsx
npm run build     # compile TypeScript
npm run typecheck # type-check without emitting
```

## Project Structure

```
src/
├── index.ts          # MCP server entry + tool registration
├── config.ts         # Config loading & validation
├── db.ts             # SQLite + schema migrations
├── logger.ts         # Pino structured logging
├── audit.ts          # Audit trail
├── cli/index.ts      # CLI entry point (npx devflow-mcp)
├── memory/           # FTS5-powered RAG memory
├── workflows/        # Multi-step workflow engine
├── templates/        # Stack-specific step templates
├── git/              # Git integration via simple-git
├── safety/           # Command allowlist + path validation
└── tools/            # MCP tool registrations
```

## Adding a New Stack Template

1. Open `src/templates/index.ts`
2. Add a new `StackTemplate` object following the existing pattern
3. Register it in the `TEMPLATES` map at the bottom of the file
4. Add the new stack ID to the `StackSchema` enum in `src/config.ts`

## Adding a New Tool

1. Create or find the right file in `src/tools/`
2. Add your tool using `server.tool(name, description, schema, handler)`
3. Register the tool function in `src/index.ts`

## Submitting a PR

1. Fork the repo
2. Create a feature branch: `git checkout -b feat/my-feature`
3. Make your changes
4. Run checks: `npm run typecheck && npm run lint`
5. Submit a PR with a clear description of what it does and why

## Reporting Bugs

Open a GitHub issue with:
- Your OS and Node version
- Steps to reproduce
- Expected vs actual behavior
