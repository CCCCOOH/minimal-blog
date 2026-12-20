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
  const contentHtml = parseMarkdown(post.content || '');
  const coverHtml = post.cover
    ? `<div class="article-cover"><img src="${escapeHtml(post.cover)}" alt="${escapeHtml(post.title)}"></div>`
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
          ${post.tags?.length ? `<span>·</span><span>${post.tags.map((t) => `#${escapeHtml(t)}`).join(' ')}</span>` : ''}
        </div>
        ${coverHtml}
      </header>
      <div class="prose">${contentHtml}</div>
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

  window.scrollTo(0, 0);
  updateReadingProgress();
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
    e.preventDefault();
    closeSearch();
    navigate(href, true);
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
