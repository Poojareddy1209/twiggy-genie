import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { User } from '../models/User.js';
import { ALLERGENS } from '../models/Dish.js';
import type { DeliveryAddress } from './types.js';

type Allergen = typeof ALLERGENS[number];

const scrypt = promisify(scryptCallback);
const KEY_LENGTH = 64;
const DUMMY_HASH = 'scrypt$Y3JlZGVudGlhbC1sb29rdXA$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

export interface AccountProfile {
  id: string;
  email: string;
  name: string;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: Allergen[];
  city: string;
  defaultBudget?: number;
  deliveryAddress?: DeliveryAddress;
}

export interface NewAccount extends Omit<AccountProfile, 'id'> { passwordHash: string }
export type ProfilePatch = Partial<Pick<AccountProfile, 'name' | 'diet' | 'allergens' | 'city'>> & { defaultBudget?: number | null; deliveryAddress?: DeliveryAddress | null };

export interface AccountStore {
  create(account: NewAccount): Promise<AccountProfile>;
  findByEmail(email: string): Promise<{ profile: AccountProfile; passwordHash: string } | null>;
  findProfile(userId: string): Promise<AccountProfile | null>;
  updateProfile(userId: string, patch: ProfilePatch): Promise<AccountProfile | null>;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, KEY_LENGTH) as Buffer;
  return `scrypt$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string | undefined): Promise<boolean> {
  const [scheme, saltPart, keyPart] = (stored ?? DUMMY_HASH).split('$');
  if (scheme !== 'scrypt' || !saltPart || !keyPart) return false;
  const salt = Buffer.from(saltPart, 'base64url');
  const expected = Buffer.from(keyPart, 'base64url');
  const actual = await scrypt(password, salt, expected.length || KEY_LENGTH) as Buffer;
  return expected.length === actual.length && timingSafeEqual(expected, actual) && stored !== undefined;
}

function toProfile(user: any): AccountProfile {
  return {
    id: String(user._id), email: user.email, name: user.name, diet: user.diet,
    allergens: user.allergens ?? [], city: user.city,
    ...(user.defaultBudget === undefined ? {} : { defaultBudget: user.defaultBudget }),
    ...(user.deliveryAddress ? { deliveryAddress: user.deliveryAddress } : {})
  };
}

export const mongooseAccountStore: AccountStore = {
  async create(account) {
    const user = await User.create(account);
    return toProfile(user);
  },
  async findByEmail(email) {
    const user = await User.findOne({ email }).select('+passwordHash').lean();
    if (!user?.passwordHash) return null;
    return { profile: toProfile(user), passwordHash: user.passwordHash };
  },
  async findProfile(userId) {
    const user = await User.findById(userId).select('email name diet allergens city defaultBudget deliveryAddress').lean();
    return user ? toProfile(user) : null;
  },
  async updateProfile(userId, patch) {
    const update: Record<string, unknown> = { ...patch };
    const unset: Record<string, number> = {};
    if (patch.deliveryAddress === null) unset.deliveryAddress = 1;
    if (patch.defaultBudget === null) unset.defaultBudget = 1;
    if (Object.keys(unset).length) update.$unset = unset;
    if (patch.deliveryAddress === null) delete update.deliveryAddress;
    if (patch.defaultBudget === null) delete update.defaultBudget;
    const user = await User.findByIdAndUpdate(userId, update, { returnDocument: 'after', runValidators: true })
      .select('email name diet allergens city defaultBudget deliveryAddress').lean();
    return user ? toProfile(user) : null;
  }
};
