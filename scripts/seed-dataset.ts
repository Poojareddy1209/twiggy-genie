import { env } from '../backend/src/config/env.js';
import { connectDatabase, disconnectDatabase, safeErrorDetails } from '../backend/src/db/connect.js';
import { importValidatedDataset } from '../backend/src/dataset/importer.js';
import { mongooseDatasetRepository } from '../backend/src/dataset/mongooseRepository.js';
import { validateDataset } from '../backend/src/dataset/schema.js';
import { logger } from '../backend/src/config/logger.js';
import { readDataset } from './dataset-files.js';

const dryRun = process.argv.includes('--dry-run');
try {
  const input = await readDataset();
  const dataset = validateDataset(input, { expectedRestaurantCount: 120, expectedDishCount: 3000, expectedDishesPerRestaurant: 25 });
  if (dataset.issues.length) {
    for (const issue of dataset.issues) logger.error({ ...issue }, 'Invalid dataset record');
    throw new Error(`Refusing import: ${dataset.issues.length} validation issue(s)`);
  }
  logger.info({ restaurants: dataset.restaurants.length, dishes: dataset.dishes.length, dryRun }, 'Dataset validation passed');
  if (dryRun) {
    const result = await importValidatedDataset(dataset, undefined, true);
    logger.info(result, 'Dry run complete; database was not changed');
  } else {
    await connectDatabase(env.MONGODB_URI);
    const result = await importValidatedDataset(dataset, mongooseDatasetRepository);
    logger.info(result, 'Dataset import complete');
  }
} catch (error) {
  logger.error({ error: safeErrorDetails(error) }, 'Dataset seed failed');
  process.exitCode = 1;
} finally {
  if (!dryRun) await disconnectDatabase();
}
