import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp, type AppDependencies } from '../backend/src/app.js';
import { issueAccessToken, verifyAccessToken } from '../backend/src/auth/jwt.js';
import type { AuthenticatedUser } from '../backend/src/auth/types.js';
import type { DishInput, RestaurantInput } from '../backend/src/dataset/schema.js';
import { validateDataset } from '../backend/src/dataset/schema.js';
import type { CartLine, CartRecord, CommerceRepository, ConfirmationRecord, OrderRecord, RestaurantFilters } from '../backend/src/services/commerceRepository.js';
import { CommerceService } from '../backend/src/services/commerceService.js';
import { AppError } from '../backend/src/middleware/errors.js';
import { readDataset } from '../scripts/dataset-files.js';

const dataset = validateDataset(await readDataset());
const closedRestaurant = dataset.restaurants.find(restaurant => !restaurant.is_open)!;
const closedDish = dataset.dishes.find(dish => dish.restaurant_id === closedRestaurant.id)!;
const fixtureRestaurantIds = new Set(['R001', 'R003', closedRestaurant.id]);
const fixtureDishIds = new Set(['D0001', 'D0002', 'D0003', 'D0010', 'D0056', closedDish.id]);
const restaurants = dataset.restaurants.filter(restaurant => fixtureRestaurantIds.has(restaurant.id));
const dishes = dataset.dishes.filter(dish => fixtureDishIds.has(dish.id));

const address = { line1: '12 Sample Road', city: 'Bengaluru', postalCode: '560001' };

function makeUser(id: string, patch: Partial<AuthenticatedUser> = {}): AuthenticatedUser {
  return { id, diet: 'veg', allergens: [], city: 'Bengaluru', defaultBudget: 5_000, deliveryAddress: address, ...patch };
}

class MemoryRepository implements CommerceRepository {
  restaurantRows = new Map(restaurants.map(row => [row.id, structuredClone(row)]));
  dishRows = new Map(dishes.map(row => [row.id, structuredClone(row)]));
  carts = new Map<string, CartRecord>();
  confirmations = new Map<string, ConfirmationRecord>();
  orders = new Map<string, OrderRecord>();
  private nextOrder = 1;

  async listRestaurants(filters: RestaurantFilters) {
    return [...this.restaurantRows.values()].filter(row => (!filters.city || row.city.toLowerCase() === filters.city.toLowerCase()) && (!filters.cuisine || row.cuisine.toLowerCase().includes(filters.cuisine.toLowerCase())) && (filters.isOpen === undefined || row.is_open === filters.isOpen) && (filters.minRating === undefined || row.rating >= filters.minRating));
  }
  async getRestaurant(id: string) { const row = this.restaurantRows.get(id); return row ? structuredClone(row) : null; }
  async getDishesByRestaurant(restaurantId: string) { return [...this.dishRows.values()].filter(row => row.restaurant_id === restaurantId).map(row => structuredClone(row)); }
  async getDishes(ids: string[]) { return ids.flatMap(id => { const row = this.dishRows.get(id); return row ? [structuredClone(row)] : []; }); }
  async getCart(userId: string) { const row = this.carts.get(userId); return row ? structuredClone(row) : null; }
  async replaceCart(userId: string, items: CartLine[]) {
    const row = { userId, items: structuredClone(items), revision: (this.carts.get(userId)?.revision ?? 0) + 1 };
    this.carts.set(userId, row);
    return structuredClone(row);
  }
  async invalidateConfirmations(userId: string, at: Date) {
    for (const [id, row] of this.confirmations) if (row.userId === userId && !row.consumedAt && !row.invalidatedAt) this.confirmations.set(id, { ...row, invalidatedAt: at });
  }
  async createConfirmation(record: ConfirmationRecord) { this.confirmations.set(record.confirmationId, structuredClone(record)); }
  async getConfirmation(confirmationId: string, userId: string) { const row = this.confirmations.get(confirmationId); return row?.userId === userId ? structuredClone(row) : null; }
  async consumeConfirmation(confirmationId: string, userId: string, at: Date) {
    const row = this.confirmations.get(confirmationId);
    if (!row || row.userId !== userId || row.consumedAt || row.invalidatedAt || row.expiresAt <= at) return false;
    this.confirmations.set(confirmationId, { ...row, consumedAt: at });
    return true;
  }
  async createOrder(record: Omit<OrderRecord, 'id' | 'createdAt' | 'updatedAt'>) {
    const id = String(this.nextOrder++).padStart(24, '0');
    const row = { ...structuredClone(record), id };
    this.orders.set(id, row);
    return structuredClone(row);
  }
  async getOrder(orderId: string, userId: string) { const row = this.orders.get(orderId); return row?.userId === userId ? structuredClone(row) : null; }
  async advanceOrderStatus(orderId: string, userId: string, fromStatus: OrderRecord['status'], toStatus: OrderRecord['status'], appendedHistory: OrderRecord['statusHistory']) {
    const row = this.orders.get(orderId);
    if (!row || row.userId !== userId || row.status !== fromStatus) return null;
    const updated = { ...row, status: toStatus, statusHistory: [...row.statusHistory, ...structuredClone(appendedHistory)] };
    this.orders.set(orderId, updated);
    return structuredClone(updated);
  }
  async cancelOrder(orderId: string, userId: string, at: Date) {
    const row = this.orders.get(orderId);
    if (!row || row.userId !== userId || !['PLACED', 'ACCEPTED'].includes(row.status)) return null;
    const changed = { ...row, status: 'CANCELLED' as const, statusHistory: [...row.statusHistory, { status: 'CANCELLED' as const, at }] };
    this.orders.set(orderId, changed);
    return structuredClone(changed);
  }
}

async function withServer<T>(handler: (baseUrl: string) => Promise<T>, repository = new MemoryRepository(), userRows: AuthenticatedUser[] = [makeUser('111111111111111111111111')], createEvalUser?: AppDependencies['createEvalUser']) {
  const users = new Map(userRows.map(user => [user.id, user]));
  const app = createApp({ repository, userLookup: async id => users.get(id) ?? null, createEvalUser });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try { return await handler(baseUrl); }
  finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}

function bearer(userId = '111111111111111111111111') { return { authorization: `Bearer ${issueAccessToken(userId)}` }; }
async function json(response: Response) { return response.json() as Promise<Record<string, any>>; }

test('restaurant search and menu return source records; invalid filters fail validation', async () => {
  await withServer(async base => {
    const response = await fetch(`${base}/api/restaurants?city=bengaluru&open=true&minRating=4`);
    assert.equal(response.status, 200);
    const body = await json(response);
    assert.ok((body.restaurants as RestaurantInput[]).some(row => row.id === 'R001'));
    const menu = await fetch(`${base}/api/restaurants/R001/menu`);
    assert.equal(menu.status, 200);
    assert.equal(((await json(menu)).restaurant as RestaurantInput).id, 'R001');
    assert.equal((await fetch(`${base}/api/restaurants?minRating=6`)).status, 400);
    assert.equal((await fetch(`${base}/api/restaurants/nope/menu`)).status, 400);
  });
});

test('cart endpoints require JWT, validate input, compute current prices, remove and clear items', async () => {
  await withServer(async base => {
    assert.equal((await fetch(`${base}/api/cart`)).status, 401);
    const add = await fetch(`${base}/api/cart/items`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ dishId: 'D0003', quantity: 2, price: 1 }) });
    assert.equal(add.status, 400);
    const added = await fetch(`${base}/api/cart/items`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ dishId: 'D0003', quantity: 2 }) });
    assert.equal(added.status, 200);
    const cart = await json(added);
    assert.equal(cart.total, (dishes.find(dish => dish.id === 'D0003')!.price) * 2);
    assert.equal((await fetch(`${base}/api/cart/items/D0003`, { method: 'DELETE', headers: bearer() })).status, 200);
    assert.equal((await fetch(`${base}/api/cart/items/D0003`, { method: 'DELETE', headers: bearer() })).status, 404);
    const cleared = await fetch(`${base}/api/cart`, { method: 'DELETE', headers: bearer() });
    assert.equal((await json(cleared)).total, 0);
    assert.equal((await fetch(`${base}/api/cart/items`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ dishId: 'D0003', quantity: 0 }) })).status, 400);
  });
});

test('cart is isolated per authenticated user', async () => {
  const users = [makeUser('111111111111111111111111'), makeUser('222222222222222222222222')];
  await withServer(async base => {
    await fetch(`${base}/api/cart/items`, { method: 'POST', headers: { ...bearer(users[0]!.id), 'content-type': 'application/json' }, body: JSON.stringify({ dishId: 'D0003' }) });
    const second = await fetch(`${base}/api/cart`, { headers: bearer(users[1]!.id) });
    assert.equal((await json(second)).itemCount, 0);
  }, new MemoryRepository(), users);
});

test('diet and allergen restrictions are enforced when adding cart items', async () => {
  const cases: Array<{ user: AuthenticatedUser; dishId: string; code: string }> = [
    { user: makeUser('111111111111111111111111', { diet: 'veg' }), dishId: 'D0002', code: 'DIET_RESTRICTION' },
    { user: makeUser('111111111111111111111111', { diet: 'jain' }), dishId: 'D0001', code: 'DIET_RESTRICTION' },
    { user: makeUser('111111111111111111111111', { diet: 'eggetarian' }), dishId: 'D0002', code: 'DIET_RESTRICTION' },
    { user: makeUser('111111111111111111111111', { allergens: ['peanut'] }), dishId: 'D0010', code: 'ALLERGEN_RESTRICTION' }
  ];
  for (const scenario of cases) {
    await withServer(async base => {
      const response = await fetch(`${base}/api/cart/items`, { method: 'POST', headers: { ...bearer(scenario.user.id), 'content-type': 'application/json' }, body: JSON.stringify({ dishId: scenario.dishId }) });
      assert.equal(response.status, 409);
      assert.equal((await json(response)).error, scenario.code);
    }, new MemoryRepository(), [scenario.user]);
  }
});

test('closed restaurants cannot accept cart items', async () => {
  const restaurant = makeUser('111111111111111111111111');
  await withServer(async base => {
    const response = await fetch(`${base}/api/cart/items`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ dishId: closedDish.id }) });
    assert.equal(response.status, 409);
    assert.equal((await json(response)).error, 'RESTAURANT_CLOSED');
  }, new MemoryRepository(), [restaurant]);
});

test('preview applies budget to the full multi-item cart total', async () => {
  const owner = makeUser('111111111111111111111111', { defaultBudget: 500, allergens: [] });
  await withServer(async base => {
    for (const dishId of ['D0003', 'D0010']) {
      const response = await fetch(`${base}/api/cart/items`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ dishId }) });
      assert.equal(response.status, 200);
    }
    const preview = await fetch(`${base}/api/orders/preview`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({}) });
    assert.equal((await json(preview)).error, 'BUDGET_EXCEEDED');
  }, new MemoryRepository(), [owner]);
});

test('preview enforces budget and generates an owned, expiring confirmation for placement', async () => {
  const owner = makeUser('111111111111111111111111', { defaultBudget: 500 });
  const other = makeUser('222222222222222222222222');
  const repo = new MemoryRepository();
  await withServer(async base => {
    await fetch(`${base}/api/cart/items`, { method: 'POST', headers: { ...bearer(owner.id), 'content-type': 'application/json' }, body: JSON.stringify({ dishId: 'D0003' }) });
    const tooLow = await fetch(`${base}/api/orders/preview`, { method: 'POST', headers: { ...bearer(owner.id), 'content-type': 'application/json' }, body: JSON.stringify({ budget: 200 }) });
    assert.equal((await json(tooLow)).error, 'BUDGET_EXCEEDED');
    const preview = await fetch(`${base}/api/orders/preview`, { method: 'POST', headers: { ...bearer(owner.id), 'content-type': 'application/json' }, body: JSON.stringify({}) });
    assert.equal(preview.status, 201);
    const details = await json(preview);
    const confirmationId = String(details.confirmationId);
    assert.match(confirmationId, /^[a-f0-9]{64}$/);
    const denied = await fetch(`${base}/api/orders`, { method: 'POST', headers: { ...bearer(other.id), 'content-type': 'application/json' }, body: JSON.stringify({ confirmationId }) });
    assert.equal(denied.status, 404);
    const placed = await fetch(`${base}/api/orders`, { method: 'POST', headers: { ...bearer(owner.id), 'content-type': 'application/json' }, body: JSON.stringify({ confirmationId }) });
    assert.equal(placed.status, 201);
    const order = (await json(placed)).order as OrderRecord;
    assert.equal(order.total, dishes.find(dish => dish.id === 'D0003')!.price);
    assert.equal(order.items[0]?.name, dishes.find(dish => dish.id === 'D0003')!.name);
    assert.equal((await fetch(`${base}/api/orders/${order.id}`, { headers: bearer(owner.id) })).status, 200);
    assert.equal((await fetch(`${base}/api/orders/${order.id}`, { headers: bearer(other.id) })).status, 404);
    const replay = await fetch(`${base}/api/orders`, { method: 'POST', headers: { ...bearer(owner.id), 'content-type': 'application/json' }, body: JSON.stringify({ confirmationId }) });
    assert.equal(replay.status, 409);
    assert.equal((await fetch(`${base}/api/orders/${order.id}/cancel`, { method: 'POST', headers: bearer(owner.id) })).status, 200);
  }, repo, [owner, other]);
});

test('cart changes invalidate a preview; expiry and high-value confirmations are enforced', async () => {
  const owner = makeUser('111111111111111111111111', { defaultBudget: 10_000 });
  const repo = new MemoryRepository();
  await withServer(async base => {
    await fetch(`${base}/api/cart/items`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ dishId: 'D0003' }) });
    const preview = await fetch(`${base}/api/orders/preview`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({}) });
    const oldId = String((await json(preview)).confirmationId);
    await fetch(`${base}/api/cart/items`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ dishId: 'D0001' }) });
    const stale = await fetch(`${base}/api/orders`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ confirmationId: oldId }) });
    assert.equal(stale.status, 409);
    await fetch(`${base}/api/cart`, { method: 'DELETE', headers: bearer() });
    const added = await fetch(`${base}/api/cart/items`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ dishId: 'D0001', quantity: 6 }) });
    assert.equal(added.status, 200);
    const highPreview = await fetch(`${base}/api/orders/preview`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({}) });
    const high = await json(highPreview);
    assert.equal(high.requiresRenewedConfirmation, true);
    const highId = String(high.confirmationId);
    const stored = repo.confirmations.get(highId)!;
    repo.confirmations.set(highId, { ...stored, expiresAt: new Date(Date.now() - 1_000) });
    const expired = await fetch(`${base}/api/orders`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ confirmationId: highId, confirmHighValue: true }) });
    assert.equal((await json(expired)).error, 'CONFIRMATION_INVALID');
    const refreshedPreview = await fetch(`${base}/api/orders/preview`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({}) });
    const refreshed = await json(refreshedPreview);
    const refreshedId = String(refreshed.confirmationId);
    const missingRenewal = await fetch(`${base}/api/orders`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ confirmationId: highId }) });
    assert.equal((await json(missingRenewal)).error, 'CONFIRMATION_INVALID');
    const needsRenewal = await fetch(`${base}/api/orders`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ confirmationId: refreshedId }) });
    assert.equal((await json(needsRenewal)).error, 'HIGH_VALUE_CONFIRMATION_REQUIRED');
    const accepted = await fetch(`${base}/api/orders`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ confirmationId: refreshedId, confirmHighValue: true }) });
    assert.equal(accepted.status, 201);
  }, repo, [owner]);
});

test('restaurant closure after cart creation is rechecked at preview', async () => {
  const repo = new MemoryRepository();
  await withServer(async base => {
    await fetch(`${base}/api/cart/items`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ dishId: 'D0003' }) });
    repo.restaurantRows.get('R001')!.is_open = false;
    const response = await fetch(`${base}/api/orders/preview`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({}) });
    assert.equal(response.status, 409);
    assert.equal((await json(response)).error, 'RESTAURANT_CLOSED');
  }, repo);
});

test('restaurant closure after preview is rechecked before placement', async () => {
  const repo = new MemoryRepository();
  await withServer(async base => {
    await fetch(`${base}/api/cart/items`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ dishId: 'D0003' }) });
    const preview = await fetch(`${base}/api/orders/preview`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({}) });
    const confirmationId = String((await json(preview)).confirmationId);
    repo.restaurantRows.get('R001')!.is_open = false;
    const placement = await fetch(`${base}/api/orders`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ confirmationId }) });
    assert.equal(placement.status, 409);
    assert.equal((await json(placement)).error, 'RESTAURANT_CLOSED');
  }, repo);
});

test('order cancellation is rejected after preparation begins', async () => {
  const repo = new MemoryRepository();
  await withServer(async base => {
    await fetch(`${base}/api/cart/items`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ dishId: 'D0003' }) });
    const preview = await fetch(`${base}/api/orders/preview`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({}) });
    const confirmationId = String((await json(preview)).confirmationId);
    const placement = await fetch(`${base}/api/orders`, { method: 'POST', headers: { ...bearer(), 'content-type': 'application/json' }, body: JSON.stringify({ confirmationId }) });
    const order = (await json(placement)).order as OrderRecord;
    repo.orders.set(order.id, { ...order, status: 'PREPARING' });
    const cancelled = await fetch(`${base}/api/orders/${order.id}/cancel`, { method: 'POST', headers: bearer() });
    assert.equal(cancelled.status, 409);
    assert.equal((await json(cancelled)).error, 'ORDER_NOT_CANCELLABLE');
  }, repo);
});

test('evaluation token endpoint creates a fresh user and issues a JWT', async () => {
  let created = 0;
  const issuedSubjects: string[] = [];
  await withServer(async base => {
    for (let index = 0; index < 2; index++) {
      const response = await fetch(`${base}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }) });
      assert.equal(response.status, 201);
      const token = String((await json(response)).token);
      const subject = verifyAccessToken(token);
      assert.ok(subject);
      issuedSubjects.push(subject);
    }
  }, new MemoryRepository(), [], async profile => {
    created++;
    return makeUser(String(created).padStart(24, '0'), { diet: profile.diet, allergens: profile.allergens, city: profile.city, defaultBudget: profile.budget });
  });
  assert.equal(created, 2);
  assert.notEqual(issuedSubjects[0], issuedSubjects[1]);
});

test('order lifecycle simulator progresses deterministically forward and enforces cancellation cutoff', async () => {
  const repo = new MemoryRepository();
  let now = new Date('2026-01-01T10:00:00Z');
  const service = new CommerceService(repo, { now: () => now }, 5 * 60_000, 60_000);
  const user = makeUser('111111111111111111111111');
  await service.addToCart(user, 'D0001', 1);
  const preview = await service.previewOrder(user, {});
  const placed = await service.placeOrder(user, preview.confirmationId);
  assert.equal(placed.status, 'PLACED');
  assert.equal(placed.estimatedDeliveryAt?.toISOString(), '2026-01-01T10:04:00.000Z');

  now = new Date('2026-01-01T10:01:05Z');
  const accepted = await service.getOrder(user, placed.id);
  assert.equal(accepted.status, 'ACCEPTED');

  now = new Date('2026-01-01T10:02:10Z');
  const preparing = await service.getOrder(user, placed.id);
  assert.equal(preparing.status, 'PREPARING');
  await assert.rejects(() => service.cancelOrder(user, placed.id), (err: unknown) => err instanceof AppError && err.code === 'ORDER_NOT_CANCELLABLE');

  now = new Date('2026-01-01T10:01:00Z'); // Clock moving backward must not regress status.
  assert.equal((await service.getOrder(user, placed.id)).status, 'PREPARING');

  now = new Date('2026-01-01T10:04:30Z');
  const delivered = await service.getOrder(user, placed.id);
  assert.equal(delivered.status, 'DELIVERED');
  assert.deepEqual(delivered.statusHistory.map(h => h.status), ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']);
});

test('CORS allows configured FRONTEND_URL and local dev origins while rejecting disallowed origins without wildcard', async () => {
  const repo = new MemoryRepository();
  const app = createApp({ repository: repo, allowedOrigins: ['https://twiggy-genie.vercel.app'] });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const allowedPreflight = await fetch(`${baseUrl}/api/chat`, {
      method: 'OPTIONS',
      headers: { origin: 'https://twiggy-genie.vercel.app', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' }
    });
    assert.equal(allowedPreflight.status, 204);
    assert.equal(allowedPreflight.headers.get('access-control-allow-origin'), 'https://twiggy-genie.vercel.app');
    assert.match(allowedPreflight.headers.get('access-control-allow-headers') ?? '', /Authorization/);

    const localGet = await fetch(`${baseUrl}/api/restaurants`, { headers: { origin: 'http://localhost:5173' } });
    assert.equal(localGet.status, 200);
    assert.equal(localGet.headers.get('access-control-allow-origin'), 'http://localhost:5173');

    const disallowedPreflight = await fetch(`${baseUrl}/api/chat`, {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example.com', 'access-control-request-method': 'POST' }
    });
    assert.equal(disallowedPreflight.status, 403);
    assert.equal(disallowedPreflight.headers.get('access-control-allow-origin'), null);

    const disallowedGet = await fetch(`${baseUrl}/api/restaurants`, { headers: { origin: 'https://evil.example.com' } });
    assert.equal(disallowedGet.headers.get('access-control-allow-origin'), null);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
});
