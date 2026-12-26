import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createApp } from '../backend/src/app.js';
import { issueAccessToken } from '../backend/src/auth/jwt.js';
import type { AuthenticatedUser } from '../backend/src/auth/types.js';
import { validateDataset } from '../backend/src/dataset/schema.js';
import { readDataset } from '../scripts/dataset-files.js';
import { MemoryRepository } from './support/memoryRepository.js';

const dataset = validateDataset(await readDataset());
const user: AuthenticatedUser = { id: '111111111111111111111111', diet: 'veg', allergens: [], city: 'Bengaluru', deliveryAddress: { line1: '12 Test Road', city: 'Bengaluru' }, defaultBudget: 100_000 };
const other: AuthenticatedUser = { ...user, id: '222222222222222222222222' };

async function setup(handler: (base: string, repo: MemoryRepository) => Promise<void>, userRows: AuthenticatedUser[] = [user, other]) {
  const repo = new MemoryRepository(dataset.restaurants, dataset.dishes);
  const users = new Map(userRows.map(row => [row.id, row]));
  const server = createApp({ repository: repo, userLookup: async id => users.get(id) ?? null }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try { await handler(base, repo); }
  finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}

function token(id = user.id) { return issueAccessToken(id); }
function transport(base: string, id = user.id) { return new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token(id)}` } } }); }
async function call(client: Client, name: string, args: Record<string, unknown> = {}) { return client.callTool({ name, arguments: args }); }
function parsed(result: any) { return result.structuredContent as Record<string, any>; }

test('Streamable HTTP endpoint requires a valid bearer token and routes GET/DELETE through the SDK transport', async () => {
  await setup(async base => {
    assert.equal((await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
    assert.equal((await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: 'Bearer invalid', 'content-type': 'application/json' }, body: '{}' })).status, 401);
    const headers = { authorization: `Bearer ${token()}`, accept: 'text/event-stream' };
    const getResponse = await fetch(`${base}/mcp`, { method: 'GET', headers });
    assert.notEqual(getResponse.status, 404);
    await getResponse.body?.cancel();
    const deleteResponse = await fetch(`${base}/mcp`, { method: 'DELETE', headers });
    assert.notEqual(deleteResponse.status, 404);
    await deleteResponse.body?.cancel();
  });
});

test('official MCP client initializes and exercises all eight tools over Streamable HTTP', async () => {
  await setup(async (base, repo) => {
    const client = new Client({ name: 'twiggy-test-client', version: '1.0.0' });
    await client.connect(transport(base));
    try {
      const listed = await client.listTools();
      assert.deepEqual(listed.tools.map(tool => tool.name).sort(), ['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart'].sort());
      const search = await call(client, 'search_restaurants', { city: 'Bengaluru', isOpen: true, minRating: 0 });
      const searched = parsed(search).result ?? parsed(search);
      assert.ok(Array.isArray(searched));
      const menu = await call(client, 'get_menu', { restaurantId: 'R001' });
      assert.equal(parsed(menu).restaurant.id, 'R001');
      const add = await call(client, 'add_to_cart', { dishId: 'D0003', quantity: 1 });
      assert.equal(parsed(add).itemCount, 1);
      assert.equal((await call(client, 'add_to_cart', { dishId: 'D0003', quantity: 0 })).isError, true);
      const cart = await call(client, 'view_cart');
      assert.equal(parsed(cart).itemCount, 1);
      const preview = await call(client, 'preview_order');
      const confirmationId = parsed(preview).confirmationId as string;
      assert.match(confirmationId, /^[a-f\d]{64}$/);
      const placed = await call(client, 'place_order', { confirmationId });
      const orderId = (parsed(placed).result?.id ?? parsed(placed).id) as string;
      assert.ok(orderId);
      assert.equal((await call(client, 'place_order', { confirmationId })).isError, true);
      const tracked = await call(client, 'track_order', { orderId });
      assert.equal((parsed(tracked).result?.id ?? parsed(tracked).id), orderId);
      const cancelled = await call(client, 'cancel_order', { orderId });
      assert.equal((parsed(cancelled).result?.status ?? parsed(cancelled).status), 'CANCELLED');
      assert.equal((await call(client, 'cancel_order', { orderId })).isError, true);
      assert.ok(repo.orders.has(orderId));
    } finally { await client.close(); }
  });
});

test('MCP tools enforce user isolation, diet, allergens, closed restaurants, and confirmation lifecycle', async () => {
  const restrictedUser = { ...user, allergens: ['peanut'] };
  await setup(async (base, repo) => {
    const first = new Client({ name: 'owner', version: '1' });
    const second = new Client({ name: 'other', version: '1' });
    await first.connect(transport(base));
    await second.connect(transport(base, other.id));
    try {
      assert.equal((await call(first, 'add_to_cart', { dishId: 'D0002' })).isError, true);
      assert.equal((await call(first, 'add_to_cart', { dishId: 'D0010' })).isError, true);
      assert.notEqual((await call(first, 'add_to_cart', { dishId: 'D0003' })).isError, true);
      const emptySecond = await call(second, 'view_cart');
      assert.equal(parsed(emptySecond).itemCount, 0);
      const closed = dataset.dishes.find(dish => !dataset.restaurants.find(row => row.id === dish.restaurant_id)!.is_open)!;
      assert.equal((await call(first, 'add_to_cart', { dishId: closed.id })).isError, true);
      const invalid = await call(first, 'place_order', { confirmationId: 'a'.repeat(64) });
      assert.equal(invalid.isError, true);
      const preview = await call(first, 'preview_order');
      const confirmationId = parsed(preview).confirmationId as string;
      await call(second, 'add_to_cart', { dishId: 'D0003' });
      assert.equal((await call(second, 'preview_order')).isError, true);
      const wrongOwner = await call(second, 'place_order', { confirmationId });
      assert.equal(wrongOwner.isError, true);
      await call(first, 'add_to_cart', { dishId: 'D0003' });
      const stale = await call(first, 'place_order', { confirmationId });
      assert.equal(stale.isError, true);
      const fresh = await call(first, 'preview_order');
      const freshId = parsed(fresh).confirmationId as string;
      const expired = repo.confirmations.get(freshId)!;
      repo.confirmations.set(freshId, { ...expired, expiresAt: new Date(0) });
      assert.equal((await call(first, 'place_order', { confirmationId: freshId })).isError, true);
    } finally { await first.close(); await second.close(); }
  }, [restrictedUser, { ...other, defaultBudget: 1 }]);
});
