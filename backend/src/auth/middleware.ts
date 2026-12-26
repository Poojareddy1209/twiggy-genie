import type { RequestHandler } from 'express';
import { AppError } from '../middleware/errors.js';
import { verifyAccessToken } from './jwt.js';
import type { AuthenticatedUser } from './types.js';

export type UserLookup = (userId: string) => Promise<AuthenticatedUser | null>;

export function requireAuth(lookup: UserLookup): RequestHandler {
  return async (req, _res, next) => {
    const header = req.get('authorization');
    const match = header?.match(/^Bearer\s+(.+)$/i);
    if (!match) return next(new AppError(401, 'Bearer token required', 'UNAUTHENTICATED'));
    const userId = verifyAccessToken(match[1]!);
    if (!userId) return next(new AppError(401, 'Invalid or expired access token', 'UNAUTHENTICATED'));
    try {
      const user = await lookup(userId);
      if (!user) return next(new AppError(401, 'User account is not available', 'UNAUTHENTICATED'));
      req.authUser = user;
      next();
    } catch (error) {
      next(error);
    }
  };
}
