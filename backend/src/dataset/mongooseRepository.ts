import { Dish } from '../models/Dish.js';
import { Restaurant } from '../models/Restaurant.js';
import type { DatasetRepository } from './importer.js';
import type { DishInput, RestaurantInput } from './schema.js';

export const mongooseDatasetRepository: DatasetRepository = {
  async readRestaurants(ids: string[]) {
    return Restaurant.find({ id: { $in: ids } }).select('-_id id name city cuisine description lat lng rating open_hours is_open price_band').lean<RestaurantInput[]>();
  },
  async readDishes(ids: string[]) {
    return Dish.find({ id: { $in: ids } }).select('-_id id restaurant_id name veg_type jain_friendly spice_level allergens price prep_minutes rating').lean<DishInput[]>();
  },
  async insertRestaurants(records: RestaurantInput[]) {
    if (records.length) await Restaurant.insertMany(records, { ordered: true });
  },
  async insertDishes(records: DishInput[]) {
    if (records.length) await Dish.insertMany(records, { ordered: true });
  },
  countRestaurants: () => Restaurant.countDocuments(),
  countDishes: () => Dish.countDocuments(),
  async countDishesByRestaurant() {
    const rows = await Dish.aggregate<{ _id: string; count: number }>([{ $group: { _id: '$restaurant_id', count: { $sum: 1 } } }]);
    return new Map(rows.map(row => [row._id, row.count]));
  }
};
