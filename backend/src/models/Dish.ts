import { Schema, model, type InferSchemaType } from 'mongoose';

export const DIETARY_CLASSIFICATIONS = ['veg', 'egg', 'nonveg'] as const;
export const ALLERGENS = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'] as const;

const dishSchema = new Schema({
  id: { type: String, required: true, unique: true, trim: true },
  restaurant_id: { type: String, required: true, index: true },
  name: { type: String, required: true, trim: true },
  veg_type: { type: String, required: true, enum: DIETARY_CLASSIFICATIONS, index: true },
  jain_friendly: { type: Boolean, required: true, index: true },
  spice_level: { type: Number, required: true, min: 0, max: 5, validate: Number.isInteger },
  allergens: { type: [{ type: String, enum: ALLERGENS }], required: true, default: [] },
  price: { type: Number, required: true, min: 1, validate: Number.isInteger, index: true },
  prep_minutes: { type: Number, required: true, min: 1, validate: Number.isInteger },
  rating: { type: Number, required: true, min: 0, max: 5 }
}, { timestamps: true, versionKey: false });
dishSchema.index({ allergens: 1 });

export type DishDocument = InferSchemaType<typeof dishSchema>;
export const Dish = model('Dish', dishSchema);
