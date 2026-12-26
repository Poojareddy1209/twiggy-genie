import { env } from '../backend/src/config/env.js';
import { validateDataset } from '../backend/src/dataset/schema.js';
import { readDataset } from './dataset-files.js';

try {
  const input = await readDataset();
  const result = validateDataset(input, { expectedRestaurantCount: 120, expectedDishCount: 3000, expectedDishesPerRestaurant: 25 });
  if (result.issues.length) {
    console.error(`Dataset invalid: ${result.issues.length} issue(s)`);
    for (const issue of result.issues) console.error(`${issue.record}${issue.id ? ` ${issue.id}` : ''}: ${issue.message}`);
    process.exitCode = 1;
  } else {
    console.log(`Dataset valid: ${result.restaurants.length} restaurants, ${result.dishes.length} dishes, 25 dishes per restaurant.`);
  }
} catch (error) {
  console.error(`Dataset validation failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
