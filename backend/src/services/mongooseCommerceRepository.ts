import { Types } from 'mongoose';
import { Cart } from '../models/Cart.js';
import { Confirmation } from '../models/Confirmation.js';
import { Dish } from '../models/Dish.js';
import { Order } from '../models/Order.js';
import { Restaurant } from '../models/Restaurant.js';
import type { CommerceRepository, ConfirmationRecord, OrderRecord, OrderStatus, RestaurantFilters, CartLine, CartRecord } from './commerceRepository.js';
import type { DishInput, RestaurantInput } from '../dataset/schema.js';
import type { DeliveryAddress } from '../auth/types.js';

const restaurantFields = 'id name city cuisine description lat lng rating open_hours is_open price_band';
const dishFields = 'id restaurant_id name veg_type jain_friendly spice_level allergens price prep_minutes rating';

export const mongooseCommerceRepository: CommerceRepository = {
  async listRestaurants(filters: RestaurantFilters) {
    const query: Record<string, unknown> = {};
    if (filters.city) query.city = new RegExp(`^${escapeRegex(filters.city)}$`, 'i');
    if (filters.cuisine) query.cuisine = new RegExp(escapeRegex(filters.cuisine), 'i');
    if (filters.isOpen !== undefined) query.is_open = filters.isOpen;
    if (filters.minRating !== undefined) query.rating = { $gte: filters.minRating };
    return Restaurant.find(query).select(restaurantFields).sort({ rating: -1, id: 1 }).lean<RestaurantInput[]>();
  },
  async getRestaurant(id: string) {
    return Restaurant.findOne({ id }).select(restaurantFields).lean<RestaurantInput>();
  },
  async getDishesByRestaurant(restaurantId: string) {
    return Dish.find({ restaurant_id: restaurantId }).select(dishFields).sort({ id: 1 }).lean<DishInput[]>();
  },
  async getDishes(ids: string[]) {
    return Dish.find({ id: { $in: ids } }).select(dishFields).lean<DishInput[]>();
  },
  async getCart(userId: string) {
    const row = await Cart.findOne({ userId }).lean();
    return row ? { userId, items: row.items.map(item => ({ dishId: item.dishId, quantity: item.quantity })), revision: row.revision } : null;
  },
  async replaceCart(userId: string, items: CartLine[]) {
    const row = await Cart.findOneAndUpdate(
      { userId },
      { $set: { items }, $inc: { revision: 1 }, $setOnInsert: { userId } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    ).lean();
    return { userId, items: row!.items.map(item => ({ dishId: item.dishId, quantity: item.quantity })), revision: row!.revision };
  },
  async invalidateConfirmations(userId: string, at: Date) {
    await Confirmation.updateMany({ userId, consumedAt: null, invalidatedAt: null }, { $set: { invalidatedAt: at } });
  },
  async createConfirmation(record: ConfirmationRecord) {
    await Confirmation.create(record);
  },
  async getConfirmation(confirmationId: string, userId: string) {
    const row = await Confirmation.findOne({ confirmationId, userId }).lean();
    if (!row) return null;
    return {
      confirmationId: row.confirmationId,
      userId,
      cartRevision: row.cartRevision,
      cartHash: row.cartHash,
      total: row.total,
      budget: row.budget ?? undefined,
      deliveryAddress: row.deliveryAddress as DeliveryAddress,
      expiresAt: row.expiresAt,
      consumedAt: row.consumedAt,
      invalidatedAt: row.invalidatedAt
    };
  },
  async consumeConfirmation(confirmationId: string, userId: string, at: Date) {
    const row = await Confirmation.findOneAndUpdate(
      { confirmationId, userId, consumedAt: null, invalidatedAt: null, expiresAt: { $gt: at } },
      { $set: { consumedAt: at } },
      { returnDocument: 'after' }
    ).select('_id').lean();
    return Boolean(row);
  },
  async createOrder(record) {
    const row = await Order.create(record);
    return mapOrder(row.toObject());
  },
  async getOrder(orderId: string, userId: string) {
    if (!Types.ObjectId.isValid(orderId)) return null;
    const row = await Order.findOne({ _id: orderId, userId }).lean();
    return row ? mapOrder(row) : null;
  },
  async advanceOrderStatus(orderId: string, userId: string, fromStatus: OrderStatus, toStatus: OrderStatus, appendedHistory: Array<{ status: OrderStatus; at: Date }>) {
    if (!Types.ObjectId.isValid(orderId)) return null;
    const row = await Order.findOneAndUpdate(
      { _id: orderId, userId, status: fromStatus },
      { $set: { status: toStatus }, $push: { statusHistory: { $each: appendedHistory } } },
      { returnDocument: 'after' }
    ).lean();
    return row ? mapOrder(row) : null;
  },
  async cancelOrder(orderId: string, userId: string, at: Date) {
    if (!Types.ObjectId.isValid(orderId)) return null;
    const row = await Order.findOneAndUpdate(
      { _id: orderId, userId, status: { $in: ['PLACED', 'ACCEPTED'] } },
      { $set: { status: 'CANCELLED' }, $push: { statusHistory: { status: 'CANCELLED', at } } },
      { returnDocument: 'after' }
    ).lean();
    return row ? mapOrder(row) : null;
  }
};

function mapOrder(row: Record<string, any>): OrderRecord {
  return {
    id: String(row._id),
    userId: String(row.userId),
    items: row.items,
    subtotal: row.subtotal,
    total: row.total,
    currency: row.currency,
    status: row.status,
    deliveryAddress: row.deliveryAddress,
    estimatedDeliveryAt: row.estimatedDeliveryAt,
    statusHistory: row.statusHistory,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
