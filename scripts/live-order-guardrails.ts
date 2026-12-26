import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { env } from '../backend/src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../backend/src/db/connect.js';
import { createApp } from '../backend/src/app.js';
import { User } from '../backend/src/models/User.js';
import { Cart } from '../backend/src/models/Cart.js';
import { Confirmation } from '../backend/src/models/Confirmation.js';
import { Order } from '../backend/src/models/Order.js';
import { Conversation } from '../backend/src/models/Conversation.js';

if (env.NODE_ENV === 'production') throw new Error('Refusing live order guardrail checks in production.');
const suffix = randomUUID();
const ownerEmail = `twiggy-guardrail-owner-${suffix}@example.invalid`;
const otherEmail = `twiggy-guardrail-other-${suffix}@example.invalid`;
let ownerId: string | undefined;
let otherId: string | undefined;
let server: ReturnType<typeof createServer> | undefined;

function resultData(result: { structuredContent?: unknown }) {
  return result.structuredContent && typeof result.structuredContent === 'object' ? result.structuredContent as Record<string, any> : {};
}

async function signup(base: string, email: string, name: string) {
  const response = await fetch(`${base}/api/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: `Guardrail-${randomUUID()}-TestPass`, name, diet: 'veg', allergens: [], city: 'Bengaluru', defaultBudget: 100_000, deliveryAddress: { line1: 'Temporary Test Address', city: 'Bengaluru' } }) });
  const data = await response.json().catch(() => ({})) as Record<string, any>;
  if (!response.ok || typeof data.token !== 'string' || typeof data.profile?.id !== 'string') throw new Error(`Temporary account creation failed (${response.status}).`);
  return { token: data.token as string, id: data.profile.id as string };
}

const clients: Client[] = [];
try {
  await connectDatabase(env.MONGODB_URI);
  server = createApp().listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server!.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const owner = await signup(base, ownerEmail, 'Temporary Guardrail Owner'); ownerId = owner.id;
  const other = await signup(base, otherEmail, 'Temporary Guardrail Other'); otherId = other.id;
  const ownerClient = new Client({ name: 'twiggy-live-guardrail-owner', version: '1.0.0' });
  const otherClient = new Client({ name: 'twiggy-live-guardrail-other', version: '1.0.0' });
  clients.push(ownerClient, otherClient);
  await ownerClient.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${owner.token}` } } }));
  await otherClient.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${other.token}` } } }));

  const added = await ownerClient.callTool({ name: 'add_to_cart', arguments: { dishId: 'D0001', quantity: 1 } });
  if (added.isError) throw new Error('Could not add the test dish to the owner cart.');
  const firstPreview = resultData(await ownerClient.callTool({ name: 'preview_order', arguments: {} }));
  const firstId = String(firstPreview.confirmationId ?? '');
  if (!firstId) throw new Error('The live preview returned no confirmation ID.');
  const crossUserConfirmationRejected = (await otherClient.callTool({ name: 'place_order', arguments: { confirmationId: firstId } })).isError;
  const expiredUpdate = await Confirmation.updateOne({ confirmationId: firstId, userId: ownerId }, { $set: { expiresAt: new Date(Date.now() - 60_000) } });
  if (expiredUpdate.matchedCount !== 1) throw new Error('Could not expire the temporary confirmation record.');
  const expiredConfirmationRejected = (await ownerClient.callTool({ name: 'place_order', arguments: { confirmationId: firstId } })).isError;

  const secondPreview = resultData(await ownerClient.callTool({ name: 'preview_order', arguments: {} }));
  const secondId = String(secondPreview.confirmationId ?? '');
  if (!secondId) throw new Error('The renewed live preview returned no confirmation ID.');
  const placement = await ownerClient.callTool({ name: 'place_order', arguments: { confirmationId: secondId, confirmHighValue: true } });
  if (placement.isError) throw new Error('A fresh valid live confirmation was rejected.');
  const placedData = resultData(placement);
  const orderId = String(placedData.result?.id ?? placedData.id ?? '');
  if (!orderId) throw new Error('Valid placement returned no order ID.');
  const otherOrderRejected = (await otherClient.callTool({ name: 'track_order', arguments: { orderId } })).isError;
  const duplicateOrderRejected = (await ownerClient.callTool({ name: 'place_order', arguments: { confirmationId: secondId, confirmHighValue: true } })).isError;
  const ownerOrders = await Order.countDocuments({ userId: ownerId });
  if (!crossUserConfirmationRejected || !expiredConfirmationRejected || !otherOrderRejected || !duplicateOrderRejected || ownerOrders !== 1) throw new Error('One or more live confirmation/ownership/replay guardrails failed.');
  const cancellation = await ownerClient.callTool({ name: 'cancel_order', arguments: { orderId } });
  if (cancellation.isError) throw new Error('The temporary test order could not be cancelled.');

  console.log(JSON.stringify({ status: 'passed', transport: 'official MCP Streamable HTTP client', validConfirmationPlacement: true, wrongUserConfirmationRejected: true, expiredConfirmationRejected: true, wrongUserOrderReadRejected: true, reusedConfirmationRejected: true, orderCountAfterReplayAttempt: ownerOrders, cancelledTemporaryOrder: true }));
} catch (error) {
  const value = error as { name?: string; code?: string };
  console.error(JSON.stringify({ status: 'failed', errorName: value.name ?? 'Error', code: value.code ?? 'LIVE_GUARDRAIL_FAILED' }));
  process.exitCode = 1;
} finally {
  await Promise.all(clients.map(client => client.close().catch(() => undefined)));
  const userIds = [ownerId, otherId].filter((id): id is string => Boolean(id));
  if (userIds.length) {
    await Promise.all([Cart.deleteMany({ userId: { $in: userIds } }), Confirmation.deleteMany({ userId: { $in: userIds } }), Order.deleteMany({ userId: { $in: userIds } }), Conversation.deleteMany({ userId: { $in: userIds } }), User.deleteMany({ _id: { $in: userIds }, email: { $in: [ownerEmail, otherEmail] } })]);
    const remaining = await Promise.all([User.countDocuments({ _id: { $in: userIds } }), Cart.countDocuments({ userId: { $in: userIds } }), Confirmation.countDocuments({ userId: { $in: userIds } }), Order.countDocuments({ userId: { $in: userIds } }), Conversation.countDocuments({ userId: { $in: userIds } })]);
    if (remaining.some(count => count !== 0)) { console.error(JSON.stringify({ cleanup: 'failed', remainingRecords: remaining.reduce((sum, count) => sum + count, 0) })); process.exitCode = 1; }
    else console.log(JSON.stringify({ cleanup: 'verified', remainingRecords: 0 }));
  }
  if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
  if (User.db.readyState) await disconnectDatabase().catch(() => undefined);
}
