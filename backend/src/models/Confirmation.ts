import { Schema, model, type InferSchemaType } from 'mongoose';

const confirmationSchema = new Schema({
  confirmationId: { type: String, required: true, unique: true, index: true },
  userId: { type: Schema.Types.ObjectId, required: true, ref: 'User', index: true },
  cartRevision: { type: Number, required: true, min: 0 },
  cartHash: { type: String, required: true },
  total: { type: Number, required: true, min: 0 },
  budget: { type: Number, min: 0 },
  deliveryAddress: { type: Schema.Types.Mixed, required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
  consumedAt: { type: Date },
  invalidatedAt: { type: Date }
}, { timestamps: true, versionKey: false });

export type ConfirmationDocument = InferSchemaType<typeof confirmationSchema>;
export const Confirmation = model('Confirmation', confirmationSchema);
