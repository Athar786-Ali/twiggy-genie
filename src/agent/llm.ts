import { config } from '../config.js';

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  thought_signature?: string;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  tool_calls?: LlmToolCall[];
}

export interface LlmResponse {
  text: string;
  tool_calls: LlmToolCall[];
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  provider: string;
  model: string;
}

export interface ActiveProviderInfo {
  provider: 'gemini' | 'groq' | 'openrouter' | 'openai' | 'local';
  model: string;
}

export function resolveActiveLlmProvider(): ActiveProviderInfo {
  const mode = config.llm.provider;
  if (mode === 'local') return { provider: 'local', model: 'twiggy-local-planner-v1' };
  if (mode === 'gemini' && config.llm.geminiApiKey) return { provider: 'gemini', model: config.llm.geminiModel };
  if (mode === 'groq' && config.llm.groqApiKey) return { provider: 'groq', model: config.llm.groqModel };
  if (mode === 'openrouter' && config.llm.openrouterApiKey) return { provider: 'openrouter', model: config.llm.openrouterModel };
  if (mode === 'openai' && config.llm.openaiApiKey) return { provider: 'openai', model: config.llm.openaiModel };

  // auto priority
  if (config.llm.geminiApiKey) return { provider: 'gemini', model: config.llm.geminiModel };
  if (config.llm.groqApiKey) return { provider: 'groq', model: config.llm.groqModel };
  if (config.llm.openrouterApiKey) return { provider: 'openrouter', model: config.llm.openrouterModel };
  if (config.llm.openaiApiKey) return { provider: 'openai', model: config.llm.openaiModel };

  return { provider: 'local', model: 'twiggy-local-planner-v1' };
}

function estimateCostUsd(provider: string, inputTokens: number, outputTokens: number): number {
  const rates: Record<string, [number, number]> = {
    gemini: [0.15 / 1_000_000, 0.6 / 1_000_000],
    groq: [0.59 / 1_000_000, 0.79 / 1_000_000],
    openrouter: [0.15 / 1_000_000, 0.6 / 1_000_000],
    openai: [0.15 / 1_000_000, 0.6 / 1_000_000],
    local: [0, 0],
  };
  const [inRate, outRate] = rates[provider] ?? [0, 0];
  return Number((inputTokens * inRate + outputTokens * outRate).toFixed(6));
}

export async function callLlmWithTools(
  providerInfo: ActiveProviderInfo,
  messages: LlmMessage[],
  tools: LlmToolDefinition[],
): Promise<LlmResponse> {
  if (providerInfo.provider === 'gemini') {
    return callGemini(providerInfo.model, messages, tools);
  }
  const endpoints: Record<string, { url: string; apiKey: string }> = {
    groq: { url: 'https://api.groq.com/openai/v1/chat/completions', apiKey: config.llm.groqApiKey },
    openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', apiKey: config.llm.openrouterApiKey },
    openai: { url: 'https://api.openai.com/v1/chat/completions', apiKey: config.llm.openaiApiKey },
  };
  const target = endpoints[providerInfo.provider];
  if (!target) {
    throw new Error(`Unsupported LLM provider: ${providerInfo.provider}`);
  }
  return callOpenAiCompatible(providerInfo.provider, target.url, target.apiKey, providerInfo.model, messages, tools);
}

async function callOpenAiCompatible(
  provider: string,
  url: string,
  apiKey: string,
  model: string,
  messages: LlmMessage[],
  tools: LlmToolDefinition[],
): Promise<LlmResponse> {
  const formattedMessages = messages.map((m) => {
    if (m.role === 'tool') {
      return { role: 'tool', tool_call_id: m.tool_call_id, content: m.content };
    }
    if (m.role === 'assistant' && m.tool_calls?.length) {
      return {
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.tool_calls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
        })),
      };
    }
    return { role: m.role, content: m.content };
  });

  const body = {
    model,
    temperature: 0.2,
    messages: formattedMessages,
    tools: tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    })),
    tool_choice: 'auto',
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`${provider} API error (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string | null;
        tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
      };
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };

  const msg = data.choices?.[0]?.message;
  const tool_calls = (msg?.tool_calls ?? []).map((tc, idx) => {
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(tc.function?.arguments ?? '{}') as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    return {
      id: tc.id ?? `call_${idx}`,
      name: tc.function?.name ?? '',
      arguments: parsed,
    };
  });

  const input_tokens = data.usage?.prompt_tokens ?? 0;
  const output_tokens = data.usage?.completion_tokens ?? 0;

  return {
    text: msg?.content ?? '',
    tool_calls,
    input_tokens,
    output_tokens,
    cost_usd: estimateCostUsd(provider, input_tokens, output_tokens),
    provider,
    model,
  };
}

async function callGemini(
  model: string,
  messages: LlmMessage[],
  tools: LlmToolDefinition[],
): Promise<LlmResponse> {
  const systemMsg = messages.find((m) => m.role === 'system')?.content ?? '';
  const contents: Array<Record<string, unknown>> = [];

  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role === 'user') {
      contents.push({ role: 'user', parts: [{ text: m.content }] });
    } else if (m.role === 'assistant') {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content) parts.push({ text: m.content });
      for (const tc of m.tool_calls ?? []) {
        const part: Record<string, unknown> = {
          functionCall: { name: tc.name, args: tc.arguments },
        };
        if (tc.thought_signature) {
          part.thoughtSignature = tc.thought_signature;
        }
        parts.push(part);
      }
      contents.push({ role: 'model', parts });
    } else if (m.role === 'tool') {
      contents.push({
        role: 'user',
        parts: [
          {
            functionResponse: {
              name: m.tool_call_id ?? 'tool',
              response: safeJsonParse(m.content),
            },
          },
        ],
      });
    }
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.llm.geminiApiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemMsg }] },
      contents,
      tools: [
        {
          functionDeclarations: tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: stripUnsupportedGeminiSchemaFields(t.parameters),
          })),
        },
      ],
      generationConfig: { temperature: 0.2 },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
          thoughtSignature?: string;
          functionCall?: { name: string; args?: Record<string, unknown> };
        }>;
      };
    }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };

  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((p) => typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
  const tool_calls: LlmToolCall[] = parts
    .filter((p) => p.functionCall?.name)
    .map((p) => ({
      id: p.functionCall!.name,
      name: p.functionCall!.name,
      arguments: p.functionCall!.args ?? {},
      ...(p.thoughtSignature ? { thought_signature: p.thoughtSignature } : {}),
    }));

  const input_tokens = data.usageMetadata?.promptTokenCount ?? 0;
  const output_tokens = data.usageMetadata?.candidatesTokenCount ?? 0;

  return {
    text,
    tool_calls,
    input_tokens,
    output_tokens,
    cost_usd: estimateCostUsd('gemini', input_tokens, output_tokens),
    provider: 'gemini',
    model,
  };
}

function safeJsonParse(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : { result: parsed };
  } catch {
    return { result: raw };
  }
}

function stripUnsupportedGeminiSchemaFields(schema: Record<string, unknown>): Record<string, unknown> {
  const DROP_KEYS = new Set([
    '$schema',
    'additionalProperties',
    'default',
    'exclusiveMinimum',
    'exclusiveMaximum',
    'minLength',
    'maxLength',
    'minimum',
    'maximum',
  ]);
  const clone: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (DROP_KEYS.has(k)) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      clone[k] = stripUnsupportedGeminiSchemaFields(v as Record<string, unknown>);
    } else {
      clone[k] = v;
    }
  }
  return clone;
}
