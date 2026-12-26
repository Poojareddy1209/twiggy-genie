import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { env } from '../backend/src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../backend/src/db/connect.js';
import { createApp } from '../backend/src/app.js';
import { User } from '../backend/src/models/User.js';
import { Cart } from '../backend/src/models/Cart.js';
import { Confirmation } from '../backend/src/models/Confirmation.js';
import { Order } from '../backend/src/models/Order.js';
import { Conversation } from '../backend/src/models/Conversation.js';

if (env.NODE_ENV === 'production') throw new Error('Refusing E2E acceptance test in production.');

const email = `twiggy-e2e-${randomUUID()}@example.invalid`;
const password = `E2E-${randomUUID()}-SafePass`;
let userId: string | undefined;
let server: ReturnType<typeof createServer> | undefined;

async function jsonFetch(url: string, token?: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const res = await fetch(url, { ...init, headers });
  const body = await res.json().catch(() => ({})) as Record<string, any>;
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${new URL(url).pathname} failed (${res.status}): ${JSON.stringify(body)}`);
  return body;
}

try {
  await connectDatabase(env.MONGODB_URI);
  const reservation = createServer();
  await new Promise<void>(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = (reservation.address() as AddressInfo).port;
  await new Promise<void>(resolve => reservation.close(() => resolve()));
  const base = `http://127.0.0.1:${port}`;
  server = createApp({ mcpServerUrl: `${base}/mcp` }).listen(port, '127.0.0.1');
  await new Promise<void>(resolve => server!.once('listening', resolve));

  // 1-2. Create disposable user with city, diet, allergens, address, budget
  const signup = await jsonFetch(`${base}/api/auth/signup`, undefined, {
    method: 'POST',
    body: JSON.stringify({
      email,
      password,
      name: 'Twiggy E2E Acceptance',
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      defaultBudget: 1200,
      deliveryAddress: { line1: '42 Acceptance Way', city: 'Bengaluru', postalCode: '560001' }
    })
  });
  userId = String(signup.profile.id);

  // 3. Log in
  const login = await jsonFetch(`${base}/api/auth/login`, undefined, {
    method: 'POST',
    body: JSON.stringify({ email, password })
  });
  const token = String(login.token);

  // Direct REST lifecycle verification
  const restaurants = await jsonFetch(`${base}/api/restaurants?city=Bengaluru&open=true`, token);
  const firstRestaurantId = String(restaurants.restaurants[0].id);
  const menu = await jsonFetch(`${base}/api/restaurants/${firstRestaurantId}/menu`, token);
  const compatDish = (menu.dishes as Array<{ id: string; veg_type: string; allergens: string[] }>).find(
    d => d.veg_type === 'veg' && !d.allergens.includes('peanut')
  );
  if (!compatDish) throw new Error('No compatible dish found for REST E2E verification.');
  await jsonFetch(`${base}/api/cart/items`, token, { method: 'POST', body: JSON.stringify({ dishId: compatDish.id, quantity: 1 }) });
  const cart = await jsonFetch(`${base}/api/cart`, token);
  if (cart.itemCount !== 1) throw new Error('REST cart add failed.');
  const restPreview = await jsonFetch(`${base}/api/orders/preview`, token, { method: 'POST', body: JSON.stringify({}) });
  const restOrderResponse = await jsonFetch(`${base}/api/orders`, token, { method: 'POST', body: JSON.stringify({ confirmationId: restPreview.confirmationId }) });
  const restOrderId = String(restOrderResponse.order?.id ?? restOrderResponse.id);
  const tracked = await jsonFetch(`${base}/api/orders/${restOrderId}`, token);
  const cancelled = await jsonFetch(`${base}/api/orders/${restOrderId}/cancel`, token, { method: 'POST' });
  if (tracked.order?.status !== 'PLACED' || cancelled.order?.status !== 'CANCELLED') throw new Error('REST order lifecycle check failed.');

  // 4-16. Conversational AI ordering via Gemini + MCP (when GEMINI_API_KEY is configured)
  let chatSummary: Record<string, unknown> = { skipped: true, reason: 'GEMINI_API_KEY not configured' };
  if (env.GEMINI_API_KEY?.trim()) {
    const turn1 = await jsonFetch(`${base}/api/chat`, token, {
      method: 'POST',
      body: JSON.stringify({ message: `Find open vegetarian restaurants in Bengaluru, check the menu of ${firstRestaurantId}, add dish ${compatDish.id} to my cart, and preview the order.` })
    });
    const convId = String(turn1.conversationId);
    let confirmed = turn1.confirmationRequired === true;
    if (!confirmed) {
      const turn1b = await jsonFetch(`${base}/api/chat`, token, {
        method: 'POST',
        body: JSON.stringify({ conversationId: convId, message: `Please preview my order for dish ${compatDish.id} now.` })
      });
      confirmed = turn1b.confirmationRequired === true;
    }
    if (!confirmed) throw new Error('Conversational preview did not produce confirmationRequired=true.');
    const turn2 = await jsonFetch(`${base}/api/chat`, token, {
      method: 'POST',
      body: JSON.stringify({ conversationId: convId, message: 'Yes, please place it.' })
    });
    const orders = await Order.find({ userId }).sort({ createdAt: -1 }).lean();
    const aiOrder = orders.find(o => String(o._id) !== restOrderId);
    if (!aiOrder) throw new Error('Conversational order placement did not persist an order.');
    const aiOrderId = String(aiOrder._id);
    const aiTracked = await jsonFetch(`${base}/api/orders/${aiOrderId}`, token);
    const aiCancelled = await jsonFetch(`${base}/api/orders/${aiOrderId}/cancel`, token, { method: 'POST' });
    chatSummary = {
      skipped: false,
      conversationId: convId,
      confirmationRequiredBeforePlacement: confirmed,
      aiPlacedOrderStatus: aiTracked.order?.status,
      aiCancelledStatus: aiCancelled.order?.status,
      finalMessagePreview: String(turn2.message ?? '').slice(0, 120)
    };
  }

  console.log(JSON.stringify({
    status: 'passed',
    restFlow: { restaurantId: firstRestaurantId, dishId: compatDish.id, previewTotal: restPreview.total, trackedStatus: tracked.order?.status, cancelledStatus: cancelled.order?.status },
    conversationalFlow: chatSummary
  }));
} finally {
  if (userId) {
    await Promise.all([Cart.deleteMany({ userId }), Confirmation.deleteMany({ userId }), Order.deleteMany({ userId }), Conversation.deleteMany({ userId })]);
    await User.deleteOne({ _id: userId, email });
    const left = await Promise.all([User.countDocuments({ _id: userId }), Cart.countDocuments({ userId }), Confirmation.countDocuments({ userId }), Order.countDocuments({ userId }), Conversation.countDocuments({ userId })]);
    if (left.some(n => n !== 0)) throw new Error('Cleanup failed: leftover E2E records remain.');
    console.log(JSON.stringify({ cleanup: 'verified', remainingRecords: 0 }));
  }
  if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
  if (User.db.readyState) await disconnectDatabase().catch(() => undefined);
}
