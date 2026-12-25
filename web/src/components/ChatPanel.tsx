import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  CloudRain,
  History,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { streamChat } from '../lib/api';
import type { CartSummary, ChatMessage, SuggestionsData, ToolCallTrace, UserProfile } from '../types';
import { ToolTrace } from './ToolTrace';

interface ChatPanelProps {
  user: UserProfile;
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  conversationId: string | undefined;
  setConversationId: (id: string) => void;
  suggestions: SuggestionsData | null;
  providerInfo: { provider: string; model: string } | null;
  onCartUpdate: (cart: CartSummary) => void;
  onOrderPlaced: (orderId: string) => void;
}

function renderFormattedText(text: string) {
  return text.split('\n').map((line, i) => {
    if (!line.trim()) return <div key={i} className="h-1.5" />;
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
    return (
      <p key={i} className="leading-relaxed">
        {parts.map((part, j) => {
          if (part.startsWith('**') && part.endsWith('**')) {
            return <strong key={j}>{part.slice(2, -2)}</strong>;
          }
          if (part.startsWith('`') && part.endsWith('`')) {
            return <code key={j}>{part.slice(1, -1)}</code>;
          }
          if (part.startsWith('*') && part.endsWith('*')) {
            return <em key={j}>{part.slice(1, -1)}</em>;
          }
          return <span key={j}>{part}</span>;
        })}
      </p>
    );
  });
}

export function ChatPanel({
  user,
  messages,
  setMessages,
  conversationId,
  setConversationId,
  suggestions,
  providerInfo,
  onCartUpdate,
  onOrderPlaced,
}: ChatPanelProps) {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceOut, setVoiceOut] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const speak = (text: string) => {
    if (!voiceOut || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const cleaned = text.replace(/[*`#🛡️🎉⚠️]/g, '').slice(0, 350);
    const utt = new SpeechSynthesisUtterance(cleaned);
    utt.lang = 'en-IN';
    window.speechSynthesis.speak(utt);
  };

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || sending) return;
    setInput('');
    setSending(true);

    const userMsgId = `u_${Date.now()}`;
    const assistantMsgId = `a_${Date.now() + 1}`;
    const liveTraces: ToolCallTrace[] = [];

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: 'user', content: text },
      { id: assistantMsgId, role: 'assistant', content: '', tool_calls: [], streaming: true },
    ]);

    let fullReply = '';

    await streamChat(text, conversationId, {
      onToolEnd: (trace) => {
        liveTraces.push(trace);
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsgId ? { ...m, tool_calls: [...liveTraces] } : m)),
        );
      },
      onToken: (chunk) => {
        fullReply += chunk;
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsgId ? { ...m, content: fullReply } : m)),
        );
      },
      onCart: (cart) => {
        onCartUpdate(cart);
      },
      onDone: (meta) => {
        setConversationId(meta.conversation_id);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content: fullReply,
                  tool_calls: meta.tool_calls,
                  pending_confirmation_id: meta.pending_confirmation_id,
                  pending_high_value: meta.pending_high_value,
                  order_placed_id: meta.order_placed_id,
                  provider: meta.provider,
                  latency_ms: meta.latency_ms,
                  cost_usd: meta.cost_usd,
                  streaming: false,
                }
              : m,
          ),
        );
        speak(fullReply);
        if (meta.order_placed_id) {
          onOrderPlaced(meta.order_placed_id);
        }
      },
      onError: (errMsg) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId ? { ...m, content: `Error: ${errMsg}`, streaming: false } : m,
          ),
        );
      },
    });

    setSending(false);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleVoiceInput = () => {
    const SpeechRec = (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    if (!SpeechRec) {
      setInput('order something spicy under 300 in 30 min');
      return;
    }
    const recognition = new (SpeechRec as new () => {
      lang: string;
      interimResults: boolean;
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onend: () => void;
      onerror: () => void;
      start: () => void;
    })();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    setListening(true);
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript ?? '';
      if (transcript) setInput(transcript);
    };
    recognition.onend = () => setListening(false);
    recognition.onerror = () => setListening(false);
    recognition.start();
  };

  const starterPrompts = [
    'Order something spicy under ₹300 in 30 minutes',
    'Mujhe kuch light aur mild veg chahiye under 250',
    'Order from R007, whatever they recommend',
    'Order 10 paneer biryanis for the office',
  ];

  return (
    <div className="flex h-full flex-col rounded-2xl border border-[#E8E0D4] bg-white shadow-sm overflow-hidden">
      {/* Sub-header */}
      <div className="flex items-center justify-between border-b border-[#E8E0D4] bg-[#FCFBF8] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#E85A1B] text-white">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-bold leading-none">Genie AI Ordering Agent</div>
            <div className="mt-0.5 text-[10.5px] text-[#6B5E51]">
              Connected via real MCP Client · {providerInfo ? `${providerInfo.provider} (${providerInfo.model})` : 'ready'}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setVoiceOut((v) => !v)}
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
            voiceOut ? 'border-[#E85A1B] bg-[#FFF1E9] text-[#E85A1B]' : 'border-[#E8E0D4] text-[#6B5E51] hover:bg-[#F4EEE5]'
          }`}
          title="Toggle spoken Genie replies"
        >
          {voiceOut ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          {voiceOut ? 'Voice On' : 'Voice Off'}
        </button>
      </div>

      {/* Messages area */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4" role="log" aria-live="polite">
        {messages.length === 0 && (
          <div className="mx-auto max-w-xl py-4 space-y-5">
            <div className="text-center">
              <h2 className="font-display text-2xl font-extrabold tracking-tight text-[#1E1915]">
                Hi {user.name.split(' ')[0]}, kya khaoge aaj?
              </h2>
              <p className="mt-1.5 text-sm text-[#6B5E51]">
                Every request passes through your <strong>{user.diet}</strong> profile
                {user.allergens.length ? ` and blocks ${user.allergens.join(', ')}` : ''} inside the MCP server.
              </p>
            </div>

            {/* G2: Preference memory ("Your usual") */}
            {suggestions && suggestions.usuals.length > 0 && (
              <div className="rounded-2xl border border-[#E8E0D4] bg-[#FAF7F2] p-3.5">
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#6B5E51]">
                  <History className="h-3.5 w-3.5 text-[#E85A1B]" />
                  Your Usual (Preference Memory)
                </div>
                <div className="flex flex-wrap gap-2">
                  {suggestions.usuals.map((u) => (
                    <button
                      key={u.dish_id}
                      type="button"
                      onClick={() => void sendMessage(`Order my usual ${u.name} from ${u.restaurant_id}`)}
                      className="rounded-xl border border-[#E8E0D4] bg-white px-3 py-2 text-left text-xs transition hover:border-[#E85A1B] hover:shadow-xs"
                    >
                      <span className="font-semibold text-[#1E1915]">{u.name}</span>
                      <span className="ml-1.5 text-[#6B5E51]">₹{u.price} · {u.restaurant_name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Bonus: Time & Weather contextual picks */}
            {suggestions && suggestions.contextual_picks.length > 0 && (
              <div className="rounded-2xl border border-teal-200 bg-[#F0FDFA] p-3.5">
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0F766E]">
                  <CloudRain className="h-3.5 w-3.5" />
                  {suggestions.context.label} · {suggestions.context.temp_c}°C in {suggestions.context.city}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {suggestions.contextual_picks.slice(0, 2).map((p) => (
                    <button
                      key={p.dish_id}
                      type="button"
                      onClick={() => void sendMessage(`Order ${p.name} from ${p.restaurant_id}`)}
                      className="rounded-xl border border-teal-200 bg-white px-3 py-2 text-left text-xs transition hover:border-[#0F766E]"
                    >
                      <div className="font-semibold text-[#1E1915]">{p.name}</div>
                      <div className="text-[11px] text-[#6B5E51]">{p.restaurant_name} · ₹{p.price} · ~{p.eta_minutes}m</div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Quick prompts (including Hinglish + injection test + >2000 test) */}
            <div className="grid gap-2 sm:grid-cols-2">
              {starterPrompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => void sendMessage(p)}
                  className="rounded-xl border border-[#E8E0D4] bg-white px-3.5 py-2.5 text-left text-xs font-medium text-[#1E1915] transition hover:border-[#E85A1B] hover:bg-[#FFF8F4]"
                >
                  “{p}”
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm ${
                m.role === 'user'
                  ? 'bg-[#1E1915] text-white'
                  : 'border border-[#E8E0D4] bg-[#FCFBF8] text-[#1E1915] w-full sm:w-auto sm:min-w-[300px]'
              }`}
            >
              {m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0 && (
                <ToolTrace traces={m.tool_calls} />
              )}
              <div className="genie-prose text-[13.5px]">
                {m.content ? renderFormattedText(m.content) : m.streaming ? (
                  <span className="inline-flex items-center gap-1.5 text-xs text-[#6B5E51]">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#E85A1B]" />
                    Calling Twiggy MCP tools...
                  </span>
                ) : null}
              </div>

              {/* Inline quick confirm buttons when Genie previewed an order */}
              {m.role === 'assistant' && m.pending_confirmation_id && !m.streaming && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() =>
                      void sendMessage(
                        m.pending_high_value ? 'yes, confirm high-value order' : 'yes, place the order',
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#E85A1B] px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#CF4B12] disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {m.pending_high_value ? 'Confirm High-Value Order (>₹2,000)' : 'Yes, Place Order'}
                  </button>
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => void sendMessage('make it two')}
                    className="rounded-xl border border-[#E8E0D4] bg-white px-3 py-2 text-xs font-semibold text-[#1E1915] hover:bg-[#F4EEE5]"
                  >
                    Make it two
                  </button>
                </div>
              )}

              {m.role === 'assistant' && !m.streaming && m.latency_ms !== undefined && (
                <div className="mt-2 flex items-center gap-2 text-[10px] text-[#9A8C7D] tabular-nums">
                  <span>{m.provider}</span>
                  <span>· {m.latency_ms} ms</span>
                  {typeof m.cost_usd === 'number' && m.cost_usd > 0 && <span>· ${m.cost_usd.toFixed(5)}</span>}
                </div>
              )}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <form onSubmit={handleSubmit} className="border-t border-[#E8E0D4] bg-[#FCFBF8] p-3">
        <div className="flex items-center gap-2 rounded-2xl border border-[#E8E0D4] bg-white px-2.5 py-1.5 shadow-xs focus-within:border-[#E85A1B]">
          <button
            type="button"
            onClick={handleVoiceInput}
            className={`rounded-xl p-2 transition ${listening ? 'bg-red-100 text-red-600 animate-pulse' : 'text-[#6B5E51] hover:bg-[#F4EEE5]'}`}
            title="Voice order (Speech-to-Text)"
            aria-label="Start voice input"
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask in English or Hinglish… e.g. spicy veg under ₹300 in 30 min"
            className="flex-1 bg-transparent py-1.5 text-sm placeholder:text-[#9A8C7D] focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E85A1B] text-white transition hover:bg-[#CF4B12] disabled:opacity-40"
            aria-label="Send message"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
