import assert from 'node:assert/strict';
import { createApp } from '../backend/src/app.js';
import { env } from '../backend/src/config/env.js';
import { verifyAccessToken } from '../backend/src/auth/jwt.js';
import { connectDatabase, disconnectDatabase } from '../backend/src/db/connect.js';
import { User } from '../backend/src/models/User.js';

let server: ReturnType<ReturnType<typeof createApp>['listen']> | undefined;
let testUserId: string | undefined;

try {
  await connectDatabase(env.MONGODB_URI);
  const app = createApp();
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server!.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('API test listener did not bind to a TCP port');
  const base = `http://127.0.0.1:${address.port}`;

  const restaurantResponse = await fetch(`${base}/api/restaurants?city=Bengaluru&open=true&minRating=0`);
  assert.equal(restaurantResponse.status, 200);
  const restaurantBody = await restaurantResponse.json() as { restaurants: Array<{ id: string }> };
  assert.ok(restaurantBody.restaurants.length > 0, 'expected at least one open Bengaluru restaurant');
  const restaurantId = restaurantBody.restaurants[0]!.id;

  const menuResponse = await fetch(`${base}/api/restaurants/${restaurantId}/menu`);
  assert.equal(menuResponse.status, 200);
  const menuBody = await menuResponse.json() as { dishes: unknown[] };
  assert.equal(menuBody.dishes.length, 25);

  if (env.NODE_ENV === 'production') throw new Error('Live auth smoke check requires non-production NODE_ENV');
  const tokenResponse = await fetch(`${base}/api/eval/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1_000 })
  });
  assert.equal(tokenResponse.status, 201);
  const tokenBody = await tokenResponse.json() as { token: string };
  testUserId = verifyAccessToken(tokenBody.token) ?? undefined;
  assert.ok(testUserId, 'evaluation token should have a user subject');

  const cartResponse = await fetch(`${base}/api/cart`, { headers: { authorization: `Bearer ${tokenBody.token}` } });
  assert.equal(cartResponse.status, 200);
  const cartBody = await cartResponse.json() as { total: number; itemCount: number };
  assert.equal(cartBody.total, 0);
  assert.equal(cartBody.itemCount, 0);
  console.log(JSON.stringify({ restaurantsFound: restaurantBody.restaurants.length, menuDishes: menuBody.dishes.length, jwtProtectedCartStatus: cartResponse.status, temporaryUserCleanedUp: true }));
} catch (error) {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : 'Commerce API smoke check failed');
  process.exitCode = 1;
} finally {
  if (testUserId) await User.deleteOne({ _id: testUserId });
  if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
  await disconnectDatabase();
}
