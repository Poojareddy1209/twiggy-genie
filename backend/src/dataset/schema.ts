import { z } from 'zod';
import { ALLERGENS, DIETARY_CLASSIFICATIONS } from '../models/Dish.js';

export const restaurantInputSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  rating: z.number().finite().min(0).max(5),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4)
}).strict();

export const dishInputSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(DIETARY_CLASSIFICATIONS),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.enum(ALLERGENS)),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().finite().min(0).max(5)
}).strict();

export type RestaurantInput = z.infer<typeof restaurantInputSchema>;
export type DishInput = z.infer<typeof dishInputSchema>;

export interface DatasetInput {
  restaurants: unknown[];
  dishes: unknown[];
}

export interface ValidationIssue {
  record: 'restaurant' | 'dish' | 'dataset';
  id?: string;
  message: string;
}

export interface ValidatedDataset {
  restaurants: RestaurantInput[];
  dishes: DishInput[];
  issues: ValidationIssue[];
}

export interface ValidationOptions {
  expectedRestaurantCount?: number;
  expectedDishCount?: number;
  expectedDishesPerRestaurant?: number;
}

export function validateDataset(input: DatasetInput, options: ValidationOptions = {}): ValidatedDataset {
  const issues: ValidationIssue[] = [];
  const restaurants: RestaurantInput[] = [];
  const dishes: DishInput[] = [];
  const restaurantIds = new Set<string>();
  const dishIds = new Set<string>();

  input.restaurants.forEach((row, index) => {
    const parsed = restaurantInputSchema.safeParse(row);
    if (!parsed.success) {
      issues.push({ record: 'restaurant', id: getId(row), message: `row ${index + 1}: ${parsed.error.issues.map(i => `${i.path.join('.') || '(record)'} ${i.message}`).join('; ')}` });
      return;
    }
    if (restaurantIds.has(parsed.data.id)) issues.push({ record: 'restaurant', id: parsed.data.id, message: 'duplicate restaurant id' });
    restaurantIds.add(parsed.data.id);
    restaurants.push(parsed.data);
  });

  input.dishes.forEach((row, index) => {
    const parsed = dishInputSchema.safeParse(row);
    if (!parsed.success) {
      issues.push({ record: 'dish', id: getId(row), message: `row ${index + 1}: ${parsed.error.issues.map(i => `${i.path.join('.') || '(record)'} ${i.message}`).join('; ')}` });
      return;
    }
    if (dishIds.has(parsed.data.id)) issues.push({ record: 'dish', id: parsed.data.id, message: 'duplicate dish id' });
    dishIds.add(parsed.data.id);
    dishes.push(parsed.data);
  });

  const dishCounts = new Map<string, number>();
  for (const dish of dishes) {
    if (!restaurantIds.has(dish.restaurant_id)) issues.push({ record: 'dish', id: dish.id, message: `missing restaurant reference ${dish.restaurant_id}` });
    dishCounts.set(dish.restaurant_id, (dishCounts.get(dish.restaurant_id) ?? 0) + 1);
  }
  for (const restaurant of restaurants) {
    const count = dishCounts.get(restaurant.id) ?? 0;
    if (count === 0) issues.push({ record: 'restaurant', id: restaurant.id, message: 'restaurant has no dishes' });
    if (options.expectedDishesPerRestaurant !== undefined && count !== options.expectedDishesPerRestaurant) {
      issues.push({ record: 'restaurant', id: restaurant.id, message: `expected ${options.expectedDishesPerRestaurant} dishes, found ${count}` });
    }
  }

  if (options.expectedRestaurantCount !== undefined && input.restaurants.length !== options.expectedRestaurantCount) {
    issues.push({ record: 'dataset', message: `expected ${options.expectedRestaurantCount} restaurants, found ${input.restaurants.length}` });
  }
  if (options.expectedDishCount !== undefined && input.dishes.length !== options.expectedDishCount) {
    issues.push({ record: 'dataset', message: `expected ${options.expectedDishCount} dishes, found ${input.dishes.length}` });
  }
  return { restaurants, dishes, issues };
}

function getId(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || !('id' in value)) return undefined;
  return typeof value.id === 'string' ? value.id : undefined;
}
