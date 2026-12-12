import type {NextFunction, Request, RequestHandler, Response} from 'express';
import {logger} from './logger.ts';
import {isTest} from './environment.ts';
import {rateLimited} from './metrics.ts';

export interface RateLimitOptions {
  name: string;
  requests: number;
}

export const rateLimit = ({name, requests}: RateLimitOptions): RequestHandler => {
  const memory = new Map<string, number>();

  if (!isTest) {
    setInterval(() => {
      memory.clear();
    }, 1000 * 60 * 60);
  }

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip ?? 'unknown';
    const current = memory.get(ip) ?? 0;
    if (current >= requests) {
      (req as Request & {rateLimited?: boolean}).rateLimited = true;
      rateLimited.inc({name});
      if (current === requests) {
        logger.warn(`rate limit ${name} exceeded`);
      }
    }
    memory.set(ip, current + 1);
    next();
  };
};

export default rateLimit;
