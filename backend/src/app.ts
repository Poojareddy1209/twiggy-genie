import express, { type Request, type RequestHandler, type Response } from 'express';
import mongoose from 'mongoose';
import { pinoHttp } from 'pino-http';
import { z } from 'zod';
import { requireAuth, type UserLookup } from './auth/middleware.js';
import { issueAccessToken } from './auth/jwt.js';
import type { AuthenticatedUser, DeliveryAddress } from './auth/types.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { User } from './models/User.js';
import { ALLERGENS } from './models/Dish.js';
import { errorHandler, AppError, notFound } from './middleware/errors.js';
import { validateBody, validateQuery } from './middleware/validate.js';
import { mongooseCommerceRepository } from './services/mongooseCommerceRepository.js';
import { CommerceService } from './services/commerceService.js';
import type { CommerceRepository, RestaurantFilters } from './services/commerceRepository.js';
import { createMcpServer, createMcpTransport } from './mcp/server.js';
import { OrderingAgent, AgentError } from './agent/orderingAgent.js';
import { GeminiRestClient, GeminiRequestError, type LanguageModel } from './agent/geminiClient.js';
import { MongooseConversationStore, type ConversationStore } from './agent/conversationStore.js';
import { hashPassword, mongooseAccountStore, verifyPassword, type AccountStore } from './auth/accounts.js';

const dietSchema = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']);
const addressSchema = z.object({
  label: z.string().trim().max(80).optional(),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(1).max(80),
  postalCode: z.string().trim().max(20).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional()
}).strict();

const evalTokenSchema = z.object({
  diet: dietSchema,
  allergens: z.array(z.enum(ALLERGENS)).default([]),
  city: z.string().trim().min(1).max(80),
  budget: z.number().int().positive().optional()
}).strict();

const emailSchema = z.string().trim().email().max(254).transform(value => value.toLowerCase());
const signupSchema = z.object({
  email: emailSchema,
  password: z.string().min(10).max(128),
  name: z.string().trim().min(1).max(80),
  diet: dietSchema.default('veg'),
  allergens: z.array(z.enum(ALLERGENS)).max(ALLERGENS.length).default([]),
  city: z.string().trim().min(1).max(80),
  defaultBudget: z.number().int().positive().max(100_000).optional(),
  deliveryAddress: addressSchema.optional()
}).strict();
const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) }).strict();
const profilePatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  diet: dietSchema.optional(),
  allergens: z.array(z.enum(ALLERGENS)).max(ALLERGENS.length).optional(),
  city: z.string().trim().min(1).max(80).optional(),
  defaultBudget: z.number().int().positive().max(100_000).nullable().optional(),
  deliveryAddress: addressSchema.nullable().optional()
}).strict().refine(value => Object.keys(value).length > 0, 'At least one profile field is required');

const restaurantQuerySchema = z.object({
  city: z.string().trim().min(1).max(80).optional(),
  cuisine: z.string().trim().min(1).max(80).optional(),
  open: z.enum(['true', 'false']).transform(value => value === 'true').optional(),
  minRating: z.coerce.number().min(0).max(5).optional()
}).strict();

const addCartSchema = z.object({
  dishId: z.string().regex(/^D\d{4}$/),
  quantity: z.number().int().min(1).max(99).default(1)
}).strict();

const previewSchema = z.object({
  budget: z.number().int().positive().optional(),
  deliveryAddress: addressSchema.optional()
}).strict();

const placeOrderSchema = z.object({
  confirmationId: z.string().regex(/^[a-f0-9]{64}$/i),
  confirmHighValue: z.boolean().default(false)
}).strict();

const chatSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  conversationId: z.string().regex(/^[a-f\d]{24}$/i).optional()
}).strict();

export interface AppDependencies {
  repository?: CommerceRepository;
  userLookup?: UserLookup;
  createEvalUser?: (profile: z.infer<typeof evalTokenSchema>) => Promise<AuthenticatedUser>;
  agent?: OrderingAgent;
  model?: LanguageModel;
  conversationStore?: ConversationStore;
  accountStore?: AccountStore;
  mcpServerUrl?: string;
  allowedOrigins?: string[];
}

export function createApp(dependencies: AppDependencies = {}) {
  const app = express();
  const repository = dependencies.repository ?? mongooseCommerceRepository;
  const service = new CommerceService(repository);
  const lookup = dependencies.userLookup ?? lookupUser;
  const createEvalUser = dependencies.createEvalUser ?? createUserFromEvalProfile;
  const accountStore = dependencies.accountStore ?? mongooseAccountStore;
  const conversationStore = dependencies.conversationStore ?? new MongooseConversationStore();
  const mcpServerUrl = dependencies.mcpServerUrl ?? env.MCP_SERVER_URL ?? `http://127.0.0.1:${env.PORT}/mcp`;
  const agent = dependencies.agent ?? new OrderingAgent(dependencies.model ?? new GeminiRestClient({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL, fallbackModels: env.GEMINI_FALLBACK_MODELS, timeoutMs: env.GEMINI_TIMEOUT_MS }), mcpServerUrl);
  const auth = requireAuth(lookup);

  app.disable('x-powered-by');
  app.use(corsMiddleware(dependencies.allowedOrigins ?? env.FRONTEND_URL, env.NODE_ENV !== 'production'));
  app.use(express.json({ limit: '1mb' }));
  app.use(pinoHttp({ logger }));
  app.get('/health', (_req, res) => {
    const databaseReady = mongoose.connection.readyState === 1;
    res.status(databaseReady ? 200 : 503).json({ status: databaseReady ? 'ok' : 'unavailable', database: databaseReady ? 'connected' : 'disconnected' });
  });

  app.post('/api/eval/token', validateBody(evalTokenSchema), asyncRoute(async (req, res) => {
    if (env.NODE_ENV === 'production') throw new AppError(404, 'Route not found', 'NOT_FOUND');
    const user = await createEvalUser(req.body as z.infer<typeof evalTokenSchema>);
    res.status(201).json({ token: issueAccessToken(user.id) });
  }));

  app.post('/api/auth/signup', validateBody(signupSchema), asyncRoute(async (req, res) => {
    const input = req.body as z.infer<typeof signupSchema>;
    const profile = await accountStore.create({
      email: input.email, passwordHash: await hashPassword(input.password), name: input.name,
      diet: input.diet, allergens: input.allergens, city: input.city,
      ...(input.defaultBudget === undefined ? {} : { defaultBudget: input.defaultBudget }),
      ...(input.deliveryAddress ? { deliveryAddress: input.deliveryAddress } : {})
    });
    res.status(201).json({ token: issueAccessToken(profile.id), profile });
  }));

  app.post('/api/auth/login', validateBody(loginSchema), asyncRoute(async (req, res) => {
    const input = req.body as z.infer<typeof loginSchema>;
    const account = await accountStore.findByEmail(input.email);
    if (!await verifyPassword(input.password, account?.passwordHash)) throw new AppError(401, 'Email or password is incorrect', 'INVALID_CREDENTIALS');
    res.json({ token: issueAccessToken(account!.profile.id), profile: account!.profile });
  }));

  app.get('/api/profile', auth, asyncRoute(async (req, res) => {
    const profile = await accountStore.findProfile(req.authUser!.id);
    if (!profile) throw new AppError(404, 'Profile not found', 'PROFILE_NOT_FOUND');
    res.json({ profile });
  }));

  app.patch('/api/profile', auth, validateBody(profilePatchSchema), asyncRoute(async (req, res) => {
    const profile = await accountStore.updateProfile(req.authUser!.id, req.body as z.infer<typeof profilePatchSchema>);
    if (!profile) throw new AppError(404, 'Profile not found', 'PROFILE_NOT_FOUND');
    res.json({ profile });
  }));

  app.post('/api/chat', auth, validateBody(chatSchema), asyncRoute(async (req, res) => {
    const input = req.body as z.infer<typeof chatSchema>;
    let conversation = input.conversationId ? await conversationStore.getOwned(req.authUser!.id, input.conversationId) : null;
    if (input.conversationId && !conversation) throw new AppError(404, 'Conversation not found', 'CONVERSATION_NOT_FOUND');
    if (!conversation) conversation = await conversationStore.create(req.authUser!.id, input.message);
    const updated = await conversationStore.appendTurn(req.authUser!.id, conversation.id, [{ role: 'user', content: input.message }], conversation.pendingConfirmation);
    if (!updated) throw new AppError(404, 'Conversation not found', 'CONVERSATION_NOT_FOUND');
    const streaming = (req.get('accept') ?? '').split(',').some(value => value.trim().toLowerCase().startsWith('text/event-stream'));
    if (streaming) {
      res.status(200).set({ 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.flushHeaders();
      writeSse(res, 'conversation', { conversationId: updated.id });
    }
    try {
      const accessToken = req.get('authorization')!.replace(/^Bearer\s+/i, '');
      const turn = await agent.run({ message: input.message, history: updated.messages, user: req.authUser!, bearerToken: accessToken, pendingConfirmation: updated.pendingConfirmation, onActivity: event => { if (streaming) writeSse(res, 'activity', event); } });
      const finalSnapshot = await conversationStore.appendTurn(req.authUser!.id, updated.id, [...turn.toolMessages, { role: 'assistant', content: turn.message }], turn.pendingConfirmation);
      if (!finalSnapshot) throw new AppError(404, 'Conversation not found', 'CONVERSATION_NOT_FOUND');
      const response = { conversationId: updated.id, message: turn.message, confirmationRequired: turn.pendingConfirmation !== null, confirmationTotal: turn.pendingConfirmation?.total, activities: turn.activity, cards: turn.cards };
      if (streaming) { if (turn.cards.length) writeSse(res, 'cards', { cards: turn.cards }); writeSse(res, 'message', { role: 'assistant', content: turn.message }); writeSse(res, 'done', response); res.end(); }
      else res.json(response);
    } catch (error) {
      if (streaming) { writeSse(res, 'error', safeChatError(error)); res.end(); return; }
      if (error instanceof AgentError || error instanceof GeminiRequestError) throw new AppError(error.statusCode, error.message, error.code);
      throw error;
    }
  }));

  app.get('/api/conversations', auth, asyncRoute(async (req, res) => {
    res.json({ conversations: await conversationStore.listOwned(req.authUser!.id) });
  }));

  app.get('/api/conversations/:id', auth, asyncRoute(async (req, res) => {
    const id = z.string().regex(/^[a-f\d]{24}$/i).parse(req.params.id);
    const conversation = await conversationStore.getOwned(req.authUser!.id, id);
    if (!conversation) throw new AppError(404, 'Conversation not found', 'CONVERSATION_NOT_FOUND');
    res.json({ conversation: { id: conversation.id, title: conversation.title, messages: conversation.messages, createdAt: conversation.createdAt, lastActivityAt: conversation.lastActivityAt } });
  }));

  app.get('/api/restaurants', validateQuery(restaurantQuerySchema), asyncRoute(async (req, res) => {
    const parsed = (req as Request & { validatedQuery: z.infer<typeof restaurantQuerySchema> }).validatedQuery;
    const filters: RestaurantFilters = { city: parsed.city, cuisine: parsed.cuisine, isOpen: parsed.open, minRating: parsed.minRating };
    res.json({ restaurants: await service.listRestaurants(filters) });
  }));

  app.get('/api/restaurants/:id/menu', asyncRoute(async (req, res) => {
    const id = z.string().regex(/^R\d{3}$/).parse(req.params.id);
    res.json(await service.getMenu(id));
  }));

  app.post('/api/cart/items', auth, validateBody(addCartSchema), asyncRoute(async (req, res) => {
    res.status(200).json(await service.addToCart(req.authUser!, req.body.dishId, req.body.quantity));
  }));

  app.get('/api/cart', auth, asyncRoute(async (req, res) => {
    res.json(await service.getCart(req.authUser!));
  }));

  app.delete('/api/cart/items/:dishId', auth, asyncRoute(async (req, res) => {
    const dishId = z.string().regex(/^D\d{4}$/).parse(req.params.dishId);
    res.json(await service.removeFromCart(req.authUser!, dishId));
  }));

  app.delete('/api/cart', auth, asyncRoute(async (req, res) => {
    res.json(await service.clearCart(req.authUser!));
  }));

  app.post('/api/orders/preview', auth, validateBody(previewSchema), asyncRoute(async (req, res) => {
    res.status(201).json(await service.previewOrder(req.authUser!, req.body));
  }));

  app.post('/api/orders', auth, validateBody(placeOrderSchema), asyncRoute(async (req, res) => {
    const order = await service.placeOrder(req.authUser!, req.body.confirmationId, req.body.confirmHighValue);
    res.status(201).json({ order });
  }));

  app.get('/api/orders/:id', auth, asyncRoute(async (req, res) => {
    const id = z.string().refine(value => /^[a-f\d]{24}$/i.test(value), 'must be a valid order id').parse(req.params.id);
    res.json({ order: await service.getOrder(req.authUser!, id) });
  }));

  app.post('/api/orders/:id/cancel', auth, asyncRoute(async (req, res) => {
    const id = z.string().refine(value => /^[a-f\d]{24}$/i.test(value), 'must be a valid order id').parse(req.params.id);
    res.json({ order: await service.cancelOrder(req.authUser!, id) });
  }));

  app.all('/mcp', auth, asyncRoute(async (req, res) => {
    const server = createMcpServer(service, req.authUser!);
    const transport = createMcpTransport();
    await server.connect(transport);
    try {
      await transport.handleRequest(req, res, req.body);
    } finally {
      await transport.close();
      await server.close();
    }
  }));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

async function lookupUser(userId: string): Promise<AuthenticatedUser | null> {
  const user = await User.findById(userId).select('diet allergens city defaultBudget deliveryAddress').lean();
  if (!user) return null;
  return {
    id: String(user._id),
    diet: user.diet,
    allergens: user.allergens,
    city: user.city,
    defaultBudget: user.defaultBudget ?? undefined,
    deliveryAddress: user.deliveryAddress as DeliveryAddress | undefined
  };
}

async function createUserFromEvalProfile(profile: z.infer<typeof evalTokenSchema>): Promise<AuthenticatedUser> {
  const user = await User.create({ diet: profile.diet, allergens: profile.allergens, city: profile.city, defaultBudget: profile.budget });
  return {
    id: String(user._id),
    diet: user.diet,
    allergens: user.allergens,
    city: user.city,
    defaultBudget: user.defaultBudget ?? undefined
  };
}

function asyncRoute(handler: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return (req, res, next) => { void handler(req, res).catch(next); };
}

function writeSse(res: Response, event: string, data: unknown) { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); }

function safeChatError(error: unknown) {
  if (error instanceof AgentError || error instanceof GeminiRequestError) return { code: error.code, message: error.message, ...(error.providerStatus === undefined ? {} : { providerStatus: error.providerStatus }), ...(error.providerHint === undefined ? {} : { providerHint: error.providerHint }) };
  if (error instanceof AppError) return { code: error.code, message: error.message };
  return { code: 'INTERNAL_ERROR', message: 'The chat request could not be completed.' };
}

function isOriginAllowed(origin: string, configuredOrigins: Set<string>, allowLocalhost: boolean): boolean {
  if (configuredOrigins.has(origin)) return true;
  if (!allowLocalhost) return false;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

function corsMiddleware(allowedOrigins: string[], allowLocalhost: boolean): RequestHandler {
  const configured = new Set(allowedOrigins.map(origin => origin.replace(/\/+$/, '')));
  return (req, res, next) => {
    const origin = req.get('origin');
    if (!origin) { next(); return; }
    res.vary('Origin');
    if (!isOriginAllowed(origin, configured, allowLocalhost)) {
      if (req.method === 'OPTIONS') {
        res.status(403).json({ error: 'CORS_ORIGIN_FORBIDDEN', message: 'Origin is not allowed' });
        return;
      }
      next();
      return;
    }
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('access-control-allow-methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('access-control-allow-headers', 'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version');
    res.setHeader('access-control-expose-headers', 'Mcp-Session-Id');
    res.setHeader('access-control-max-age', '600');
    if (req.method === 'OPTIONS') { res.status(204).end(); return; }
    next();
  };
}
