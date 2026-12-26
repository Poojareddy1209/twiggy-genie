import { Schema, model, type InferSchemaType } from 'mongoose';
import { ALLERGENS } from './Dish.js';

const addressSchema = new Schema({
  label: { type: String, trim: true },
  line1: { type: String, required: true, trim: true },
  line2: { type: String, trim: true },
  city: { type: String, required: true, trim: true },
  postalCode: { type: String, trim: true },
  lat: { type: Number, min: -90, max: 90 },
  lng: { type: Number, min: -180, max: 180 }
}, { _id: false });

const userSchema = new Schema({
  email: { type: String, lowercase: true, trim: true, sparse: true, unique: true },
  passwordHash: { type: String, select: false },
  name: { type: String, trim: true },
  diet: { type: String, enum: ['veg', 'jain', 'eggetarian', 'nonveg'], required: true, default: 'veg' },
  allergens: { type: [{ type: String, enum: ALLERGENS }], default: [] },
  city: { type: String, required: true, trim: true },
  defaultBudget: { type: Number, min: 0 },
  deliveryAddress: { type: addressSchema }
}, { timestamps: true, versionKey: false });

export type UserDocument = InferSchemaType<typeof userSchema>;
export const User = model('User', userSchema);
