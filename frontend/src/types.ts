export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';
export type Allergen = 'dairy' | 'egg' | 'gluten' | 'peanut' | 'shellfish' | 'soy' | 'tree_nut';

export interface Restaurant {
  id: string; name: string; city: string; cuisine: string; description: string;
  lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number;
}

export interface Dish {
  id: string; restaurant_id: string; name: string; veg_type: VegType; jain_friendly: boolean;
  spice_level: number; allergens: Allergen[]; price: number; prep_minutes: number; rating: number;
}

export interface MenuResponse { restaurant: Restaurant; dishes: Dish[]; excludedDishCount?: number }
export interface CartLine { dishId: string; restaurantId: string; name: string; quantity: number; unitPrice: number; lineTotal: number }
export interface Cart { items: CartLine[]; itemCount: number; subtotal: number; total: number; currency: 'INR'; revision?: number }
export interface PreviewItem { dishId: string; name: string; restaurantId: string; quantity: number; unitPrice: number; lineTotal: number }
export interface OrderPreview { confirmationId: string; expiresAt: string; items: PreviewItem[]; subtotal: number; total: number; currency: 'INR'; requiresRenewedConfirmation: boolean }
export interface Order { id: string; status: string; total: number; currency: 'INR'; createdAt?: string; estimatedDeliveryAt?: string; items: PreviewItem[]; deliveryAddress?: { line1: string; line2?: string; city: string; postalCode?: string } }
export interface ConversationSummary { id: string; title?: string; messageCount: number; lastActivityAt: string; createdAt?: string }
export interface ConversationMessage { role: 'user' | 'assistant' | 'tool'; content: string; toolName?: string; createdAt?: string }
export interface ChatActivity { type: 'thinking' | 'tool_call' | 'tool_result' | 'confirmation_required'; toolName?: string; arguments?: Record<string, unknown>; summary?: string; total?: number; requiresHighValue?: boolean }
export interface ChatCard { type: 'restaurants' | 'menu'; data: unknown }
export interface ChatResponse { conversationId: string; message: string; confirmationRequired: boolean; confirmationTotal?: number; activities: ChatActivity[]; cards?: ChatCard[] }
export interface ProfileDraft { diet: Diet; allergens: Allergen[]; city: string; budget?: number; email?: string; name?: string; deliveryAddress?: { label?: string; line1: string; line2?: string; city: string; postalCode?: string } }
