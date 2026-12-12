import http from 'node:http';
import {Counter, Gauge, Histogram, collectDefaultMetrics, register} from 'prom-client';
import type {NextFunction, Request, RequestHandler, Response} from 'express';
import {logger} from './logger.ts';

export const httpRequests = new Counter({
  name: 'http_requests_total',
  help: 'HTTP requests',
  labelNames: ['method', 'route', 'status']
});

const httpDuration = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration',
  labelNames: ['method', 'route', 'status']
});

export const queueBacklog = new Gauge({
  name: 'trampoline_queue_backlog',
  help: 'Requests waiting in queue',
  labelNames: ['queue']
});

export const queueWait = new Histogram({
  name: 'trampoline_queue_wait_seconds',
  help: 'Time spent waiting in queue',
  labelNames: ['queue'],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 40, 60]
});

export const queueRejected = new Counter({
  name: 'trampoline_queue_rejected_total',
  help: 'Requests rejected because queue was full',
  labelNames: ['queue']
});

export const upstreamDuration = new Histogram({
  name: 'trampoline_upstream_request_duration_seconds',
  help: 'Upstream request duration',
  labelNames: ['queue', 'status'],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30]
});

export const cacheLookups = new Counter({
  name: 'trampoline_cache_lookups_total',
  help: 'Cache lookups',
  labelNames: ['type', 'result']
});

export const rateLimited = new Counter({
  name: 'trampoline_rate_limited_total',
  help: 'Requests over a rate limit',
  labelNames: ['name']
});

const getLowCardinalityPath = (req: Request): string => {
  // Explicit route name
  if (req.metricsRoute) {
    return req.metricsRoute;
  }
  // Express route
  const route = (req as Request & {route?: {path?: unknown}}).route;
  if (route && typeof route.path === 'string') {
    return (req.baseUrl || '') + route.path;
  }
  // Fallback - don't let 404 explode cardinality
  return 'other';
};

export const middleware: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  const end = httpDuration.startTimer();
  res.on('close', () => {
    try {
      const labels = {
        method: req.method,
        route: getLowCardinalityPath(req),
        status: res.writableFinished ? res.statusCode : 'aborted'
      };
      httpRequests.inc(labels);
      end(labels);
    } catch (error) {
      logger.error('' + ((error instanceof Error && error.stack) || String(error)));
    }
  });
  next();
};

export const listen = (): void => {
  if (!process.env.METRICS_PORT) {
    return;
  }

  const port = +process.env.METRICS_PORT;
  collectDefaultMetrics();

  const metricsServer = http.createServer((req, res) => {
    register.metrics()
      .then((body) => {
        res.setHeader('Content-Type', register.contentType);
        res.end(body);
      })
      .catch((error: unknown) => {
        logger.error('' + ((error instanceof Error && error.stack) || String(error)));
        res.statusCode = 500;
        res.end();
      });
  });

  metricsServer.listen(port, '127.0.0.1', () => {
    logger.info('Metrics on port: %s', port);
  });
};

export {register as registry};
