import type { AuthenticatedUser, DeliveryAddress } from '../auth/types.js';
import type { DishInput, RestaurantInput } from '../dataset/schema.js';

export interface CartLine {
  dishId: string;
  quantity: number;
}

export interface CartRecord {
  userId: string;
  items: CartLine[];
  revision: number;
}

export interface ConfirmationRecord {
  confirmationId: string;
  userId: string;
  cartRevision: number;
  cartHash: string;
  total: number;
  budget?: number;
  deliveryAddress: DeliveryAddress;
  expiresAt: Date;
  consumedAt?: Date | null;
  invalidatedAt?: Date | null;
}

export type OrderStatus = 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';

export interface OrderRecord {
  id: string;
  userId: string;
  items: Array<{ dishId: string; restaurantId: string; name: string; unitPrice: number; quantity: number; lineTotal: number }>;
  subtotal: number;
  total: number;
  currency: 'INR';
  status: OrderStatus;
  deliveryAddress: DeliveryAddress;
  estimatedDeliveryAt?: Date;
  statusHistory: Array<{ status: OrderStatus; at: Date }>;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface RestaurantFilters {
  city?: string;
  cuisine?: string;
  isOpen?: boolean;
  minRating?: number;
}

export interface CommerceRepository {
  listRestaurants(filters: RestaurantFilters): Promise<RestaurantInput[]>;
  getRestaurant(id: string): Promise<RestaurantInput | null>;
  getDishesByRestaurant(restaurantId: string): Promise<DishInput[]>;
  getDishes(ids: string[]): Promise<DishInput[]>;
  getCart(userId: string): Promise<CartRecord | null>;
  replaceCart(userId: string, items: CartLine[]): Promise<CartRecord>;
  invalidateConfirmations(userId: string, at: Date): Promise<void>;
  createConfirmation(record: ConfirmationRecord): Promise<void>;
  getConfirmation(confirmationId: string, userId: string): Promise<ConfirmationRecord | null>;
  consumeConfirmation(confirmationId: string, userId: string, at: Date): Promise<boolean>;
  createOrder(record: Omit<OrderRecord, 'id' | 'createdAt' | 'updatedAt'>): Promise<OrderRecord>;
  getOrder(orderId: string, userId: string): Promise<OrderRecord | null>;
  advanceOrderStatus(orderId: string, userId: string, fromStatus: OrderStatus, toStatus: OrderStatus, appendedHistory: Array<{ status: OrderStatus; at: Date }>): Promise<OrderRecord | null>;
  cancelOrder(orderId: string, userId: string, at: Date): Promise<OrderRecord | null>;
}

export interface CommerceUser extends AuthenticatedUser {}
