import {logger} from '../logger.ts';
import APIError from './APIError.ts';
import * as metrics from '../metrics.ts';
import {SAILFISH_WEBSITE} from '../service-endpoints.ts';

export interface RequestQueueOptions {
  name?: string;
  throttle?: number;
  maxBacklog?: number;
  timeout?: number;
}

export type RequestCallback = (error: Error | null, body: Buffer | null) => void;

interface QueuedRequest {
  url: string;
  options: RequestInit | undefined;
  callback: RequestCallback;
  queuedAt: number;
}

/**
 * A queue of Web Requests, processed on a set timer.
 */
class RequestQueue {
  /** Requests waiting to be sent. */
  backlog: QueuedRequest[] = [];
  /** The time that the most recent request was initiated */
  lastRequest = 0;
  /** Whether this queue is currently processing requests rather than waiting for a request to be queued. */
  processing = false;
  /** The time in milliseconds between requests. */
  readonly throttle: number;
  /** Maximum number of requests that can be queued. */
  readonly maxBacklog: number;
  /** Request timeout. */
  readonly timeout: number;
  /** Name used in metrics. */
  readonly name: string;

  constructor(options: RequestQueueOptions = {}) {
    this.throttle = options.throttle ?? 50;
    this.maxBacklog = options.maxBacklog ?? 100;
    this.timeout = options.timeout ?? 30000;
    this.name = options.name ?? 'unnamed';

    // Start metrics at 0 instead of blank
    metrics.queueBacklog.set({
      queue: this.name
    }, 0);
    metrics.queueRejected.inc({
      queue: this.name
    }, 0);
  }

  now(): number {
    return Date.now();
  }

  timeSinceLastRequest(): number {
    return this.now() - this.lastRequest;
  }

  timeUntilNextRequest(): number {
    return Math.max(this.throttle - this.timeSinceLastRequest(), 0);
  }

  backlogEmpty(): boolean {
    return this.backlog.length === 0;
  }

  backlogFilled(): boolean {
    return this.backlog.length >= this.maxBacklog;
  }

  processNextRequest(): void {
    const next = this.backlog.shift();
    if (!next) {
      throw new APIError.InternalError('Cannot process next request: nothing in queue');
    }
    const {url, callback, options, queuedAt} = next;
    metrics.queueBacklog.dec({
      queue: this.name
    });
    metrics.queueWait.observe({
      queue: this.name
    }, (this.now() - queuedAt) / 1000);

    const abortController = new AbortController();
    const timeout = setTimeout(() => {
      abortController.abort();
    }, this.timeout);

    this.lastRequest = this.now();
    const endUpstreamTimer = metrics.upstreamDuration.startTimer({
      queue: this.name
    });
    fetch(url, {
      ...this.getRequestOptions(),
      ...options,
      signal: abortController.signal
    })
      .then(async (res) => {
        endUpstreamTimer({
          status: res.status
        });
        switch (res.status) {
          case 200:
          // Some upstream asset host returns a non-standard status for default avatars; treat it as success.
          case 688: {
            const arrayBuffer = await res.arrayBuffer();
            callback(null, Buffer.from(arrayBuffer));
            break;
          }
          case 404: callback(new APIError.NotFound('Resource does not exist'), null); break;
          default: callback(new APIError.UpstreamError('Upstream returned status code: ' + res.status), null); break;
        }

        logger.debug('RequestQueue: processed request: ms %d status %d next %d', this.timeSinceLastRequest(), res.status, this.timeUntilNextRequest());
      })
      .catch((error: unknown) => {
        endUpstreamTimer({
          status: 'error'
        });
        const code = typeof error === 'object' && error !== null && 'code' in error
          ? String((error as {code: unknown}).code)
          : 'Error';
        const message = error instanceof Error ? error.message : String(error);
        callback(new APIError.InternalError(code + ': ' + message), null);
      })
      .finally(() => {
        clearTimeout(timeout);
        this.scheduleNextRequest();
      });
  }

  getRequestOptions(): RequestInit {
    return {
      keepalive: true,
      headers: {
        'User-Agent': `${SAILFISH_WEBSITE} (+https://github.com/Sailfish-Studio/sailfish-sandbox)`
      }
    };
  }

  scheduleNextRequest(): void {
    if (this.backlogEmpty()) {
      this.stopProcessingRequests();
    } else {
      setTimeout(() => this.processNextRequest(), this.timeUntilNextRequest());
    }
  }

  beginProcessingRequests(): void {
    this.processing = true;
    this.scheduleNextRequest();
  }

  stopProcessingRequests(): void {
    this.processing = false;
  }

  /** Queue a request. */
  queue(url: string, options: RequestInit | undefined, callback: RequestCallback): void {
    logger.debug('RequestQueue: queue url %s backlog size %d', url, this.backlog.length);
    if (this.backlogFilled()) {
      metrics.queueRejected.inc({
        queue: this.name
      });
      callback(new APIError.TooManyRequests('Request backlog is filled.'), null);
      return;
    }
    this.backlog.push({url, options, callback, queuedAt: this.now()});
    metrics.queueBacklog.inc({
      queue: this.name
    });
    if (!this.processing) {
      this.beginProcessingRequests();
    }
  }

  /** Promise-based wrapper for queue() */
  queuePromise(url: string, options?: RequestInit): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      this.queue(url, options, (error, body) => {
        if (error) {
          reject(error);
        } else {
          resolve(body ?? Buffer.alloc(0));
        }
      });
    });
  }
}

export {RequestQueue};
export default RequestQueue;
