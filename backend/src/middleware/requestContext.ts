import { NextFunction, Request, Response } from 'express';
import { generateId } from '../utils/id';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      user?: import('../types/domain').AuthPayload;
    }
  }
}

export function requestContext(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.headers['x-request-id'];
  req.requestId = typeof incoming === 'string' && incoming ? incoming : generateId('req');
  res.setHeader('X-Request-Id', req.requestId);
  next();
}
