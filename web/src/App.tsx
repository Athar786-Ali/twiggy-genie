import { useEffect, useRef, useState } from 'react';
import {
  Compass,
  LogOut,
  MessageSquareText,
  Package,
  ShieldCheck,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { api, getStoredToken, setStoredToken } from './lib/api';
import type {
  CartSummary,
  ChatMessage,
  GroupOrder,
  OrderRecord,
  SuggestionsData,
  UserProfile,
} from './types';
import { AuthModal } from './components/AuthModal';
import { ChatPanel } from './components/ChatPanel';
import { CartPanel } from './components/CartPanel';
import { ExplorePanel } from './components/ExplorePanel';
import { OrdersPanel } from './components/OrdersPanel';
import { ProfileModal } from './components/ProfileModal';
import { GroupOrderModal } from './components/GroupOrderModal';

type Tab = 'chat' | 'explore' | 'orders';

function PublicGroupJoinView({ code }: { code: string }) {
  const [group, setGroup] = useState<GroupOrder | null>(null);
  const [name, setName] = useState('');
  const [dishId, setDishId] = useState('D0001');
  const [qty, setQty] = useState(1);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    api.getGroup(code).then(setGroup).catch((e) => setErr(e instanceof Error ? e.message : 'Group not found'));
  }, [code]);

  const addItem = async () => {
    if (!name.trim()) return;
    setErr('');
    try {
      const updated = await api.addGroupItem(code, { participant_name: name.trim(), dish_id: dishId.trim().toUpperCase(), quantity: qty });
      setGroup(updated);
      setMsg('Dish added to the shared group order!');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not add');
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#FAF7F2] p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#E8E0D4] bg-white p-6 shadow-lg space-y-4">
        <div className="flex items-center gap-2 text-[#E85A1B]">
          <Users className="h-5 w-5" />
          <span className="font-display text-lg font-bold">Join Group Order ({code})</span>
        </div>
        {group && (
          <>
            <p className="text-xs text-[#6B5E51]"><strong>{group.title}</strong> hosted by {group.host_name} · {group.city}</p>
            <div className="space-y-2">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className="w-full rounded-xl border border-[#E8E0D4] px-3 py-2 text-sm" />
              <div className="flex gap-2">
                <input value={dishId} onChange={(e) => setDishId(e.target.value)} placeholder="Dish ID (e.g. D0001)" className="flex-1 rounded-xl border border-[#E8E0D4] px-3 py-2 text-sm font-mono" />
                <input type="number" min={1} max={10} value={qty} onChange={(e) => setQty(Number(e.target.value))} className="w-20 rounded-xl border border-[#E8E0D4] px-3 py-2 text-sm tabular-nums" />
              </div>
              <button type="button" onClick={addItem} className="w-full rounded-xl bg-[#E85A1B] py-2.5 text-sm font-bold text-white hover:bg-[#CF4B12]">
                Add My Dish
              </button>
            </div>
            <div className="rounded-xl bg-[#FAF7F2] p-3 text-xs space-y-1">
              {group.items.map((i) => (
                <div key={i.id} className="flex justify-between">
                  <span><strong>{i.participant_name}</strong>: {i.quantity}× {i.dish_name}</span>
                  <span className="tabular-nums">₹{i.line_total}</span>
                </div>
              ))}
              {group.items.length === 0 && <span className="text-[#6B5E51]">No items yet.</span>}
            </div>
          </>
        )}
        {msg && <p className="text-xs font-medium text-emerald-700">{msg}</p>}
        {err && <p className="text-xs font-medium text-red-600">{err}</p>}
      </div>
    </div>
  );
}

export function App() {
  const groupCodeParam = new URLSearchParams(window.location.search).get('group');
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const [tab, setTab] = useState<Tab>('chat');
  const [cart, setCart] = useState<CartSummary | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [suggestions, setSuggestions] = useState<SuggestionsData | null>(null);
  const [providerInfo, setProviderInfo] = useState<{ provider: string; model: string } | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const [showGroup, setShowGroup] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'error' } | null>(null);
  const streamsRef = useRef<Map<string, EventSource>>(new Map());

  const notify = (msg: string, tone: 'ok' | 'error' = 'ok') => {
    setToast({ msg, tone });
    setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 4000);
  };

  const subscribeToOrderStream = (orderId: string) => {
    const token = getStoredToken();
    if (!token || streamsRef.current.has(orderId)) return;
    const es = new EventSource(`/api/orders/${encodeURIComponent(orderId)}/stream?token=${encodeURIComponent(token)}`);
    streamsRef.current.set(orderId, es);

    es.addEventListener('order', (ev) => {
      const updated = JSON.parse((ev as MessageEvent).data) as OrderRecord;
      setOrders((prev) => {
        const exists = prev.find((o) => o.id === updated.id);
        if (!exists) return [updated, ...prev];
        if (exists.status !== updated.status) {
          // G3: Push live order status transition directly into Genie chat!
          setMessages((msgs) => [
            ...msgs,
            {
              id: `sse_${updated.id}_${updated.status}`,
              role: 'assistant',
              content: `📦 **Live Order Update (\`${updated.id}\`):** Status changed to **${updated.status.replaceAll('_', ' ')}** (ETA ~${updated.eta_minutes} min).`,
            },
          ]);
        }
        return prev.map((o) => (o.id === updated.id ? updated : o));
      });
      if (updated.status === 'DELIVERED' || updated.status === 'CANCELLED') {
        es.close();
        streamsRef.current.delete(orderId);
      }
    });
    es.onerror = () => {
      es.close();
      streamsRef.current.delete(orderId);
    };
  };

  const hydrateUser = async (profile: UserProfile) => {
    setUser(profile);
    const [cartRes, ordersRes, suggRes, agentRes] = await Promise.all([
      api.getCart(),
      api.getOrders(),
      api.getSuggestions(),
      api.agentInfo(),
    ]);
    setCart(cartRes);
    setOrders(ordersRes.orders);
    setSuggestions(suggRes);
    setProviderInfo(agentRes);
    for (const o of ordersRes.orders) {
      if (!['DELIVERED', 'CANCELLED'].includes(o.status)) {
        subscribeToOrderStream(o.id);
      }
    }
  };

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }
    api
      .me()
      .then((res) => hydrateUser(res.user))
      .catch(() => setStoredToken(null))
      .finally(() => setBooting(false));

    return () => {
      for (const es of streamsRef.current.values()) es.close();
      streamsRef.current.clear();
    };
  }, []);

  if (groupCodeParam) {
    return <PublicGroupJoinView code={groupCodeParam} />;
  }

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF7F2]">
        <div className="text-sm font-semibold text-[#6B5E51]">Loading Twiggy Genie…</div>
      </div>
    );
  }

  if (!user) {
    return <AuthModal onSuccess={(u) => void hydrateUser(u)} />;
  }

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setStoredToken(null);
    for (const es of streamsRef.current.values()) es.close();
    streamsRef.current.clear();
    setUser(null);
    setCart(null);
    setOrders([]);
    setMessages([]);
    setConversationId(undefined);
  };

  const handleOrderPlaced = (order: OrderRecord) => {
    setOrders((prev) => [order, ...prev]);
    api.getCart().then(setCart).catch(() => {});
    api.getSuggestions().then(setSuggestions).catch(() => {});
    subscribeToOrderStream(order.id);
  };

  const handleOrderPlacedById = (orderId: string) => {
    api.getOrders().then((res) => {
      setOrders(res.orders);
      subscribeToOrderStream(orderId);
    });
    api.getSuggestions().then(setSuggestions).catch(() => {});
  };

  const activeOrderCount = orders.filter((o) => !['DELIVERED', 'CANCELLED'].includes(o.status)).length;

  return (
    <div className="flex h-screen flex-col bg-[#FAF7F2] overflow-hidden">
      {/* Top Bar */}
      <header className="flex items-center justify-between gap-3 border-b border-[#E8E0D4] bg-white px-4 py-2.5 shadow-2xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#E85A1B] text-white shadow-sm">
              <UtensilsCrossed className="h-4 w-4" />
            </div>
            <div className="hidden sm:block">
              <div className="font-display text-sm font-extrabold leading-none tracking-tight">Twiggy Genie</div>
              <div className="text-[10px] font-semibold text-[#0F766E]">MCP Streamable HTTP</div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowProfile(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 truncate"
            title="Click to edit diet, allergens, address, or copy MCP config"
          >
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span className="capitalize">{user.diet}</span>
            <span className="text-emerald-600">·</span>
            <span>{user.city}</span>
            {user.allergens.length > 0 && (
              <>
                <span className="hidden md:inline text-emerald-600">·</span>
                <span className="hidden md:inline text-red-700">No {user.allergens.join(', ')}</span>
              </>
            )}
          </button>
        </div>

        {/* Center Tabs */}
        <nav className="flex items-center gap-1 rounded-xl bg-[#F4EEE5] p-1" aria-label="Main navigation">
          <button
            type="button"
            onClick={() => setTab('chat')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              tab === 'chat' ? 'bg-white text-[#1E1915] shadow-xs' : 'text-[#6B5E51] hover:text-[#1E1915]'
            }`}
          >
            <MessageSquareText className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Genie Chat</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('explore')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              tab === 'explore' ? 'bg-white text-[#1E1915] shadow-xs' : 'text-[#6B5E51] hover:text-[#1E1915]'
            }`}
          >
            <Compass className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Explore 120</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('orders')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              tab === 'orders' ? 'bg-white text-[#1E1915] shadow-xs' : 'text-[#6B5E51] hover:text-[#1E1915]'
            }`}
          >
            <Package className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Orders</span>
            {activeOrderCount > 0 && (
              <span className="rounded-full bg-[#E85A1B] px-1.5 py-0.5 text-[10px] font-bold text-white leading-none tabular-nums">
                {activeOrderCount}
              </span>
            )}
          </button>
        </nav>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowGroup(true)}
            className="inline-flex items-center gap-1 rounded-xl border border-[#E8E0D4] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1E1915] hover:bg-[#FAF7F2]"
            title="Start a group order"
          >
            <Users className="h-3.5 w-3.5 text-[#E85A1B]" />
            <span className="hidden md:inline">Group</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="rounded-xl border border-[#E8E0D4] p-1.5 text-[#6B5E51] hover:bg-red-50 hover:text-red-600"
            title="Log out"
            aria-label="Log out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="mx-auto grid w-full max-w-[1440px] flex-1 min-h-0 gap-4 p-3 sm:p-4 lg:grid-cols-12">
        <section className={tab === 'orders' ? 'lg:col-span-12 min-h-0' : 'lg:col-span-8 min-h-0'}>
          {tab === 'chat' && (
            <ChatPanel
              user={user}
              messages={messages}
              setMessages={setMessages}
              conversationId={conversationId}
              setConversationId={setConversationId}
              suggestions={suggestions}
              providerInfo={providerInfo}
              onCartUpdate={setCart}
              onOrderPlaced={handleOrderPlacedById}
            />
          )}
          {tab === 'explore' && (
            <ExplorePanel user={user} onCartChange={setCart} onNotify={notify} />
          )}
          {tab === 'orders' && (
            <OrdersPanel
              orders={orders}
              onRefresh={(updated) => setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)))}
              onNotify={notify}
            />
          )}
        </section>

        {tab !== 'orders' && (
          <section className="hidden lg:block lg:col-span-4 min-h-0">
            <CartPanel
              cart={cart}
              onCartChange={setCart}
              onOrderPlaced={handleOrderPlaced}
              onNotify={notify}
            />
          </section>
        )}
      </main>

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 rounded-xl px-4 py-2.5 text-xs font-semibold shadow-lg ${
            toast.tone === 'error' ? 'bg-red-700 text-white' : 'bg-[#1E1915] text-white'
          }`}
          role="status"
        >
          {toast.msg}
        </div>
      )}

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onUpdated={(updated) => {
            setUser(updated);
            api.getSuggestions().then(setSuggestions).catch(() => {});
            api.getCart().then(setCart).catch(() => {});
          }}
        />
      )}

      {showGroup && (
        <GroupOrderModal
          user={user}
          onClose={() => setShowGroup(false)}
          onImported={(nextCart, summary) => {
            setCart(nextCart);
            notify(summary, 'ok');
          }}
        />
      )}
    </div>
  );
}
export default App;
