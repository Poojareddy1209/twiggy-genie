import { McpServer } from '@modelcontextprotocol/server';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { z } from 'zod';
import type { AuthenticatedUser } from '../auth/types.js';
import { AppError } from '../middleware/errors.js';
import type { CommerceService } from '../services/commerceService.js';

function result(value: unknown) {
  const structuredContent = value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : { result: value };
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }], structuredContent };
}

function failure(error: unknown) {
  const safe = error instanceof AppError
    ? { code: error.code, message: error.message }
    : { code: 'INTERNAL_ERROR', message: 'The requested operation could not be completed' };
  return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ error: safe }) }], structuredContent: { error: safe } };
}

function tool<T extends z.ZodObject>(server: McpServer, name: string, description: string, inputSchema: T, handler: (input: z.infer<T>) => Promise<unknown>) {
  server.registerTool(name, { description, inputSchema: inputSchema.shape }, async input => {
    try { return result(await handler(input as z.infer<T>)); }
    catch (error) { return failure(error); }
  });
}

export function createMcpServer(service: CommerceService, user: AuthenticatedUser) {
  const server = new McpServer({ name: 'twiggy-genie-commerce', version: '1.0.0' });

  tool(server, 'search_restaurants', 'Find restaurants by city, cuisine, rating, and open status. Results have at least one dish compatible with the authenticated user profile.', z.object({
    city: z.string().trim().min(1).max(80).optional(),
    cuisine: z.string().trim().min(1).max(80).optional(),
    minRating: z.number().min(0).max(5).optional(),
    isOpen: z.boolean().optional()
  }).strict(), input => service.listCompatibleRestaurants(user, { ...input, city: input.city ?? user.city }));

  tool(server, 'get_menu', 'Get a restaurant and its source menu, including price, dietary type, allergens, Jain suitability, and rating.', z.object({ restaurantId: z.string().regex(/^R\d{3}$/) }).strict(), input => service.getMenu(input.restaurantId));
  tool(server, 'add_to_cart', 'Add a dish to the authenticated user cart. Server checks quantity, restaurant availability, diet, and allergens.', z.object({ dishId: z.string().regex(/^D\d{4}$/), quantity: z.number().int().min(1).max(99).default(1) }).strict(), input => service.addToCart(user, input.dishId, input.quantity));
  tool(server, 'view_cart', 'View the authenticated user cart using current database prices and calculated totals.', z.object({}).strict(), () => service.getCart(user));
  tool(server, 'preview_order', 'Validate the complete cart and return itemized totals plus a short-lived confirmation ID. Does not place an order.', z.object({
    budget: z.number().int().positive().optional(),
    deliveryAddress: z.object({ label: z.string().trim().max(80).optional(), line1: z.string().trim().min(1).max(200), line2: z.string().trim().max(200).optional(), city: z.string().trim().min(1).max(80), postalCode: z.string().trim().max(20).optional(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() }).strict().optional()
  }).strict(), input => service.previewOrder(user, input));
  tool(server, 'place_order', 'Place an order using an unexpired, unused confirmation ID owned by the authenticated user and matching the current cart.', z.object({ confirmationId: z.string().regex(/^[a-f0-9]{64}$/i), confirmHighValue: z.boolean().default(false) }).strict(), input => service.placeOrder(user, input.confirmationId, input.confirmHighValue));
  tool(server, 'track_order', 'Read details and current status of an order belonging to the authenticated user.', z.object({ orderId: z.string().regex(/^[a-f\d]{24}$/i) }).strict(), input => service.getOrder(user, input.orderId));
  tool(server, 'cancel_order', 'Cancel an authenticated user order only while its lifecycle status allows cancellation.', z.object({ orderId: z.string().regex(/^[a-f\d]{24}$/i) }).strict(), input => service.cancelOrder(user, input.orderId));
  return server;
}

export function createMcpTransport() {
  return new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
}
