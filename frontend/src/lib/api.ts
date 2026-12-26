import type { Cart, ChatActivity, ChatCard, ConversationMessage, ConversationSummary, MenuResponse, Order, OrderPreview, ProfileDraft, Restaurant } from '../types';

const apiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export class ApiError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) { super(message); this.name = 'ApiError'; }
}

async function request<T>(path: string, token?: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  let response: Response;
  try { response = await fetch(`${apiBase}${path}`, { ...init, headers, credentials: 'omit' }); }
  catch { throw new ApiError('Could not reach Twiggy Genie. Check that the API is running.', 0, 'NETWORK_ERROR'); }
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new CustomEvent('twiggy:unauthorized'));
    throw new ApiError(typeof body.message === 'string' ? body.message : 'The request could not be completed.', response.status, typeof body.error === 'string' ? body.error : undefined);
  }
  return body as T;
}

export const api = {
  signup(input: { email: string; password: string; name: string; diet: ProfileDraft['diet']; allergens: ProfileDraft['allergens']; city: string; defaultBudget?: number; deliveryAddress?: ProfileDraft['deliveryAddress'] }) {
    return request<{ token: string; profile: AccountProfile }>('/api/auth/signup', undefined, { method: 'POST', body: JSON.stringify(input) });
  },
  login(email: string, password: string) {
    return request<{ token: string; profile: AccountProfile }>('/api/auth/login', undefined, { method: 'POST', body: JSON.stringify({ email, password }) });
  },
  profile(token: string) { return request<{ profile: AccountProfile }>('/api/profile', token); },
  updateProfile(token: string, patch: Partial<AccountProfileInput>) {
    return request<{ profile: AccountProfile }>('/api/profile', token, { method: 'PATCH', body: JSON.stringify(patch) });
  },
  async restaurants(filters: { city?: string; cuisine?: string; open?: boolean; minRating?: number }) {
    const params = new URLSearchParams();
    if (filters.city) params.set('city', filters.city);
    if (filters.cuisine) params.set('cuisine', filters.cuisine);
    if (filters.open !== undefined) params.set('open', String(filters.open));
    if (filters.minRating !== undefined) params.set('minRating', String(filters.minRating));
    return request<{ restaurants: Restaurant[] }>(`/api/restaurants?${params}`);
  },
  menu(id: string) { return request<MenuResponse>(`/api/restaurants/${encodeURIComponent(id)}/menu`); },
  cart(token: string) { return request<Cart>('/api/cart', token); },
  addToCart(token: string, dishId: string, quantity = 1) { return request<Cart>('/api/cart/items', token, { method: 'POST', body: JSON.stringify({ dishId, quantity }) }); },
  removeFromCart(token: string, dishId: string) { return request<Cart>(`/api/cart/items/${encodeURIComponent(dishId)}`, token, { method: 'DELETE' }); },
  async setCartQuantity(token: string, dishId: string, quantity: number) {
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > 99) throw new ApiError('Quantity must be between 0 and 99.', 400, 'INVALID_QUANTITY');
    await request<Cart>(`/api/cart/items/${encodeURIComponent(dishId)}`, token, { method: 'DELETE' }).catch(error => {
      if (!(error instanceof ApiError) || error.status !== 404) throw error;
    });
    return quantity ? request<Cart>('/api/cart/items', token, { method: 'POST', body: JSON.stringify({ dishId, quantity }) }) : api.cart(token);
  },
  clearCart(token: string) { return request<Cart>('/api/cart', token, { method: 'DELETE' }); },
  previewOrder(token: string, budget?: number) { return request<OrderPreview>('/api/orders/preview', token, { method: 'POST', body: JSON.stringify(budget ? { budget } : {}) }); },
  placeOrder(token: string, confirmationId: string, confirmHighValue: boolean) { return request<{ order: Order }>('/api/orders', token, { method: 'POST', body: JSON.stringify({ confirmationId, confirmHighValue }) }); },
  order(token: string, id: string) { return request<{ order: Order }>(`/api/orders/${encodeURIComponent(id)}`, token); },
  cancelOrder(token: string, id: string) { return request<{ order: Order }>(`/api/orders/${encodeURIComponent(id)}/cancel`, token, { method: 'POST', body: '{}' }); },
  conversations(token: string) { return request<{ conversations: ConversationSummary[] }>('/api/conversations', token); },
  conversation(token: string, id: string) { return request<{ conversation: { id: string; title?: string; messages: ConversationMessage[] } }>(`/api/conversations/${encodeURIComponent(id)}`, token); },
  async devToken(profile: ProfileDraft) {
    if (import.meta.env.VITE_ENABLE_EVAL_LOGIN !== 'true') throw new ApiError('Development evaluation sign-in is disabled in this frontend build.', 404, 'EVAL_LOGIN_DISABLED');
    return request<{ token: string }>('/api/eval/token', undefined, { method: 'POST', body: JSON.stringify(profile) });
  },
  async streamChat(token: string, message: string, conversationId: string | undefined, onEvent: (event: SseEvent) => void, signal?: AbortSignal) {
    let response: Response;
    try {
      response = await fetch(`${apiBase}/api/chat`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'text/event-stream' }, body: JSON.stringify({ message, conversationId }), signal, credentials: 'omit' });
    } catch { throw new ApiError('Could not connect to the chat service.', 0, 'NETWORK_ERROR'); }
    if (!response.ok) throw await responseError(response);
    if (!response.body) throw new ApiError('Streaming is unavailable in this browser.', 502, 'SSE_UNAVAILABLE');
    await consumeSse(response.body, onEvent);
  }
};

export interface AccountProfile {
  id: string; email: string; name: string; diet: ProfileDraft['diet']; allergens: ProfileDraft['allergens']; city: string;
  defaultBudget?: number;
  deliveryAddress?: ProfileDraft['deliveryAddress'];
}
export type AccountProfileInput = Omit<Partial<AccountProfile>, 'id' | 'email' | 'defaultBudget' | 'deliveryAddress'> & { defaultBudget?: number | null; deliveryAddress?: ProfileDraft['deliveryAddress'] | null };

export interface SseEvent { event: string; data: unknown }

export async function consumeSse(stream: ReadableStream<Uint8Array>, onEvent: (event: SseEvent) => void) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventName = 'message';
  let dataLines: string[] = [];
  const dispatch = () => {
    if (!dataLines.length) { eventName = 'message'; return; }
    const raw = dataLines.join('\n');
    let data: unknown = raw;
    try { data = JSON.parse(raw); } catch { /* keep plain text data */ }
    onEvent({ event: eventName, data });
    eventName = 'message';
    dataLines = [];
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line) { dispatch(); continue; }
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
      }
      if (done) { if (buffer.startsWith('data:')) dataLines.push(buffer.slice(5).trimStart()); dispatch(); break; }
    }
  } finally { reader.releaseLock(); }
}

async function responseError(response: Response): Promise<ApiError> {
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (response.status === 401) window.dispatchEvent(new CustomEvent('twiggy:unauthorized'));
  return new ApiError(typeof body.message === 'string' ? body.message : 'The chat request could not be completed.', response.status, typeof body.error === 'string' ? body.error : undefined);
}

export function activityLabel(activity: ChatActivity) {
  const labels: Record<string, string> = {
    search_restaurants: 'Searching restaurants', get_menu: 'Retrieving a menu', add_to_cart: 'Updating your cart',
    view_cart: 'Checking your cart', preview_order: 'Calculating an order preview', place_order: 'Placing your order',
    track_order: 'Checking order status', cancel_order: 'Cancelling an order'
  };
  if (activity.type === 'thinking') return 'Genie is thinking';
  if (activity.type === 'confirmation_required') return 'Waiting for your confirmation';
  if (activity.type === 'tool_result') return activity.summary || 'Finished a step';
  return labels[activity.toolName ?? ''] ?? 'Using a commerce tool';
}

export function chatCards(data: unknown): ChatCard[] {
  if (!Array.isArray(data)) return [];
  return data.filter((item): item is ChatCard => Boolean(item && typeof item === 'object' && ('type' in item) && ('data' in item)));
}
