import fs from 'node:fs';
import express from 'express';
import type {Request, Response} from 'express';
import {logger} from './logger.ts';
import * as api from './api.ts';
import {rateLimit} from './rate-limit.ts';
import * as metrics from './metrics.ts';
import {APP} from './config.ts';
import type {CachedResponse} from './api.ts';

const app = express();

app.set('case sensitive routing', true);
app.set('strict routing', true);
app.set('x-powered-by', false);
app.set('query parser', (queryString: string) => new URLSearchParams(queryString));

// Using trust proxy is not a security issue. Our nginx configuration reliably sets XFF to the address
// that makes sense for the context. We also use unix sockets so loopback mode is not usable.
app.set('trust proxy', 1);

app.use(metrics.middleware);

app.use((req, res, next) => {
  res.header('X-Frame-Options', 'DENY');
  res.header('X-Content-Type-Options', 'nosniff');
  res.header('Referrer-Policy', 'no-referrer');
  res.header('Permissions-Policy', 'interest-cohort=()');
  next();
});

const STATIC_ROOT = 'static';
app.use(express.static(STATIC_ROOT, {
  setHeaders: (res) => {
    res.req.metricsRoute = 'static';
  }
}));

app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', APP.allowOrigins);
  res.header('Content-Security-Policy', 'default-src \'self\'');
  logger.debug('Handling Request :: %s', req.path);
  next();
});

const formatExpires = (unix: number): {expires: string; cacheControl: string} => {
  const date = new Date(unix);
  const currentTime = Date.now();
  // It's possible an expired response is returned or that it has become outdated since it was received.
  const until = Math.max(0, date.getTime() - currentTime);
  return {
    expires: date.toUTCString(),
    cacheControl: `public, max-age=${Math.round(until / 1000)}, immutable, must-revalidate`
  };
};

const getQuery = (req: Request): URLSearchParams => req.query as unknown as URLSearchParams;

const handleResponse = (res: Response, dbPromise: CachedResponse | Promise<CachedResponse>): void => {
  Promise.resolve(dbPromise)
    .then(({status, data, expires}) => {
      res.status(status);
      if (status !== 200) {
        res.type('application/json');
      }
      if (expires) {
        const formattedExpires = formatExpires(expires);
        // TODO: consider dropping `Expires` as `Cache-Control` takes precedence
        res.header('Expires', formattedExpires.expires);
        res.header('Cache-Control', formattedExpires.cacheControl);
      }
      res.send(data);
    })
    .catch((error: unknown) => {
      logger.error('' + ((error instanceof Error && error.stack) || String(error)));
      res.status(500);
      res.type('text/plain');
      res.send('Internal server error');
    });
};

const apiProxy = express.Router();
apiProxy.get('/projects/:id', rateLimit({name: 'projects', requests: 10}), (req, res) => {
  res.type('application/json');
  handleResponse(res, api.getProjectMeta(req.params.id));
});

apiProxy.get('/users/:username', rateLimit({name: 'users', requests: 2}), (req, res) => {
  res.type('application/json');
  handleResponse(res, api.getUser(req.params.username));
});

apiProxy.get('/studios/:id/projects', rateLimit({name: 'studios', requests: 10}), (req, res) => {
  const offset = getQuery(req).get('offset') || '0';
  res.type('application/json');
  handleResponse(res, api.getStudioPage(req.params.id, offset));
});

app.use('/api', apiProxy);
app.use('/proxy', apiProxy);

app.get('/thumbnails/:id', (req, res) => {
  const width = getQuery(req).get('width') || '480';
  const height = getQuery(req).get('height') || '360';
  // probably not spec compliant but good enough
  const format = (req.get('accept') || '').includes('image/webp') ? 'image/webp' : 'image/jpeg';
  res.type(format);
  res.header('Vary', 'Accept');
  handleResponse(res, api.getResizedThumbnail(req.params.id, +width, +height, format));
});

app.get('/avatars/by-username/:username', rateLimit({name: 'avatars-by-username', requests: 10}), (req, res) => {
  res.type('image/png');
  handleResponse(res, api.getAvatarByUsername(req.params.username));
});

app.get('/avatars/:id', rateLimit({name: 'avatars-by-id', requests: 10}), (req, res) => {
  res.type('image/png');
  handleResponse(res, api.getAvatar(req.params.id));
});

app.get('/translate/translate', rateLimit({name: 'translate', requests: 500}), (req, res) => {
  const language = getQuery(req).get('language');
  const text = getQuery(req).get('text');
  res.type('application/json');
  if (req.rateLimited) {
    // TODO: we should still try to hit the cache
    res.status(429);
    res.send(JSON.stringify({
      result: text
    }));
    return;
  }
  handleResponse(res, api.getTranslate(language, text));
});

app.get('/tts/synth', (req, res) => {
  const locale = getQuery(req).get('locale');
  const gender = getQuery(req).get('gender');
  const text = getQuery(req).get('text');
  res.type('audio/mpeg');
  handleResponse(res, api.getTTS(locale, gender, text));
});

app.get('/cloud-proxy/{*_}', (req, res) => {
  res.status(404);
  res.type('text/plain');
  res.send('cloud proxy has been removed');
});

app.get('/site-proxy/{*_}', (req, res) => {
  res.status(404);
  res.type('text/plain');
  res.send('site proxy has been removed');
});

app.use((req, res) => {
  logger.debug('404: %s', req.path);
  res.status(404).sendFile('404.html', {root: STATIC_ROOT});
});

const isMain = (import.meta as ImportMeta & {main?: boolean}).main === true;

if (isMain) {
  const port = APP.port;
  app.listen(port, () => {
    // Update permissions of unix sockets
    if (typeof port === 'string' && port.startsWith('/') && APP.unixSocketPermissions >= 0) {
      fs.chmod(port, APP.unixSocketPermissions, (error) => {
        if (error) {
          logger.error('could not chmod unix socket: ' + error);
          process.exit(1);
        }
      });
    }

    logger.info('Started on port: %s', port);
  });

  api.removeExpiredEntries();
  const CLEANUP_INTERVAL = 1000 * 3;
  setInterval(api.removeExpiredEntries, CLEANUP_INTERVAL);

  metrics.listen();
}

export {app};
export default app;
