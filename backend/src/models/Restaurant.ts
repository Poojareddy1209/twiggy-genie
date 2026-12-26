import { Schema, model, type InferSchemaType } from 'mongoose';

const restaurantSchema = new Schema({
  id: { type: String, required: true, unique: true, trim: true },
  name: { type: String, required: true, trim: true },
  city: { type: String, required: true, trim: true, index: true },
  cuisine: { type: String, required: true, trim: true, index: true },
  description: { type: String, required: true },
  lat: { type: Number, required: true, min: -90, max: 90 },
  lng: { type: Number, required: true, min: -180, max: 180 },
  rating: { type: Number, required: true, min: 0, max: 5 },
  open_hours: { type: String, required: true },
  is_open: { type: Boolean, required: true, index: true },
  price_band: { type: Number, required: true, min: 1, max: 4, validate: Number.isInteger }
}, { timestamps: true, versionKey: false });

export type RestaurantDocument = InferSchemaType<typeof restaurantSchema>;
export const Restaurant = model('Restaurant', restaurantSchema);
