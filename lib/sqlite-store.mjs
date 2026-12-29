// High-performance embedded SQLite (WAL mode) storage engine via Node 22+ built-in `node:sqlite`.
// Zero external DB daemon overhead, prepared statements, pre-rendered HTML cache on write.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseMarkdown } from '../public/js/md.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEED_POSTS_DIR = path.resolve(__dirname, '..', 'data', 'posts');

let DatabaseSync = null;
let db = null;
let initDone = false;

export function getDbPath() {
  return process.env.SQLITE_PATH || path.resolve(__dirname, '..', 'data', 'blog.db');
}

export async function isSqliteAvailable() {
  if (DatabaseSync) return true;
  try {
    const mod = await import('node:sqlite');
    if (mod && typeof mod.DatabaseSync === 'function') {
      DatabaseSync = mod.DatabaseSync;
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export async function isSqliteEnabled() {
  if (process.env.DATABASE_URL || process.env.POSTGRES_URL) return false;
  if (process.env.STORAGE_MODE === 'filesystem') return false;
  return isSqliteAvailable();
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

async function getDb(helpers) {
  if (db && initDone) return db;
  if (!DatabaseSync) {
    const ok = await isSqliteAvailable();
    if (!ok) throw new Error('当前 Node 版本不支持内置 node:sqlite（需要 Node 22+）');
  }
  const dbPath = getDbPath();
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  db = new DatabaseSync(dbPath);

  // Performance & durability tuning
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA cache_size = -8000;
    PRAGMA temp_store = MEMORY;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS blog_site (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      config TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS blog_posts (
      slug TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      date TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      pinned INTEGER NOT NULL DEFAULT 0,
      tags TEXT NOT NULL DEFAULT '[]',
      excerpt TEXT NOT NULL DEFAULT '',
      cover TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      content_html TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_blog_posts_status_date
      ON blog_posts (status, pinned DESC, date DESC);

    CREATE TABLE IF NOT EXISTS blog_uploads (
      filename TEXT PRIMARY KEY,
      content_type TEXT NOT NULL,
      data BLOB NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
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
      created_at TEXT NOT NULL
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
      clicked_related INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_blog_visit_events_created
      ON blog_visit_events (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_blog_visit_events_visitor
      ON blog_visit_events (visitor_id);
  `);

  // Seed site config once
  const siteRow = db.prepare('SELECT id FROM blog_site WHERE id = 1').get();
  if (!siteRow) {
    db.prepare('INSERT OR IGNORE INTO blog_site (id, config) VALUES (1, ?)').run(
      JSON.stringify(helpers.defaultSite)
    );
  }

  // One-time seed from legacy markdown files if DB is empty
  const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM blog_posts').get();
  if ((cntRow?.cnt || 0) === 0) {
    try {
      const entries = await fs.readdir(SEED_POSTS_DIR, { withFileTypes: true });
      const insertStmt = db.prepare(
        `INSERT OR IGNORE INTO blog_posts
          (slug, title, date, updated_at, status, pinned, tags, excerpt, cover, content, content_html)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
        const raw = await fs.readFile(path.join(SEED_POSTS_DIR, entry.name), 'utf8');
        const { data, body } = helpers.parseFrontmatter(raw);
        const slug = data.slug || entry.name.slice(0, -3);
        const cleanBody = body.trimEnd();
        const html = parseMarkdown(cleanBody);
        const tags = Array.isArray(data.tags) ? data.tags : [];
        insertStmt.run(
          slug,
          data.title || slug,
          data.date || todayKey(),
          data.updatedAt || new Date().toISOString(),
          data.status === 'draft' ? 'draft' : 'published',
          data.pinned ? 1 : 0,
          JSON.stringify(tags),
          data.excerpt || helpers.extractExcerpt(cleanBody),
          data.cover || '',
          cleanBody,
          html
        );
      }
    } catch {
      // No seed dir present
    }
  }

  initDone = true;
  return db;
}

export async function sqliteEnsureInit(helpers) {
  await getDb(helpers);
}

export async function sqliteGetSiteConfig(helpers, { includeSecrets = false } = {}) {
  const conn = await getDb(helpers);
  const row = conn.prepare('SELECT config FROM blog_site WHERE id = 1').get();
  const parsed = row?.config ? JSON.parse(row.config) : {};
  const merged = { ...helpers.defaultSite, ...parsed };
  if (includeSecrets) return merged;
  const { sessionSecret, passwordHash, ...pub } = merged;
  return pub;
}

export async function sqliteUpdateSiteConfig(helpers, patch) {
  const conn = await getDb(helpers);
  const current = await sqliteGetSiteConfig(helpers, { includeSecrets: true });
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
  conn
    .prepare(`UPDATE blog_site SET config = ?, updated_at = datetime('now') WHERE id = 1`)
    .run(JSON.stringify(next));
  const { sessionSecret, passwordHash, ...pub } = next;
  return pub;
}

function mapPostRow(helpers, r, includeContent = false) {
  const tags = (() => {
    try {
      const arr = JSON.parse(r.tags || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  })();
  const stats = helpers.computeReadingTime(r.content || '');
  const base = {
    slug: r.slug,
    title: r.title,
    date: r.date,
    updatedAt: r.updated_at,
    status: r.status === 'draft' ? 'draft' : 'published',
    pinned: Boolean(r.pinned),
    tags,
    excerpt: r.excerpt || helpers.extractExcerpt(r.content || ''),
    cover: r.cover || '',
    words: stats.words,
    readingMinutes: stats.minutes,
  };
  if (includeContent) {
    base.content = r.content || '';
    base.contentHtml = r.content_html || parseMarkdown(r.content || '');
  }
  return base;
}

export async function sqliteListPosts(helpers, { includeDrafts = false } = {}) {
  const conn = await getDb(helpers);
  const rows = includeDrafts
    ? conn
        .prepare(
          `SELECT slug, title, date, updated_at, status, pinned, tags, excerpt, cover, content
           FROM blog_posts ORDER BY pinned DESC, date DESC, updated_at DESC`
        )
        .all()
    : conn
        .prepare(
          `SELECT slug, title, date, updated_at, status, pinned, tags, excerpt, cover, content
           FROM blog_posts WHERE status = 'published' ORDER BY pinned DESC, date DESC, updated_at DESC`
        )
        .all();
  return rows.map((r) => mapPostRow(helpers, r, false));
}

export async function sqliteGetPost(helpers, slug, { includeDrafts = false } = {}) {
  const conn = await getDb(helpers);
  const safe = helpers.sanitizeSlug(slug);
  const r = conn
    .prepare(
      `SELECT slug, title, date, updated_at, status, pinned, tags, excerpt, cover, content, content_html
       FROM blog_posts WHERE slug = ?`
    )
    .get(safe);
  if (!r) return null;
  if (!includeDrafts && r.status !== 'published') return null;
  return mapPostRow(helpers, r, true);
}

export async function sqliteSavePost(helpers, payload, originalSlug = null) {
  const conn = await getDb(helpers);
  const title = String(payload.title || '').trim() || '无标题';
  const baseSlug = helpers.sanitizeSlug(payload.slug || title);
  let targetSlug = baseSlug;

  const oldSafe = originalSlug ? helpers.sanitizeSlug(originalSlug) : null;
  if (!oldSafe || targetSlug !== oldSafe) {
    let i = 2;
    const checkStmt = conn.prepare('SELECT 1 FROM blog_posts WHERE slug = ?');
    while (checkStmt.get(targetSlug)) {
      targetSlug = `${baseSlug}-${i++}`;
    }
  }

  const content = String(payload.content ?? '');
  const contentHtml = parseMarkdown(content);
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
  const pinned = payload.pinned ? 1 : 0;
  const excerpt = String(payload.excerpt || '').trim() || helpers.extractExcerpt(content);
  const cover = String(payload.cover || '').trim();

  conn
    .prepare(
      `INSERT INTO blog_posts
        (slug, title, date, updated_at, status, pinned, tags, excerpt, cover, content, content_html)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(slug) DO UPDATE SET
         title = excluded.title,
         date = excluded.date,
         updated_at = excluded.updated_at,
         status = excluded.status,
         pinned = excluded.pinned,
         tags = excluded.tags,
         excerpt = excluded.excerpt,
         cover = excluded.cover,
         content = excluded.content,
         content_html = excluded.content_html`
    )
    .run(
      targetSlug,
      title,
      date,
      nowIso,
      status,
      pinned,
      JSON.stringify(uniqTags),
      excerpt,
      cover,
      content,
      contentHtml
    );

  if (oldSafe && oldSafe !== targetSlug) {
    conn.prepare('DELETE FROM blog_posts WHERE slug = ?').run(oldSafe);
  }

  const stats = helpers.computeReadingTime(content);
  return {
    slug: targetSlug,
    title,
    date,
    updatedAt: nowIso,
    status,
    pinned: Boolean(pinned),
    tags: uniqTags,
    excerpt,
    cover,
    content,
    contentHtml,
    words: stats.words,
    readingMinutes: stats.minutes,
  };
}

export async function sqliteDeletePost(helpers, slug) {
  const conn = await getDb(helpers);
  const safe = helpers.sanitizeSlug(slug);
  const res = conn.prepare('DELETE FROM blog_posts WHERE slug = ?').run(safe);
  return (res?.changes || 0) > 0;
}

export async function sqliteSaveUpload(helpers, filename, contentType, buffer) {
  const conn = await getDb(helpers);
  const safeName = path.basename(filename);
  conn
    .prepare(
      `INSERT INTO blog_uploads (filename, content_type, data)
       VALUES (?, ?, ?)
       ON CONFLICT(filename) DO UPDATE SET content_type = excluded.content_type, data = excluded.data`
    )
    .run(safeName, contentType, new Uint8Array(buffer));
  return `/uploads/${safeName}`;
}

export async function sqliteGetUpload(helpers, filename) {
  const conn = await getDb(helpers);
  const safeName = path.basename(filename);
  const row = conn
    .prepare('SELECT content_type, data FROM blog_uploads WHERE filename = ?')
    .get(safeName);
  if (!row) return null;
  return {
    contentType: row.content_type,
    data: Buffer.from(row.data),
  };
}

export async function sqliteGetPostStatsMap(helpers) {
  const conn = await getDb(helpers);
  const statsRows = conn.prepare('SELECT slug, views, likes FROM blog_post_stats').all();
  const commentRows = conn
    .prepare('SELECT slug, COUNT(*) AS cnt FROM blog_comments GROUP BY slug')
    .all();
  const map = {};
  for (const r of statsRows) {
    map[r.slug] = { views: r.views || 0, likes: r.likes || 0, comments: 0 };
  }
  for (const r of commentRows) {
    if (!map[r.slug]) map[r.slug] = { views: 0, likes: 0, comments: 0 };
    map[r.slug].comments = Number(r.cnt) || 0;
  }
  return map;
}

export async function sqliteIncrementView(helpers, slug) {
  const conn = await getDb(helpers);
  const safe = helpers.sanitizeSlug(slug);
  conn
    .prepare(
      `INSERT INTO blog_post_stats (slug, views, likes) VALUES (?, 1, 0)
       ON CONFLICT(slug) DO UPDATE SET views = views + 1`
    )
    .run(safe);
  conn
    .prepare(
      `INSERT INTO blog_daily_views (day, views) VALUES (?, 1)
       ON CONFLICT(day) DO UPDATE SET views = views + 1`
    )
    .run(todayKey());
  const row = conn.prepare('SELECT views, likes FROM blog_post_stats WHERE slug = ?').get(safe);
  return { views: row?.views || 1, likes: row?.likes || 0 };
}

export async function sqliteToggleLike(helpers, slug, action = 'like') {
  const conn = await getDb(helpers);
  const safe = helpers.sanitizeSlug(slug);
  const delta = action === 'unlike' ? -1 : 1;
  conn
    .prepare(
      `INSERT INTO blog_post_stats (slug, views, likes) VALUES (?, 0, MAX(0, ?))
       ON CONFLICT(slug) DO UPDATE SET likes = MAX(0, likes + ?)`
    )
    .run(safe, delta, delta);
  const row = conn.prepare('SELECT views, likes FROM blog_post_stats WHERE slug = ?').get(safe);
  return { views: row?.views || 0, likes: row?.likes || 0 };
}

export async function sqliteListComments(helpers, slug) {
  const conn = await getDb(helpers);
  const safe = helpers.sanitizeSlug(slug);
  return conn
    .prepare(
      `SELECT id, slug, author, content, created_at AS createdAt
       FROM blog_comments WHERE slug = ? ORDER BY created_at DESC`
    )
    .all(safe);
}

export async function sqliteAddComment(helpers, slug, { author, content }) {
  const conn = await getDb(helpers);
  const safe = helpers.sanitizeSlug(slug);
  const id = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const cleanAuthor = String(author || '').trim().slice(0, 40) || '匿名读者';
  const cleanContent = String(content || '').trim().slice(0, 1000);
  const createdAt = new Date().toISOString();
  conn
    .prepare(
      `INSERT INTO blog_comments (id, slug, author, content, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(id, safe, cleanAuthor, cleanContent, createdAt);
  return { id, slug: safe, author: cleanAuthor, content: cleanContent, createdAt };
}

export async function sqliteDeleteComment(helpers, commentId) {
  const conn = await getDb(helpers);
  const res = conn.prepare('DELETE FROM blog_comments WHERE id = ?').run(String(commentId));
  return (res?.changes || 0) > 0;
}

export async function sqliteRecordVisit(helpers, event) {
  const conn = await getDb(helpers);
  const id = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const createdAt = new Date().toISOString();
  conn
    .prepare(
      `INSERT INTO blog_visit_events
        (id, visitor_id, session_id, path, slug, title, ip, country, region, city, isp,
         device, os, browser, referrer, screen, duration_sec, scroll_depth, clicked_related, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?)`
    )
    .run(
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
      createdAt
    );
  return { id };
}

export async function sqliteUpdateVisit(helpers, { id, durationSec, scrollDepth, clickedRelated }) {
  const conn = await getDb(helpers);
  if (!id) return false;
  const dur = Math.max(0, Math.min(7200, Math.round(Number(durationSec) || 0)));
  const scroll = Math.max(0, Math.min(100, Math.round(Number(scrollDepth) || 0)));
  const clicked = clickedRelated ? 1 : 0;
  const res = conn
    .prepare(
      `UPDATE blog_visit_events
       SET duration_sec = MAX(duration_sec, ?),
           scroll_depth = MAX(scroll_depth, ?),
           clicked_related = CASE WHEN clicked_related = 1 OR ? = 1 THEN 1 ELSE 0 END
       WHERE id = ?`
    )
    .run(dur, scroll, clicked, String(id));
  return (res?.changes || 0) > 0;
}

export async function sqliteGetAnalytics(helpers, posts) {
  const conn = await getDb(helpers);
  const statsMap = await sqliteGetPostStatsMap(helpers);
  const dailyRows = conn
    .prepare('SELECT day, views FROM blog_daily_views ORDER BY day DESC LIMIT 30')
    .all();
  const commentRows = conn
    .prepare(
      'SELECT id, slug, author, content, created_at FROM blog_comments ORDER BY created_at DESC LIMIT 30'
    )
    .all();
  const visitRows = conn
    .prepare(
      `SELECT id, visitor_id, session_id, path, slug, title, ip, country, region, city, isp,
              device, os, browser, referrer, screen, duration_sec, scroll_depth, clicked_related, created_at
       FROM blog_visit_events ORDER BY created_at DESC LIMIT 200`
    )
    .all();

  const dailyMap = {};
  for (const r of dailyRows) dailyMap[r.day] = r.views || 0;
  const daily = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    daily.push({ day: d, views: dailyMap[d] || 0 });
  }

  let totalViews = 0;
  let totalLikes = 0;
  let totalComments = 0;
  for (const v of Object.values(statsMap)) {
    totalViews += v.views || 0;
    totalLikes += v.likes || 0;
    totalComments += v.comments || 0;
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

  const recentComments = commentRows.map((r) => ({
    id: r.id,
    slug: r.slug,
    postTitle: titleBySlug[r.slug] || r.slug,
    author: r.author,
    content: r.content,
    createdAt: r.created_at,
  }));

  const visits = visitRows.map((r) => ({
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
    createdAt: r.created_at,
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
