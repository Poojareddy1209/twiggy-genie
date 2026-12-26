import { createHash, randomBytes } from 'node:crypto';
import { AppError } from '../middleware/errors.js';
import type { AuthenticatedUser, DeliveryAddress } from '../auth/types.js';
import type { DishInput, RestaurantInput } from '../dataset/schema.js';
import type { CartLine, CartRecord, CommerceRepository, OrderRecord, OrderStatus, RestaurantFilters } from './commerceRepository.js';

const ORDER_LIFECYCLE_STAGES: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
import { allergenRestriction, dietaryRestriction, isDishCompatible } from './dietaryPolicy.js';

export interface PreviewInput {
  budget?: number;
  deliveryAddress?: DeliveryAddress;
}

export interface CommerceClock {
  now(): Date;
}

export class CommerceService {
  constructor(
    private readonly repository: CommerceRepository,
    private readonly clock: CommerceClock = { now: () => new Date() },
    private readonly confirmationTtlMs = 5 * 60_000,
    private readonly orderLifecycleStepMs = 60_000
  ) {}

  listRestaurants(filters: RestaurantFilters) {
    return this.repository.listRestaurants(filters);
  }

  async listCompatibleRestaurants(user: AuthenticatedUser, filters: RestaurantFilters) {
    const restaurants = await this.repository.listRestaurants(filters);
    const compatible: typeof restaurants = [];
    for (const restaurant of restaurants) {
      const dishes = await this.repository.getDishesByRestaurant(restaurant.id);
      if (dishes.some(dish => this.isDishCompatible(user, dish))) compatible.push(restaurant);
    }
    return compatible;
  }

  isDishCompatible(user: AuthenticatedUser, dish: DishInput): boolean {
    return isDishCompatible(user, dish);
  }

  async getMenu(restaurantId: string) {
    const restaurant = await this.repository.getRestaurant(restaurantId);
    if (!restaurant) throw new AppError(404, 'Restaurant not found', 'RESTAURANT_NOT_FOUND');
    return { restaurant, dishes: await this.repository.getDishesByRestaurant(restaurantId) };
  }

  async addToCart(user: AuthenticatedUser, dishId: string, quantity: number) {
    const dish = (await this.repository.getDishes([dishId]))[0];
    if (!dish) throw new AppError(404, 'Dish not found', 'DISH_NOT_FOUND');
    const restaurant = await this.repository.getRestaurant(dish.restaurant_id);
    if (!restaurant) throw new AppError(409, 'Dish restaurant is unavailable', 'RESTAURANT_NOT_FOUND');
    if (!restaurant.is_open) throw new AppError(409, 'Closed restaurants cannot accept cart items', 'RESTAURANT_CLOSED');
    if (dietaryRestriction(user, dish)) throw new AppError(409, 'Dish is incompatible with the profile diet', 'DIET_RESTRICTION');
    if (allergenRestriction(user, dish)) {
      throw new AppError(409, 'Dish contains a profile allergen', 'ALLERGEN_RESTRICTION');
    }

    const cart = await this.repository.getCart(user.id);
    const items = cart?.items.map(item => ({ ...item })) ?? [];
    const existing = items.find(item => item.dishId === dishId);
    const nextQuantity = (existing?.quantity ?? 0) + quantity;
    if (nextQuantity > 99) throw new AppError(400, 'A dish quantity cannot exceed 99', 'INVALID_QUANTITY');
    if (existing) existing.quantity = nextQuantity;
    else items.push({ dishId, quantity });
    await this.repository.replaceCart(user.id, items);
    await this.repository.invalidateConfirmations(user.id, this.clock.now());
    return this.getCart(user);
  }

  async removeFromCart(user: AuthenticatedUser, dishId: string) {
    const cart = await this.repository.getCart(user.id);
    if (!cart?.items.some(item => item.dishId === dishId)) throw new AppError(404, 'Cart item not found', 'CART_ITEM_NOT_FOUND');
    await this.repository.replaceCart(user.id, cart.items.filter(item => item.dishId !== dishId));
    await this.repository.invalidateConfirmations(user.id, this.clock.now());
    return this.getCart(user);
  }

  async clearCart(user: AuthenticatedUser) {
    await this.repository.replaceCart(user.id, []);
    await this.repository.invalidateConfirmations(user.id, this.clock.now());
    return { items: [], itemCount: 0, subtotal: 0, total: 0, currency: 'INR' as const };
  }

  async getCart(user: AuthenticatedUser) {
    const cart = await this.repository.getCart(user.id);
    return this.cartView(cart);
  }

  async previewOrder(user: AuthenticatedUser, input: PreviewInput) {
    const cart = await this.repository.getCart(user.id);
    const address = input.deliveryAddress ?? user.deliveryAddress;
    if (!address) throw new AppError(400, 'A delivery address is required for order preview', 'ADDRESS_REQUIRED');
    const validated = await this.validateCart(user, cart, input.budget);
    const cartHash = hashCart(validated.cart, validated.items, address, input.budget);
    const now = this.clock.now();
    const confirmationId = randomBytes(32).toString('hex');
    const expiresAt = new Date(now.getTime() + this.confirmationTtlMs);
    await this.repository.createConfirmation({
      confirmationId,
      userId: user.id,
      cartRevision: validated.cart.revision,
      cartHash,
      total: validated.total,
      budget: input.budget,
      deliveryAddress: address,
      expiresAt
    });
    return {
      confirmationId,
      expiresAt,
      items: validated.items.map(item => ({ dishId: item.dish.id, name: item.dish.name, restaurantId: item.dish.restaurant_id, quantity: item.quantity, unitPrice: item.dish.price, lineTotal: item.lineTotal })),
      subtotal: validated.total,
      total: validated.total,
      currency: 'INR' as const,
      requiresRenewedConfirmation: validated.total > 2_000
    };
  }

  async placeOrder(user: AuthenticatedUser, confirmationId: string, confirmHighValue = false) {
    const confirmation = await this.repository.getConfirmation(confirmationId, user.id);
    if (!confirmation) throw new AppError(404, 'Confirmation not found for this user', 'CONFIRMATION_NOT_FOUND');
    const now = this.clock.now();
    if (confirmation.invalidatedAt || confirmation.consumedAt || confirmation.expiresAt.getTime() <= now.getTime()) {
      throw new AppError(409, 'Confirmation is expired, invalidated, or already used', 'CONFIRMATION_INVALID');
    }
    if (confirmation.total > 2_000 && !confirmHighValue) {
      throw new AppError(409, 'Orders above ₹2,000 require renewed explicit confirmation', 'HIGH_VALUE_CONFIRMATION_REQUIRED');
    }

    const cart = await this.repository.getCart(user.id);
    const validated = await this.validateCart(user, cart, confirmation.budget);
    const hash = hashCart(validated.cart, validated.items, confirmation.deliveryAddress, confirmation.budget);
    if (validated.cart.revision !== confirmation.cartRevision || hash !== confirmation.cartHash || validated.total !== confirmation.total) {
      throw new AppError(409, 'Cart or order details changed; preview the order again', 'CONFIRMATION_STALE');
    }
    if (!await this.repository.consumeConfirmation(confirmationId, user.id, now)) {
      throw new AppError(409, 'Confirmation is expired, invalidated, or already used', 'CONFIRMATION_INVALID');
    }

    // Re-read after consuming the one-time confirmation to close the common cart-edit race.
    const latestCart = await this.repository.getCart(user.id);
    const latest = await this.validateCart(user, latestCart, confirmation.budget);
    const latestHash = hashCart(latest.cart, latest.items, confirmation.deliveryAddress, confirmation.budget);
    if (latest.cart.revision !== confirmation.cartRevision || latestHash !== confirmation.cartHash || latest.total !== confirmation.total) {
      throw new AppError(409, 'Cart changed during checkout; confirmation was consumed and a new preview is required', 'CONFIRMATION_STALE');
    }

    const createdAt = this.clock.now();
    const order = await this.repository.createOrder({
      userId: user.id,
      items: latest.items.map(item => ({ dishId: item.dish.id, restaurantId: item.dish.restaurant_id, name: item.dish.name, unitPrice: item.dish.price, quantity: item.quantity, lineTotal: item.lineTotal })),
      subtotal: latest.total,
      total: latest.total,
      currency: 'INR',
      status: 'PLACED',
      deliveryAddress: confirmation.deliveryAddress,
      estimatedDeliveryAt: new Date(createdAt.getTime() + (ORDER_LIFECYCLE_STAGES.length - 1) * this.orderLifecycleStepMs),
      statusHistory: [{ status: 'PLACED', at: createdAt }]
    });
    await this.repository.replaceCart(user.id, []);
    await this.repository.invalidateConfirmations(user.id, createdAt);
    return order;
  }

  async getOrder(user: AuthenticatedUser, orderId: string) {
    const order = await this.repository.getOrder(orderId, user.id);
    if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
    return this.syncOrderLifecycle(order);
  }

  async cancelOrder(user: AuthenticatedUser, orderId: string) {
    const existing = await this.repository.getOrder(orderId, user.id);
    if (!existing) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
    const order = await this.syncOrderLifecycle(existing);
    if (!['PLACED', 'ACCEPTED'].includes(order.status)) {
      throw new AppError(409, `Order cannot be cancelled after status ${order.status}`, 'ORDER_NOT_CANCELLABLE');
    }
    const cancelled = await this.repository.cancelOrder(orderId, user.id, this.clock.now());
    if (!cancelled) throw new AppError(409, 'Order status changed; cancellation was not applied', 'ORDER_NOT_CANCELLABLE');
    return cancelled;
  }

  private async syncOrderLifecycle(order: OrderRecord): Promise<OrderRecord> {
    if (order.status === 'CANCELLED' || order.status === 'DELIVERED' || this.orderLifecycleStepMs <= 0) return order;
    const placedAt = order.statusHistory[0]?.at ?? order.createdAt;
    if (!placedAt) return order;
    const placedMs = new Date(placedAt).getTime();
    const currentIndex = ORDER_LIFECYCLE_STAGES.indexOf(order.status);
    if (currentIndex < 0) return order;
    const elapsedMs = Math.max(0, this.clock.now().getTime() - placedMs);
    const targetIndex = Math.min(ORDER_LIFECYCLE_STAGES.length - 1, Math.floor(elapsedMs / this.orderLifecycleStepMs));
    if (targetIndex <= currentIndex) return order;
    const appended = ORDER_LIFECYCLE_STAGES.slice(currentIndex + 1, targetIndex + 1).map((status, offset) => ({
      status,
      at: new Date(placedMs + (currentIndex + 1 + offset) * this.orderLifecycleStepMs)
    }));
    return (await this.repository.advanceOrderStatus(order.id, order.userId, order.status, ORDER_LIFECYCLE_STAGES[targetIndex]!, appended)) ?? order;
  }

  private async cartView(cart: CartRecord | null) {
    if (!cart || cart.items.length === 0) return { items: [], itemCount: 0, subtotal: 0, total: 0, currency: 'INR' as const, revision: cart?.revision ?? 0 };
    const dishes = await this.repository.getDishes(cart.items.map(item => item.dishId));
    const byId = new Map(dishes.map(dish => [dish.id, dish]));
    const items = cart.items.map(line => {
      const dish = byId.get(line.dishId);
      if (!dish) throw new AppError(409, `Dish ${line.dishId} is no longer available`, 'CART_INVALID');
      return { dishId: dish.id, restaurantId: dish.restaurant_id, name: dish.name, quantity: line.quantity, unitPrice: dish.price, lineTotal: safeProduct(dish.price, line.quantity) };
    });
    const total = safeTotal(items.map(item => item.lineTotal));
    return { items, itemCount: items.reduce((sum, item) => sum + item.quantity, 0), subtotal: total, total, currency: 'INR' as const, revision: cart.revision };
  }

  private async validateCart(user: AuthenticatedUser, cart: CartRecord | null, requestedBudget?: number) {
    if (!cart || cart.items.length === 0) throw new AppError(409, 'Cart is empty', 'CART_EMPTY');
    const dishes = await this.repository.getDishes(cart.items.map(item => item.dishId));
    const byId = new Map(dishes.map(dish => [dish.id, dish]));
    if (byId.size !== cart.items.length) throw new AppError(409, 'Cart contains unavailable dishes', 'CART_INVALID');
    const items = cart.items.map(line => {
      const dish = byId.get(line.dishId)!;
      if (dietaryRestriction(user, dish)) throw new AppError(409, 'Dish is incompatible with the profile diet', 'DIET_RESTRICTION');
      if (allergenRestriction(user, dish)) throw new AppError(409, `Dish ${dish.id} contains a profile allergen`, 'ALLERGEN_RESTRICTION');
      if (!Number.isSafeInteger(dish.price) || dish.price < 0) throw new AppError(409, `Dish ${dish.id} has an invalid price`, 'INVALID_PRICE');
      return { dish, quantity: line.quantity, lineTotal: safeProduct(dish.price, line.quantity) };
    });
    const restaurantIds = [...new Set(items.map(item => item.dish.restaurant_id))];
    const restaurants = await Promise.all(restaurantIds.map(id => this.repository.getRestaurant(id)));
    if (restaurants.some(restaurant => !restaurant)) throw new AppError(409, 'A cart restaurant is unavailable', 'RESTAURANT_NOT_FOUND');
    if (restaurants.some(restaurant => !restaurant!.is_open)) throw new AppError(409, 'Closed restaurants cannot accept orders', 'RESTAURANT_CLOSED');
    const total = safeTotal(items.map(item => item.lineTotal));
    const budgets = [user.defaultBudget, requestedBudget].filter((value): value is number => value !== undefined);
    const maximum = budgets.length ? Math.min(...budgets) : undefined;
    if (maximum !== undefined && total > maximum) throw new AppError(409, 'Cart total exceeds the applicable budget', 'BUDGET_EXCEEDED');
    return { cart, items, total };
  }
}

function safeProduct(price: number, quantity: number): number {
  const result = price * quantity;
  if (!Number.isSafeInteger(result) || result < 0) throw new AppError(409, 'Order amount is outside the supported range', 'INVALID_TOTAL');
  return result;
}

function safeTotal(values: number[]): number {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (!Number.isSafeInteger(total) || total < 0) throw new AppError(409, 'Order amount is outside the supported range', 'INVALID_TOTAL');
  return total;
}

function hashCart(cart: CartRecord, items: Array<{ dish: DishInput; quantity: number; lineTotal: number }>, address: DeliveryAddress, budget?: number): string {
  const canonical = {
    revision: cart.revision,
    items: items.map(item => ({ dishId: item.dish.id, restaurantId: item.dish.restaurant_id, quantity: item.quantity, unitPrice: item.dish.price })).sort((a, b) => a.dishId.localeCompare(b.dishId)),
    address,
    budget: budget ?? null
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
