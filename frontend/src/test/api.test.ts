import { afterEach, describe, expect, it, vi } from 'vitest';
import { activityLabel, api, consumeSse } from '../lib/api';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('central API client', () => {
  it('sends bearer auth and streams named SSE events across chunk boundaries', async () => {
    const encoder = new TextEncoder();
    const pieces = ['event: conversation\ndata: {"conversationId":"abc"}\n\n', 'event: activity\ndata: {"type":"tool_call","toolName":"search_restaurants"}\n\n', 'event: message\ndata: {"content":"Here are a few places."}\n\n', 'event: done\ndata: {"confirmationRequired":false}\n\n'];
    const body = new ReadableStream<Uint8Array>({ start(controller) { for (const piece of pieces) controller.enqueue(encoder.encode(piece)); controller.close(); } });
    const fetcher = vi.fn().mockResolvedValue(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetcher);
    const events: Array<{ event: string; data: unknown }> = [];
    await api.streamChat('jwt-test', 'Find food', undefined, event => events.push(event));
    expect(fetcher).toHaveBeenCalledOnce();
    const [, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer jwt-test');
    expect(events.map(event => event.event)).toEqual(['conversation', 'activity', 'message', 'done']);
    expect(activityLabel({ type: 'tool_call', toolName: 'search_restaurants' })).toBe('Searching restaurants');
  });

  it('reports useful server errors and notifies the app when a token expires', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'UNAUTHENTICATED', message: 'Token expired' }), { status: 401, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetcher);
    const listener = vi.fn();
    window.addEventListener('twiggy:unauthorized', listener);
    await expect(api.cart('stale-token')).rejects.toMatchObject({ status: 401, message: 'Token expired' });
    expect(listener).toHaveBeenCalledOnce();
    window.removeEventListener('twiggy:unauthorized', listener);
  });

  it('uses the real signup/login and authenticated profile APIs', async () => {
    const profile = { id: 'user-1', email: 'person@example.com', name: 'Person', diet: 'jain', allergens: ['peanut'], city: 'Pune', defaultBudget: 500 };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ token: 'jwt-created', profile }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ token: 'jwt-login', profile }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ profile }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ profile: { ...profile, city: 'Mumbai' } }), { status: 200 }));
    vi.stubGlobal('fetch', fetcher);
    const signup = await api.signup({ email: 'person@example.com', password: 'long-password-value', name: 'Person', diet: 'jain', allergens: ['peanut'], city: 'Pune' });
    const login = await api.login('person@example.com', 'long-password-value');
    await api.profile(login.token);
    const update = await api.updateProfile(login.token, { city: 'Mumbai' });
    expect(signup.token).toBe('jwt-created');
    expect(login.profile.email).toBe('person@example.com');
    expect(update.profile.city).toBe('Mumbai');
    expect(fetcher.mock.calls.map(call => call[0])).toEqual(['/api/auth/signup', '/api/auth/login', '/api/profile', '/api/profile']);
    expect(new Headers((fetcher.mock.calls[2]?.[1] as RequestInit).headers).get('authorization')).toBe('Bearer jwt-login');
  });

  it('decrements a line using the existing remove and add endpoints', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [], itemCount: 0, subtotal: 0, total: 0, currency: 'INR' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [{ dishId: 'D0003', quantity: 2 }], itemCount: 2, subtotal: 300, total: 300, currency: 'INR' }), { status: 200 }));
    vi.stubGlobal('fetch', fetcher);
    const cart = await api.setCartQuantity('jwt-test', 'D0003', 2);
    expect(cart.total).toBe(300);
    expect(fetcher.mock.calls.map(call => call[0])).toEqual(['/api/cart/items/D0003', '/api/cart/items']);
    expect(JSON.parse((fetcher.mock.calls[1]?.[1] as RequestInit).body as string)).toEqual({ dishId: 'D0003', quantity: 2 });
  });

  it('parses split SSE lines and multi-line data', async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(encoder.encode('event: message\ndata: {"content":')); controller.enqueue(encoder.encode('"Hello"}\n\n')); controller.close(); } });
    const received: unknown[] = [];
    await consumeSse(stream, event => received.push(event));
    expect(received).toEqual([{ event: 'message', data: { content: 'Hello' } }]);
  });
});
