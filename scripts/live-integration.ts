import { randomUUID } from 'node:crypto';
import { connectDatabase, disconnectDatabase } from '../backend/src/db/connect.js';
import { env } from '../backend/src/config/env.js';
import { createApp } from '../backend/src/app.js';
import { User } from '../backend/src/models/User.js';
import { Cart } from '../backend/src/models/Cart.js';
import { Confirmation } from '../backend/src/models/Confirmation.js';
import { Order } from '../backend/src/models/Order.js';
import { Conversation } from '../backend/src/models/Conversation.js';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const email = `twiggy-phase7-${randomUUID()}@example.invalid`;
let userId: string | undefined;
if (env.NODE_ENV === 'production') throw new Error('Refusing to run the live integration workflow with NODE_ENV=production');
await connectDatabase(env.MONGODB_URI);
const server = createApp().listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;

async function request(path: string, token?: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const response = await fetch(`${base}${path}`, { ...init, headers });
  const body = await response.json().catch(() => ({})) as Record<string, any>;
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path} failed (${response.status} ${String(body.error ?? 'API_ERROR')})`);
  return body;
}

try {
  const created = await request('/api/auth/signup', undefined, { method: 'POST', body: JSON.stringify({ email, password: `Phase7-${randomUUID()}-Password`, name: 'Twiggy Phase 7 Live Test', diet: 'nonveg', allergens: [], city: 'Bengaluru', defaultBudget: 100_000, deliveryAddress: { line1: 'Temporary Test Address', city: 'Bengaluru' } }) });
  const token = String(created.token);
  userId = String(created.profile.id);
  const found = await request('/api/restaurants?open=true');
  const restaurant = found.restaurants[0];
  if (!restaurant) throw new Error('No open restaurant was returned by Atlas-backed search');
  const menu = await request(`/api/restaurants/${restaurant.id}/menu`);
  const dish = menu.dishes[0];
  if (!dish) throw new Error(`No menu dishes were returned for ${restaurant.id}`);
  const cart = await request('/api/cart/items', token, { method: 'POST', body: JSON.stringify({ dishId: dish.id, quantity: 1 }) });
  const preview = await request('/api/orders/preview', token, { method: 'POST', body: JSON.stringify({ deliveryAddress: { line1: 'Temporary Test Address', city: restaurant.city } }) });
  const placement = await request('/api/orders', token, { method: 'POST', body: JSON.stringify({ confirmationId: preview.confirmationId, confirmHighValue: true }) });
  const orderId = String(placement.order.id);
  const tracked = await request(`/api/orders/${orderId}`, token);
  const cancelled = await request(`/api/orders/${orderId}/cancel`, token, { method: 'POST' });

  const client = new Client({ name: 'twiggy-phase7-live-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    if (!tools.tools.some(tool => tool.name === 'search_restaurants') || !tools.tools.some(tool => tool.name === 'get_menu')) throw new Error('Expected MCP search/menu tools are missing');
    const search = await client.callTool({ name: 'search_restaurants', arguments: { city: restaurant.city, isOpen: true } });
    const mcpMenu = await client.callTool({ name: 'get_menu', arguments: { restaurantId: restaurant.id } });
    if (search.isError || mcpMenu.isError) throw new Error('MCP search/menu failed');
    const mcpAdd = await client.callTool({ name: 'add_to_cart', arguments: { dishId: dish.id, quantity: 1 } });
    const mcpPreview = await client.callTool({ name: 'preview_order', arguments: {} });
    if (mcpAdd.isError || mcpPreview.isError) throw new Error('MCP cart/preview failed');
    const previewData = mcpPreview.structuredContent as Record<string, any>;
    const prematurePlacement = await client.callTool({ name: 'place_order', arguments: { confirmationId: 'f'.repeat(64) } });
    if (!prematurePlacement.isError) throw new Error('MCP accepted a forged order confirmation');
    const mcpPlacement = await client.callTool({ name: 'place_order', arguments: { confirmationId: previewData.confirmationId, confirmHighValue: true } });
    if (mcpPlacement.isError) throw new Error('MCP place_order after explicit test confirmation failed');
    const placedData = mcpPlacement.structuredContent as Record<string, any>;
    const mcpOrderId = String(placedData.result?.id ?? placedData.id);
    const mcpTrack = await client.callTool({ name: 'track_order', arguments: { orderId: mcpOrderId } });
    const mcpCancel = await client.callTool({ name: 'cancel_order', arguments: { orderId: mcpOrderId } });
    if (mcpTrack.isError || mcpCancel.isError) throw new Error('MCP track/cancel failed');
  } finally { await client.close(); }

  console.log(JSON.stringify({ status: 'passed', user: 'temporary test account', restaurantId: restaurant.id, dishId: dish.id, cartTotal: cart.total, previewTotal: preview.total, orderLifecycle: [tracked.order.status, cancelled.order.status], mcp: 'search, menu, cart, preview, explicit test confirmation, placement, tracking, cancellation passed' }));
} finally {
  if (userId) {
    await Promise.all([Cart.deleteMany({ userId }), Confirmation.deleteMany({ userId }), Order.deleteMany({ userId }), Conversation.deleteMany({ userId })]);
    await User.deleteOne({ _id: userId, email });
    const leftovers = await Promise.all([Cart.countDocuments({ userId }), Confirmation.countDocuments({ userId }), Order.countDocuments({ userId }), Conversation.countDocuments({ userId })]);
    const accountLeft = await User.countDocuments({ _id: userId, email });
    if (accountLeft || leftovers.some(count => count !== 0)) throw new Error('Temporary integration records remain after cleanup');
    console.log(JSON.stringify({ cleanup: 'verified', remainingTestAccounts: accountLeft, remainingOwnedRecords: leftovers.reduce((total, count) => total + count, 0) }));
  }
  await new Promise<void>(resolve => server.close(() => resolve()));
  await disconnectDatabase();
}
