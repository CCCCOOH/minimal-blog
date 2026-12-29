import { parseMarkdown, escapeHtml } from './md.js';

const state = {
  site: { title: '留白', subtitle: '', author: '', bio: '', footer: '' },
  posts: [],
  activeTag: '',
};

const appEl = document.getElementById('app');
const progressBar = document.getElementById('progressBar');
const searchModal = document.getElementById('searchModal');
const searchInput = document.getElementById('searchInput');
const searchResults = document.getElementById('searchResults');

function formatDate(dateStr) {
  if (!dateStr) return '';
  return String(dateStr).slice(0, 10);
}

function formatDateTime(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr).slice(0, 10);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getLikedSet() {
  try {
    return new Set(JSON.parse(localStorage.getItem('blog-liked-posts') || '[]'));
  } catch {
    return new Set();
  }
}

function saveLikedSet(set) {
  try {
    localStorage.setItem('blog-liked-posts', JSON.stringify([...set]));
  } catch {}
}

function setMetaDescription(text) {
  const el = document.querySelector('meta[name="description"]');
  if (el && text) el.setAttribute('content', text);
}

// --- Lightweight Visitor & Reading Behavior Tracker ---
function getOrCreateId(storage, key) {
  try {
    let val = storage.getItem(key);
    if (!val) {
      val = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
      storage.setItem(key, val);
    }
    return val;
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

const tracker = {
  eventId: null,
  enteredAt: 0,
  maxScroll: 0,
  clickedRelated: false,
  timer: null,
};

function sendTrackUpdate(type = 'leave', extra = {}) {
  if (!tracker.eventId) return;
  const durationSec = tracker.enteredAt ? Math.max(0, Math.round((Date.now() - tracker.enteredAt) / 1000)) : 0;
  const payload = JSON.stringify({
    type,
    eventId: tracker.eventId,
    durationSec,
    scrollDepth: tracker.maxScroll,
    clickedRelated: Boolean(tracker.clickedRelated || extra.clickedRelated),
  });
  try {
    const blob = new Blob([payload], { type: 'application/json' });
    if (navigator.sendBeacon && type === 'leave') {
      navigator.sendBeacon('/api/track', blob);
      return;
    }
  } catch {}
  fetch('/api/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: true,
  }).catch(() => {});
}

function startPageTrack({ path, slug = '', title = '' }) {
  // Flush previous pageview
  if (tracker.eventId) sendTrackUpdate('leave');
  clearInterval(tracker.timer);
  tracker.eventId = null;
  tracker.enteredAt = Date.now();
  tracker.maxScroll = 0;
  tracker.clickedRelated = false;

  const visitorId = getOrCreateId(localStorage, 'blog-vid');
  const sessionId = getOrCreateId(sessionStorage, 'blog-sid');

  fetch('/api/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'pageview',
      visitorId,
      sessionId,
      path,
      slug,
      title,
      referrer: document.referrer || '',
      screen: `${window.screen?.width || 0}x${window.screen?.height || 0}`,
    }),
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (!d?.eventId) return;
      tracker.eventId = d.eventId;
      tracker.timer = setInterval(() => sendTrackUpdate('heartbeat'), 15000);
    })
    .catch(() => {});
}

function getRelatedPosts(currentPost, limit = 3) {
  const tags = new Set(currentPost.tags || []);
  return state.posts
    .filter((p) => p.slug !== currentPost.slug)
    .map((p) => {
      const overlap = (p.tags || []).filter((t) => tags.has(t)).length;
      return { post: p, score: overlap };
    })
    .sort((a, b) => b.score - a.score || String(b.post.date).localeCompare(String(a.post.date)))
    .slice(0, limit)
    .map((x) => x.post);
}

function updateThemeIcon() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const icon = document.getElementById('themeIcon');
  if (!icon) return;
  icon.innerHTML = dark
    ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>'
    : '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>';
}

function toggleTheme() {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  if (isDark) {
    document.documentElement.removeAttribute('data-theme');
    localStorage.setItem('blog-theme', 'light');
  } else {
    document.documentElement.setAttribute('data-theme', 'dark');
    localStorage.setItem('blog-theme', 'dark');
  }
  updateThemeIcon();
}

function setActiveNav(key) {
  document.querySelectorAll('[data-nav]').forEach((el) => {
    el.classList.toggle('active', el.getAttribute('data-nav') === key);
  });
}

function updateChrome() {
  document.getElementById('siteTitle').textContent = state.site.title || '留白';
  document.getElementById('siteFooter').textContent = state.site.footer || state.site.title;
}

function renderHome() {
  setActiveNav('home');
  document.title = state.site.title || '留白';
  setMetaDescription(state.site.subtitle || '');
  progressBar.style.width = '0';

  const allTags = [...new Set(state.posts.flatMap((p) => p.tags || []))];
  const filtered = state.activeTag
    ? state.posts.filter((p) => (p.tags || []).includes(state.activeTag))
    : state.posts;

  const tagBar = allTags.length
    ? `<div class="tag-bar">
         <button type="button" class="tag-chip ${!state.activeTag ? 'active' : ''}" data-tag="">全部</button>
         ${allTags
           .map(
             (t) =>
               `<button type="button" class="tag-chip ${state.activeTag === t ? 'active' : ''}" data-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`
           )
           .join('')}
       </div>`
    : '';

  const listHtml = filtered.length
    ? `<div class="post-list">
        ${filtered
          .map(
            (p) => `
          <a href="/post/${encodeURIComponent(p.slug)}" class="post-item" data-link>
            <div class="post-meta">
              <time>${escapeHtml(formatDate(p.date))}</time>
              <span>·</span>
              <span>约 ${p.readingMinutes || 1} 分钟</span>
              <span>·</span>
              <span>${p.views || 0} 阅读</span>
              ${p.likes ? `<span>·</span><span>${p.likes} 赞</span>` : ''}
              ${p.comments ? `<span>·</span><span>${p.comments} 评论</span>` : ''}
              ${p.pinned ? '<span class="pin-badge">置顶</span>' : ''}
            </div>
            <h2 class="post-item-title">${escapeHtml(p.title)}</h2>
            ${p.excerpt ? `<p class="post-item-excerpt">${escapeHtml(p.excerpt)}</p>` : ''}
            ${
              p.tags?.length
                ? `<div class="post-tags">${p.tags.map((t) => `<span>#${escapeHtml(t)}</span>`).join('')}</div>`
                : ''
            }
          </a>`
          )
          .join('')}
      </div>`
    : `<div class="empty-state">还没有符合条件的文章。</div>`;

  appEl.innerHTML = `
    <section class="hero">
      <h1>${escapeHtml(state.site.title || '留白')}</h1>
      <p>${escapeHtml(state.site.subtitle || '')}</p>
    </section>
    ${tagBar}
    ${listHtml}
  `;

  appEl.querySelectorAll('.tag-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTag = btn.getAttribute('data-tag') || '';
      renderHome();
    });
  });
  startPageTrack({ path: '/', slug: '', title: state.site.title || '首页' });
}

async function renderPost(slug) {
  setActiveNav('home');
  appEl.innerHTML = `<div class="empty-state">加载中…</div>`;
  const res = await fetch(`/api/posts/${encodeURIComponent(slug)}`);
  if (!res.ok) {
    document.title = `未找到文章 · ${state.site.title}`;
    appEl.innerHTML = `
      <div class="empty-state">
        <p>没有找到这篇文章。</p>
        <p><a href="/" data-link style="color:var(--link)">← 返回首页</a></p>
      </div>`;
    return;
  }
  const { post } = await res.json();
  document.title = `${post.title} · ${state.site.title}`;
  setMetaDescription(post.excerpt || state.site.subtitle || '');
  const contentHtml = post.contentHtml || parseMarkdown(post.content || '');
  const coverHtml = post.cover
    ? `<div class="article-cover"><img src="${escapeHtml(post.cover)}" alt="${escapeHtml(post.title)}"></div>`
    : '';
  const likedSet = getLikedSet();
  let isLiked = likedSet.has(post.slug);
  let likesCount = post.likes || 0;
  let viewsCount = post.views || 0;

  const relatedPosts = getRelatedPosts(post, 3);
  const relatedHtml = relatedPosts.length
    ? `<section class="related-section" aria-label="相关文章">
         <h3>相关文章</h3>
         <div class="related-grid">
           ${relatedPosts
             .map(
               (rp) => `
             <a href="/post/${encodeURIComponent(rp.slug)}" class="related-card" data-link data-related="1">
               <div class="related-title">${escapeHtml(rp.title)}</div>
               <div class="related-meta">${escapeHtml(formatDate(rp.date))} · 约 ${rp.readingMinutes || 1} 分钟</div>
             </a>`
             )
             .join('')}
         </div>
       </section>`
    : '';

  appEl.innerHTML = `
    <article>
      <a href="/" class="article-back" data-link>← 返回文章列表</a>
      <header class="article-header">
        <h1 class="article-title">${escapeHtml(post.title)}</h1>
        <div class="post-meta">
          <time>${escapeHtml(formatDate(post.date))}</time>
          <span>·</span>
          <span>${post.words || 0} 字</span>
          <span>·</span>
          <span>约 ${post.readingMinutes || 1} 分钟</span>
          <span>·</span>
          <span id="postViewsText">${viewsCount} 阅读</span>
          ${post.tags?.length ? `<span>·</span><span>${post.tags.map((t) => `#${escapeHtml(t)}`).join(' ')}</span>` : ''}
        </div>
        ${coverHtml}
      </header>
      <div class="prose">${contentHtml}</div>

      ${relatedHtml}

      <section class="article-engage">
        <button type="button" id="likeBtn" class="like-btn ${isLiked ? 'liked' : ''}" aria-pressed="${isLiked}">
          <span class="heart">${isLiked ? '♥' : '♡'}</span>
          <span id="likeText">${likesCount} ${isLiked ? '已赞' : '点赞'}</span>
        </button>
        <span class="engage-sub">觉得写得不错，留个赞或写句话吧</span>
      </section>

      <section class="comments-section" aria-label="评论区">
        <div class="comments-head">
          <h3>评论</h3>
          <span id="commentCountText">${post.comments || 0} 条评论</span>
        </div>
        <form id="commentForm" class="comment-form">
          <input type="text" name="website" class="hp-field" tabindex="-1" autocomplete="off">
          <textarea id="commentContent" class="textarea" rows="3" maxlength="1000" placeholder="写下你的想法…" required></textarea>
          <div class="comment-form-row">
            <input id="commentAuthor" class="input" type="text" maxlength="40" placeholder="昵称（可选，默认匿名读者）" style="max-width:240px">
            <button type="submit" id="commentSubmitBtn" class="btn btn-primary btn-sm">发布评论</button>
          </div>
          <div id="commentError" class="hidden" style="color:var(--danger);font-size:0.82rem"></div>
        </form>
        <div id="commentList" class="comment-list">
          <div class="empty-state" style="padding:24px 0">正在加载评论…</div>
        </div>
      </section>
    </article>
  `;

  // Wire code copy buttons
  appEl.querySelectorAll('.code-copy').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = btn.closest('.code-block')?.querySelector('code')?.textContent || '';
      try {
        await navigator.clipboard.writeText(code);
        btn.textContent = '已复制';
        setTimeout(() => (btn.textContent = '复制'), 1500);
      } catch {
        btn.textContent = '失败';
      }
    });
  });

  // Record view (deduped per browser session tab)
  const viewKey = `blog-viewed:${post.slug}`;
  if (!sessionStorage.getItem(viewKey)) {
    sessionStorage.setItem(viewKey, '1');
    fetch(`/api/posts/${encodeURIComponent(post.slug)}/view`, { method: 'POST' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        viewsCount = data.views;
        const el = document.getElementById('postViewsText');
        if (el) el.textContent = `${viewsCount} 阅读`;
        const cached = state.posts.find((p) => p.slug === post.slug);
        if (cached) cached.views = viewsCount;
      })
      .catch(() => {});
  }

  // Wire like button
  const likeBtn = document.getElementById('likeBtn');
  likeBtn?.addEventListener('click', async () => {
    const action = isLiked ? 'unlike' : 'like';
    likeBtn.disabled = true;
    try {
      const r = await fetch(`/api/posts/${encodeURIComponent(post.slug)}/like`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (r.ok) {
        const data = await r.json();
        isLiked = action === 'like';
        likesCount = data.likes;
        const set = getLikedSet();
        if (isLiked) set.add(post.slug);
        else set.delete(post.slug);
        saveLikedSet(set);
        likeBtn.classList.toggle('liked', isLiked);
        likeBtn.setAttribute('aria-pressed', String(isLiked));
        likeBtn.querySelector('.heart').textContent = isLiked ? '♥' : '♡';
        document.getElementById('likeText').textContent = `${likesCount} ${isLiked ? '已赞' : '点赞'}`;
        const cached = state.posts.find((p) => p.slug === post.slug);
        if (cached) cached.likes = likesCount;
      }
    } finally {
      likeBtn.disabled = false;
    }
  });

  // Load & render comments
  const commentListEl = document.getElementById('commentList');
  const commentCountText = document.getElementById('commentCountText');
  const renderComments = (comments) => {
    if (commentCountText) commentCountText.textContent = `${comments.length} 条评论`;
    const cached = state.posts.find((p) => p.slug === post.slug);
    if (cached) cached.comments = comments.length;
    if (!commentListEl) return;
    if (!comments.length) {
      commentListEl.innerHTML = `<div class="empty-state" style="padding:24px 0">还没有评论，来写第一条吧。</div>`;
      return;
    }
    commentListEl.innerHTML = comments
      .map(
        (c) => `
      <div class="comment-item">
        <div class="comment-meta">
          <span class="comment-author">${escapeHtml(c.author || '匿名读者')}</span>
          <span class="comment-time">${escapeHtml(formatDateTime(c.createdAt))}</span>
        </div>
        <p class="comment-body">${escapeHtml(c.content)}</p>
      </div>`
      )
      .join('');
  };

  let currentComments = [];
  fetch(`/api/posts/${encodeURIComponent(post.slug)}/comments`)
    .then((r) => (r.ok ? r.json() : { comments: [] }))
    .then((d) => {
      currentComments = d.comments || [];
      renderComments(currentComments);
    })
    .catch(() => renderComments([]));

  // Wire comment submission
  const commentForm = document.getElementById('commentForm');
  const commentAuthor = document.getElementById('commentAuthor');
  const commentContent = document.getElementById('commentContent');
  const commentError = document.getElementById('commentError');
  const commentSubmitBtn = document.getElementById('commentSubmitBtn');
  try {
    const savedNick = localStorage.getItem('blog-comment-author');
    if (savedNick && commentAuthor) commentAuthor.value = savedNick;
  } catch {}

  commentForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    commentError.classList.add('hidden');
    const content = commentContent.value.trim();
    const author = commentAuthor.value.trim();
    const website = commentForm.elements.website?.value || '';
    if (!content) return;
    commentSubmitBtn.disabled = true;
    commentSubmitBtn.textContent = '发布中…';
    try {
      const r = await fetch(`/api/posts/${encodeURIComponent(post.slug)}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ author, content, website }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        commentError.textContent = data.error || '发布失败，请稍后重试';
        commentError.classList.remove('hidden');
        return;
      }
      if (author) {
        try { localStorage.setItem('blog-comment-author', author); } catch {}
      }
      commentContent.value = '';
      if (data.comment) {
        currentComments = [data.comment, ...currentComments];
        renderComments(currentComments);
      }
    } finally {
      commentSubmitBtn.disabled = false;
      commentSubmitBtn.textContent = '发布评论';
    }
  });

  window.scrollTo(0, 0);
  updateReadingProgress();
  startPageTrack({ path: `/post/${post.slug}`, slug: post.slug, title: post.title });
}

function renderArchive() {
  setActiveNav('archive');
  document.title = `归档 · ${state.site.title}`;
  progressBar.style.width = '0';

  const groups = new Map();
  for (const p of state.posts) {
    const year = String(p.date || '').slice(0, 4) || '未知';
    if (!groups.has(year)) groups.set(year, []);
    groups.get(year).push(p);
  }
  const years = [...groups.keys()].sort((a, b) => b.localeCompare(a));

  appEl.innerHTML = `
    <section class="hero">
      <h1>归档</h1>
      <p>共 ${state.posts.length} 篇已发布文章。</p>
    </section>
    ${
      years.length
        ? years
            .map(
              (year) => `
        <h2 class="archive-year">${escapeHtml(year)}</h2>
        <div>
          ${groups
            .get(year)
            .map(
              (p) => `
            <a href="/post/${encodeURIComponent(p.slug)}" class="archive-row" data-link>
              <span class="archive-date">${escapeHtml(String(p.date || '').slice(5, 10))}</span>
              <span class="archive-title">${escapeHtml(p.title)}</span>
            </a>`
            )
            .join('')}
        </div>`
            )
            .join('')
        : `<div class="empty-state">暂无归档内容。</div>`
    }
  `;
}

function renderAbout() {
  setActiveNav('about');
  document.title = `关于 · ${state.site.title}`;
  progressBar.style.width = '0';
  appEl.innerHTML = `
    <section class="hero">
      <h1>关于</h1>
      <p>${escapeHtml(state.site.author ? `作者 · ${state.site.author}` : state.site.title)}</p>
    </section>
    <div class="prose">${parseMarkdown(state.site.bio || '这是一个极简、轻量化的个人博客。')}</div>
  `;
}

function updateReadingProgress() {
  if (!location.pathname.startsWith('/post/')) {
    progressBar.style.width = '0';
    return;
  }
  const docHeight = document.documentElement.scrollHeight - window.innerHeight;
  const pct = docHeight > 0 ? Math.min(100, Math.max(0, (window.scrollY / docHeight) * 100)) : 0;
  progressBar.style.width = `${pct}%`;
  tracker.maxScroll = Math.max(tracker.maxScroll, Math.round(pct));
}

async function navigate(path, push = true) {
  if (push && location.pathname !== path) {
    history.pushState({}, '', path);
  }
  if (path === '/archive') {
    renderArchive();
  } else if (path === '/about') {
    renderAbout();
  } else if (path.startsWith('/post/')) {
    const slug = decodeURIComponent(path.slice('/post/'.length));
    await renderPost(slug);
  } else {
    renderHome();
  }
}

function openSearch() {
  searchModal.classList.remove('hidden');
  searchInput.value = '';
  renderSearchResults('');
  setTimeout(() => searchInput.focus(), 10);
}

function closeSearch() {
  searchModal.classList.add('hidden');
}

function renderSearchResults(q) {
  const query = q.trim().toLowerCase();
  const list = query
    ? state.posts.filter(
        (p) =>
          p.title.toLowerCase().includes(query) ||
          (p.excerpt || '').toLowerCase().includes(query) ||
          (p.tags || []).some((t) => t.toLowerCase().includes(query))
      )
    : state.posts.slice(0, 8);

  if (!list.length) {
    searchResults.innerHTML = `<div class="empty-state" style="padding:28px 0">没有匹配的文章</div>`;
    return;
  }
  searchResults.innerHTML = list
    .map(
      (p) => `
    <a href="/post/${encodeURIComponent(p.slug)}" class="search-result-item" data-link>
      <div class="search-result-title">${escapeHtml(p.title)}</div>
      <div class="search-result-meta">${escapeHtml(formatDate(p.date))}${p.tags?.length ? ' · ' + p.tags.map((t) => `#${escapeHtml(t)}`).join(' ') : ''}</div>
    </a>`
    )
    .join('');
}

async function boot() {
  updateThemeIcon();
  document.getElementById('themeToggleBtn').addEventListener('click', toggleTheme);
  document.getElementById('searchOpenBtn').addEventListener('click', openSearch);
  searchModal.addEventListener('click', (e) => {
    if (e.target === searchModal) closeSearch();
  });
  searchInput.addEventListener('input', () => renderSearchResults(searchInput.value));

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openSearch();
    } else if (e.key === 'Escape' && !searchModal.classList.contains('hidden')) {
      closeSearch();
    }
  });

  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-link]');
    if (!link) return;
    const href = link.getAttribute('href');
    if (!href || href.startsWith('http')) return;
    if (link.hasAttribute('data-related')) {
      tracker.clickedRelated = true;
      sendTrackUpdate('leave', { clickedRelated: true });
    }
    e.preventDefault();
    closeSearch();
    navigate(href, true);
  });

  window.addEventListener('pagehide', () => sendTrackUpdate('leave'));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') sendTrackUpdate('leave');
  });

  window.addEventListener('popstate', () => navigate(location.pathname, false));
  window.addEventListener('scroll', updateReadingProgress, { passive: true });

  const [siteRes, postsRes] = await Promise.all([fetch('/api/site'), fetch('/api/posts')]);
  if (siteRes.ok) state.site = await siteRes.json();
  if (postsRes.ok) state.posts = (await postsRes.json()).posts || [];
  updateChrome();
  await navigate(location.pathname, false);
}

boot();
