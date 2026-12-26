import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';

export function validateBody<T>(schema: ZodType<T>): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) return next(result.error);
    req.body = result.data;
    next();
  };
}

export function validateQuery<Output, Input = unknown>(schema: ZodType<Output, Input>): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.query);
    if (!result.success) return next(result.error);
    rescopeQuery(req, result.data);
    next();
  };
}

function rescopeQuery(req: Parameters<RequestHandler>[0], value: unknown): void {
  (req as typeof req & { validatedQuery?: unknown }).validatedQuery = value;
}
