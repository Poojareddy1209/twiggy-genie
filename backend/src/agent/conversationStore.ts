import mongoose from 'mongoose';
import { Conversation } from '../models/Conversation.js';
import type { AgentMessage, PendingConfirmation } from './orderingAgent.js';

export interface ConversationSnapshot {
  id: string;
  userId: string;
  title?: string;
  messages: AgentMessage[];
  createdAt?: Date;
  lastActivityAt: Date;
  pendingConfirmation: PendingConfirmation | null;
}

export interface ConversationListItem { id: string; title?: string; messageCount: number; lastActivityAt: Date; createdAt?: Date }

export interface ConversationStore {
  create(userId: string, firstMessage: string): Promise<ConversationSnapshot>;
  getOwned(userId: string, conversationId: string): Promise<ConversationSnapshot | null>;
  listOwned(userId: string): Promise<ConversationListItem[]>;
  appendTurn(userId: string, conversationId: string, messages: AgentMessage[], pending: PendingConfirmation | null): Promise<ConversationSnapshot | null>;
}

export class MongooseConversationStore implements ConversationStore {
  async create(userId: string, firstMessage: string): Promise<ConversationSnapshot> {
    const row = await Conversation.create({ userId, title: firstMessage.trim().slice(0, 80), messages: [], lastActivityAt: new Date() });
    return mapRow(row.toObject() as Record<string, unknown>);
  }

  async getOwned(userId: string, conversationId: string): Promise<ConversationSnapshot | null> {
    if (!mongoose.isValidObjectId(conversationId)) return null;
    const row = await Conversation.findOne({ _id: conversationId, userId })
      .select('+pendingConfirmationId +pendingConfirmationExpiresAt +pendingConfirmationTotal +pendingConfirmationRequiresHighValue').lean();
    return row ? mapRow(row as Record<string, unknown>) : null;
  }

  async listOwned(userId: string): Promise<ConversationListItem[]> {
    const rows = await Conversation.find({ userId }).select('title messages lastActivityAt createdAt').sort({ lastActivityAt: -1 }).limit(50).lean();
    return rows.map(row => ({ id: String(row._id), title: row.title ?? undefined, messageCount: row.messages.length, lastActivityAt: row.lastActivityAt, createdAt: row.createdAt }));
  }

  async appendTurn(userId: string, conversationId: string, messages: AgentMessage[], pending: PendingConfirmation | null): Promise<ConversationSnapshot | null> {
    if (!mongoose.isValidObjectId(conversationId)) return null;
    const update: Record<string, unknown> = {
      $push: { messages: { $each: messages.map(message => ({ role: message.role, content: message.content, toolName: message.toolName })) } },
      $set: { lastActivityAt: new Date(), pendingConfirmationId: pending?.confirmationId ?? null, pendingConfirmationExpiresAt: pending?.expiresAt ?? null, pendingConfirmationTotal: pending?.total ?? null, pendingConfirmationRequiresHighValue: pending?.requiresHighValue ?? false }
    };
    const row = await Conversation.findOneAndUpdate({ _id: conversationId, userId }, update, { returnDocument: 'after' })
      .select('+pendingConfirmationId +pendingConfirmationExpiresAt +pendingConfirmationTotal +pendingConfirmationRequiresHighValue').lean();
    return row ? mapRow(row as Record<string, unknown>) : null;
  }
}

function mapRow(value: Record<string, unknown>): ConversationSnapshot {
  const messages = Array.isArray(value.messages) ? value.messages.map(raw => {
    const row = raw as Record<string, unknown>;
    return { role: row.role as AgentMessage['role'], content: String(row.content ?? ''), toolName: typeof row.toolName === 'string' ? row.toolName : undefined, createdAt: row.createdAt instanceof Date ? row.createdAt : undefined };
  }) : [];
  const confirmationId = typeof value.pendingConfirmationId === 'string' ? value.pendingConfirmationId : undefined;
  const pendingConfirmation = confirmationId ? {
    confirmationId,
    expiresAt: value.pendingConfirmationExpiresAt instanceof Date ? value.pendingConfirmationExpiresAt : new Date(0),
    total: typeof value.pendingConfirmationTotal === 'number' ? value.pendingConfirmationTotal : 0,
    requiresHighValue: value.pendingConfirmationRequiresHighValue === true
  } : null;
  return {
    id: String(value._id),
    userId: String(value.userId),
    title: typeof value.title === 'string' ? value.title : undefined,
    messages,
    createdAt: value.createdAt instanceof Date ? value.createdAt : undefined,
    lastActivityAt: value.lastActivityAt instanceof Date ? value.lastActivityAt : new Date(),
    pendingConfirmation
  };
}
