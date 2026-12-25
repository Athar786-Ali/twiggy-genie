import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../security/auth.js';
import { runGenieTurn } from '../agent/genie.js';
import { resolveActiveLlmProvider } from '../agent/llm.js';
import { viewCart } from '../services/commerce.js';

const chatSchema = z.object({
  message: z.string().min(1).max(1000),
  conversation_id: z.string().optional(),
});

export function createChatRouter(db: DatabaseSync): Router {
  const router = Router();
  const auth = requireAuth(db);

  router.use(auth);

  router.get('/agent/info', (_req, res) => {
    const active = resolveActiveLlmProvider();
    res.json({ provider: active.provider, model: active.model });
  });

  router.get('/conversations', (req: AuthenticatedRequest, res) => {
    const rows = db
      .prepare('SELECT id, title, pending_confirmation_id, pending_high_value, updated_at FROM conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 20')
      .all(req.user!.id);
    res.json({ conversations: rows });
  });

  router.get('/conversations/:id', (req: AuthenticatedRequest, res) => {
    const conv = db
      .prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?')
      .get(String(req.params.id), req.user!.id) as Record<string, unknown> | undefined;
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const messages = db
      .prepare('SELECT id, role, content, tool_calls_json, metadata_json, created_at FROM messages WHERE conversation_id = ? ORDER BY id ASC')
      .all(String(conv.id)) as Array<Record<string, unknown>>;

    res.json({
      conversation: conv,
      messages: messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        tool_calls: JSON.parse(String(m.tool_calls_json ?? '[]')),
        metadata: JSON.parse(String(m.metadata_json ?? '{}')),
        created_at: m.created_at,
      })),
    });
  });

  /**
   * G1: Streaming SSE endpoint for Genie chat with live visible MCP tool calls
   * and immediate cart state delta.
   */
  router.post('/chat', async (req: AuthenticatedRequest, res) => {
    const parsed = chatSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Message is required', issues: parsed.error.issues });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      const result = await runGenieTurn({
        db,
        user: req.user!,
        message: parsed.data.message,
        conversationId: parsed.data.conversation_id,
        onEvent: (ev) => writeEvent(ev.type, ev.data),
      });

      const cart = viewCart(db, req.user!);
      writeEvent('cart', cart);
      writeEvent('done', {
        conversation_id: result.conversation_id,
        pending_confirmation_id: result.pending_confirmation_id,
        pending_high_value: result.pending_high_value,
        order_placed_id: result.order_placed_id,
        provider: result.provider,
        model: result.model,
        latency_ms: result.latency_ms,
        cost_usd: result.cost_usd,
        tool_calls: result.tool_calls,
      });
    } catch (err) {
      writeEvent('error', { message: err instanceof Error ? err.message : 'Agent error' });
    } finally {
      res.end();
    }
  });

  return router;
}
