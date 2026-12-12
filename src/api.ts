import path from 'node:path';
import Database from 'better-sqlite3';
import languages from 'scratch-translate-extension-languages/languages.json';
import APIError from './lib/APIError.ts';
import RequestQueue from './lib/RequestQueue.ts';
import * as ScratchUtils from './lib/ScratchUtils.ts';
import * as takedowns from './takedowns.ts';
import {logger} from './logger.ts';
import {resizeImage} from './resize.ts';
import * as metrics from './metrics.ts';
import {TTS_LOCALES} from './tts-locales.ts';
import * as endpoints from './service-endpoints.ts';

const VERSION = 1;
// CACHE_DIRECTORY can be set by systemd
const dbFolder = process.env.CACHE_DIRECTORY || path.join(import.meta.dirname, '..');
const db = new Database(path.join(dbFolder, `trampoline-${VERSION}.db`));
db.pragma('journal_mode = WAL');
db.pragma('secure_delete = true');
db.exec(`
CREATE TABLE IF NOT EXISTS cache (
  id TEXT PRIMARY KEY NOT NULL,
  expires INTEGER NOT NULL,
  status INTEGER NOT NULL,
  data BLOB NOT NULL
) WITHOUT ROWID;
`);

const apiQueue = new RequestQueue({
  name: 'api',
  // Scratch suggests no more than 10 req/sec
  throttle: 500
});
const imageQueue = new RequestQueue({
  name: 'image',
  // This queue only makes requests to the upstream image CDN.
  // Loading a studio page in a browser will cause >40 requests to there, so clearly we can be a bit more aggressive.
  throttle: 50
});
const translateQueue = new RequestQueue({
  name: 'translate',
  throttle: 100
});
const ttsQueue = new RequestQueue({
  name: 'tts',
  throttle: 100
});

const SECOND = 1000;
const MINUTE = SECOND * 60;
const HOUR = MINUTE * 60;

const now = (): number => Date.now();

/** A response ready to be sent to the client. */
export interface CachedResponse {
  status: number;
  data: Buffer;
  /** Absolute expiry timestamp in milliseconds; omitted for responses that must not be cached. */
  expires?: number;
}

interface CacheRow {
  expires: number;
  status: number;
  data: Buffer;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const parseJson = (text: string): unknown => JSON.parse(text) as unknown;

const wrapDatabaseResponse = (res: CacheRow): CachedResponse => ({
  status: res.status,
  data: res.data,
  expires: +res.expires
});

const wrapError = (error: unknown): CachedResponse => {
  logger.debug('' + ((error instanceof Error && error.stack) || String(error)));
  const status = APIError.getStatus(error);
  const message = APIError.getMessage(error);
  const data = Buffer.from(JSON.stringify({
    error: message
  }));
  return {
    status,
    data
  };
};

interface ComputeCallbacks {
  resolve: (value: CachedResponse) => void;
  reject: (reason?: unknown) => void;
}

interface ComputeContext {
  callbacks: ComputeCallbacks[];
}

const ongoingComputes = new Map<string, ComputeContext>();
const combineSimultaneousComputes = (
  id: string,
  compute: () => Promise<CachedResponse>,
  handleError: (error: unknown) => CachedResponse
): Promise<CachedResponse> => new Promise((resolve, reject) => {
  const callbacks: ComputeCallbacks = {
    resolve,
    reject
  };
  const existing = ongoingComputes.get(id);
  if (existing) {
    existing.callbacks.push(callbacks);
    return;
  }
  const computeContext: ComputeContext = {
    callbacks: [callbacks]
  };
  ongoingComputes.set(id, computeContext);
  compute()
    .then((r) => {
      ongoingComputes.delete(id);
      for (const {resolve: resolveCallback} of computeContext.callbacks) {
        resolveCallback(r);
      }
    })
    .catch((error: unknown) => {
      const result = handleError(error);
      ongoingComputes.delete(id);
      for (const {resolve: resolveCallback} of computeContext.callbacks) {
        resolveCallback(result);
      }
    });
});

const defaultErrorGenerator = (error: unknown): Record<string, unknown> => ({
  error: APIError.getMessage(error)
});

type Expiration = number | ((data: Buffer | null) => number);
type ErrorGenerator = (error: unknown) => Record<string, unknown>;

const getStatement = db.prepare<[string], CacheRow>(`SELECT expires, status, data FROM cache WHERE id=?;`);
const insertStatement = db.prepare<[string, number, number, Buffer], CacheRow>(
  `INSERT INTO cache (id, expires, status, data) VALUES (?, ?, ?, ?) RETURNING expires, status, data;`
);
const computeIfMissing = (
  type: string,
  id: string,
  expiration: Expiration,
  compute: () => Promise<Buffer>,
  errorGenerator: ErrorGenerator = defaultErrorGenerator
): CachedResponse | Promise<CachedResponse> => {
  const cached = getStatement.get(id);
  if (cached) {
    metrics.cacheLookups.inc({
      type,
      result: 'hit'
    });
    return wrapDatabaseResponse(cached);
  }
  metrics.cacheLookups.inc({
    type,
    result: 'miss'
  });
  const getExpiration = (data: Buffer | null): number => {
    if (typeof expiration === 'function') {
      return expiration(data);
    }
    return now() + expiration;
  };
  return combineSimultaneousComputes(id, async () => {
    const result = await compute();
    const inserted = insertStatement.get(id, getExpiration(result), 200, result);
    if (!inserted) throw new APIError.InternalError('Failed to write cache entry');
    return wrapDatabaseResponse(inserted);
  }, (error: unknown) => {
    logger.debug('' + ((error instanceof Error && error.stack) || String(error)));
    const status = APIError.getStatus(error);
    const data = Buffer.from(JSON.stringify(errorGenerator(error)));
    const inserted = insertStatement.get(id, getExpiration(null), status, data);
    if (!inserted) return wrapError(new APIError.InternalError('Failed to write cache entry'));
    return wrapDatabaseResponse(inserted);
  });
};

const checkTakedown = (projectId: string): CachedResponse | null => {
  const takedown = takedowns.get(projectId);
  if (!takedown) return null;
  return {
    status: 451,
    data: Buffer.from(JSON.stringify({
      error: 'This project is unavailable for legal reasons',
      url: takedown.url
    }))
  };
};

const getProjectToken = (data: Buffer): string | undefined => {
  const json = parseJson(data.toString());
  if (!isRecord(json)) return undefined;
  const token = json.project_token;
  return typeof token === 'string' ? token : undefined;
};

export const getProjectMeta = async (projectId: string): Promise<CachedResponse> => {
  if (!ScratchUtils.isValidIdentifier(projectId)) return wrapError(new APIError.BadRequest('Invalid project ID'));
  const takedown = checkTakedown(projectId);
  if (takedown) return takedown;
  const id = `projects/${projectId}`;
  return computeIfMissing('projects', id, (data) => {
    if (!data) {
      // Project is unshared, invalid, etc.
      return now() + MINUTE * 30;
    }
    const token = getProjectToken(data);
    if (!token) return 0;
    const unixTimestamp = +token.split('_')[0]! * 1000;
    if (!unixTimestamp) return 0;
    return unixTimestamp - SECOND * 5;
  }, () => {
    return apiQueue.queuePromise(`${endpoints.SCRATCH_API}/projects/${projectId}/`);
  });
};

export const getUser = async (username: string): Promise<CachedResponse> => {
  if (!ScratchUtils.isValidUsername(username)) return wrapError(new APIError.BadRequest('Invalid username'));
  const id = `users/${username}`;
  return computeIfMissing('users', id, HOUR * 24, () => {
    return apiQueue.queuePromise(`${endpoints.SCRATCH_API}/users/${username}/`);
  });
};

export const getStudioPage = async (studioId: string, offset: string): Promise<CachedResponse> => {
  if (!ScratchUtils.isValidIdentifier(studioId)) return wrapError(new APIError.BadRequest('Invalid studio ID'));
  if (!ScratchUtils.isValidOffset(offset)) return wrapError(new APIError.BadRequest('Invalid offset'));
  const id = `studios/${studioId}/${offset}`;
  return computeIfMissing('studio_pages', id, HOUR * 6, () => {
    return apiQueue.queuePromise(`${endpoints.SCRATCH_API}/studios/${studioId}/projects?offset=${offset}&limit=40`);
  });
};

export const getThumbnail = async (projectId: string): Promise<CachedResponse> => {
  if (!ScratchUtils.isValidIdentifier(projectId)) return wrapError(new APIError.BadRequest('Invalid project ID'));
  const id = `thumbnails/${projectId}`;
  return computeIfMissing('thumbnail_raw', id, HOUR * 6, () => {
    return imageQueue.queuePromise(`${endpoints.SCRATCH_UPLOADS}/projects/thumbnails/${projectId}.png`);
  });
};

export const getResizedThumbnail = async (
  projectId: string,
  width: number,
  height: number,
  format: string
): Promise<CachedResponse> => {
  if (!ScratchUtils.isValidIdentifier(projectId)) return wrapError(new APIError.BadRequest('Invalid project ID'));
  if (typeof width !== 'number' || width > 480 || width <= 0 || !Number.isFinite(width) || Math.floor(width) !== width) {
    return wrapError(new APIError.BadRequest('Width is invalid'));
  }
  if (typeof height !== 'number' || height > 360 || height <= 0 || !Number.isFinite(height) || Math.floor(height) !== height) {
    return wrapError(new APIError.BadRequest('Height is invalid'));
  }
  const takedown = checkTakedown(projectId);
  if (takedown) return takedown;
  const id = `thumbnails/${projectId}/${width}/${height}/${format}`;
  return computeIfMissing('thumbnails', id, HOUR * 3, () => {
    return getThumbnail(projectId)
      .then((result) => {
        if (result.status !== 200) {
          throw new APIError.BadRequest('Could not load thumbnail');
        }
        return resizeImage(result.data, width, height, format);
      });
  });
};

export const getAvatar = async (userId: string): Promise<CachedResponse> => {
  if (!ScratchUtils.isValidIdentifier(userId)) return wrapError(new APIError.BadRequest('Invalid user ID'));
  const id = `avatars/${userId}`;
  return computeIfMissing('avatars', id, HOUR * 6, () => {
    return imageQueue.queuePromise(`${endpoints.SCRATCH_UPLOADS}/users/avatars/${userId}.png`);
  });
};

const getAvatarThumbnailUrl = (json: unknown): string | undefined => {
  if (!isRecord(json)) return undefined;
  const profile = json.profile;
  if (!isRecord(profile)) return undefined;
  const images = profile.images;
  if (!isRecord(images)) return undefined;
  const thumbnailUrl = images['90x90'];
  return typeof thumbnailUrl === 'string' ? thumbnailUrl : undefined;
};

export const getAvatarByUsername = async (username: string): Promise<CachedResponse> => {
  const data = await getUser(username);
  if (data.status !== 200) {
    return data;
  }
  const json = parseJson(data.data.toString('utf-8'));
  const thumbnailUrl = getAvatarThumbnailUrl(json);
  if (!thumbnailUrl) {
    return wrapError(new APIError.InternalError('Avatar information was not available'));
  }
  const thumbnailMatch = thumbnailUrl.match(/(\d{2,})_/);
  const avatarId = thumbnailMatch?.[1];
  if (avatarId) {
    return getAvatar(avatarId);
  }
  return wrapError(new APIError.InternalError('Avatar information was not available'));
};

const isMeaninglessTranslation = (language: string, text: string): boolean => (
  // Strings that are just numbers should not be translated. Scratch will always just return the
  // same number without translation.
  (/\d/.test(text) && !isNaN(+text)) ||
  // Strings that are too long should not be translated.
  text.length > 100 ||
  // Strings that are just single characters or empty should not be translated.
  text.length <= 1 ||
  // Some other common autogenerated translations we've observed.
  /^[a-z&]\d+$/.test(text) ||
  /[0-9]{15}/.test(text) ||
  /^[a-zA-Z]{25}$/.test(text) ||
  /^[a-z0-9]{100}$/.test(text) ||
  /^Combo of \d{5,} Fruits!$/.test(text) ||
  /^안녕-?\d{5,}$/.test(text) ||
  /^\d+\$$/.test(text) ||
  (language === 'az' && /^[01][a-z]+$/i.test(text))
);

const spokenLanguages: Record<string, unknown> = languages.spokenLanguages;

export const getTranslate = async (language: unknown, text: unknown): Promise<CachedResponse> => {
  if (typeof language !== 'string') return wrapError(new APIError.BadRequest('Invalid language'));
  if (!Object.hasOwn(spokenLanguages, language)) return wrapError(new APIError.BadRequest('Unknown language'));
  if (typeof text !== 'string') return wrapError(new APIError.BadRequest('Invalid text'));
  const expires = HOUR * 24 * 90;
  if (isMeaninglessTranslation(language, text)) {
    metrics.cacheLookups.inc({
      type: 'translate',
      result: 'skipped'
    });
    return {
      status: 200,
      data: Buffer.from(JSON.stringify({
        result: text
      })),
      expires: now() + expires
    };
  }
  const id = `translate/${language}/${text}`;
  return computeIfMissing('translate', id, (data) => {
    if (data) {
      return now() + HOUR * 24 * 30;
    }
    return now() + HOUR;
  }, () => {
    return translateQueue.queuePromise(`${endpoints.SCRATCH_TRANSLATE}/translate?language=${language}&text=${encodeURIComponent(text)}`);
  }, (error: unknown) => {
    return {
      error: APIError.getMessage(error),
      result: text
    };
  });
};

export const getTTS = async (locale: unknown, gender: unknown, text: unknown): Promise<CachedResponse> => {
  if (typeof locale !== 'string' || !TTS_LOCALES.includes(locale)) return wrapError(new APIError.BadRequest('Unknown locale'));
  if (gender !== 'male' && gender !== 'female') return wrapError(new APIError.BadRequest('Invalid gender'));
  if (typeof text !== 'string') return wrapError(new APIError.BadRequest('Invalid text'));

  // Truncate the same as the VM does
  const truncatedText = text.substring(0, 128);

  const id = `tts/${locale}/${gender}/${truncatedText}`;
  return computeIfMissing('tts', id, HOUR * 24 * 7, () => {
    return ttsQueue.queuePromise(`${endpoints.SCRATCH_SYNTH}/synth?locale=${locale}&gender=${gender}&text=${encodeURIComponent(truncatedText)}`);
  });
};

export const getAsset = (md5ext: string): CachedResponse | Promise<CachedResponse> => {
  if (!ScratchUtils.isValidAssetMd5ext(md5ext)) return wrapError(new APIError.BadRequest('Invalid asset ID'));
  const id = `assets/${md5ext}`;
  return computeIfMissing('assets', id, HOUR * 24, () => {
    return apiQueue.queuePromise(`${endpoints.SCRATCH_ASSETS}/internalapi/asset/${md5ext}/get/`);
  });
};

const deleteEntryStatement = db.prepare<[number]>(`DELETE FROM cache WHERE expires < ?;`);
export const removeExpiredEntries = (): void => {
  deleteEntryStatement.run(now());
};

export const removeEverything = (): void => {
  db.prepare(`DELETE FROM cache;`).run();
};

