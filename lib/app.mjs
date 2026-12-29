import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ROOT_DIR,
  ensureDirs,
  getStorageMode,
  getSiteConfig,
  updateSiteConfig,
  verifyPassword,
  listPosts,
  getPost,
  savePost,
  deletePost,
  saveUpload,
  getUpload,
  getPostStatsMap,
  incrementView,
  toggleLike,
  listComments,
  addComment,
  deleteComment,
  getAnalytics,
  recordVisit,
  updateVisit,
} from './store.mjs';
import { extractClientIp, parseUserAgent, lookupGeoAndIsp } from './geo.mjs';
import { parseMarkdown, escapeHtml } from '../public/js/md.js';

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const COOKIE_NAME = 'blog_session';
const MAX_BODY_BYTES = 12 * 1024 * 1024;
const MAX_UPLOAD_BYTES = process.env.VERCEL ? Math.floor(3.2 * 1024 * 1024) : 8 * 1024 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.woff2': 'font/woff2',
};

function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(data));
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = decodeURIComponent(part.slice(idx + 1).trim());
    map[k] = v;
  }
  return map;
}

function signSession(secret, payload) {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

function verifySession(secret, token) {
  if (!token || !token.includes('.')) return null;
  const [b64, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (!data.exp || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

async function isAuthenticated(req) {
  const config = await getSiteConfig({ includeSecrets: true });
  const cookies = parseCookies(req);
  return Boolean(verifySession(config.sessionSecret, cookies[COOKIE_NAME]));
}

function buildCookieHeader(req, value, maxAgeSec) {
  const proto = req.headers['x-forwarded-proto'] || '';
  const secure = proto === 'https' || Boolean(process.env.VERCEL);
  return `${COOKIE_NAME}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}

function readJsonBody(req) {
  // Vercel Serverless may pre-parse req.body
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return Promise.resolve(req.body);
  }
  if (typeof req.body === 'string') {
    try {
      return Promise.resolve(JSON.parse(req.body));
    } catch {
      return Promise.reject(Object.assign(new Error('无效的 JSON 请求'), { status: 400 }));
    }
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        req.destroy();
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('无效的 JSON 请求'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

async function serveFile(res, filePath, extraHeaders = {}) {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return false;
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const data = await fs.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': data.length,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      ...extraHeaders,
    });
    res.end(data);
    return true;
  } catch {
    return false;
  }
}

function getRequestBaseUrl(req, site) {
  if (site.siteUrl && !/localhost|127\.0\.0\.1/.test(site.siteUrl)) {
    return site.siteUrl.replace(/\/$/, '');
  }
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3210';
  return `${proto}://${host}`;
}

async function buildRss(req) {
  const site = await getSiteConfig();
  const posts = await listPosts({ includeDrafts: false });
  const baseUrl = getRequestBaseUrl(req, site);
  const items = await Promise.all(
    posts.slice(0, 30).map(async (p) => {
      const full = await getPost(p.slug, { includeDrafts: false });
      const html = full ? (full.contentHtml || parseMarkdown(full.content)) : escapeHtml(p.excerpt);
      const link = `${baseUrl}/post/${encodeURIComponent(p.slug)}`;
      const pubDate = new Date(p.date + 'T00:00:00Z').toUTCString();
      return `    <item>
      <title>${escapeHtml(p.title)}</title>
      <link>${escapeHtml(link)}</link>
      <guid isPermaLink="true">${escapeHtml(link)}</guid>
      <pubDate>${pubDate}</pubDate>
      <description><![CDATA[${html}]]></description>
    </item>`;
    })
  );

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeHtml(site.title)}</title>
    <link>${escapeHtml(baseUrl)}</link>
    <description>${escapeHtml(site.subtitle)}</description>
    <language>zh-CN</language>
    <atom:link href="${escapeHtml(baseUrl)}/rss.xml" rel="self" type="application/rss+xml"/>
${items.join('\n')}
  </channel>
</rss>`;
}

async function buildSitemap(req) {
  const site = await getSiteConfig();
  const posts = await listPosts({ includeDrafts: false });
  const baseUrl = getRequestBaseUrl(req, site);
  const latestDate = posts[0]?.date || new Date().toISOString().slice(0, 10);
  const entries = [
    { loc: `${baseUrl}/`, lastmod: latestDate },
    { loc: `${baseUrl}/archive`, lastmod: latestDate },
    { loc: `${baseUrl}/about`, lastmod: latestDate },
    ...posts.map((p) => ({
      loc: `${baseUrl}/post/${encodeURIComponent(p.slug)}`,
      lastmod: String(p.updatedAt || p.date || latestDate).slice(0, 10),
    })),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map((u) => `  <url><loc>${escapeHtml(u.loc)}</loc><lastmod>${escapeHtml(u.lastmod)}</lastmod></url>`).join('\n')}
</urlset>`;
}

function buildRobots(req, site) {
  const baseUrl = getRequestBaseUrl(req, site);
  return `User-agent: *
Allow: /
Disallow: /admin
Disallow: /api/

Sitemap: ${baseUrl}/sitemap.xml
`;
}

async function serveReaderHtml(req, res, pathname) {
  const indexPath = path.join(PUBLIC_DIR, 'index.html');
  let html;
  try {
    html = await fs.readFile(indexPath, 'utf8');
  } catch {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  try {
    const site = await getSiteConfig();
    const baseUrl = getRequestBaseUrl(req, site);
    let title = `${site.title || '留白'}${site.subtitle ? ' · ' + site.subtitle : ''}`;
    let description = site.subtitle || `${site.title || '留白'} - 极简轻量化个人博客`;
    let canonical = `${baseUrl}${pathname === '/' ? '/' : pathname}`;
    let ogType = 'website';
    let ogImage = '';
    let jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'Blog',
      name: site.title || '留白',
      description,
      url: `${baseUrl}/`,
      author: { '@type': 'Person', name: site.author || site.title || 'Author' },
    };

    if (pathname === '/archive') {
      title = `归档 · ${site.title || '留白'}`;
      description = `${site.title || '留白'} 的全部文章归档。`;
    } else if (pathname === '/about') {
      title = `关于 · ${site.title || '留白'}`;
      description = site.author ? `关于作者 ${site.author}` : `关于 ${site.title || '留白'}`;
    } else if (pathname.startsWith('/post/')) {
      const slug = decodeURIComponent(pathname.slice('/post/'.length));
      const post = await getPost(slug, { includeDrafts: false });
      if (post) {
        title = `${post.title} · ${site.title || '留白'}`;
        description = post.excerpt || description;
        canonical = `${baseUrl}/post/${encodeURIComponent(post.slug)}`;
        ogType = 'article';
        if (post.cover) {
          ogImage = post.cover.startsWith('http') ? post.cover : `${baseUrl}${post.cover}`;
        }
        jsonLd = {
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: post.title,
          description,
          datePublished: post.date,
          dateModified: post.updatedAt || post.date,
          url: canonical,
          wordCount: post.words || 0,
          keywords: (post.tags || []).join(', '),
          author: { '@type': 'Person', name: site.author || site.title || 'Author' },
          ...(ogImage ? { image: ogImage } : {}),
        };
      }
    }

    const metaTags = [
      `<meta name="description" content="${escapeHtml(description)}">`,
      `<link rel="canonical" href="${escapeHtml(canonical)}">`,
      `<meta property="og:type" content="${ogType}">`,
      `<meta property="og:site_name" content="${escapeHtml(site.title || '留白')}">`,
      `<meta property="og:title" content="${escapeHtml(title)}">`,
      `<meta property="og:description" content="${escapeHtml(description)}">`,
      `<meta property="og:url" content="${escapeHtml(canonical)}">`,
      ...(ogImage ? [`<meta property="og:image" content="${escapeHtml(ogImage)}">`] : []),
      `<meta name="twitter:card" content="${ogImage ? 'summary_large_image' : 'summary'}">`,
      `<meta name="twitter:title" content="${escapeHtml(title)}">`,
      `<meta name="twitter:description" content="${escapeHtml(description)}">`,
      ...(ogImage ? [`<meta name="twitter:image" content="${escapeHtml(ogImage)}">`] : []),
      `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`,
    ].join('\n  ');

    html = html
      .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(title)}</title>`)
      .replace(/<meta name="description" content="[^"]*">/, metaTags);
  } catch {
    // Fall back to static index.html if DB is temporarily unavailable
  }

  const buf = Buffer.from(html, 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'public, max-age=0, s-maxage=60, stale-while-revalidate=300',
  });
  res.end(buf);
}

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method || 'GET';

  if (pathname === '/api/health' && method === 'GET') {
    await ensureDirs();
    return sendJson(res, 200, { ok: true, storage: getStorageMode() });
  }

  if (pathname === '/api/site' && method === 'GET') {
    const site = await getSiteConfig();
    return sendJson(res, 200, site);
  }

  // --- Visitor & Behavior Tracking ---
  if (pathname === '/api/track' && method === 'POST') {
    const body = await readJsonBody(req);
    const type = body.type || 'pageview';
    if (type === 'leave' || type === 'heartbeat') {
      await updateVisit({
        id: body.eventId,
        durationSec: body.durationSec,
        scrollDepth: body.scrollDepth,
        clickedRelated: body.clickedRelated,
      });
      return sendJson(res, 200, { ok: true });
    }
    const ip = extractClientIp(req);
    const uaInfo = parseUserAgent(req.headers['user-agent'] || '');
    const geo = await lookupGeoAndIsp(req, ip);
    const saved = await recordVisit({
      visitorId: body.visitorId || ip || 'anon',
      sessionId: body.sessionId || '',
      path: body.path || '/',
      slug: body.slug || '',
      title: body.title || '',
      ip,
      country: geo.country,
      region: geo.region,
      city: geo.city,
      isp: geo.isp,
      device: uaInfo.device,
      os: uaInfo.os,
      browser: uaInfo.browser,
      referrer: body.referrer || '',
      screen: body.screen || '',
    });
    return sendJson(res, 201, { eventId: saved.id });
  }

  if (pathname === '/api/posts' && method === 'GET') {
    const [rawPosts, statsMap] = await Promise.all([
      listPosts({ includeDrafts: false }),
      getPostStatsMap(),
    ]);
    let posts = rawPosts.map((p) => ({
      ...p,
      views: statsMap[p.slug]?.views || 0,
      likes: statsMap[p.slug]?.likes || 0,
      comments: statsMap[p.slug]?.comments || 0,
    }));
    const tag = urlObj.searchParams.get('tag')?.trim();
    const q = urlObj.searchParams.get('q')?.trim().toLowerCase();
    if (tag) posts = posts.filter((p) => p.tags.includes(tag));
    if (q) {
      posts = posts.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.excerpt.toLowerCase().includes(q) ||
          p.tags.some((t) => t.toLowerCase().includes(q))
      );
    }
    return sendJson(res, 200, { posts });
  }

  const pubViewMatch = pathname.match(/^\/api\/posts\/([^/]+)\/view$/);
  if (pubViewMatch && method === 'POST') {
    const slug = decodeURIComponent(pubViewMatch[1]);
    const post = await getPost(slug, { includeDrafts: false });
    if (!post) return sendJson(res, 404, { error: '文章不存在' });
    const stats = await incrementView(post.slug);
    return sendJson(res, 200, stats);
  }

  const pubLikeMatch = pathname.match(/^\/api\/posts\/([^/]+)\/like$/);
  if (pubLikeMatch && method === 'POST') {
    const slug = decodeURIComponent(pubLikeMatch[1]);
    const post = await getPost(slug, { includeDrafts: false });
    if (!post) return sendJson(res, 404, { error: '文章不存在' });
    const body = await readJsonBody(req);
    const stats = await toggleLike(post.slug, body.action === 'unlike' ? 'unlike' : 'like');
    return sendJson(res, 200, stats);
  }

  const pubCommentsMatch = pathname.match(/^\/api\/posts\/([^/]+)\/comments$/);
  if (pubCommentsMatch) {
    const slug = decodeURIComponent(pubCommentsMatch[1]);
    const post = await getPost(slug, { includeDrafts: false });
    if (!post) return sendJson(res, 404, { error: '文章不存在' });
    if (method === 'GET') {
      const comments = await listComments(post.slug);
      return sendJson(res, 200, { comments });
    }
    if (method === 'POST') {
      const body = await readJsonBody(req);
      // Honeypot anti-spam
      if (body.website) return sendJson(res, 201, { ok: true });
      const content = String(body.content || '').trim();
      if (!content) return sendJson(res, 400, { error: '请输入评论内容' });
      if (content.length > 1000) return sendJson(res, 400, { error: '评论最多 1000 字' });
      const comment = await addComment(post.slug, { author: body.author, content });
      return sendJson(res, 201, { comment });
    }
  }

  const pubPostMatch = pathname.match(/^\/api\/posts\/([^/]+)$/);
  if (pubPostMatch && method === 'GET') {
    const slug = decodeURIComponent(pubPostMatch[1]);
    const [post, statsMap] = await Promise.all([
      getPost(slug, { includeDrafts: false }),
      getPostStatsMap(),
    ]);
    if (!post) return sendJson(res, 404, { error: '文章不存在' });
    return sendJson(res, 200, {
      post: {
        ...post,
        views: statsMap[post.slug]?.views || 0,
        likes: statsMap[post.slug]?.likes || 0,
        comments: statsMap[post.slug]?.comments || 0,
      },
    });
  }

  // --- Auth ---
  if (pathname === '/api/auth/me' && method === 'GET') {
    const authed = await isAuthenticated(req);
    return sendJson(res, 200, { authenticated: authed, storage: getStorageMode() });
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const body = await readJsonBody(req);
    const config = await getSiteConfig({ includeSecrets: true });
    if (!verifyPassword(body.password || '', config.passwordHash)) {
      return sendJson(res, 401, { error: '密码错误' });
    }
    const maxAgeSec = 7 * 24 * 60 * 60;
    const token = signSession(config.sessionSecret, {
      role: 'admin',
      exp: Date.now() + maxAgeSec * 1000,
    });
    return sendJson(
      res,
      200,
      { authenticated: true },
      { 'Set-Cookie': buildCookieHeader(req, token, maxAgeSec) }
    );
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    return sendJson(
      res,
      200,
      { authenticated: false },
      { 'Set-Cookie': buildCookieHeader(req, '', 0) }
    );
  }

  // --- Admin ---
  if (pathname.startsWith('/api/admin/')) {
    if (!(await isAuthenticated(req))) {
      return sendJson(res, 401, { error: '请先登录后台' });
    }

    if (pathname === '/api/admin/posts' && method === 'GET') {
      const posts = await listPosts({ includeDrafts: true });
      return sendJson(res, 200, { posts });
    }

    if (pathname === '/api/admin/posts' && method === 'POST') {
      const body = await readJsonBody(req);
      const post = await savePost(body, null);
      return sendJson(res, 201, { post });
    }

    const adminRawMatch = pathname.match(/^\/api\/admin\/posts\/([^/]+)\/raw$/);
    if (adminRawMatch && method === 'GET') {
      const slug = decodeURIComponent(adminRawMatch[1]);
      const post = await getPost(slug, { includeDrafts: true });
      if (!post) return sendJson(res, 404, { error: '文章不存在' });
      const filename = encodeURIComponent(`${post.slug}.md`);
      res.writeHead(200, {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename*=UTF-8''${filename}`,
      });
      res.end(post.content);
      return;
    }

    const adminPostMatch = pathname.match(/^\/api\/admin\/posts\/([^/]+)$/);
    if (adminPostMatch) {
      const slug = decodeURIComponent(adminPostMatch[1]);
      if (method === 'GET') {
        const post = await getPost(slug, { includeDrafts: true });
        if (!post) return sendJson(res, 404, { error: '文章不存在' });
        return sendJson(res, 200, { post });
      }
      if (method === 'PUT') {
        const existing = await getPost(slug, { includeDrafts: true });
        if (!existing) return sendJson(res, 404, { error: '文章不存在' });
        const body = await readJsonBody(req);
        const post = await savePost(body, existing.slug);
        return sendJson(res, 200, { post });
      }
      if (method === 'DELETE') {
        const ok = await deletePost(slug);
        if (!ok) return sendJson(res, 404, { error: '文章不存在' });
        return sendJson(res, 200, { ok: true });
      }
    }

    if (pathname === '/api/admin/analytics' && method === 'GET') {
      const data = await getAnalytics();
      return sendJson(res, 200, data);
    }

    const adminCommentMatch = pathname.match(/^\/api\/admin\/comments\/([^/]+)$/);
    if (adminCommentMatch && method === 'DELETE') {
      const ok = await deleteComment(decodeURIComponent(adminCommentMatch[1]));
      if (!ok) return sendJson(res, 404, { error: '评论不存在' });
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/admin/site' && method === 'PUT') {
      const body = await readJsonBody(req);
      const site = await updateSiteConfig(body);
      return sendJson(res, 200, { site });
    }

    if (pathname === '/api/admin/upload' && method === 'POST') {
      const body = await readJsonBody(req);
      const dataUrl = String(body.dataUrl || '');
      const m = dataUrl.match(/^data:(image\/(png|jpe?g|gif|webp|svg\+xml));base64,(.+)$/i);
      if (!m) {
        return sendJson(res, 400, { error: '仅支持 PNG / JPG / GIF / WebP / SVG 图片' });
      }
      const extMap = {
        png: '.png',
        jpg: '.jpg',
        jpeg: '.jpg',
        gif: '.gif',
        webp: '.webp',
        'svg+xml': '.svg',
      };
      const contentType = m[1].toLowerCase();
      const ext = extMap[m[2].toLowerCase()] || '.png';
      const buf = Buffer.from(m[3], 'base64');
      if (buf.length > MAX_UPLOAD_BYTES) {
        const mb = (MAX_UPLOAD_BYTES / 1024 / 1024).toFixed(1);
        return sendJson(res, 413, { error: `图片不能超过 ${mb}MB` });
      }
      const name = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}${ext}`;
      const url = await saveUpload(name, contentType, buf);
      return sendJson(res, 201, { url, filename: name });
    }
  }

  return sendJson(res, 404, { error: 'API 不存在' });
}

export async function handleRequest(req, res) {
  try {
    const proto = req.headers['x-forwarded-proto'] || 'http';
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
    const urlObj = new URL(req.url || '/', `${proto}://${host}`);
    const routeOverride = urlObj.searchParams.get('__route');
    if (routeOverride) {
      urlObj.pathname = routeOverride;
      urlObj.searchParams.delete('__route');
    }
    const pathname = decodeURIComponent(urlObj.pathname);

    if (pathname.startsWith('/api/')) {
      return await handleApi(req, res, urlObj);
    }

    if (pathname === '/rss.xml') {
      const xml = await buildRss(req);
      res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
      return res.end(xml);
    }

    if (pathname === '/sitemap.xml') {
      const xml = await buildSitemap(req);
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      return res.end(xml);
    }

    if (pathname === '/robots.txt') {
      const site = await getSiteConfig();
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(buildRobots(req, site));
    }

    if (pathname.startsWith('/uploads/')) {
      const safeName = path.basename(pathname.slice('/uploads/'.length));
      const file = await getUpload(safeName);
      if (file) {
        res.writeHead(200, {
          'Content-Type': file.contentType,
          'Content-Length': file.data.length,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
        });
        return res.end(file.data);
      }
      res.writeHead(404);
      return res.end('Not found');
    }

    if (pathname === '/admin' || pathname === '/admin/' || pathname.startsWith('/admin/')) {
      if (!(await serveFile(res, path.join(PUBLIC_DIR, 'admin.html')))) {
        res.writeHead(404);
        res.end('Not found');
      }
      return;
    }

    if (pathname !== '/' && !pathname.startsWith('/post/')) {
      const rel = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
      const candidate = path.join(PUBLIC_DIR, rel);
      if (candidate.startsWith(PUBLIC_DIR) && (await serveFile(res, candidate))) {
        return;
      }
    }

    await serveReaderHtml(req, res, pathname);
  } catch (err) {
    console.error('[server error]', err);
    if (!res.headersSent) {
      sendJson(res, err.status || 500, { error: err.message || '服务器内部错误' });
    }
  }
}
