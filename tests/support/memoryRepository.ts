import type { DishInput, RestaurantInput } from '../../backend/src/dataset/schema.js';
import type { CartLine, CartRecord, CommerceRepository, ConfirmationRecord, OrderRecord, RestaurantFilters } from '../../backend/src/services/commerceRepository.js';

export class MemoryRepository implements CommerceRepository {
  restaurants = new Map<string, RestaurantInput>();
  dishes = new Map<string, DishInput>();
  carts = new Map<string, CartRecord>();
  confirmations = new Map<string, ConfirmationRecord>();
  orders = new Map<string, OrderRecord>();
  private nextOrder = 1;
  constructor(restaurants: RestaurantInput[], dishes: DishInput[]) {
    restaurants.forEach(row => this.restaurants.set(row.id, structuredClone(row)));
    dishes.forEach(row => this.dishes.set(row.id, structuredClone(row)));
  }
  async listRestaurants(filters: RestaurantFilters) { return [...this.restaurants.values()].filter(row => (!filters.city || row.city.toLowerCase() === filters.city.toLowerCase()) && (!filters.cuisine || row.cuisine.toLowerCase().includes(filters.cuisine.toLowerCase())) && (filters.isOpen === undefined || row.is_open === filters.isOpen) && (filters.minRating === undefined || row.rating >= filters.minRating)); }
  async getRestaurant(id: string) { const row = this.restaurants.get(id); return row ? structuredClone(row) : null; }
  async getDishesByRestaurant(id: string) { return [...this.dishes.values()].filter(row => row.restaurant_id === id).map(row => structuredClone(row)); }
  async getDishes(ids: string[]) { return ids.flatMap(id => { const row = this.dishes.get(id); return row ? [structuredClone(row)] : []; }); }
  async getCart(userId: string) { const row = this.carts.get(userId); return row ? structuredClone(row) : null; }
  async replaceCart(userId: string, items: CartLine[]) { const row = { userId, items: structuredClone(items), revision: (this.carts.get(userId)?.revision ?? 0) + 1 }; this.carts.set(userId, row); return structuredClone(row); }
  async invalidateConfirmations(userId: string, at: Date) { for (const [id, row] of this.confirmations) if (row.userId === userId && !row.consumedAt && !row.invalidatedAt) this.confirmations.set(id, { ...row, invalidatedAt: at }); }
  async createConfirmation(row: ConfirmationRecord) { this.confirmations.set(row.confirmationId, structuredClone(row)); }
  async getConfirmation(id: string, userId: string) { const row = this.confirmations.get(id); return row?.userId === userId ? structuredClone(row) : null; }
  async consumeConfirmation(id: string, userId: string, at: Date) { const row = this.confirmations.get(id); if (!row || row.userId !== userId || row.consumedAt || row.invalidatedAt || row.expiresAt <= at) return false; this.confirmations.set(id, { ...row, consumedAt: at }); return true; }
  async createOrder(record: Omit<OrderRecord, 'id' | 'createdAt' | 'updatedAt'>) { const id = String(this.nextOrder++).padStart(24, '0'); const row = { ...structuredClone(record), id }; this.orders.set(id, row); return structuredClone(row); }
  async getOrder(id: string, userId: string) { const row = this.orders.get(id); return row?.userId === userId ? structuredClone(row) : null; }
  async advanceOrderStatus(id: string, userId: string, fromStatus: OrderRecord['status'], toStatus: OrderRecord['status'], appendedHistory: OrderRecord['statusHistory']) {
    const row = await this.getOrder(id, userId);
    if (!row || row.status !== fromStatus) return null;
    const updated = { ...row, status: toStatus, statusHistory: [...row.statusHistory, ...structuredClone(appendedHistory)] };
    this.orders.set(id, updated);
    return structuredClone(updated);
  }
  async cancelOrder(id: string, userId: string, at: Date) { const row = await this.getOrder(id, userId); if (!row || !['PLACED', 'ACCEPTED'].includes(row.status)) return null; const cancelled = { ...row, status: 'CANCELLED' as const, statusHistory: [...row.statusHistory, { status: 'CANCELLED' as const, at }] }; this.orders.set(id, cancelled); return structuredClone(cancelled); }
}
