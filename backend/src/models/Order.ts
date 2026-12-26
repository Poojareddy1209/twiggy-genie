import { Schema, model, type InferSchemaType } from 'mongoose';

const orderItemSchema = new Schema({
  dishId: { type: String, required: true },
  restaurantId: { type: String, required: true },
  name: { type: String, required: true },
  unitPrice: { type: Number, required: true, min: 0 },
  quantity: { type: Number, required: true, min: 1, validate: Number.isInteger },
  lineTotal: { type: Number, required: true, min: 0 }
}, { _id: false });

const deliveryAddressSchema = new Schema({
  label: { type: String },
  line1: { type: String, required: true },
  line2: { type: String },
  city: { type: String, required: true },
  postalCode: { type: String },
  lat: { type: Number, min: -90, max: 90 },
  lng: { type: Number, min: -180, max: 180 }
}, { _id: false });

const orderSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true, ref: 'User', index: true },
  items: { type: [orderItemSchema], required: true, validate: (items: unknown[]) => items.length > 0 },
  subtotal: { type: Number, required: true, min: 0 },
  total: { type: Number, required: true, min: 0 },
  currency: { type: String, required: true, default: 'INR', enum: ['INR'] },
  status: { type: String, required: true, enum: ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'], default: 'PLACED', index: true },
  deliveryAddress: { type: deliveryAddressSchema, required: true },
  estimatedDeliveryAt: { type: Date },
  statusHistory: { type: [{ status: String, at: { type: Date, default: Date.now } }], default: [] }
}, { timestamps: true, versionKey: false });

export type OrderDocument = InferSchemaType<typeof orderSchema>;
export const Order = model('Order', orderSchema);
