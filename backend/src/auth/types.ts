export interface AuthenticatedUser {
  id: string;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  city: string;
  defaultBudget?: number;
  deliveryAddress?: DeliveryAddress;
}

export interface DeliveryAddress {
  label?: string;
  line1: string;
  line2?: string;
  city: string;
  postalCode?: string;
  lat?: number;
  lng?: number;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
    }
  }
}
