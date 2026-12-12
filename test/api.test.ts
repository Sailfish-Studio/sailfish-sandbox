import {beforeEach, describe, expect, test, vi} from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import app from '../src/server.ts';
import {removeEverything} from '../src/api.ts';
import {cacheLookups, registry} from '../src/metrics.ts';

const futureToken = (): string => `${Math.floor(Date.now() / 1000) + 3600}_abcdef`;

const thumbnailSource = await sharp({
  create: {
    width: 640,
    height: 480,
    channels: 3,
    background: {r: 120, g: 140, b: 160}
  }
}).jpeg().toBuffer();

const avatarSource = await sharp({
  create: {
    width: 60,
    height: 60,
    channels: 4,
    background: {r: 10, g: 20, b: 30, alpha: 1}
  }
}).png().toBuffer();

const audioSource = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(4096, 1)]);

const studioProjects = Array.from({length: 41}, (_, i) => ({id: 1000 + i, title: `Project ${i}`}));

const toUrl = (input: Parameters<typeof fetch>[0]): URL => {
  if (typeof input === 'string') return new URL(input);
  if (input instanceof URL) return input;
  return new URL(input.url);
};

const jsonResponse = (body: unknown): Response => new Response(JSON.stringify(body), {
  status: 200,
  headers: {'content-type': 'application/json'}
});

const binaryResponse = (body: Buffer, contentType: string): Response => new Response(body, {
  status: 200,
  headers: {'content-type': contentType}
});

const fetchMock = vi.fn(async (input: Parameters<typeof fetch>[0]): Promise<Response> => {
  const url = toUrl(input);
  const path = url.pathname;

  if (url.hostname === 'api.scratch.mit.edu') {
    if (path.startsWith('/projects/')) {
      return jsonResponse({id: 104, project_token: futureToken()});
    }
    if (path.startsWith('/users/')) {
      return jsonResponse({
        id: 1882674,
        username: 'griffpatch',
        profile: {images: {'90x90': 'https://uploads.scratch.mit.edu/users/avatars/139_90x90.png'}}
      });
    }
    if (path.startsWith('/studios/')) {
      const offset = +(url.searchParams.get('offset') ?? '0');
      return jsonResponse(studioProjects.slice(offset));
    }
  }

  if (url.hostname === 'uploads.scratch.mit.edu') {
    if (path.includes('/users/avatars/')) {
      return binaryResponse(avatarSource, 'image/png');
    }
    return binaryResponse(thumbnailSource, 'image/jpeg');
  }

  if (url.hostname === 'translate-service.scratch.mit.edu') {
    return jsonResponse({result: 'translated'});
  }

  if (url.hostname === 'synthesis-service.scratch.mit.edu') {
    return binaryResponse(audioSource, 'audio/mpeg');
  }

  return new Response('not found', {status: 404});
});

const getCacheLookups = async (type: string): Promise<number> => {
  const {values} = await cacheLookups.get();
  return values
    .filter((value) => value.labels['type'] === type)
    .reduce((sum, value) => sum + value.value, 0);
};

const bufferBody = (body: unknown): Buffer => {
  if (!Buffer.isBuffer(body)) throw new Error('Expected response body to be a Buffer');
  return body;
};

const expectImage = async (
  res: {body: unknown},
  format: string,
  width: number,
  height: number
): Promise<void> => {
  const metadata = await sharp(bufferBody(res.body)).metadata();
  expect(metadata.format).toBe(format);
  expect(metadata.width).toBe(width);
  expect(metadata.height).toBe(height);
};

beforeEach(() => {
  registry.resetMetrics();
  removeEverything();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

describe('project API', () => {
  test('serves project metadata', async () => {
    const res = await request(app).get('/api/projects/104')
      .expect('Content-Type', /json/)
      .expect(200);
    expect(res.body.id).toBe(104);
    expect(await getCacheLookups('projects')).toBe(1);
  });

  test('serves project metadata under /proxy', async () => {
    const res = await request(app).get('/proxy/projects/104')
      .expect('Content-Type', /json/)
      .expect(200);
    expect(res.body.id).toBe(104);
    expect(await getCacheLookups('projects')).toBe(1);
  });

  test('rejects an invalid project ID', async () => {
    await request(app).get('/api/projects/not-a-number')
      .expect('Content-Type', /json/)
      .expect(400);
  });
});

describe('user API', () => {
  test('serves users', async () => {
    const res = await request(app).get('/api/users/griffpatch')
      .expect('Content-Type', /json/)
      .expect(200);
    expect(res.body.id).toBe(1882674);
    expect(await getCacheLookups('users')).toBe(1);
  });

  test('serves users under /proxy', async () => {
    const res = await request(app).get('/proxy/users/griffpatch')
      .expect('Content-Type', /json/)
      .expect(200);
    expect(res.body.id).toBe(1882674);
    expect(await getCacheLookups('users')).toBe(1);
  });
});

describe('studio projects', () => {
  test('paginates with offset', async () => {
    const firstPage = await request(app).get('/api/studios/15926401/projects?offset=0')
      .expect('Content-Type', /json/)
      .expect(200);
    expect(Array.isArray(firstPage.body)).toBe(true);
    expect(firstPage.body.length).toBeGreaterThan(10);
    expect(await getCacheLookups('studio_pages')).toBe(1);
    const secondPage = await request(app).get('/api/studios/15926401/projects?offset=1')
      .expect(200);
    expect(secondPage.body[0]).toEqual(firstPage.body[1]);
    expect(await getCacheLookups('studio_pages')).toBe(2);
  });

  test('paginates under /proxy', async () => {
    const firstPage = await request(app).get('/proxy/studios/15926401/projects?offset=0')
      .expect('Content-Type', /json/)
      .expect(200);
    expect(Array.isArray(firstPage.body)).toBe(true);
    expect(firstPage.body.length).toBeGreaterThan(10);
    const secondPage = await request(app).get('/proxy/studios/15926401/projects?offset=1')
      .expect(200);
    expect(secondPage.body[0]).toEqual(firstPage.body[1]);
    expect(await getCacheLookups('studio_pages')).toBe(2);
  });
});

describe('thumbnails', () => {
  test('serves resized thumbnails in the requested format', async () => {
    await request(app).get('/thumbnails/1')
      .expect('Content-Type', 'image/jpeg')
      .expect(200)
      .expect('Vary', /accept/i)
      .then((res) => expectImage(res, 'jpeg', 480, 360));
    await request(app).get('/thumbnails/1')
      .set('Accept', '*/*')
      .expect('Content-Type', 'image/jpeg')
      .expect(200)
      .then((res) => expectImage(res, 'jpeg', 480, 360));
    await request(app).get('/thumbnails/1')
      .set('Accept', 'image/webp')
      .expect('Content-Type', 'image/webp')
      .expect(200)
      .then((res) => expectImage(res, 'webp', 480, 360));
    await request(app).get('/thumbnails/1')
      .set('Accept', 'image/webp,*/*;q=0.8')
      .expect('Content-Type', 'image/webp')
      .expect(200)
      .then((res) => expectImage(res, 'webp', 480, 360));
    await request(app).get('/thumbnails/1?width=240&height=180')
      .set('Accept', 'image/webp,*/*;q=0.8')
      .expect('Content-Type', 'image/webp')
      .expect(200)
      .then((res) => expectImage(res, 'webp', 240, 180));
    await request(app).get('/thumbnails/1?width=481&height=361').expect(400);
    await request(app).get('/thumbnails/1?width=0&height=0').expect(400);
    await request(app).get('/thumbnails/1?width=-4').expect(400);
    await request(app).get('/thumbnails/1?width=100.5&height=80').expect(400);
    await request(app).get('/thumbnails/1?width=a').expect(400);
    await request(app).get('/thumbnails/1?width=240')
      .expect(200)
      .then((res) => expectImage(res, 'jpeg', 240, 360));
    expect(await getCacheLookups('thumbnails')).toBe(6);
  });
});

describe('avatars', () => {
  test('serves avatars by ID', async () => {
    await request(app).get('/avatars/139')
      .expect('Content-Type', 'image/png')
      .expect(200)
      .then((res) => expectImage(res, 'png', 60, 60));
    expect(await getCacheLookups('avatars')).toBe(1);
  });

  test('serves avatars by username', async () => {
    await request(app).get('/avatars/by-username/TestMuffin')
      .expect('Content-Type', 'image/png')
      .expect(200)
      .then((res) => expectImage(res, 'png', 60, 60));
    expect(await getCacheLookups('users')).toBe(1);
    expect(await getCacheLookups('avatars')).toBe(1);
  });
});

describe('translate', () => {
  test('translates text', async () => {
    const res = await request(app).get('/translate/translate?language=en&text=hello world')
      .expect('Content-Type', /json/)
      .expect(200);
    expect(res.body.result).toBe('translated');
    expect(await getCacheLookups('translate')).toBe(1);
  });

  test('short-circuits untranslatable text', async () => {
    const res = await request(app).get('/translate/translate?language=en&text=12345')
      .expect('Content-Type', /json/)
      .expect(200);
    expect(res.body.result).toBe('12345');
  });

  test('rejects unknown languages', async () => {
    await request(app).get('/translate/translate?language=xx&text=hello')
      .expect('Content-Type', /json/)
      .expect(400);
  });
});

describe('tts', () => {
  test('serves synthesized audio and rejects invalid input', async () => {
    const res = await request(app).get('/tts/synth?locale=en-US&gender=female&text=hello')
      .buffer(true)
      .parse((stream, callback) => {
        const chunks: Buffer[] = [];
        stream.on('data', (chunk: Buffer) => chunks.push(chunk));
        stream.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect('Content-Type', 'audio/mpeg')
      .expect(200);
    const body = bufferBody(res.body);
    expect(body.length).toBeGreaterThan(1000);
    expect(body.subarray(0, 3).toString()).toBe('ID3');
    expect(await getCacheLookups('tts')).toBe(1);

    await request(app).get('/tts/synth?locale=xx-XX&gender=female&text=hello')
      .expect('Content-Type', /json/)
      .expect(400);
    await request(app).get('/tts/synth?locale=en-US&gender=other&text=hello')
      .expect('Content-Type', /json/)
      .expect(400);
    await request(app).get('/tts/synth?locale=en-US&gender=female')
      .expect('Content-Type', /json/)
      .expect(400);
    expect(await getCacheLookups('tts')).toBe(1);
  });
});

describe('server behavior', () => {
  test('adds security headers', async () => {
    const res = await request(app).get('/api/projects/104');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  test('serves the 404 page for unknown routes', async () => {
    const res = await request(app).get('/does-not-exist').expect(404);
    expect(res.headers['content-type']).toContain('html');
  });

  test('removed proxies return 404', async () => {
    await request(app).get('/cloud-proxy/anything').expect(404);
    await request(app).get('/site-proxy/anything').expect(404);
  });
});
