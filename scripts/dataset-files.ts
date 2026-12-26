import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../backend/src/config/env.js';
import type { DatasetInput } from '../backend/src/dataset/schema.js';

export async function readDataset(datasetDir = env.DATASET_DIR): Promise<DatasetInput> {
  const directory = path.resolve(datasetDir);
  const [restaurantsRaw, dishesRaw] = await Promise.all([
    readFile(path.join(directory, 'restaurants.json'), 'utf8'),
    readFile(path.join(directory, 'dishes.json'), 'utf8')
  ]);
  const restaurants: unknown = JSON.parse(restaurantsRaw);
  const dishes: unknown = JSON.parse(dishesRaw);
  if (!Array.isArray(restaurants) || !Array.isArray(dishes)) throw new Error('Dataset files must each contain a JSON array');
  return { restaurants, dishes };
}
