import { ApiError, getSession, startSession } from './auth.js';

const PREFIX = '/api/cleanduty';
const PHOTO_LIMIT = 512 * 1024;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const HOUR = 3600000;
const MAX_PHOTOS = 36;
const UUID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const allowedOrigins = new Set([
  'https://wlsap.02studio.xyz',
  'https://wlsa.02studio.xyz',
  'https://wlsa.pages.dev',
  'https://localhost',
  'null',
]);
export const schoolDay = (now = Date.now()) => new Date(now + 8 * 3600000).toISOString().slice(0, 10);
const invalid = () => {
  throw new ApiError(400, 'Check the photo and text, then try again.');
};
async function readJson(req, limit) {
  if (!req.headers.get('content-type')?.startsWith('application/json')) invalid();
  if (Number(req.headers.get('content-length')) > limit) throw new ApiError(413, 'The photo is too large.');
  const reader = req.body?.getReader();
  if (!reader) invalid();
  const decoder = new TextDecoder();
  let size = 0,
    text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new ApiError(413, 'The photo is too large.');
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    const result = JSON.parse(text + decoder.decode());
    if (result && typeof result === 'object' && !Array.isArray(result)) return result;
  } catch {}
  invalid();
}
function jpeg(encoded) {
  if (typeof encoded !== 'string' || encoded.length > Math.ceil(PHOTO_LIMIT / 3) * 4) invalid();
  let bytes;
  try {
    bytes = Uint8Array.fromBase64(encoded);
  } catch {
    invalid();
  }
  if (
    bytes.length > PHOTO_LIMIT ||
    bytes[0] !== 255 ||
    bytes[1] !== 216 ||
    bytes.at(-2) !== 255 ||
    bytes.at(-1) !== 217
  )
    invalid();
  // Keep JPEG image data but discard application metadata (including EXIF GPS)
  // even if a client uploads without using the app's canvas encoder.
  const kept = [bytes.subarray(0, 2)];
  let offset = 2,
    boundedFrame = false;
  while (offset < bytes.length - 2) {
    if (bytes[offset] !== 255) invalid();
    const marker = bytes[offset + 1];
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2 || offset + 2 + length > bytes.length) invalid();
    if (marker === 0xc0 || marker === 0xc2) {
      if (length < 8) invalid();
      const height = (bytes[offset + 5] << 8) | bytes[offset + 6],
        width = (bytes[offset + 7] << 8) | bytes[offset + 8];
      if (!height || !width || height > 1600 || width > 1600) invalid();
      boundedFrame = true;
    }
    if (marker === 0xda) {
      if (!boundedFrame) invalid();
      kept.push(bytes.subarray(offset));
      const clean = new Uint8Array(kept.reduce((sum, piece) => sum + piece.length, 0));
      let at = 0;
      for (const piece of kept) {
        clean.set(piece, at);
        at += piece.length;
      }
      return clean;
    }
    const end = offset + 2 + length;
    if ((marker < 0xe0 || marker > 0xef) && marker !== 0xfe) kept.push(bytes.subarray(offset, end));
    offset = end;
  }
  invalid();
}
const stats = `SELECT p.day,p.class,p.note,p.photo,p.version,p.gallery,p.editor=?1 AS owned,
 (SELECT count(*) FROM likes l WHERE l.day=p.day AND l.class=p.class) likes,
 EXISTS(SELECT 1 FROM likes l WHERE l.day=p.day AND l.class=p.class AND actor=?1) liked,
 (SELECT count(*) FROM comments c WHERE c.day=p.day AND c.class=p.class) comments FROM posts p`;
async function feed(db, url, actor) {
  const today = schoolDay(),
    before = url.searchParams.get('before') ?? today;
  if (!DAY.test(before) || before > today) invalid();
  const days = await db
    .prepare('SELECT DISTINCT day FROM posts WHERE gallery IS NULL AND day<? ORDER BY day DESC LIMIT 8')
    .bind(before)
    .all();
  const history = days.results.slice(0, 7).map((row) => row.day);
  const dates = url.searchParams.has('before') ? history : [today, ...history];
  const posts = dates.length
    ? (
        await db
          .prepare(
            stats +
              ' WHERE p.day IN (' +
              dates.map((_, i) => '?' + (i + 2)).join(',') +
              ') ORDER BY day DESC,class',
          )
          .bind(actor, ...dates)
          .all()
      ).results
    : [];
  const selected = actor
    ? await db
        .prepare('SELECT class FROM duty_classes WHERE day=? AND actor=?')
        .bind(today, actor)
        .first('class')
    : null;
  return { today, selected, posts: posts.map(publicPost), next: days.results.length > 7 ? history.at(-1) : null };
}
function publicPost(row) {
  const { gallery, owned, ...post } = row;
  if (gallery === null) return post;
  return {
    month: row.day, class: row.class, version: row.version, photos: JSON.parse(gallery),
    owned: !!owned, likes: row.likes, liked: row.liked, comments: row.comments,
  };
}

function albumCalendar(env) {
  const today = schoolDay();
  const firstMonth = env.FIRST_MONTH;
  const current = today.slice(0, 7);
  return { today, firstMonth, current, latest: current < firstMonth ? firstMonth : current };
}

async function albums(env, url, actor) {
  const { today, firstMonth, current, latest } = albumCalendar(env);
  const month = url.searchParams.get('month') ?? latest;
  if (!MONTH.test(month) || month < firstMonth || month > latest) invalid();
  const posts = await env.DB.prepare(stats + ' WHERE p.day=?2 AND p.gallery IS NOT NULL ORDER BY p.class')
    .bind(actor, month).all();
  const selected = actor
    ? await env.DB.prepare('SELECT class FROM duty_classes WHERE day=? AND actor=?')
        .bind(month, actor).first('class')
    : null;
  return { today, firstMonth, month, selected, open: month === current, posts: posts.results.map(publicPost) };
}

function checkMonth(env, month) {
  const { firstMonth, current, today } = albumCalendar(env);
  if (month < firstMonth || month !== current) throw new ApiError(409, 'Only the current month is open for uploads.');
  return today;
}

async function stagePhoto(req, env, month, actor) {
  checkMonth(env, month);
  const { photo } = await readJson(req, 720000);
  const bytes = jpeg(photo);
  const key = crypto.randomUUID();
  const result = await env.DB.prepare(
    `INSERT INTO album_media(photo,actor,created,bytes)
     SELECT ?1,?2,?3,?4 WHERE (SELECT count(*) FROM album_media WHERE actor=?2 AND created>?5)<72`,
  ).bind(key, actor, Date.now(), bytes.toBase64(), Date.now() - HOUR).run();
  if (!result.meta.changes) throw new ApiError(429, 'Too many photo uploads. Please try again later.');
  return { photo: key };
}

function validateGallery(photos, today) {
  if (!Array.isArray(photos) || !photos.length || photos.length > MAX_PHOTOS) invalid();
  const keys = new Set();
  return photos.map(item => {
    if (!item || typeof item !== 'object') invalid();
    const { photo, date, event, highlight } = item;
    if (typeof photo !== 'string' || !UUID.test(photo) || keys.has(photo) ||
        typeof date !== 'string' || !DAY.test(date) || date > today ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
        typeof event !== 'string' || !event.trim() || event.length > 80 ||
        typeof highlight !== 'string' || !highlight.trim() || highlight.length > 180) invalid();
    keys.add(photo);
    return { photo, date, event: event.trim(), highlight: highlight.trim() };
  });
}

async function saveAlbum(req, env, ctx, month, group, actor) {
  const today = checkMonth(env, month);
  const { version, photos } = await readJson(req, 64000);
  if (!Number.isSafeInteger(version) || version < 0) invalid();
  const gallery = validateGallery(photos, today);
  const db = env.DB;
  // Check ownership, the original version and every staged photo inside the same
  // transaction. Two people publishing at once cannot mix or overwrite albums.
  const allowed = `strftime('%Y-%m','now','+8 hours')=?1
    AND NOT EXISTS (SELECT 1 FROM duty_classes WHERE day=?1 AND actor=?3 AND class<>?2)
    AND NOT EXISTS (
      SELECT 1 FROM json_each(?4) j LEFT JOIN album_media m ON m.photo=json_extract(j.value,'$.photo')
      WHERE m.photo IS NULL OR m.actor<>?3 OR
        (m.month IS NOT NULL AND (m.month<>?1 OR m.class<>?2))
    )`;
  const sql = version === 0
    ? `INSERT INTO posts(day,class,editor,gallery,photo,note,version)
       SELECT ?1,?2,?3,?4,?5,'',1 WHERE ${allowed} ON CONFLICT(day,class) DO NOTHING`
    : `UPDATE posts SET gallery=?4, photo=?5, version=version+1
       WHERE day=?1 AND class=?2 AND editor=?3 AND version=?6 AND ${allowed}`;
  const args = [month, group, actor, JSON.stringify(gallery), gallery[0].photo];
  if (version) args.push(version);
  const [saved, published] = await db.batch([
    db.prepare(sql).bind(...args),
    db.prepare(`UPDATE album_media SET month=?1,class=?2,bytes=NULL
      WHERE month IS NULL AND actor=?3 AND photo IN (
        SELECT json_extract(j.value,'$.photo') FROM posts p, json_each(p.gallery) j
        WHERE p.day=?1 AND p.class=?2 AND p.editor=?3
      ) RETURNING photo`).bind(month, group, actor),
  ]);
  if (!saved.meta.changes) throw new ApiError(409, 'This album changed or a photo expired. Refresh and try again.');
  // Each copy makes three requests. The scheduled queue drains the remainder
  // within the free plan's per-invocation limit. D1 already serves all photos.
  ctx.waitUntil((async () => {
    for (const { photo } of published.results.slice(0, 12)) await syncPhoto(env, photo);
  })());
  return { ok: true };
}
async function syncPhoto(env, key, uploaded) {
  const row = uploaded
    ? { bytes: uploaded, copied: null }
    : await env.DB.prepare('SELECT bytes,copied FROM photo_queue WHERE photo=?').bind(key).first();
  if (!row) return;
  if (row.bytes === null) {
    await env.PHOTOS.delete(key);
    await env.DB.prepare('DELETE FROM photo_queue WHERE photo=? AND bytes IS NULL').bind(key).run();
    return;
  }
  if (row.copied !== null) return;
  await env.PHOTOS.put(key, uploaded || stagedBytes(row.bytes));
  await env.DB.prepare('UPDATE photo_queue SET copied=? WHERE photo=? AND bytes IS NOT NULL')
    .bind(Date.now(), key)
    .run();
}
// D1 transports BLOB values as JSON arrays. Base64 keeps the retry copy compact.
function stagedBytes(value) {
  return typeof value === 'string' ? Uint8Array.fromBase64(value) : new Uint8Array(value);
}
async function save(req, env, ctx, day, group, actor) {
  if (day !== schoolDay()) throw new ApiError(409, 'Only today’s check-in can be edited.');
  const { version, note, photo } = await readJson(req, 720000);
  if (
    !Number.isSafeInteger(version) ||
    version < 0 ||
    typeof note !== 'string' ||
    note.length > 500 ||
    (!version && !photo)
  )
    invalid();
  const bytes = photo == null ? null : jpeg(photo);
  const key = bytes ? crypto.randomUUID() : null;
  const allowedClass = 'NOT EXISTS (SELECT 1 FROM duty_classes WHERE day=?1 AND actor=?5 AND class<>?2)';
  const today = "date('now','+8 hours')=?1";
  const sql =
    version === 0
      ? `INSERT INTO posts(day,class,note,photo,editor,version) SELECT ?1,?2,?3,?4,?5,1 WHERE ${allowedClass} AND ${today} ON CONFLICT(day,class) DO NOTHING`
      : `UPDATE posts SET note=?3,photo=coalesce(?4,photo),editor=?5,version=version+1 WHERE day=?1 AND class=?2 AND version=?6 AND ${allowedClass} AND ${today}`;
  const args = [day, group, note.trim(), key, actor];
  if (version) args.push(version);
  const ops = [env.DB.prepare(sql).bind(...args)];
  if (bytes)
    ops.push(
      env.DB.prepare(
        'INSERT INTO photo_queue(photo,bytes) SELECT ?,? WHERE EXISTS(SELECT 1 FROM posts WHERE photo=?)',
      ).bind(key, bytes.toBase64(), key),
    );
  const [result] = await env.DB.batch(ops);
  if (!result.meta.changes)
    throw new ApiError(
      409,
      'This check-in changed or belongs to a different class. Refresh it before editing.',
    );
  if (key) ctx.waitUntil(syncPhoto(env, key, bytes));
  return { ok: true };
}
async function photoResponse(env, key, req, ctx) {
  // A removed or replaced photo can still be present in KV or the edge cache.
  const published = await env.DB.prepare(
    'SELECT 1 FROM posts WHERE photo=?1 UNION ALL SELECT 1 FROM album_media WHERE photo=?1 AND month IS NOT NULL LIMIT 1',
  ).bind(key).first();
  if (!published) throw new ApiError(404, 'Photo not found.');
  const cache = globalThis.caches?.default;
  const cacheKey = new Request(new URL(PREFIX + '/photos/' + key, req.url));
  const cached = await cache?.match(cacheKey);
  if (cached) {
    const res = new Response(cached.body, cached);
    res.headers.set('cache-control', 'no-store');
    return res;
  }
  let bytes = await env.PHOTOS.get(key, 'arrayBuffer');
  if (!bytes) {
    const pending = await env.DB.prepare('SELECT bytes FROM photo_queue WHERE photo=? AND bytes IS NOT NULL')
      .bind(key)
      .first('bytes');
    if (!pending) throw new ApiError(404, 'Photo not found.');
    bytes = stagedBytes(pending);
  }
  const res = new Response(bytes, {
    headers: {
      'content-type': 'image/jpeg',
      'cache-control': 'public, max-age=86400, immutable',
      'x-content-type-options': 'nosniff',
    },
  });
  if (cache) ctx.waitUntil(cache.put(cacheKey, res.clone()));
  res.headers.set('cache-control', 'no-store');
  return res;
}
async function route(req, env, ctx) {
  const url = new URL(req.url),
    path = url.pathname.slice(PREFIX.length);
  if (!url.pathname.startsWith(PREFIX + '/')) throw new ApiError(404, 'Not found.');
  if (req.method === 'GET' && path.startsWith('/photos/') && UUID.test(path.slice(8)))
    return photoResponse(env, path.slice(8), req, ctx);
  if (path === '/session' && req.method === 'POST') return startSession(req, env, await readJson(req, 4096));
  const session = await getSession(req, env.DB);
  const actor = session?.actor ?? null;
  if (path === '/feed' && req.method === 'GET') return feed(env.DB, url, actor);
  if (path === '/albums' && req.method === 'GET') return albums(env, url, actor);
  const upload = path.match(/^\/albums\/(\d{4}-\d\d)\/uploads$/);
  if (upload && req.method === 'POST') {
    if (!actor) throw new ApiError(401, 'Sign in to PowerSchool.');
    return stagePhoto(req, env, upload[1], actor);
  }
  const monthly = path.startsWith('/albums/');
  const match = monthly
    ? path.match(/^\/albums\/(\d{4}-\d\d)\/([1-4])(?:\/(likes|comments))?$/)
    : path.match(/^\/posts\/(\d{4}-\d\d-\d\d)\/([1-4])(?:\/(likes|comments))?$/);
  if (!match) throw new ApiError(404, 'Not found.');
  const [, day, group, action] = match;
  if (req.method !== 'GET' && !actor) throw new ApiError(401, 'Sign in to PowerSchool.');
  if (!action && req.method === 'PUT') {
    if (!(await env.WRITES.limit({ key: actor })).success)
      throw new ApiError(429, 'Please try again in a minute.');
    if (monthly) return saveAlbum(req, env, ctx, day, Number(group), actor);
    return save(req, env, ctx, day, Number(group), actor);
  }
  const db = env.DB;
  if (!(await db.prepare('SELECT 1 FROM posts WHERE day=? AND class=?').bind(day, group).first()))
    throw new ApiError(404, monthly ? 'Album not found.' : 'Check-in not found.');
  if (action === 'likes' && ['PUT', 'DELETE'].includes(req.method)) {
    const sql =
      req.method === 'PUT'
        ? 'INSERT OR IGNORE INTO likes VALUES(?,?,?)'
        : 'DELETE FROM likes WHERE day=? AND class=? AND actor=?';
    await db.prepare(sql).bind(day, group, actor).run();
  } else if (action === 'comments' && req.method === 'GET') {
    const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER);
    if (!Number.isSafeInteger(before) || before < 1) invalid();
    const rows = (
      await db
        .prepare(
          'SELECT id,author_name AS author,body,created FROM comments WHERE day=? AND class=? AND id<? ORDER BY id DESC LIMIT 21',
        )
        .bind(day, group, before)
        .all()
    ).results;
    return { items: rows.slice(0, 20), next: rows.length > 20 ? rows[19].id : null };
  } else if (action === 'comments' && req.method === 'POST') {
    const { body, nonce } = await readJson(req, 4096);
    if (typeof body !== 'string' || !body.trim() || body.length > 500 || !UUID.test(nonce)) invalid();
    const insert = await db
      .prepare(
        `INSERT OR IGNORE INTO comments(day,class,actor,nonce,body,created,author_name)
      SELECT ?,?,?,?,?,?,? WHERE (SELECT count(*) FROM comments WHERE actor=? AND created>?)<10`,
      )
      .bind(day, group, actor, nonce, body.trim(), Date.now(), session.displayName, actor, Date.now() - 60000)
      .run();
    if (
      !insert.meta.changes &&
      !(await db.prepare('SELECT 1 FROM comments WHERE actor=? AND nonce=?').bind(actor, nonce).first())
    )
      throw new ApiError(429, 'Please try again in a minute.');
  } else throw new ApiError(405, 'Method not allowed.');
  const row = await db
    .prepare(stats + ' WHERE day=?2 AND class=?3')
    .bind(actor, day, group)
    .first();
  return publicPost(row);
}
export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get('origin');
    if (origin && !allowedOrigins.has(origin) && !/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin))
      return new Response(null, { status: 403 });
    let result;
    try {
      const data =
        req.method === 'OPTIONS' ? new Response(null, { status: 204 }) : await route(req, env, ctx);
      result = data instanceof Response ? data : Response.json(data);
    } catch (e) {
      if (!(e instanceof ApiError)) console.error('Clean Duty request failed', e.name);
      result = Response.json(
        { error: e instanceof ApiError ? e.message : 'Clean Duty is temporarily unavailable.' },
        { status: e instanceof ApiError ? e.status : 503 },
      );
    }
    const res = new Response(result.body, result);
    if (!res.headers.has('cache-control')) res.headers.set('cache-control', 'no-store');
    if (origin) {
      res.headers.set('access-control-allow-origin', origin);
      if (origin === 'https://wlsap.02studio.xyz')
        res.headers.set('access-control-allow-credentials', 'true');
      res.headers.set('access-control-allow-methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.headers.set('access-control-allow-headers', 'Authorization, Content-Type');
      res.headers.append('vary', 'Origin');
    }
    return res;
  },
  async scheduled(event, env) {
    const db = env.DB;
    await db.batch([
      db.prepare('DELETE FROM sessions WHERE expires<=?').bind(Date.now()),
      db.prepare('DELETE FROM album_media WHERE month IS NULL AND created<?').bind(Date.now() - HOUR),
      db.prepare('DELETE FROM photo_queue WHERE bytes IS NOT NULL AND copied<?').bind(Date.now() - 3600000),
    ]);
    const pending = await db
      .prepare('SELECT photo FROM photo_queue WHERE copied IS NULL OR (bytes IS NULL AND copied<?) LIMIT 12')
      .bind(Date.now() - 3600000)
      .all();
    for (const row of pending.results) await syncPhoto(env, row.photo);
  },
};
