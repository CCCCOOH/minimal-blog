import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  isSqliteEnabled,
  sqliteEnsureInit,
  sqliteGetSiteConfig,
  sqliteUpdateSiteConfig,
  sqliteListPosts,
  sqliteGetPost,
  sqliteSavePost,
  sqliteDeletePost,
  sqliteSaveUpload,
  sqliteGetUpload,
  sqliteGetPostStatsMap,
  sqliteIncrementView,
  sqliteToggleLike,
  sqliteListComments,
  sqliteAddComment,
  sqliteDeleteComment,
  sqliteRecordVisit,
  sqliteUpdateVisit,
  sqliteGetAnalytics,
} from './sqlite-store.mjs';
import {
  isPostgresEnabled,
  ensurePgSchema,
  pgGetSiteConfig,
  pgUpdateSiteConfig,
  pgListPosts,
  pgGetPost,
  pgSavePost,
  pgDeletePost,
  pgSaveUpload,
  pgGetUpload,
  pgGetPostStatsMap,
  pgIncrementView,
  pgToggleLike,
  pgListComments,
  pgAddComment,
  pgDeleteComment,
  pgGetAnalytics,
  pgRecordVisit,
  pgUpdateVisit,
} from './pg-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const POSTS_DIR = path.join(DATA_DIR, 'posts');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const SITE_FILE = path.join(DATA_DIR, 'site.json');
export const ANALYTICS_FILE = path.join(DATA_DIR, 'analytics.json');
export const COMMENTS_FILE = path.join(DATA_DIR, 'comments.json');
export const VISITS_FILE = path.join(DATA_DIR, 'visits.json');

const DEFAULT_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

const DEFAULT_SITE = {
  title: '留白',
  subtitle: '记录思考、技术与日常的极简角落。',
  author: '林澈',
  bio: '偏爱克制的设计、清晰的文字与轻盈的工具。\n\n这里所有文章均以纯 Markdown 文件保存，随时可迁移、可备份。',
  footer: '留白 · 用简洁记录值得留下的事',
  siteUrl: 'http://localhost:3210',
  editorMode: 'wysiwyg',
  sessionSecret: crypto.randomBytes(32).toString('hex'),
  passwordHash: hashPassword(DEFAULT_PASSWORD),
};

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

export function summarizeVisitorBehavior(visits) {
  const byVisitor = new Map();
  const bySession = new Map();
  let totalDuration = 0;
  let durationCount = 0;
  let articleVisits = 0;
  let relatedClicks = 0;

  for (const v of visits) {
    const vid = v.visitorId || v.ip || 'anon';
    const sid = v.sessionId || vid;
    if (!bySession.has(sid)) bySession.set(sid, { count: 0, clickedRelated: false });
    const sEntry = bySession.get(sid);
    sEntry.count += 1;
    if (v.clickedRelated) sEntry.clickedRelated = true;

    if (v.slug) {
      articleVisits += 1;
      if (v.clickedRelated) relatedClicks += 1;
    }
    if ((v.durationSec || 0) > 0) {
      totalDuration += v.durationSec;
      durationCount += 1;
    }

    if (!byVisitor.has(vid)) {
      byVisitor.set(vid, {
        visitorId: vid,
        ip: v.ip || '',
        country: v.country || '',
        region: v.region || '',
        city: v.city || '',
        isp: v.isp || '',
        device: v.device || '',
        os: v.os || '',
        browser: v.browser || '',
        totalVisits: 0,
        articleVisits: 0,
        sessions: new Set(),
        totalDurationSec: 0,
        durationSamples: 0,
        maxScrollDepth: 0,
        clickedRelated: false,
        lastSeen: v.createdAt,
        lastPath: v.path,
        lastTitle: v.title || v.path,
      });
    }
    const entry = byVisitor.get(vid);
    entry.totalVisits += 1;
    if (v.slug) entry.articleVisits += 1;
    entry.sessions.add(sid);
    if ((v.durationSec || 0) > 0) {
      entry.totalDurationSec += v.durationSec;
      entry.durationSamples += 1;
    }
    entry.maxScrollDepth = Math.max(entry.maxScrollDepth, v.scrollDepth || 0);
    if (v.clickedRelated) entry.clickedRelated = true;
    if (String(v.createdAt) > String(entry.lastSeen)) {
      entry.lastSeen = v.createdAt;
      entry.lastPath = v.path;
      entry.lastTitle = v.title || v.path;
      entry.ip = v.ip || entry.ip;
      entry.country = v.country || entry.country;
      entry.region = v.region || entry.region;
      entry.city = v.city || entry.city;
      entry.isp = v.isp || entry.isp;
    }
  }

  let bouncedSessions = 0;
  for (const s of bySession.values()) {
    if (s.count <= 1 && !s.clickedRelated) bouncedSessions += 1;
  }

  const visitors = [...byVisitor.values()]
    .map(({ sessions, durationSamples, totalDurationSec, ...rest }) => ({
      ...rest,
      sessionCount: sessions.size,
      avgDurationSec: durationSamples ? Math.round(totalDurationSec / durationSamples) : 0,
    }))
    .sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)))
    .slice(0, 40);

  return {
    summary: {
      uniqueVisitors: byVisitor.size,
      avgDurationSec: durationCount ? Math.round(totalDuration / durationCount) : 0,
      relatedCtr: articleVisits ? Math.round((relatedClicks / articleVisits) * 100) : 0,
      bounceRate: bySession.size ? Math.round((bouncedSessions / bySession.size) * 100) : 0,
    },
    visitors,
  };
}

function getPgHelpers() {
  return {
    defaultSite: DEFAULT_SITE,
    parseFrontmatter,
    extractExcerpt,
    computeReadingTime,
    sanitizeSlug,
    hashPassword,
    summarizeVisitorBehavior,
  };
}

let activeEngine = null;
async function resolveEngine() {
  if (activeEngine) return activeEngine;
  if (isPostgresEnabled()) activeEngine = 'postgres';
  else if (await isSqliteEnabled()) activeEngine = 'sqlite';
  else activeEngine = 'filesystem';
  return activeEngine;
}

export function getStorageMode() {
  if (activeEngine) return activeEngine;
  if (isPostgresEnabled()) return 'postgres';
  return 'sqlite';
}

export async function ensureDirs() {
  const eng = await resolveEngine();
  if (eng === 'postgres') {
    await ensurePgSchema(getPgHelpers());
    return;
  }
  if (eng === 'sqlite') {
    await sqliteEnsureInit(getPgHelpers());
    return;
  }
  await fs.mkdir(POSTS_DIR, { recursive: true });
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  try {
    await fs.access(SITE_FILE);
  } catch {
    await fs.writeFile(SITE_FILE, JSON.stringify(DEFAULT_SITE, null, 2), 'utf8');
  }
}

export async function getSiteConfig({ includeSecrets = false } = {}) {
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgGetSiteConfig(getPgHelpers(), { includeSecrets });
  if (eng === 'sqlite') return sqliteGetSiteConfig(getPgHelpers(), { includeSecrets });
  await ensureDirs();
  const raw = await fs.readFile(SITE_FILE, 'utf8');
  const parsed = { ...DEFAULT_SITE, ...JSON.parse(raw) };
  if (includeSecrets) return parsed;
  const { sessionSecret, passwordHash, ...pub } = parsed;
  return pub;
}

export async function updateSiteConfig(patch) {
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgUpdateSiteConfig(getPgHelpers(), patch);
  if (eng === 'sqlite') return sqliteUpdateSiteConfig(getPgHelpers(), patch);
  const current = await getSiteConfig({ includeSecrets: true });
  const allowed = ['title', 'subtitle', 'author', 'bio', 'footer', 'siteUrl', 'editorMode'];
  const next = { ...current };
  for (const key of allowed) {
    if (typeof patch[key] === 'string') {
      next[key] = patch[key].trim();
    }
  }
  if (patch.newPassword && typeof patch.newPassword === 'string' && patch.newPassword.length >= 6) {
    next.passwordHash = hashPassword(patch.newPassword);
    // Rotate session secret to invalidate old sessions
    next.sessionSecret = crypto.randomBytes(32).toString('hex');
  }
  await fs.writeFile(SITE_FILE, JSON.stringify(next, null, 2), 'utf8');
  const { sessionSecret, passwordHash, ...pub } = next;
  return pub;
}

export function sanitizeSlug(input) {
  const raw = String(input || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]+/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (raw) return raw.slice(0, 80);
  return `post-${Date.now().toString(36)}`;
}

function escapeYamlString(val) {
  return `"${String(val ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, '\\n')}"`;
}

function unescapeYamlString(val) {
  const s = String(val ?? '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    const quote = s[0];
    const inner = s.slice(1, -1);
    if (quote === '"') {
      return inner
        .replace(/\\n/g, '\n')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\');
    }
    return inner.replace(/''/g, "'");
  }
  return s;
}

export function parseFrontmatter(content) {
  const text = String(content || '').replace(/\r\n/g, '\n');
  if (!text.startsWith('---\n')) {
    return { data: {}, body: text };
  }
  const endIdx = text.indexOf('\n---\n', 4);
  if (endIdx === -1) {
    return { data: {}, body: text };
  }
  const header = text.slice(4, endIdx);
  const body = text.slice(endIdx + 5).replace(/^\n+/, '');
  const data = {};

  for (const line of header.split('\n')) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    const rawVal = line.slice(colon + 1).trim();
    if (!key) continue;

    if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      try {
        const arr = JSON.parse(rawVal);
        data[key] = Array.isArray(arr) ? arr.map((x) => String(x).trim()).filter(Boolean) : [];
      } catch {
        data[key] = rawVal
          .slice(1, -1)
          .split(',')
          .map((x) => unescapeYamlString(x))
          .filter(Boolean);
      }
    } else if (rawVal === 'true') {
      data[key] = true;
    } else if (rawVal === 'false') {
      data[key] = false;
    } else {
      data[key] = unescapeYamlString(rawVal);
    }
  }
  return { data, body };
}

export function serializeFrontmatter(data, body) {
  const tags = Array.isArray(data.tags)
    ? data.tags.map((t) => String(t).trim()).filter(Boolean)
    : [];
  const lines = [
    '---',
    `title: ${escapeYamlString(data.title || '无标题')}`,
    `slug: ${escapeYamlString(data.slug)}`,
    `date: ${escapeYamlString(data.date || new Date().toISOString().slice(0, 10))}`,
    `updatedAt: ${escapeYamlString(data.updatedAt || new Date().toISOString())}`,
    `status: ${escapeYamlString(data.status === 'draft' ? 'draft' : 'published')}`,
    `pinned: ${data.pinned ? 'true' : 'false'}`,
    `tags: ${JSON.stringify(tags)}`,
    `excerpt: ${escapeYamlString(data.excerpt || '')}`,
    `cover: ${escapeYamlString(data.cover || '')}`,
    '---',
    '',
    String(body || '').replace(/\r\n/g, '\n').trimEnd(),
    '',
  ];
  return lines.join('\n');
}

export function computeReadingTime(markdown) {
  const plain = String(markdown || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`]*`/g, '')
    .replace(/[#>*_\-\[\]()!|]/g, ' ');
  const cjkCount = (plain.match(/[\u4e00-\u9fff\u3040-\u30ff]/g) || []).length;
  const wordCount = (plain.replace(/[\u4e00-\u9fff\u3040-\u30ff]/g, ' ').match(/[a-zA-Z0-9]+/g) || []).length;
  const minutes = Math.max(1, Math.ceil((cjkCount / 380) + (wordCount / 220)));
  return { words: cjkCount + wordCount, minutes };
}

export function extractExcerpt(markdown, maxLen = 110) {
  const plain = String(markdown || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|]/g, '')
    .replace(/^\s*[-+]\s+\[[ xX]\]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= maxLen) return plain;
  return plain.slice(0, maxLen).trim() + '…';
}

function postPathFromSlug(slug) {
  const safe = path.basename(slug);
  return path.join(POSTS_DIR, `${safe}.md`);
}

export async function listPosts({ includeDrafts = false } = {}) {
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgListPosts(getPgHelpers(), { includeDrafts });
  if (eng === 'sqlite') return sqliteListPosts(getPgHelpers(), { includeDrafts });
  await ensureDirs();
  const entries = await fs.readdir(POSTS_DIR, { withFileTypes: true });
  const posts = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const slugFromFile = entry.name.slice(0, -3);
    const full = path.join(POSTS_DIR, entry.name);
    const raw = await fs.readFile(full, 'utf8');
    const { data, body } = parseFrontmatter(raw);
    const status = data.status === 'draft' ? 'draft' : 'published';
    if (!includeDrafts && status !== 'published') continue;
    const stats = computeReadingTime(body);
    posts.push({
      slug: data.slug || slugFromFile,
      title: data.title || slugFromFile,
      date: data.date || new Date().toISOString().slice(0, 10),
      updatedAt: data.updatedAt || data.date || new Date().toISOString(),
      status,
      pinned: Boolean(data.pinned),
      tags: Array.isArray(data.tags) ? data.tags : [],
      excerpt: data.excerpt || extractExcerpt(body),
      cover: data.cover || '',
      words: stats.words,
      readingMinutes: stats.minutes,
    });
  }
  posts.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const byDate = String(b.date).localeCompare(String(a.date));
    if (byDate !== 0) return byDate;
    return String(b.updatedAt).localeCompare(String(a.updatedAt));
  });
  return posts;
}

export async function getPost(slug, { includeDrafts = false } = {}) {
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgGetPost(getPgHelpers(), slug, { includeDrafts });
  if (eng === 'sqlite') return sqliteGetPost(getPgHelpers(), slug, { includeDrafts });
  await ensureDirs();
  const safe = sanitizeSlug(slug);
  const filePath = postPathFromSlug(safe);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const { data, body } = parseFrontmatter(raw);
    const status = data.status === 'draft' ? 'draft' : 'published';
    if (!includeDrafts && status !== 'published') return null;
    const stats = computeReadingTime(body);
    return {
      slug: data.slug || safe,
      title: data.title || safe,
      date: data.date || new Date().toISOString().slice(0, 10),
      updatedAt: data.updatedAt || new Date().toISOString(),
      status,
      pinned: Boolean(data.pinned),
      tags: Array.isArray(data.tags) ? data.tags : [],
      excerpt: data.excerpt || extractExcerpt(body),
      cover: data.cover || '',
      content: body,
      words: stats.words,
      readingMinutes: stats.minutes,
    };
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

export async function savePost(payload, originalSlug = null) {
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgSavePost(getPgHelpers(), payload, originalSlug);
  if (eng === 'sqlite') return sqliteSavePost(getPgHelpers(), payload, originalSlug);
  await ensureDirs();
  const title = String(payload.title || '').trim() || '无标题';
  const baseSlug = sanitizeSlug(payload.slug || title);
  let targetSlug = baseSlug;

  // Ensure slug uniqueness when creating a brand new post
  if (!originalSlug) {
    let i = 2;
    while (true) {
      try {
        await fs.access(postPathFromSlug(targetSlug));
        targetSlug = `${baseSlug}-${i++}`;
      } catch {
        break;
      }
    }
  } else {
    const oldSafe = sanitizeSlug(originalSlug);
    if (targetSlug !== oldSafe) {
      // Rename old file if target doesn't exist
      let i = 2;
      while (true) {
        try {
          await fs.access(postPathFromSlug(targetSlug));
          targetSlug = `${baseSlug}-${i++}`;
        } catch {
          break;
        }
      }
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

  const meta = {
    title,
    slug: targetSlug,
    date,
    updatedAt: nowIso,
    status: payload.status === 'draft' ? 'draft' : 'published',
    pinned: Boolean(payload.pinned),
    tags: [...new Set(tags)],
    excerpt: String(payload.excerpt || '').trim() || extractExcerpt(content),
    cover: String(payload.cover || '').trim(),
  };

  const md = serializeFrontmatter(meta, content);
  await fs.writeFile(postPathFromSlug(targetSlug), md, 'utf8');

  if (originalSlug) {
    const oldSafe = sanitizeSlug(originalSlug);
    if (oldSafe !== targetSlug) {
      await fs.unlink(postPathFromSlug(oldSafe)).catch(() => {});
    }
  }

  const stats = computeReadingTime(content);
  return {
    ...meta,
    content,
    words: stats.words,
    readingMinutes: stats.minutes,
  };
}

export async function deletePost(slug) {
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgDeletePost(getPgHelpers(), slug);
  if (eng === 'sqlite') return sqliteDeletePost(getPgHelpers(), slug);
  await ensureDirs();
  const safe = sanitizeSlug(slug);
  try {
    await fs.unlink(postPathFromSlug(safe));
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

export async function saveUpload(filename, contentType, buffer) {
  const safeName = path.basename(filename);
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgSaveUpload(getPgHelpers(), safeName, contentType, buffer);
  if (eng === 'sqlite') return sqliteSaveUpload(getPgHelpers(), safeName, contentType, buffer);
  await ensureDirs();
  await fs.writeFile(path.join(UPLOADS_DIR, safeName), buffer);
  return `/uploads/${safeName}`;
}

export async function getUpload(filename) {
  const safeName = path.basename(filename);
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgGetUpload(getPgHelpers(), safeName);
  if (eng === 'sqlite') return sqliteGetUpload(getPgHelpers(), safeName);
  await ensureDirs();
  try {
    const data = await fs.readFile(path.join(UPLOADS_DIR, safeName));
    const ext = path.extname(safeName).toLowerCase();
    return {
      contentType: MIME_BY_EXT[ext] || 'application/octet-stream',
      data,
    };
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

// --- Views, Likes, Comments & Analytics (Filesystem + Postgres) ---

async function readJsonFile(filePath, fallback) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

async function writeJsonFile(filePath, data) {
  await ensureDirs();
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

export async function getPostStatsMap() {
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgGetPostStatsMap(getPgHelpers());
  if (eng === 'sqlite') return sqliteGetPostStatsMap(getPgHelpers());
  const [analytics, comments] = await Promise.all([
    readJsonFile(ANALYTICS_FILE, { posts: {}, daily: {} }),
    readJsonFile(COMMENTS_FILE, []),
  ]);
  const map = {};
  for (const [slug, val] of Object.entries(analytics.posts || {})) {
    map[slug] = { views: val.views || 0, likes: val.likes || 0, comments: 0 };
  }
  for (const c of comments) {
    if (!map[c.slug]) map[c.slug] = { views: 0, likes: 0, comments: 0 };
    map[c.slug].comments += 1;
  }
  return map;
}

export async function incrementView(slug) {
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgIncrementView(getPgHelpers(), slug);
  if (eng === 'sqlite') return sqliteIncrementView(getPgHelpers(), slug);
  const safe = sanitizeSlug(slug);
  const analytics = await readJsonFile(ANALYTICS_FILE, { posts: {}, daily: {} });
  if (!analytics.posts) analytics.posts = {};
  if (!analytics.daily) analytics.daily = {};
  if (!analytics.posts[safe]) analytics.posts[safe] = { views: 0, likes: 0 };
  analytics.posts[safe].views += 1;
  const day = todayKey();
  analytics.daily[day] = (analytics.daily[day] || 0) + 1;
  await writeJsonFile(ANALYTICS_FILE, analytics);
  return { ...analytics.posts[safe] };
}

export async function toggleLike(slug, action = 'like') {
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgToggleLike(getPgHelpers(), slug, action);
  if (eng === 'sqlite') return sqliteToggleLike(getPgHelpers(), slug, action);
  const safe = sanitizeSlug(slug);
  const analytics = await readJsonFile(ANALYTICS_FILE, { posts: {}, daily: {} });
  if (!analytics.posts) analytics.posts = {};
  if (!analytics.posts[safe]) analytics.posts[safe] = { views: 0, likes: 0 };
  const delta = action === 'unlike' ? -1 : 1;
  analytics.posts[safe].likes = Math.max(0, (analytics.posts[safe].likes || 0) + delta);
  await writeJsonFile(ANALYTICS_FILE, analytics);
  return { ...analytics.posts[safe] };
}

export async function listComments(slug) {
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgListComments(getPgHelpers(), slug);
  if (eng === 'sqlite') return sqliteListComments(getPgHelpers(), slug);
  const safe = sanitizeSlug(slug);
  const comments = await readJsonFile(COMMENTS_FILE, []);
  return comments
    .filter((c) => c.slug === safe)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

export async function addComment(slug, { author, content }) {
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgAddComment(getPgHelpers(), slug, { author, content });
  if (eng === 'sqlite') return sqliteAddComment(getPgHelpers(), slug, { author, content });
  const safe = sanitizeSlug(slug);
  const comments = await readJsonFile(COMMENTS_FILE, []);
  const entry = {
    id: `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`,
    slug: safe,
    author: String(author || '').trim().slice(0, 40) || '匿名读者',
    content: String(content || '').trim().slice(0, 1000),
    createdAt: new Date().toISOString(),
  };
  comments.unshift(entry);
  await writeJsonFile(COMMENTS_FILE, comments);
  return entry;
}

export async function deleteComment(commentId) {
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgDeleteComment(getPgHelpers(), commentId);
  if (eng === 'sqlite') return sqliteDeleteComment(getPgHelpers(), commentId);
  const comments = await readJsonFile(COMMENTS_FILE, []);
  const next = comments.filter((c) => c.id !== String(commentId));
  if (next.length === comments.length) return false;
  await writeJsonFile(COMMENTS_FILE, next);
  return true;
}

export async function recordVisit(event) {
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgRecordVisit(getPgHelpers(), event);
  if (eng === 'sqlite') return sqliteRecordVisit(getPgHelpers(), event);
  const visits = await readJsonFile(VISITS_FILE, []);
  const id = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  visits.unshift({
    id,
    visitorId: String(event.visitorId || '').slice(0, 64),
    sessionId: String(event.sessionId || '').slice(0, 64),
    path: String(event.path || '/').slice(0, 240),
    slug: String(event.slug || '').slice(0, 120),
    title: String(event.title || '').slice(0, 160),
    ip: String(event.ip || '').slice(0, 64),
    country: String(event.country || '').slice(0, 64),
    region: String(event.region || '').slice(0, 64),
    city: String(event.city || '').slice(0, 64),
    isp: String(event.isp || '').slice(0, 120),
    device: String(event.device || '').slice(0, 32),
    os: String(event.os || '').slice(0, 32),
    browser: String(event.browser || '').slice(0, 32),
    referrer: String(event.referrer || '').slice(0, 300),
    screen: String(event.screen || '').slice(0, 32),
    durationSec: 0,
    scrollDepth: 0,
    clickedRelated: false,
    createdAt: new Date().toISOString(),
  });
  await writeJsonFile(VISITS_FILE, visits.slice(0, 500));
  return { id };
}

export async function updateVisit({ id, durationSec, scrollDepth, clickedRelated }) {
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgUpdateVisit(getPgHelpers(), { id, durationSec, scrollDepth, clickedRelated });
  if (eng === 'sqlite') return sqliteUpdateVisit(getPgHelpers(), { id, durationSec, scrollDepth, clickedRelated });
  if (!id) return false;
  const visits = await readJsonFile(VISITS_FILE, []);
  const target = visits.find((v) => v.id === String(id));
  if (!target) return false;
  const dur = Math.max(0, Math.min(7200, Math.round(Number(durationSec) || 0)));
  const scroll = Math.max(0, Math.min(100, Math.round(Number(scrollDepth) || 0)));
  target.durationSec = Math.max(target.durationSec || 0, dur);
  target.scrollDepth = Math.max(target.scrollDepth || 0, scroll);
  target.clickedRelated = Boolean(target.clickedRelated || clickedRelated);
  await writeJsonFile(VISITS_FILE, visits);
  return true;
}

export async function getAnalytics() {
  const posts = await listPosts({ includeDrafts: true });
  const eng = await resolveEngine();
  if (eng === 'postgres') return pgGetAnalytics(getPgHelpers(), posts);
  if (eng === 'sqlite') return sqliteGetAnalytics(getPgHelpers(), posts);
  const [statsMap, analytics, comments, visitsRaw] = await Promise.all([
    getPostStatsMap(),
    readJsonFile(ANALYTICS_FILE, { posts: {}, daily: {} }),
    readJsonFile(COMMENTS_FILE, []),
    readJsonFile(VISITS_FILE, []),
  ]);
  const dailyMap = analytics.daily || {};
  const daily = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    daily.push({ day: d, views: dailyMap[d] || 0 });
  }
  let totalViews = 0;
  let totalLikes = 0;
  let totalComments = 0;
  for (const val of Object.values(statsMap)) {
    totalViews += val.views || 0;
    totalLikes += val.likes || 0;
    totalComments += val.comments || 0;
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
  const recentComments = [...comments]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 30)
    .map((c) => ({ ...c, postTitle: titleBySlug[c.slug] || c.slug }));

  const visits = visitsRaw.slice(0, 200).map((v) => ({
    ...v,
    title: v.title || titleBySlug[v.slug] || v.path,
  }));
  const behavior = summarizeVisitorBehavior(visits);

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
