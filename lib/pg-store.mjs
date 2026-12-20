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
