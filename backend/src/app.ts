import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { bootstrapContainer } from './bootstrapContainer';
import { env } from './config/env';
import { NotFoundError } from './errors/AppError';
import { metrics, requestTelemetry } from './infrastructure/metrics';
import { rateLimiter } from './infrastructure/rateLimiter';
import { optionalAuthenticate } from './middleware/auth';
import { errorHandler } from './middleware/errorHandler';
import { requestContext } from './middleware/requestContext';
import v1Routes from './routes/v1';
import { csrfProtection, sanitizeInput } from './security/securityMiddleware';
import { registerEventSubscribers } from './services/eventSubscribers';

export function createApp() {
  const app = express();

  bootstrapContainer();
  registerEventSubscribers();

  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use(requestContext);
  app.use(requestTelemetry);
  app.use(sanitizeInput);
  app.use(csrfProtection);

  // Prometheus scrape endpoint (Section 6.3 & 10.5)
  app.get('/metrics', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; version=0.0.4');
    res.send(metrics.toPrometheusText());
  });

  // Attach user context if JWT present so rate limiter applies 1000 req/min vs 100 req/min
  app.use(optionalAuthenticate);
  app.use(rateLimiter);

  app.use('/api/v1', v1Routes);

  app.use((req, _res, next) => {
    next(new NotFoundError(`Route not found: ${req.method} ${req.originalUrl}`));
  });

  app.use(errorHandler);

  return app;
}
