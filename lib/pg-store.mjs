import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';
import { fileURLToPath } from 'node:url';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEED_POSTS_DIR = path.resolve(__dirname, '..', 'data', 'posts');

let pool = null;
let initPromise = null;

function getConnectionString() {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
}

export function isPostgresEnabled() {
  return Boolean(getConnectionString());
}

function getPool() {
  if (pool) return pool;
  const connectionString = getConnectionString();
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
  pool = new Pool({
    connectionString,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: Number(process.env.PG_MAX_POOL || 5),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
  return pool;
}

export async function ensurePgSchema({ defaultSite, parseFrontmatter, extractExcerpt, computeReadingTime }) {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const db = getPool();
    await db.query(`
      CREATE TABLE IF NOT EXISTS blog_site (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        config JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS blog_posts (
        slug TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        date TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        pinned BOOLEAN NOT NULL DEFAULT FALSE,
        tags JSONB NOT NULL DEFAULT '[]'::jsonb,
        excerpt TEXT NOT NULL DEFAULT '',
        cover TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_blog_posts_status_date
        ON blog_posts (status, pinned DESC, date DESC);

      CREATE TABLE IF NOT EXISTS blog_uploads (
        filename TEXT PRIMARY KEY,
        content_type TEXT NOT NULL,
        data BYTEA NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS blog_post_stats (
        slug TEXT PRIMARY KEY,
        views INTEGER NOT NULL DEFAULT 0,
        likes INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS blog_daily_views (
        day TEXT PRIMARY KEY,
        views INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS blog_comments (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL,
        author TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_blog_comments_slug_created
        ON blog_comments (slug, created_at DESC);

      CREATE TABLE IF NOT EXISTS blog_visit_events (
        id TEXT PRIMARY KEY,
        visitor_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        path TEXT NOT NULL,
        slug TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        ip TEXT NOT NULL DEFAULT '',
        country TEXT NOT NULL DEFAULT '',
        region TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '',
        isp TEXT NOT NULL DEFAULT '',
        device TEXT NOT NULL DEFAULT '',
        os TEXT NOT NULL DEFAULT '',
        browser TEXT NOT NULL DEFAULT '',
        referrer TEXT NOT NULL DEFAULT '',
        screen TEXT NOT NULL DEFAULT '',
        duration_sec INTEGER NOT NULL DEFAULT 0,
        scroll_depth INTEGER NOT NULL DEFAULT 0,
        clicked_related BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_blog_visit_events_created
        ON blog_visit_events (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_blog_visit_events_visitor
        ON blog_visit_events (visitor_id);
    `);

    // Ensure site config row exists
    const siteCheck = await db.query('SELECT id FROM blog_site WHERE id = 1');
    if (siteCheck.rowCount === 0) {
      await db.query(
        'INSERT INTO blog_site (id, config) VALUES (1, $1::jsonb) ON CONFLICT (id) DO NOTHING',
        [JSON.stringify(defaultSite)]
      );
    }

    // Seed sample posts if table is completely empty
    const countRes = await db.query('SELECT COUNT(*)::int AS cnt FROM blog_posts');
    if (countRes.rows[0].cnt === 0) {
      try {
        const entries = await fs.readdir(SEED_POSTS_DIR, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
          const raw = await fs.readFile(path.join(SEED_POSTS_DIR, entry.name), 'utf8');
          const { data, body } = parseFrontmatter(raw);
          const slug = data.slug || entry.name.slice(0, -3);
          const tags = Array.isArray(data.tags) ? data.tags : [];
          const stats = computeReadingTime(body);
          void stats;
          await db.query(
            `INSERT INTO blog_posts (slug, title, date, updated_at, status, pinned, tags, excerpt, cover, content)
             VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)
             ON CONFLICT (slug) DO NOTHING`,
            [
              slug,
              data.title || slug,
              data.date || new Date().toISOString().slice(0, 10),
              data.updatedAt || new Date().toISOString(),
              data.status === 'draft' ? 'draft' : 'published',
              Boolean(data.pinned),
              JSON.stringify(tags),
              data.excerpt || extractExcerpt(body),
              data.cover || '',
              body.trimEnd(),
            ]
          );
        }
      } catch {
        // Ignore if seed dir is missing in serverless bundle
      }
    }
  })().catch((err) => {
    initPromise = null;
    throw err;
  });
  return initPromise;
}

export async function pgGetSiteConfig(helpers, { includeSecrets = false } = {}) {
  await ensurePgSchema(helpers);
  const res = await getPool().query('SELECT config FROM blog_site WHERE id = 1');
  const merged = { ...helpers.defaultSite, ...(res.rows[0]?.config || {}) };
  if (includeSecrets) return merged;
  const { sessionSecret, passwordHash, ...pub } = merged;
  return pub;
}

export async function pgUpdateSiteConfig(helpers, patch) {
  const current = await pgGetSiteConfig(helpers, { includeSecrets: true });
  const allowed = ['title', 'subtitle', 'author', 'bio', 'footer', 'siteUrl', 'editorMode'];
  const next = { ...current };
  for (const key of allowed) {
    if (typeof patch[key] === 'string') {
      next[key] = patch[key].trim();
    }
  }
  if (patch.newPassword && typeof patch.newPassword === 'string' && patch.newPassword.length >= 6) {
    next.passwordHash = helpers.hashPassword(patch.newPassword);
    next.sessionSecret = crypto.randomBytes(32).toString('hex');
  }
  await getPool().query(
    'UPDATE blog_site SET config = $1::jsonb, updated_at = NOW() WHERE id = 1',
    [JSON.stringify(next)]
  );
  const { sessionSecret, passwordHash, ...pub } = next;
  return pub;
}

export async function pgListPosts(helpers, { includeDrafts = false } = {}) {
  await ensurePgSchema(helpers);
  const query = includeDrafts
    ? `SELECT slug, title, date, updated_at, status, pinned, tags, excerpt, cover, content
       FROM blog_posts ORDER BY pinned DESC, date DESC, updated_at DESC`
    : `SELECT slug, title, date, updated_at, status, pinned, tags, excerpt, cover, content
       FROM blog_posts WHERE status = 'published' ORDER BY pinned DESC, date DESC, updated_at DESC`;
  const res = await getPool().query(query);
  return res.rows.map((r) => {
    const stats = helpers.computeReadingTime(r.content || '');
    return {
      slug: r.slug,
      title: r.title,
      date: r.date,
      updatedAt: r.updated_at,
      status: r.status === 'draft' ? 'draft' : 'published',
      pinned: Boolean(r.pinned),
      tags: Array.isArray(r.tags) ? r.tags : [],
      excerpt: r.excerpt || helpers.extractExcerpt(r.content || ''),
      cover: r.cover || '',
      words: stats.words,
      readingMinutes: stats.minutes,
    };
  });
}

export async function pgGetPost(helpers, slug, { includeDrafts = false } = {}) {
  await ensurePgSchema(helpers);
  const safe = helpers.sanitizeSlug(slug);
  const res = await getPool().query(
    `SELECT slug, title, date, updated_at, status, pinned, tags, excerpt, cover, content
     FROM blog_posts WHERE slug = $1`,
    [safe]
  );
  const r = res.rows[0];
  if (!r) return null;
  if (!includeDrafts && r.status !== 'published') return null;
  const stats = helpers.computeReadingTime(r.content || '');
  return {
    slug: r.slug,
    title: r.title,
    date: r.date,
    updatedAt: r.updated_at,
    status: r.status === 'draft' ? 'draft' : 'published',
    pinned: Boolean(r.pinned),
    tags: Array.isArray(r.tags) ? r.tags : [],
    excerpt: r.excerpt || helpers.extractExcerpt(r.content || ''),
    cover: r.cover || '',
    content: r.content || '',
    words: stats.words,
    readingMinutes: stats.minutes,
  };
}

export async function pgSavePost(helpers, payload, originalSlug = null) {
  await ensurePgSchema(helpers);
  const db = getPool();
  const title = String(payload.title || '').trim() || '无标题';
  const baseSlug = helpers.sanitizeSlug(payload.slug || title);
  let targetSlug = baseSlug;

  const oldSafe = originalSlug ? helpers.sanitizeSlug(originalSlug) : null;
  if (!oldSafe || targetSlug !== oldSafe) {
    let i = 2;
    while (true) {
      const exists = await db.query('SELECT 1 FROM blog_posts WHERE slug = $1', [targetSlug]);
      if (exists.rowCount === 0) break;
      targetSlug = `${baseSlug}-${i++}`;
    }
  }

  const content = String(payload.content ?? '');
  const nowIso = new Date().toISOString();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.date || ''))
    ? payload.date
    : nowIso.slice(0, 10);
  const tags = Array.isArray(payload.tags)
    ? payload.tags.map((t) => String(t).trim()).filter(Boolean)
    : String(payload.tags || '')
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean);
  const uniqTags = [...new Set(tags)];
  const status = payload.status === 'draft' ? 'draft' : 'published';
  const pinned = Boolean(payload.pinned);
  const excerpt = String(payload.excerpt || '').trim() || helpers.extractExcerpt(content);
  const cover = String(payload.cover || '').trim();

  await db.query(
    `INSERT INTO blog_posts (slug, title, date, updated_at, status, pinned, tags, excerpt, cover, content)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)
     ON CONFLICT (slug) DO UPDATE SET
       title = EXCLUDED.title,
       date = EXCLUDED.date,
       updated_at = EXCLUDED.updated_at,
       status = EXCLUDED.status,
       pinned = EXCLUDED.pinned,
       tags = EXCLUDED.tags,
       excerpt = EXCLUDED.excerpt,
       cover = EXCLUDED.cover,
       content = EXCLUDED.content`,
    [targetSlug, title, date, nowIso, status, pinned, JSON.stringify(uniqTags), excerpt, cover, content]
  );

  if (oldSafe && oldSafe !== targetSlug) {
    await db.query('DELETE FROM blog_posts WHERE slug = $1', [oldSafe]);
  }

  const stats = helpers.computeReadingTime(content);
  return {
    slug: targetSlug,
    title,
    date,
    updatedAt: nowIso,
    status,
    pinned,
    tags: uniqTags,
    excerpt,
    cover,
    content,
    words: stats.words,
    readingMinutes: stats.minutes,
  };
}

export async function pgDeletePost(helpers, slug) {
  await ensurePgSchema(helpers);
  const safe = helpers.sanitizeSlug(slug);
  const res = await getPool().query('DELETE FROM blog_posts WHERE slug = $1', [safe]);
  return res.rowCount > 0;
}

export async function pgSaveUpload(helpers, filename, contentType, buffer) {
  await ensurePgSchema(helpers);
  const safeName = path.basename(filename);
  await getPool().query(
    `INSERT INTO blog_uploads (filename, content_type, data)
     VALUES ($1, $2, $3)
     ON CONFLICT (filename) DO UPDATE SET content_type = EXCLUDED.content_type, data = EXCLUDED.data`,
    [safeName, contentType, buffer]
  );
  return `/uploads/${safeName}`;
}

export async function pgGetUpload(helpers, filename) {
  await ensurePgSchema(helpers);
  const safeName = path.basename(filename);
  const res = await getPool().query(
    'SELECT content_type, data FROM blog_uploads WHERE filename = $1',
    [safeName]
  );
  if (!res.rows[0]) return null;
  return {
    contentType: res.rows[0].content_type,
    data: res.rows[0].data,
  };
}

// --- Views, Likes, Comments & Analytics ---

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

export async function pgGetPostStatsMap(helpers) {
  await ensurePgSchema(helpers);
  const [statsRes, commentsRes] = await Promise.all([
    getPool().query('SELECT slug, views, likes FROM blog_post_stats'),
    getPool().query('SELECT slug, COUNT(*)::int AS cnt FROM blog_comments GROUP BY slug'),
  ]);
  const map = {};
  for (const r of statsRes.rows) {
    map[r.slug] = { views: r.views || 0, likes: r.likes || 0, comments: 0 };
  }
  for (const r of commentsRes.rows) {
    if (!map[r.slug]) map[r.slug] = { views: 0, likes: 0, comments: 0 };
    map[r.slug].comments = r.cnt || 0;
  }
  return map;
}

export async function pgIncrementView(helpers, slug) {
  await ensurePgSchema(helpers);
  const safe = helpers.sanitizeSlug(slug);
  const db = getPool();
  const [statRes] = await Promise.all([
    db.query(
      `INSERT INTO blog_post_stats (slug, views, likes) VALUES ($1, 1, 0)
       ON CONFLICT (slug) DO UPDATE SET views = blog_post_stats.views + 1
       RETURNING views, likes`,
      [safe]
    ),
    db.query(
      `INSERT INTO blog_daily_views (day, views) VALUES ($1, 1)
       ON CONFLICT (day) DO UPDATE SET views = blog_daily_views.views + 1`,
      [todayKey()]
    ),
  ]);
  return {
    views: statRes.rows[0]?.views || 1,
    likes: statRes.rows[0]?.likes || 0,
  };
}

export async function pgToggleLike(helpers, slug, action = 'like') {
  await ensurePgSchema(helpers);
  const safe = helpers.sanitizeSlug(slug);
  const delta = action === 'unlike' ? -1 : 1;
  const res = await getPool().query(
    `INSERT INTO blog_post_stats (slug, views, likes) VALUES ($1, 0, GREATEST(0, $2))
     ON CONFLICT (slug) DO UPDATE SET likes = GREATEST(0, blog_post_stats.likes + $2)
     RETURNING views, likes`,
    [safe, delta]
  );
  return {
    views: res.rows[0]?.views || 0,
    likes: res.rows[0]?.likes || 0,
  };
}

export async function pgListComments(helpers, slug) {
  await ensurePgSchema(helpers);
  const safe = helpers.sanitizeSlug(slug);
  const res = await getPool().query(
    `SELECT id, slug, author, content, created_at
     FROM blog_comments WHERE slug = $1 ORDER BY created_at DESC`,
    [safe]
  );
  return res.rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    author: r.author,
    content: r.content,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}

export async function pgAddComment(helpers, slug, { author, content }) {
  await ensurePgSchema(helpers);
  const safe = helpers.sanitizeSlug(slug);
  const id = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const cleanAuthor = String(author || '').trim().slice(0, 40) || '匿名读者';
  const cleanContent = String(content || '').trim().slice(0, 1000);
  const res = await getPool().query(
    `INSERT INTO blog_comments (id, slug, author, content)
     VALUES ($1, $2, $3, $4)
     RETURNING id, slug, author, content, created_at`,
    [id, safe, cleanAuthor, cleanContent]
  );
  const r = res.rows[0];
  return {
    id: r.id,
    slug: r.slug,
    author: r.author,
    content: r.content,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  };
}

export async function pgDeleteComment(helpers, commentId) {
  await ensurePgSchema(helpers);
  const res = await getPool().query('DELETE FROM blog_comments WHERE id = $1', [String(commentId)]);
  return res.rowCount > 0;
}

export async function pgGetAnalytics(helpers, posts) {
  await ensurePgSchema(helpers);
  const db = getPool();
  const [statsMap, dailyRes, recentCommentsRes, visitsRes] = await Promise.all([
    pgGetPostStatsMap(helpers),
    db.query('SELECT day, views FROM blog_daily_views ORDER BY day DESC LIMIT 30'),
    db.query('SELECT id, slug, author, content, created_at FROM blog_comments ORDER BY created_at DESC LIMIT 30'),
    db.query(
      `SELECT id, visitor_id, session_id, path, slug, title, ip, country, region, city, isp,
              device, os, browser, referrer, screen, duration_sec, scroll_depth, clicked_related, created_at
       FROM blog_visit_events ORDER BY created_at DESC LIMIT 200`
    ),
  ]);

  const dailyMap = {};
  for (const r of dailyRes.rows) dailyMap[r.day] = r.views || 0;

  const daily = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    daily.push({ day: d, views: dailyMap[d] || 0 });
  }

  let totalViews = 0;
  let totalLikes = 0;
  let totalComments = 0;
  for (const k of Object.keys(statsMap)) {
    totalViews += statsMap[k].views || 0;
    totalLikes += statsMap[k].likes || 0;
    totalComments += statsMap[k].comments || 0;
  }

  const titleBySlug = {};
  for (const p of posts) titleBySlug[p.slug] = p.title;

  const postStats = posts
    .map((p) => ({
      slug: p.slug,
      title: p.title,
      status: p.status,
      date: p.date,
      views: statsMap[p.slug]?.views || 0,
      likes: statsMap[p.slug]?.likes || 0,
      comments: statsMap[p.slug]?.comments || 0,
    }))
    .sort((a, b) => b.views - a.views || b.likes - a.likes);

  const recentComments = recentCommentsRes.rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    postTitle: titleBySlug[r.slug] || r.slug,
    author: r.author,
    content: r.content,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));

  const visits = visitsRes.rows.map((r) => ({
    id: r.id,
    visitorId: r.visitor_id,
    sessionId: r.session_id,
    path: r.path,
    slug: r.slug,
    title: r.title || titleBySlug[r.slug] || r.path,
    ip: r.ip,
    country: r.country,
    region: r.region,
    city: r.city,
    isp: r.isp,
    device: r.device,
    os: r.os,
    browser: r.browser,
    referrer: r.referrer,
    screen: r.screen,
    durationSec: r.duration_sec || 0,
    scrollDepth: r.scroll_depth || 0,
    clickedRelated: Boolean(r.clicked_related),
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));

  const behavior = helpers.summarizeVisitorBehavior(visits);

  return {
    summary: {
      totalViews,
      todayViews: dailyMap[todayKey()] || 0,
      totalLikes,
      totalComments,
      publishedCount: posts.filter((p) => p.status === 'published').length,
      draftCount: posts.filter((p) => p.status === 'draft').length,
      ...behavior.summary,
    },
    daily,
    posts: postStats,
    recentComments,
    visitors: behavior.visitors,
    recentVisits: visits.slice(0, 60),
  };
}

export async function pgRecordVisit(helpers, event) {
  await ensurePgSchema(helpers);
  const id = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  await getPool().query(
    `INSERT INTO blog_visit_events
      (id, visitor_id, session_id, path, slug, title, ip, country, region, city, isp,
       device, os, browser, referrer, screen, duration_sec, scroll_depth, clicked_related)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,0,0,FALSE)`,
    [
      id,
      String(event.visitorId || '').slice(0, 64),
      String(event.sessionId || '').slice(0, 64),
      String(event.path || '/').slice(0, 240),
      String(event.slug || '').slice(0, 120),
      String(event.title || '').slice(0, 160),
      String(event.ip || '').slice(0, 64),
      String(event.country || '').slice(0, 64),
      String(event.region || '').slice(0, 64),
      String(event.city || '').slice(0, 64),
      String(event.isp || '').slice(0, 120),
      String(event.device || '').slice(0, 32),
      String(event.os || '').slice(0, 32),
      String(event.browser || '').slice(0, 32),
      String(event.referrer || '').slice(0, 300),
      String(event.screen || '').slice(0, 32),
    ]
  );
  return { id };
}

export async function pgUpdateVisit(helpers, { id, durationSec, scrollDepth, clickedRelated }) {
  await ensurePgSchema(helpers);
  if (!id) return false;
  const dur = Math.max(0, Math.min(7200, Math.round(Number(durationSec) || 0)));
  const scroll = Math.max(0, Math.min(100, Math.round(Number(scrollDepth) || 0)));
  const clicked = Boolean(clickedRelated);
  const res = await getPool().query(
    `UPDATE blog_visit_events
     SET duration_sec = GREATEST(duration_sec, $2),
         scroll_depth = GREATEST(scroll_depth, $3),
         clicked_related = (clicked_related OR $4)
     WHERE id = $1`,
    [String(id), dur, scroll, clicked]
  );
  return res.rowCount > 0;
}
