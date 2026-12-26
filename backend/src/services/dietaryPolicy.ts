import type { AuthenticatedUser } from '../auth/types.js';
import type { DishInput } from '../dataset/schema.js';

export function dietaryRestriction(user: AuthenticatedUser, dish: DishInput): boolean {
  if (user.diet === 'jain' && !dish.jain_friendly) return true;
  if (user.diet === 'veg' && dish.veg_type !== 'veg') return true;
  if (user.diet === 'eggetarian' && dish.veg_type === 'nonveg') return true;
  return false;
}

export function allergenRestriction(user: AuthenticatedUser, dish: DishInput): boolean {
  return dish.allergens.some(value => user.allergens.includes(value));
}

export function isDishCompatible(user: AuthenticatedUser, dish: DishInput): boolean {
  return !dietaryRestriction(user, dish) && !allergenRestriction(user, dish);
}
