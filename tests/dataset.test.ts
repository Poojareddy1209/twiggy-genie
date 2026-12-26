import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDataset } from '../backend/src/dataset/schema.js';
import { importValidatedDataset, type DatasetRepository } from '../backend/src/dataset/importer.js';
import { readDataset } from '../scripts/dataset-files.js';
import { connectDatabase } from '../backend/src/db/connect.js';
import { parseEnvironment } from '../backend/src/config/env.js';
import { safeErrorDetails } from '../backend/src/db/connect.js';

test('validates the complete supplied restaurant and dish dataset', async () => {
  const source = await readDataset();
  const checked = validateDataset(source, { expectedRestaurantCount: 120, expectedDishCount: 3000, expectedDishesPerRestaurant: 25 });
  assert.deepEqual(checked.issues, []);
  assert.equal(checked.restaurants.length, 120);
  assert.equal(checked.dishes.length, 3000);
});

test('preserves source IDs and allergen arrays', async () => {
  const source = await readDataset();
  const checked = validateDataset(source, { expectedRestaurantCount: 120, expectedDishCount: 3000, expectedDishesPerRestaurant: 25 });
  assert.equal(checked.restaurants[0]?.id, 'R001');
  assert.equal(checked.dishes[0]?.id, 'D0001');
  assert.deepEqual(checked.dishes.find(dish => dish.id === 'D0003')?.allergens, ['gluten', 'tree_nut']);
});

test('rejects duplicate IDs and broken restaurant references', () => {
  const restaurant = { id: 'R001', name: 'A', city: 'X', cuisine: 'Y', description: '', lat: 0, lng: 0, rating: 4, open_hours: '10:00-23:00', is_open: true, price_band: 1 };
  const dish = { id: 'D0001', restaurant_id: 'R001', name: 'A', veg_type: 'veg', jain_friendly: true, spice_level: 1, allergens: [], price: 100, prep_minutes: 10, rating: 4 };
  const result = validateDataset({ restaurants: [restaurant, restaurant], dishes: [{ ...dish, restaurant_id: 'R999' }] });
  assert.ok(result.issues.some(issue => issue.message.includes('duplicate restaurant id')));
  assert.ok(result.issues.some(issue => issue.message.includes('missing restaurant reference')));
});

test('reports invalid fields without correcting source values', () => {
  const restaurant = { id: 'R001', name: 'A', city: 'X', cuisine: 'Y', description: '', lat: 0, lng: 0, rating: 8, open_hours: '10:00-23:00', is_open: true, price_band: 1 };
  const dish = { id: 'D0001', restaurant_id: 'R001', name: 'A', veg_type: 'fish', jain_friendly: true, spice_level: 1, allergens: 'peanut', price: -1, prep_minutes: 10, rating: 4 };
  const result = validateDataset({ restaurants: [restaurant], dishes: [dish] });
  assert.ok(result.issues.some(issue => issue.message.includes('rating')));
  assert.ok(result.issues.some(issue => issue.message.includes('veg_type')));
  assert.ok(result.issues.some(issue => issue.message.includes('allergens')));
  assert.ok(result.issues.some(issue => issue.message.includes('price')));
  assert.equal(result.dishes.length, 0);
});

test('dry run validates and reports counts without requiring a database', async () => {
  const source = await readDataset();
  const checked = validateDataset(source, { expectedRestaurantCount: 120, expectedDishCount: 3000, expectedDishesPerRestaurant: 25 });
  const result = await importValidatedDataset(checked, undefined, true);
  assert.deepEqual(result, { dryRun: true, restaurants: 120, dishes: 3000 });
});

test('import inserts missing records once and verifies relationships on rerun', async () => {
  const source = await readDataset();
  const checked = validateDataset(source, { expectedRestaurantCount: 120, expectedDishCount: 3000, expectedDishesPerRestaurant: 25 });
  const storedRestaurants = new Map<string, (typeof checked.restaurants)[number]>();
  const storedDishes = new Map<string, (typeof checked.dishes)[number]>();
  const inserted: string[] = [];
  const repository: DatasetRepository = {
    async readRestaurants(ids) { return ids.flatMap(id => storedRestaurants.has(id) ? [storedRestaurants.get(id)!] : []); },
    async readDishes(ids) { return ids.flatMap(id => storedDishes.has(id) ? [storedDishes.get(id)!] : []); },
    async insertRestaurants(rows) { inserted.push(`restaurants:${rows.length}`); rows.forEach(row => storedRestaurants.set(row.id, row)); },
    async insertDishes(rows) { inserted.push(`dishes:${rows.length}`); rows.forEach(row => storedDishes.set(row.id, row)); },
    async countRestaurants() { return storedRestaurants.size; },
    async countDishes() { return storedDishes.size; },
    async countDishesByRestaurant() {
      const counts = new Map<string, number>();
      for (const dish of storedDishes.values()) counts.set(dish.restaurant_id, (counts.get(dish.restaurant_id) ?? 0) + 1);
      return counts;
    }
  };
  const first = await importValidatedDataset(checked, repository);
  const second = await importValidatedDataset(checked, repository);
  assert.equal(first.restaurants, 120);
  assert.equal(second.dishes, 3000);
  assert.deepEqual(inserted, ['restaurants:120', 'dishes:3000']);
});

test('existing records that differ from source are not overwritten', async () => {
  const source = await readDataset();
  const checked = validateDataset(source, { expectedRestaurantCount: 120, expectedDishCount: 3000, expectedDishesPerRestaurant: 25 });
  const repository: DatasetRepository = {
    async readRestaurants(ids) { return ids[0] === 'R001' ? [{ ...checked.restaurants[0]!, name: 'changed' }] : []; },
    async readDishes() { return []; },
    async insertRestaurants() { assert.fail('must not insert after detecting changed source record'); },
    async insertDishes() { assert.fail('must not insert after detecting changed source record'); },
    async countRestaurants() { return 0; },
    async countDishes() { return 0; },
    async countDishesByRestaurant() { return new Map(); }
  };
  await assert.rejects(importValidatedDataset(checked, repository), /Existing restaurant R001 differs/);
});

test('database connection failures are surfaced to the caller', async () => {
  await assert.rejects(connectDatabase('not-a-mongodb-uri'), /Invalid scheme|mongodb/i);
});

test('environment configuration requires MONGODB_URI and does not default to localhost', () => {
  assert.throws(() => parseEnvironment({ NODE_ENV: 'test' }, 'project-root/.env'), /MONGODB_URI is required.*project-root/);
  const parsed = parseEnvironment({ MONGODB_URI: 'mongodb://localhost/twiggy_genie', JWT_SECRET: 'a'.repeat(32), GEMINI_FALLBACK_MODELS: ' fallback-a, fallback-b,fallback-a ' });
  assert.deepEqual(parsed.GEMINI_FALLBACK_MODELS, ['fallback-a', 'fallback-b']);
});

test('connection error summaries redact complete MongoDB URIs and credentials', () => {
  const details = safeErrorDetails(new Error('failed mongodb+srv://private-user:private-password@secret-host/db?retry=true connect'));
  assert.doesNotMatch(details.message, /private-user|private-password|secret-host/);
  assert.match(details.message, /\[redacted MongoDB URI\]/);
});
