import type { DishInput, RestaurantInput, ValidatedDataset } from './schema.js';

export interface DatasetRepository {
  readRestaurants(ids: string[]): Promise<RestaurantInput[]>;
  readDishes(ids: string[]): Promise<DishInput[]>;
  insertRestaurants(records: RestaurantInput[]): Promise<void>;
  insertDishes(records: DishInput[]): Promise<void>;
  countRestaurants(): Promise<number>;
  countDishes(): Promise<number>;
  countDishesByRestaurant(): Promise<Map<string, number>>;
}

export interface ImportResult {
  dryRun: boolean;
  restaurants: number;
  dishes: number;
}

export async function importValidatedDataset(dataset: ValidatedDataset, repository: DatasetRepository | undefined, dryRun = false): Promise<ImportResult> {
  if (dataset.issues.length) throw new Error(`Dataset validation failed with ${dataset.issues.length} issue(s)`);
  if (!dryRun && !repository) throw new Error('A database repository is required unless dry-run is enabled');
  if (dryRun) return { dryRun: true, restaurants: dataset.restaurants.length, dishes: dataset.dishes.length };

  const [existingRestaurants, existingDishes] = await Promise.all([
    repository!.readRestaurants(dataset.restaurants.map(record => record.id)),
    repository!.readDishes(dataset.dishes.map(record => record.id))
  ]);
  assertExistingRecordsMatch(dataset.restaurants, existingRestaurants, 'restaurant');
  assertExistingRecordsMatch(dataset.dishes, existingDishes, 'dish');
  const existingRestaurantIds = new Set(existingRestaurants.map(record => record.id));
  const existingDishIds = new Set(existingDishes.map(record => record.id));
  const missingRestaurants = dataset.restaurants.filter(record => !existingRestaurantIds.has(record.id));
  const missingDishes = dataset.dishes.filter(record => !existingDishIds.has(record.id));
  if (missingRestaurants.length) await repository!.insertRestaurants(missingRestaurants);
  if (missingDishes.length) await repository!.insertDishes(missingDishes);
  const [restaurantCount, dishCount, perRestaurant] = await Promise.all([
    repository!.countRestaurants(), repository!.countDishes(), repository!.countDishesByRestaurant()
  ]);
  if (restaurantCount !== dataset.restaurants.length) throw new Error(`Database contains ${restaurantCount} restaurants; expected ${dataset.restaurants.length}`);
  if (dishCount !== dataset.dishes.length) throw new Error(`Database contains ${dishCount} dishes; expected ${dataset.dishes.length}`);
  const badGroups = [...perRestaurant].filter(([, count]) => count !== 25);
  if (badGroups.length) throw new Error(`Database dish relationship check failed: ${badGroups.slice(0, 10).map(([id, count]) => `${id}=${count}`).join(', ')}`);
  return { dryRun: false, restaurants: restaurantCount, dishes: dishCount };
}

function assertExistingRecordsMatch<T extends { id: string }>(source: T[], existing: T[], kind: 'restaurant' | 'dish'): void {
  const sourceById = new Map(source.map(record => [record.id, record]));
  for (const stored of existing) {
    const expected = sourceById.get(stored.id);
    if (expected && JSON.stringify(expected) !== JSON.stringify(stored)) {
      throw new Error(`Existing ${kind} ${stored.id} differs from the source dataset; refusing to overwrite it`);
    }
  }
}
