import type {
  CartSummary,
  GroupOrder,
  MenuDish,
  OrderRecord,
  PreviewSummary,
  RestaurantCard,
  SuggestionsData,
  ToolCallTrace,
  UserProfile,
} from '../types';

const TOKEN_KEY = 'twiggy_genie_token';

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly payload?: Record<string, unknown>,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      String(data.message ?? data.error ?? `Request failed (${res.status})`),
      res.status,
      data,
    );
  }
  return data as T;
}

export const api = {
  agentInfo: () => request<{ provider: string; model: string }>('/api/agent/info'),
  me: () => request<{ user: UserProfile; token_hint: string | null }>('/api/auth/me'),
  login: (email: string, password: string) =>
    request<{ token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  register: (payload: {
    email: string;
    password: string;
    name: string;
    city: string;
    address: string;
    diet: string;
    allergens: string[];
    default_budget: number;
  }) =>
    request<{ token: string; user: UserProfile }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  updateProfile: (payload: Partial<UserProfile>) =>
    request<{ user: UserProfile }>('/api/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getRestaurants: (params: Record<string, string>) => {
    const qs = new URLSearchParams(params).toString();
    return request<{ count: number; restaurants: RestaurantCard[] }>(`/api/restaurants${qs ? `?${qs}` : ''}`);
  },
  getMenu: (restaurantId: string, params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request<{ restaurant: RestaurantCard; dishes: MenuDish[] }>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu${qs ? `?${qs}` : ''}`,
    );
  },

  getCart: () => request<CartSummary>('/api/cart'),
  addToCart: (dish_id: string, quantity = 1, notes?: string) =>
    request<CartSummary>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ dish_id, quantity, notes }),
    }),
  updateCartQty: (dishId: string, quantity: number) =>
    request<CartSummary>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),
  removeCartItem: (dishId: string) =>
    request<CartSummary>(`/api/cart/items/${encodeURIComponent(dishId)}`, { method: 'DELETE' }),
  clearCart: () => request<CartSummary>('/api/cart', { method: 'DELETE' }),

  previewOrder: () => request<PreviewSummary>('/api/orders/preview', { method: 'POST' }),
  placeOrder: (confirmation_id: string, confirm_high_value?: boolean) =>
    request<OrderRecord>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id, confirm_high_value }),
    }),
  getOrders: () => request<{ orders: OrderRecord[] }>('/api/orders'),
  cancelOrder: (orderId: string, reason = 'Cancelled by customer') =>
    request<OrderRecord>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  advanceOrder: (orderId: string) =>
    request<OrderRecord>(`/api/orders/${encodeURIComponent(orderId)}/advance`, { method: 'POST' }),

  getSuggestions: () => request<SuggestionsData>('/api/suggestions'),

  createGroup: (title: string, restaurant_id?: string) =>
    request<GroupOrder>('/api/group', {
      method: 'POST',
      body: JSON.stringify({ title, restaurant_id }),
    }),
  getGroup: (code: string) => request<GroupOrder>(`/api/group/${encodeURIComponent(code)}`),
  addGroupItem: (code: string, payload: { participant_name: string; dish_id: string; quantity: number; diet_note?: string }) =>
    request<GroupOrder>(`/api/group/${encodeURIComponent(code)}/items`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  importGroup: (code: string) =>
    request<{ group: GroupOrder; added: string[]; skipped: Array<{ dish_id: string; name: string; reason: string }>; cart: CartSummary }>(
      `/api/group/${encodeURIComponent(code)}/import`,
      { method: 'POST' },
    ),
};

export interface ChatStreamHandlers {
  onToolStart?: (data: { id: string; tool: string; args: Record<string, unknown> }) => void;
  onToolEnd?: (trace: ToolCallTrace) => void;
  onToken?: (text: string) => void;
  onCart?: (cart: CartSummary) => void;
  onDone?: (meta: {
    conversation_id: string;
    pending_confirmation_id: string | null;
    pending_high_value: boolean;
    order_placed_id?: string;
    provider: string;
    model: string;
    latency_ms: number;
    cost_usd: number;
    tool_calls: ToolCallTrace[];
  }) => void;
  onError?: (message: string) => void;
}

export async function streamChat(
  message: string,
  conversationId: string | undefined,
  handlers: ChatStreamHandlers,
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message, conversation_id: conversationId }),
  });

  if (!res.ok || !res.body) {
    const errData = (await res.json().catch(() => ({}))) as { error?: string };
    handlers.onError?.(errData.error ?? `Chat request failed (${res.status})`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';

    for (const part of parts) {
      let eventName = 'message';
      let dataStr = '';
      for (const line of part.split('\n')) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(dataStr);
      } catch {
        continue;
      }

      if (eventName === 'tool_start') handlers.onToolStart?.(parsed as { id: string; tool: string; args: Record<string, unknown> });
      else if (eventName === 'tool_end') handlers.onToolEnd?.(parsed as ToolCallTrace);
      else if (eventName === 'token') handlers.onToken?.((parsed as { text: string }).text);
      else if (eventName === 'cart') handlers.onCart?.(parsed as CartSummary);
      else if (eventName === 'done') handlers.onDone?.(parsed as Parameters<NonNullable<ChatStreamHandlers['onDone']>>[0]);
      else if (eventName === 'error') handlers.onError?.((parsed as { message: string }).message);
    }
  }
}
