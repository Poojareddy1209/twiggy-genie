import { Schema, model, type InferSchemaType } from 'mongoose';

const messageSchema = new Schema({
  role: { type: String, required: true, enum: ['user', 'assistant', 'tool', 'system'] },
  content: { type: String, required: true },
  toolName: { type: String },
  toolCallId: { type: String },
  createdAt: { type: Date, required: true, default: Date.now }
}, { _id: false });

const conversationSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true, ref: 'User', index: true },
  title: { type: String, trim: true },
  messages: { type: [messageSchema], default: [] },
  lastActivityAt: { type: Date, required: true, default: Date.now, index: true },
  pendingConfirmationId: { type: String, select: false },
  pendingConfirmationExpiresAt: { type: Date, select: false },
  pendingConfirmationTotal: { type: Number, select: false },
  pendingConfirmationRequiresHighValue: { type: Boolean, select: false, default: false }
}, { timestamps: true, versionKey: false });

export type ConversationDocument = InferSchemaType<typeof conversationSchema>;
export const Conversation = model('Conversation', conversationSchema);
