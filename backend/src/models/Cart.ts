import { Schema, model, type InferSchemaType } from 'mongoose';

const cartItemSchema = new Schema({
  dishId: { type: String, required: true },
  quantity: { type: Number, required: true, min: 1, validate: Number.isInteger }
}, { _id: false });

const cartSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true, ref: 'User', unique: true, index: true },
  items: { type: [cartItemSchema], default: [] },
  revision: { type: Number, required: true, default: 0, min: 0 }
}, { timestamps: true, versionKey: false });

export type CartDocument = InferSchemaType<typeof cartSchema>;
export const Cart = model('Cart', cartSchema);
