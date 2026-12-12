declare global {
  namespace Express {
    interface Request {
      /** Route label used to keep Prometheus cardinality low. */
      metricsRoute?: string;
      /** Set by the rate limiter. */
      rateLimited?: boolean;
    }
  }
}

export {};
