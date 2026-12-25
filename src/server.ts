import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { closeDb, getDb } from './db/database.js';
import { seedDatabase } from './db/seed.js';
import { createAuthRouter } from './routes/auth.js';
import { createCommerceRouter } from './routes/commerce.js';
import { createChatRouter } from './routes/chat.js';
import { createGroupRouter } from './routes/group.js';
import { createSuggestionsRouter } from './routes/suggestions.js';
import { createMcpHttpHandler } from './mcp/server.js';
import { startOrderSimulator, stopOrderSimulator } from './services/commerce.js';
import { resolveActiveLlmProvider } from './agent/llm.js';

export function createApp(options?: { dbPath?: string; startSimulator?: boolean }) {
  const db = getDb(options?.dbPath);
  const seeded = seedDatabase(db);

  if (options?.startSimulator !== false) {
    startOrderSimulator(db);
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
      exposedHeaders: ['mcp-session-id'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  // Health & discovery endpoint
  app.get('/health', (_req, res) => {
    const restCount = (db.prepare('SELECT COUNT(*) AS c FROM restaurants').get() as { c: number }).c;
    const dishCount = (db.prepare('SELECT COUNT(*) AS c FROM dishes').get() as { c: number }).c;
    const activeLlm = resolveActiveLlmProvider();
    res.json({
      status: 'ok',
      service: 'twiggy-genie',
      restaurants: restCount,
      dishes: dishCount,
      mcp_endpoint: '/mcp',
      eval_token_endpoint: '/api/eval/token',
      llm_provider: activeLlm.provider,
      llm_model: activeLlm.model,
      seeded_this_boot: seeded,
    });
  });

  // Remote Streamable HTTP MCP Server (per-user Bearer token auth)
  app.all('/mcp', createMcpHttpHandler(db));

  // REST + SSE APIs (public group-link routes mounted before protected commerce/chat routers)
  app.use('/api', createAuthRouter(db));
  app.use('/api', createGroupRouter(db));
  app.use('/api', createSuggestionsRouter(db));
  app.use('/api', createCommerceRouter(db));
  app.use('/api', createChatRouter(db));

  // Serve built React SPA if present
  const webDistDir = path.join(config.rootDir, 'dist', 'web');
  if (fs.existsSync(webDistDir)) {
    app.use(express.static(webDistDir));
    app.get(/^(?!\/api\/|\/mcp|\/health).*/, (_req, res) => {
      res.sendFile(path.join(webDistDir, 'index.html'));
    });
  }

  // Fallback JSON 404 for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  return { app, db };
}

const isVercel = Boolean(process.env.VERCEL);
const isMain = !isVercel && process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain) {
  const { app } = createApp();
  const server = app.listen(config.port, () => {
    const activeLlm = resolveActiveLlmProvider();
    console.log(`🍽️  Twiggy Genie server running at http://localhost:${config.port}`);
    console.log(`🔌 MCP Streamable HTTP endpoint: http://localhost:${config.port}/mcp`);
    console.log(`🔑 Eval token endpoint:          http://localhost:${config.port}/api/eval/token`);
    console.log(`🤖 Active agent provider:        ${activeLlm.provider} (${activeLlm.model})`);
  });

  const shutdown = () => {
    stopOrderSimulator();
    server.close(() => {
      closeDb();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
