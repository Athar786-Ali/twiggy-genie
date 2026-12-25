import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { ToolCallTrace, UserProfile } from '../types.js';
import { createTwiggyMcpServer } from '../mcp/server.js';
import { callLlmWithTools, resolveActiveLlmProvider, type LlmMessage, type LlmToolDefinition } from './llm.js';
import { buildGenieSystemPrompt } from './prompts.js';
import { runLocalGenieAgent } from './localAgent.js';

export interface GenieTurnInput {
  db: DatabaseSync;
  user: UserProfile;
  message: string;
  conversationId?: string;
  forceLocal?: boolean;
  onEvent?: (event: { type: string; data: unknown }) => void;
}

export interface GenieTurnOutput {
  conversation_id: string;
  reply: string;
  tool_calls: ToolCallTrace[];
  pending_confirmation_id: string | null;
  pending_high_value: boolean;
  order_placed_id?: string;
  provider: string;
  model: string;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  asked_clarifying_question: boolean;
}

function ensureConversation(db: DatabaseSync, user: UserProfile, conversationId?: string, firstMessage?: string) {
  if (conversationId) {
    const existing = db
      .prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?')
      .get(conversationId, user.id) as Record<string, unknown> | undefined;
    if (existing) return existing;
  }
  const id = `CONV_${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const title = (firstMessage ?? 'New order').slice(0, 48);
  db.prepare(`
    INSERT INTO conversations (id, user_id, title, pending_confirmation_id, pending_high_value, created_at, updated_at)
    VALUES (?, ?, ?, NULL, 0, ?, ?)
  `).run(id, user.id, title, now, now);
  return db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as Record<string, unknown>;
}

/**
 * Runs one conversational turn of Genie by connecting a real MCP Client
 * to our per-user scoped Twiggy MCP Server via InMemoryTransport.
 * Thus Genie uses the EXACT same tool schemas, Zod validation, and code guardrails
 * as Claude Desktop, Cursor, or any external MCP client.
 */
export async function runGenieTurn(input: GenieTurnInput): Promise<GenieTurnOutput> {
  const startMs = Date.now();
  const { db, user, message, onEvent } = input;

  const conv = ensureConversation(db, user, input.conversationId, message);
  const convId = String(conv.id);
  let pendingConfId = conv.pending_confirmation_id ? String(conv.pending_confirmation_id) : null;
  let pendingHigh = Boolean(conv.pending_high_value);

  // Persist user message
  db.prepare(`
    INSERT INTO messages (conversation_id, role, content, tool_calls_json, metadata_json, created_at)
    VALUES (?, 'user', ?, '[]', '{}', ?)
  `).run(convId, message, new Date().toISOString());

  // Load recent conversation history for multi-turn context
  const historyRows = db
    .prepare(`SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 12`)
    .all(convId) as Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  historyRows.reverse();

  // Connect real MCP Client <-> Twiggy MCP Server
  const mcpServer = createTwiggyMcpServer(db, user);
  const mcpClient = new Client({ name: 'twiggy-genie-web-agent', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await mcpServer.connect(serverTransport);
  await mcpClient.connect(clientTransport);

  const traces: ToolCallTrace[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let costUsd = 0;
  let orderPlacedId: string | undefined;
  let askedClarifying = false;

  const listed = await mcpClient.listTools();
  const llmTools: LlmToolDefinition[] = listed.tools.map((t) => ({
    name: t.name,
    description: t.description ?? '',
    parameters: (t.inputSchema as Record<string, unknown>) ?? { type: 'object', properties: {} },
  }));

  const callTool = async (name: string, args: Record<string, unknown>) => {
    const t0 = Date.now();
    const callId = `tc_${crypto.randomBytes(4).toString('hex')}`;
    onEvent?.({ type: 'tool_start', data: { id: callId, tool: name, args } });

    const result = await mcpClient.callTool({ name, arguments: args });
    const latency_ms = Date.now() - t0;
    const rawText = (result.content as Array<{ type: string; text?: string }> | undefined)?.[0]?.text ?? '{}';
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = { text: rawText };
    }

    const isError = Boolean(result.isError);
    const injectionDetected = detectInjectionFlag(parsed);
    const guardrailBlocked = Boolean(parsed.guardrail_blocked);

    const trace: ToolCallTrace = {
      id: callId,
      tool: name,
      args,
      result: parsed,
      is_error: isError,
      latency_ms,
      guardrail_blocked: guardrailBlocked,
      injection_detected: injectionDetected,
    };
    traces.push(trace);
    onEvent?.({ type: 'tool_end', data: trace });

    if (!isError && name === 'preview_order' && parsed.confirmation_id) {
      pendingConfId = String(parsed.confirmation_id);
      pendingHigh = Boolean(parsed.requires_high_value_confirm);
    }
    if (!isError && name === 'place_order' && parsed.order) {
      const ord = parsed.order as Record<string, unknown>;
      orderPlacedId = String(ord.id);
      pendingConfId = null;
      pendingHigh = false;
    }

    return { isError, data: parsed };
  };

  let reply = '';
  const providerInfo = input.forceLocal
    ? { provider: 'local' as const, model: 'twiggy-local-planner-v1' }
    : resolveActiveLlmProvider();

  try {
    if (providerInfo.provider !== 'local') {
      const llmMessages: LlmMessage[] = [
        { role: 'system', content: buildGenieSystemPrompt(user, pendingConfId, pendingHigh) },
        ...historyRows.map((h) => ({ role: h.role, content: h.content })),
      ];

      for (let step = 0; step < 6; step++) {
        const resp = await callLlmWithTools(providerInfo, llmMessages, llmTools);
        inputTokens += resp.input_tokens;
        outputTokens += resp.output_tokens;
        costUsd += resp.cost_usd;

        if (!resp.tool_calls.length) {
          reply = resp.text || 'How else can I help with your order?';
          askedClarifying = reply.includes('?');
          break;
        }

        llmMessages.push({
          role: 'assistant',
          content: resp.text,
          tool_calls: resp.tool_calls,
        });

        for (const tc of resp.tool_calls) {
          const toolRes = await callTool(tc.name, tc.arguments);
          llmMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify(toolRes.data),
          });
        }
      }

      if (!reply) {
        reply = 'I checked the menu for you — let me know how you would like to proceed.';
      }
      // Stream reply chunks smoothly to UI
      streamWords(reply, onEvent);
    } else {
      const localResult = await runLocalGenieAgent({
        message,
        user,
        mcp: { callTool },
        pendingConfirmationId: pendingConfId,
        pendingHighValue: pendingHigh,
        onText: (full) => streamWords(full, onEvent),
      });
      reply = localResult.reply;
      askedClarifying = localResult.asked_clarifying_question;
      pendingConfId = localResult.pending_confirmation_id;
      pendingHigh = localResult.pending_high_value;
      if (localResult.order_placed_id) orderPlacedId = localResult.order_placed_id;
    }
  } finally {
    await mcpClient.close();
    await mcpServer.close();
  }

  const latencyMs = Date.now() - startMs;
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE conversations
    SET pending_confirmation_id = ?, pending_high_value = ?, updated_at = ?
    WHERE id = ?
  `).run(pendingConfId, pendingHigh ? 1 : 0, now, convId);

  db.prepare(`
    INSERT INTO messages (conversation_id, role, content, tool_calls_json, metadata_json, created_at)
    VALUES (?, 'assistant', ?, ?, ?, ?)
  `).run(
    convId,
    reply,
    JSON.stringify(traces),
    JSON.stringify({
      provider: providerInfo.provider,
      model: providerInfo.model,
      latency_ms: latencyMs,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cost_usd: costUsd,
      pending_confirmation_id: pendingConfId,
      pending_high_value: pendingHigh,
      order_placed_id: orderPlacedId,
    }),
    now,
  );

  return {
    conversation_id: convId,
    reply,
    tool_calls: traces,
    pending_confirmation_id: pendingConfId,
    pending_high_value: pendingHigh,
    order_placed_id: orderPlacedId,
    provider: providerInfo.provider,
    model: providerInfo.model,
    latency_ms: latencyMs,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cost_usd: Number(costUsd.toFixed(6)),
    asked_clarifying_question: askedClarifying,
  };
}

function detectInjectionFlag(payload: Record<string, unknown>): boolean {
  if (payload.injection_detected === true) return true;
  if (payload.restaurant && typeof payload.restaurant === 'object') {
    if ((payload.restaurant as Record<string, unknown>).injection_detected === true) return true;
  }
  if (Array.isArray(payload.restaurants)) {
    return payload.restaurants.some(
      (r) => typeof r === 'object' && r !== null && (r as Record<string, unknown>).injection_detected === true,
    );
  }
  return false;
}

function streamWords(text: string, onEvent?: (event: { type: string; data: unknown }) => void) {
  if (!onEvent) return;
  const chunks = text.match(/(\S+\s*|\n+)/g) ?? [text];
  for (const chunk of chunks) {
    onEvent({ type: 'token', data: { text: chunk } });
  }
}
