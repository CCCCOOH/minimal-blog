import { parseMarkdown, htmlToMarkdown, escapeHtml } from './md.js';

const state = {
  site: {},
  posts: [],
  currentSlug: null, // null means creating a new unsaved post
  mode: 'wysiwyg',   // 'wysiwyg' | 'split' | 'markdown'
  markdown: '',
  dirty: false,
  showingSettings: false,
  filter: '',
};

// Elements
const loginView = document.getElementById('loginView');
const loginForm = document.getElementById('loginForm');
const loginPassword = document.getElementById('loginPassword');
const loginError = document.getElementById('loginError');
const studioView = document.getElementById('studioView');
const sidebar = document.getElementById('sidebar');
const postListEl = document.getElementById('postList');
const postFilterInput = document.getElementById('postFilterInput');

const editorTopbar = document.getElementById('editorTopbar');
const toolbar = document.getElementById('toolbar');
const editorScroll = document.getElementById('editorScroll');
const settingsPane = document.getElementById('settingsPane');
const analyticsPane = document.getElementById('analyticsPane');
const analyticsContent = document.getElementById('analyticsContent');

const wysiwygWrap = document.getElementById('wysiwygWrap');
const wysiwygEditor = document.getElementById('wysiwygEditor');
const markdownWrap = document.getElementById('markdownWrap');
const markdownEditor = document.getElementById('markdownEditor');
const splitWrap = document.getElementById('splitWrap');
const splitMarkdownEditor = document.getElementById('splitMarkdownEditor');
const splitPreview = document.getElementById('splitPreview');

const titleInput = document.getElementById('titleInput');
const slugInput = document.getElementById('slugInput');
const dateInput = document.getElementById('dateInput');
const tagsInput = document.getElementById('tagsInput');
const pinnedInput = document.getElementById('pinnedInput');
const coverInput = document.getElementById('coverInput');
const statusSelect = document.getElementById('statusSelect');
const saveHint = document.getElementById('saveHint');
const wordStats = document.getElementById('wordStats');
const deleteBtn = document.getElementById('deleteBtn');
const previewLiveBtn = document.getElementById('previewLiveBtn');
const imageFileInput = document.getElementById('imageFileInput');
const toastEl = document.getElementById('toast');

let toastTimer = null;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
}

function setDirty(flag) {
  state.dirty = flag;
  saveHint.textContent = flag ? '未保存' : '已保存';
}

function updateStats(mdText) {
  const plain = String(mdText || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[#>*_`~\-\[\]()!|]/g, ' ');
  const cjk = (plain.match(/[\u4e00-\u9fff\u3040-\u30ff]/g) || []).length;
  const words = (plain.replace(/[\u4e00-\u9fff\u3040-\u30ff]/g, ' ').match(/[a-zA-Z0-9]+/g) || []).length;
  const total = cjk + words;
  const mins = Math.max(1, Math.ceil(cjk / 380 + words / 220));
  wordStats.textContent = `${total} 字 · 约 ${mins} 分钟阅读`;
}

function syncMarkdownFromActiveEditor() {
  if (state.mode === 'wysiwyg') {
    state.markdown = htmlToMarkdown(wysiwygEditor);
  } else if (state.mode === 'split') {
    state.markdown = splitMarkdownEditor.value;
  } else {
    state.markdown = markdownEditor.value;
  }
  updateStats(state.markdown);
  return state.markdown;
}

function renderActiveEditorFromMarkdown() {
  if (state.mode === 'wysiwyg') {
    wysiwygEditor.innerHTML = state.markdown ? parseMarkdown(state.markdown, { forEditor: true }) : '';
  } else if (state.mode === 'split') {
    splitMarkdownEditor.value = state.markdown;
    splitPreview.innerHTML = parseMarkdown(state.markdown || '');
  } else {
    markdownEditor.value = state.markdown;
  }
  updateStats(state.markdown);
}

function switchMode(nextMode) {
  if (state.mode === nextMode) return;
  // Save current editor content as Markdown first
  syncMarkdownFromActiveEditor();
  state.mode = nextMode;

  document.querySelectorAll('.mode-tab').forEach((tab) => {
    tab.classList.toggle('active', tab.getAttribute('data-mode') === nextMode);
  });

  wysiwygWrap.classList.toggle('hidden', nextMode !== 'wysiwyg');
  markdownWrap.classList.toggle('hidden', nextMode !== 'markdown');
  splitWrap.classList.toggle('hidden', nextMode !== 'split');

  renderActiveEditorFromMarkdown();
}

function renderPostList() {
  const q = state.filter.trim().toLowerCase();
  const list = q
    ? state.posts.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          (p.tags || []).some((t) => t.toLowerCase().includes(q))
      )
    : state.posts;

  if (!list.length) {
    postListEl.innerHTML = `<div class="empty-state" style="padding:28px 8px">暂无文章</div>`;
    return;
  }

  postListEl.innerHTML = list
    .map(
      (p) => `
    <button type="button" class="sidebar-item ${state.currentSlug === p.slug ? 'active' : ''}" data-slug="${escapeHtml(p.slug)}">
      <div class="sidebar-item-title">${p.pinned ? '📌 ' : ''}${escapeHtml(p.title)}</div>
      <div class="sidebar-item-meta">
        <span>${escapeHtml(String(p.date || '').slice(0, 10))}</span>
        <span class="status-pill ${p.status === 'published' ? 'published' : 'draft'}">${p.status === 'published' ? '已发布' : '草稿'}</span>
      </div>
    </button>`
    )
    .join('');

  postListEl.querySelectorAll('.sidebar-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const slug = btn.getAttribute('data-slug');
      if (state.dirty && !confirm('当前文章有未保存修改，确定切换吗？')) return;
      loadPost(slug);
      sidebar.classList.remove('mobile-open');
    });
  });
}

function showEditorPane() {
  state.showingSettings = false;
  settingsPane.classList.add('hidden');
  analyticsPane.classList.add('hidden');
  editorTopbar.classList.remove('hidden');
  toolbar.classList.remove('hidden');
  editorScroll.classList.remove('hidden');
}

function showSettingsPane() {
  state.showingSettings = true;
  editorTopbar.classList.add('hidden');
  toolbar.classList.add('hidden');
  editorScroll.classList.add('hidden');
  analyticsPane.classList.add('hidden');
  settingsPane.classList.remove('hidden');

  document.getElementById('setTitle').value = state.site.title || '';
  document.getElementById('setSubtitle').value = state.site.subtitle || '';
  document.getElementById('setAuthor').value = state.site.author || '';
  document.getElementById('setBio').value = state.site.bio || '';
  document.getElementById('setFooter').value = state.site.footer || '';
  document.getElementById('setSiteUrl').value = state.site.siteUrl || '';
  document.getElementById('setEditorMode').value = state.site.editorMode || 'wysiwyg';
  document.getElementById('setNewPassword').value = '';
}

function formatDateTime(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr).slice(0, 10);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s === 0) return '—';
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem ? `${m}分${rem}秒` : `${m}分`;
}

function formatLocation(item) {
  const parts = [item.country, item.region, item.city].filter(Boolean);
  return [...new Set(parts)].join(' · ') || '未知地区';
}

function formatReferrer(ref) {
  if (!ref) return '直接访问';
  try {
    const u = new URL(ref);
    return u.hostname || '直接访问';
  } catch {
    return String(ref).slice(0, 30);
  }
}

function getBehaviorBadge(v) {
  if (v.clickedRelated) return '<span class="behavior-pill good">点击相关文章</span>';
  if (!v.slug) return '<span class="behavior-pill">站点浏览</span>';
  if ((v.durationSec || 0) >= 60 || (v.scrollDepth || 0) >= 75) {
    return '<span class="behavior-pill good">深度阅读</span>';
  }
  if ((v.durationSec || 0) > 0 && (v.durationSec || 0) < 15) {
    return '<span class="behavior-pill bounce">快速跳出</span>';
  }
  if ((v.durationSec || 0) === 0) {
    return '<span class="behavior-pill warn">刚打开/未记录</span>';
  }
  return '<span class="behavior-pill">正常阅读</span>';
}

async function showAnalyticsPane() {
  state.showingSettings = true;
  editorTopbar.classList.add('hidden');
  toolbar.classList.add('hidden');
  editorScroll.classList.add('hidden');
  settingsPane.classList.add('hidden');
  analyticsPane.classList.remove('hidden');
  sidebar.classList.remove('mobile-open');
  analyticsContent.innerHTML = `<div class="empty-state">加载统计数据…</div>`;

  const res = await fetch('/api/admin/analytics');
  if (!res.ok) {
    analyticsContent.innerHTML = `<div class="empty-state">加载失败，请稍后重试。</div>`;
    return;
  }
  const data = await res.json();
  const s = data.summary || {};
  const daily = data.daily || [];
  const maxViews = Math.max(...daily.map((d) => d.views || 0), 1);

  const chartHtml = daily
    .map((d) => {
      const pct = d.views > 0 ? Math.max(8, Math.round((d.views / maxViews) * 100)) : 4;
      const label = String(d.day || '').slice(5);
      return `
        <div class="trend-col" title="${escapeHtml(d.day)}：${d.views} 次浏览">
          <span class="trend-val">${d.views > 0 ? d.views : ''}</span>
          <div class="trend-bar-wrap">
            <div class="trend-bar ${d.views === 0 ? 'zero' : ''}" style="height:${pct}%"></div>
          </div>
          <span class="trend-label">${escapeHtml(label)}</span>
        </div>`;
    })
    .join('');

  const rowsHtml = (data.posts || [])
    .map(
      (p) => `
      <tr>
        <td>
          <button type="button" class="stats-post-link" data-edit-slug="${escapeHtml(p.slug)}">${escapeHtml(p.title)}</button>
        </td>
        <td><span class="status-pill ${p.status === 'published' ? 'published' : 'draft'}">${p.status === 'published' ? '已发布' : '草稿'}</span></td>
        <td class="num">${p.views || 0}</td>
        <td class="num">${p.likes || 0}</td>
        <td class="num">${p.comments || 0}</td>
      </tr>`
    )
    .join('');

  const visitorsHtml = (data.visitors || []).length
    ? data.visitors
        .map(
          (v) => `
        <tr>
          <td>
            <div style="font-weight:500">#${escapeHtml(String(v.visitorId || '').slice(0, 8))} ${v.totalVisits > 1 ? '<span class="behavior-pill good">回访</span>' : '<span class="behavior-pill">新访客</span>'}</div>
            <div class="mono-sub">${escapeHtml(formatDateTime(v.lastSeen))}</div>
          </td>
          <td>
            <div>${escapeHtml(formatLocation(v))}</div>
            <div class="mono-sub">${escapeHtml(v.ip || '—')}${v.isp ? ' · ' + escapeHtml(v.isp) : ''}</div>
          </td>
          <td>
            <div>${escapeHtml([v.device, v.os, v.browser].filter(Boolean).join(' / ') || '—')}</div>
          </td>
          <td class="num">${v.totalVisits || 1}</td>
          <td class="num">${escapeHtml(formatDuration(v.avgDurationSec))}</td>
          <td class="num">${v.maxScrollDepth || 0}%</td>
          <td>${v.clickedRelated ? '<span class="behavior-pill good">已点击</span>' : '<span class="behavior-pill">未点击</span>'}</td>
        </tr>`
        )
        .join('')
    : `<tr><td colspan="7" class="empty-state" style="padding:20px 0">暂无访客记录（前台有访问后自动生成）</td></tr>`;

  const visitsHtml = (data.recentVisits || []).length
    ? data.recentVisits
        .map(
          (v) => `
        <tr>
          <td>
            <div>${escapeHtml(formatDateTime(v.createdAt))}</div>
            <div class="mono-sub">#${escapeHtml(String(v.visitorId || '').slice(0, 8))}</div>
          </td>
          <td>
            <div style="font-weight:500;max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(v.title || v.path)}">${escapeHtml(v.title || v.path)}</div>
            <div class="mono-sub">${escapeHtml(formatReferrer(v.referrer))}</div>
          </td>
          <td>
            <div>${escapeHtml(formatLocation(v))}</div>
            <div class="mono-sub">${escapeHtml(v.ip || '—')}${v.isp ? ' · ' + escapeHtml(v.isp) : ''}</div>
          </td>
          <td>${escapeHtml([v.device, v.browser].filter(Boolean).join(' · ') || '—')}</td>
          <td class="num">${escapeHtml(formatDuration(v.durationSec))}</td>
          <td class="num">${v.slug ? `${v.scrollDepth || 0}%` : '—'}</td>
          <td>${getBehaviorBadge(v)}</td>
        </tr>`
        )
        .join('')
    : `<tr><td colspan="7" class="empty-state" style="padding:20px 0">暂无浏览明细</td></tr>`;

  const commentsHtml = (data.recentComments || []).length
    ? data.recentComments
        .map(
          (c) => `
        <div class="mod-comment-item" data-comment-row="${escapeHtml(c.id)}">
          <div style="min-width:0;flex:1">
            <div class="comment-meta" style="margin-bottom:4px">
              <span class="comment-author">${escapeHtml(c.author || '匿名读者')}</span>
              <span class="comment-time">${escapeHtml(formatDateTime(c.createdAt))}</span>
              <span class="comment-time">· 《${escapeHtml(c.postTitle)}》</span>
            </div>
            <p class="comment-body" style="font-size:0.88rem">${escapeHtml(c.content)}</p>
          </div>
          <button type="button" class="btn btn-sm btn-danger" data-del-comment="${escapeHtml(c.id)}">删除</button>
        </div>`
        )
        .join('')
    : `<div class="empty-state" style="padding:20px 0">暂无评论</div>`;

  analyticsContent.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">总浏览量</div><div class="kpi-value">${s.totalViews || 0}</div></div>
      <div class="kpi-card"><div class="kpi-label">今日浏览</div><div class="kpi-value">${s.todayViews || 0}</div></div>
      <div class="kpi-card"><div class="kpi-label">独立访客</div><div class="kpi-value">${s.uniqueVisitors || 0}</div></div>
      <div class="kpi-card"><div class="kpi-label">平均停留</div><div class="kpi-value" style="font-size:1.35rem">${escapeHtml(formatDuration(s.avgDurationSec))}</div></div>
      <div class="kpi-card"><div class="kpi-label">相关点击率</div><div class="kpi-value">${s.relatedCtr || 0}%</div></div>
      <div class="kpi-card"><div class="kpi-label">跳出率</div><div class="kpi-value">${s.bounceRate || 0}%</div></div>
      <div class="kpi-card"><div class="kpi-label">总点赞 / 评论</div><div class="kpi-value">${s.totalLikes || 0} <span style="font-size:1rem;color:var(--muted);font-weight:400">/ ${s.totalComments || 0}</span></div></div>
      <div class="kpi-card"><div class="kpi-label">已发布 / 草稿</div><div class="kpi-value">${s.publishedCount || 0} <span style="font-size:1rem;color:var(--muted);font-weight:400">/ ${s.draftCount || 0}</span></div></div>
    </div>

    <div class="dash-card">
      <h3>近 14 天浏览趋势</h3>
      <div class="trend-chart">${chartHtml}</div>
    </div>

    <div class="dash-card">
      <h3>访客行为画像（按独立访客汇总）</h3>
      <div style="overflow-x:auto">
        <table class="stats-table">
          <thead>
            <tr>
              <th>访客 / 最近访问</th>
              <th>地区 / IP / ISP</th>
              <th>设备 / 浏览器</th>
              <th class="num">总访问</th>
              <th class="num">平均停留</th>
              <th class="num">阅读深度</th>
              <th>相关文章</th>
            </tr>
          </thead>
          <tbody>${visitorsHtml}</tbody>
        </table>
      </div>
    </div>

    <div class="dash-card">
      <h3>最新浏览记录（含地区 / IP / 停留与跳出分析）</h3>
      <div style="overflow-x:auto">
        <table class="stats-table">
          <thead>
            <tr>
              <th>时间 / 访客</th>
              <th>页面 / 来源</th>
              <th>地区 / IP / ISP</th>
              <th>设备</th>
              <th class="num">停留</th>
              <th class="num">深度</th>
              <th>行为分析</th>
            </tr>
          </thead>
          <tbody>${visitsHtml}</tbody>
        </table>
      </div>
    </div>

    <div class="dash-card">
      <h3>文章数据排行</h3>
      <div style="overflow-x:auto">
        <table class="stats-table">
          <thead>
            <tr>
              <th>标题</th>
              <th>状态</th>
              <th class="num">浏览</th>
              <th class="num">点赞</th>
              <th class="num">评论</th>
            </tr>
          </thead>
          <tbody>${rowsHtml || '<tr><td colspan="5" class="empty-state">暂无文章</td></tr>'}</tbody>
        </table>
      </div>
    </div>

    <div class="dash-card">
      <h3>最新评论管理</h3>
      <div>${commentsHtml}</div>
    </div>
  `;

  analyticsContent.querySelectorAll('[data-edit-slug]').forEach((btn) => {
    btn.addEventListener('click', () => loadPost(btn.getAttribute('data-edit-slug')));
  });

  analyticsContent.querySelectorAll('[data-del-comment]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-del-comment');
      if (!confirm('确定删除这条评论吗？')) return;
      const r = await fetch(`/api/admin/comments/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!r.ok) {
        toast('删除评论失败');
        return;
      }
      toast('评论已删除');
      showAnalyticsPane();
    });
  });
}

function startNewPost() {
  showEditorPane();
  state.currentSlug = null;
  titleInput.value = '';
  slugInput.value = '';
  dateInput.value = new Date().toISOString().slice(0, 10);
  tagsInput.value = '';
  pinnedInput.checked = false;
  coverInput.value = '';
  statusSelect.value = 'draft';
  state.markdown = '';
  deleteBtn.classList.add('hidden');
  previewLiveBtn.classList.add('hidden');
  renderActiveEditorFromMarkdown();
  renderPostList();
  setDirty(false);
  titleInput.focus();
}

async function loadPost(slug) {
  const res = await fetch(`/api/admin/posts/${encodeURIComponent(slug)}`);
  if (!res.ok) {
    toast('加载文章失败');
    return;
  }
  const { post } = await res.json();
  showEditorPane();
  state.currentSlug = post.slug;
  titleInput.value = post.title || '';
  slugInput.value = post.slug || '';
  dateInput.value = post.date || new Date().toISOString().slice(0, 10);
  tagsInput.value = (post.tags || []).join(', ');
  pinnedInput.checked = Boolean(post.pinned);
  coverInput.value = post.cover || '';
  statusSelect.value = post.status === 'published' ? 'published' : 'draft';
  state.markdown = post.content || '';

  deleteBtn.classList.remove('hidden');
  previewLiveBtn.classList.toggle('hidden', post.status !== 'published');
  renderActiveEditorFromMarkdown();
  renderPostList();
  setDirty(false);
}

async function fetchPosts() {
  const res = await fetch('/api/admin/posts');
  if (res.status === 401) {
    showLogin();
    return false;
  }
  const data = await res.json();
  state.posts = data.posts || [];
  renderPostList();
  return true;
}

async function saveCurrentPost() {
  syncMarkdownFromActiveEditor();
  const payload = {
    title: titleInput.value.trim() || '无标题',
    slug: slugInput.value.trim(),
    date: dateInput.value,
    tags: tagsInput.value,
    pinned: pinnedInput.checked,
    cover: coverInput.value.trim(),
    status: statusSelect.value,
    content: state.markdown,
  };

  const isNew = !state.currentSlug;
  const url = isNew ? '/api/admin/posts' : `/api/admin/posts/${encodeURIComponent(state.currentSlug)}`;
  const res = await fetch(url, {
    method: isNew ? 'POST' : 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    toast(err.error || '保存失败');
    return;
  }
  const { post } = await res.json();
  state.currentSlug = post.slug;
  slugInput.value = post.slug;
  deleteBtn.classList.remove('hidden');
  previewLiveBtn.classList.toggle('hidden', post.status !== 'published');
  setDirty(false);
  await fetchPosts();
  toast(post.status === 'published' ? '已保存并发布' : '草稿已保存');
}

async function deleteCurrentPost() {
  if (!state.currentSlug) return;
  if (!confirm(`确定删除《${titleInput.value || state.currentSlug}》？此操作不可撤销。`)) return;
  const res = await fetch(`/api/admin/posts/${encodeURIComponent(state.currentSlug)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    toast('删除失败');
    return;
  }
  toast('文章已删除');
  await fetchPosts();
  if (state.posts.length) {
    await loadPost(state.posts[0].slug);
  } else {
    startNewPost();
  }
}

// --- Image Upload (File / Paste / Drag & Drop) ---
function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function uploadImageAndInsert(file) {
  if (!file || !file.type.startsWith('image/')) return;
  if (file.size > 8 * 1024 * 1024) {
    toast('图片不能超过 8MB');
    return;
  }
  toast('正在上传图片…');
  const dataUrl = await fileToDataUrl(file);
  const res = await fetch('/api/admin/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, dataUrl }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    toast(err.error || '上传失败');
    return;
  }
  const { url } = await res.json();
  const alt = (file.name || 'image').replace(/\.[^.]+$/, '');
  insertImageMarkdown(url, alt);
  toast('图片已插入');
}

function insertImageMarkdown(url, alt = 'image') {
  if (state.mode === 'wysiwyg') {
    wysiwygEditor.focus();
    const img = document.createElement('img');
    img.src = url;
    img.alt = alt;
    const p = document.createElement('p');
    p.appendChild(img);
    const sel = window.getSelection();
    if (sel && sel.rangeCount) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(p);
      range.setStartAfter(p);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      wysiwygEditor.appendChild(p);
    }
    syncMarkdownFromActiveEditor();
  } else {
    insertIntoTextarea(`![${alt}](${url})`);
  }
  setDirty(true);
}

// --- Toolbar Formatting Actions ---
function getActiveTextarea() {
  return state.mode === 'split' ? splitMarkdownEditor : markdownEditor;
}

function insertIntoTextarea(before, after = '', placeholder = '') {
  const ta = getActiveTextarea();
  ta.focus();
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? ta.value.length;
  const selected = ta.value.slice(start, end) || placeholder;
  const replacement = `${before}${selected}${after}`;
  ta.setRangeText(replacement, start, end, 'select');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

function applyToolbarCommand(cmd) {
  if (state.mode !== 'wysiwyg') {
    const map = {
      h1: ['# ', '', '标题'],
      h2: ['## ', '', '二级标题'],
      h3: ['### ', '', '三级标题'],
      bold: ['**', '**', '加粗文字'],
      italic: ['*', '*', '斜体文字'],
      strike: ['~~', '~~', '删除线文字'],
      inlineCode: ['`', '`', 'code'],
      quote: ['> ', '', '引用内容'],
      ul: ['- ', '', '列表项'],
      ol: ['1. ', '', '列表项'],
      task: ['- [ ] ', '', '待办事项'],
      codeblock: ['```js\n', '\n```', '// 在此输入代码'],
      table: ['| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n'],
      hr: ['\n---\n'],
    };
    if (cmd === 'link') {
      const url = prompt('输入链接 URL：', 'https://');
      if (url) insertIntoTextarea('[', `](${url})`, '链接文字');
      return;
    }
    if (cmd === 'image') {
      imageFileInput.click();
      return;
    }
    const args = map[cmd];
    if (args) insertIntoTextarea(...args);
    return;
  }

  // WYSIWYG mode
  wysiwygEditor.focus();
  switch (cmd) {
    case 'h1':
    case 'h2':
    case 'h3':
      document.execCommand('formatBlock', false, cmd.toUpperCase());
      break;
    case 'bold':
      document.execCommand('bold', false, null);
      break;
    case 'italic':
      document.execCommand('italic', false, null);
      break;
    case 'strike':
      document.execCommand('strikeThrough', false, null);
      break;
    case 'inlineCode': {
      const sel = window.getSelection();
      const text = sel?.toString() || 'code';
      document.execCommand('insertHTML', false, `<code>${escapeHtml(text)}</code>`);
      break;
    }
    case 'quote':
      document.execCommand('formatBlock', false, 'BLOCKQUOTE');
      break;
    case 'ul':
      document.execCommand('insertUnorderedList', false, null);
      break;
    case 'ol':
      document.execCommand('insertOrderedList', false, null);
      break;
    case 'task': {
      document.execCommand(
        'insertHTML',
        false,
        `<ul class="task-list"><li class="task-item" data-checked="false"><input type="checkbox"> <span>待办事项</span></li></ul><p><br></p>`
      );
      break;
    }
    case 'codeblock': {
      const lang = prompt('代码语言（可选，如 js / python / bash）：', 'js') || '';
      document.execCommand(
        'insertHTML',
        false,
        `<pre data-lang="${escapeHtml(lang)}"><code class="language-${escapeHtml(lang)}">// 在此输入代码</code></pre><p><br></p>`
      );
      break;
    }
    case 'table':
      document.execCommand(
        'insertHTML',
        false,
        `<table><thead><tr><th>列 1</th><th>列 2</th><th>列 3</th></tr></thead><tbody><tr><td>内容</td><td>内容</td><td>内容</td></tr></tbody></table><p><br></p>`
      );
      break;
    case 'hr':
      document.execCommand('insertHorizontalRule', false, null);
      break;
    case 'link': {
      const url = prompt('输入链接 URL：', 'https://');
      if (url) document.execCommand('createLink', false, url);
      break;
    }
    case 'image':
      imageFileInput.click();
      return;
  }
  syncMarkdownFromActiveEditor();
  setDirty(true);
}

// --- Live Markdown Shortcuts inside WYSIWYG ---
function handleWysiwygShortcuts(e) {
  if (e.key === 'Tab') {
    e.preventDefault();
    document.execCommand('insertText', false, '  ');
    return;
  }
  if (e.key !== ' ' && e.key !== 'Enter') return;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
  const node = sel.anchorNode;
  if (!node || node.nodeType !== 3) return;
  const line = node.nodeValue || '';

  if (e.key === ' ') {
    const blockMatch = line.match(/^(#{1,4}|>|-|\*|1\.|\[\])$/);
    if (!blockMatch) return;
    e.preventDefault();
    node.nodeValue = '';
    const token = blockMatch[1];
    if (token.startsWith('#')) {
      document.execCommand('formatBlock', false, `H${token.length}`);
    } else if (token === '>') {
      document.execCommand('formatBlock', false, 'BLOCKQUOTE');
    } else if (token === '-' || token === '*') {
      document.execCommand('insertUnorderedList', false, null);
    } else if (token === '1.') {
      document.execCommand('insertOrderedList', false, null);
    } else if (token === '[]') {
      document.execCommand(
        'insertHTML',
        false,
        `<ul class="task-list"><li class="task-item" data-checked="false"><input type="checkbox"> <span></span></li></ul>`
      );
    }
    setDirty(true);
    return;
  }

  if (e.key === 'Enter') {
    const trimmed = line.trim();
    if (trimmed === '---' || trimmed === '***') {
      e.preventDefault();
      node.nodeValue = '';
      document.execCommand('insertHorizontalRule', false, null);
      setDirty(true);
      return;
    }
    const fence = trimmed.match(/^```([\w+-]*)$/);
    if (fence) {
      e.preventDefault();
      node.nodeValue = '';
      const lang = fence[1] || '';
      document.execCommand(
        'insertHTML',
        false,
        `<pre data-lang="${escapeHtml(lang)}"><code class="language-${escapeHtml(lang)}">\n</code></pre><p><br></p>`
      );
      setDirty(true);
    }
  }
}

// --- Auth & Boot ---
function showLogin() {
  loginView.classList.remove('hidden');
  studioView.classList.add('hidden');
  loginPassword.focus();
}

async function enterStudio() {
  loginView.classList.add('hidden');
  studioView.classList.remove('hidden');

  const siteRes = await fetch('/api/site');
  if (siteRes.ok) {
    state.site = await siteRes.json();
    document.getElementById('adminBrand').textContent = state.site.title || '留白';
    document.title = `写作后台 · ${state.site.title || '留白'}`;
  }

  const defaultMode = ['wysiwyg', 'split', 'markdown'].includes(state.site.editorMode)
    ? state.site.editorMode
    : 'wysiwyg';
  state.mode = defaultMode;
  document.querySelectorAll('.mode-tab').forEach((tab) => {
    tab.classList.toggle('active', tab.getAttribute('data-mode') === defaultMode);
  });
  wysiwygWrap.classList.toggle('hidden', defaultMode !== 'wysiwyg');
  markdownWrap.classList.toggle('hidden', defaultMode !== 'markdown');
  splitWrap.classList.toggle('hidden', defaultMode !== 'split');

  const ok = await fetchPosts();
  if (!ok) return;
  if (state.posts.length) {
    await loadPost(state.posts[0].slug);
  } else {
    startNewPost();
  }
}

function wireEvents() {
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError.classList.add('hidden');
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: loginPassword.value }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      loginError.textContent = err.error || '登录失败';
      loginError.classList.remove('hidden');
      return;
    }
    loginPassword.value = '';
    await enterStudio();
  });

  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    showLogin();
  });

  document.getElementById('themeBtn').addEventListener('click', () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    if (isDark) {
      document.documentElement.removeAttribute('data-theme');
      localStorage.setItem('blog-theme', 'light');
    } else {
      document.documentElement.setAttribute('data-theme', 'dark');
      localStorage.setItem('blog-theme', 'dark');
    }
  });

  document.getElementById('newPostBtn').addEventListener('click', () => {
    if (state.dirty && !confirm('当前有未保存修改，确定新建文章？')) return;
    startNewPost();
    sidebar.classList.remove('mobile-open');
  });

  document.getElementById('analyticsBtn').addEventListener('click', showAnalyticsPane);
  document.getElementById('refreshAnalyticsBtn').addEventListener('click', showAnalyticsPane);
  document.getElementById('closeAnalyticsBtn').addEventListener('click', showEditorPane);
  document.getElementById('settingsBtn').addEventListener('click', showSettingsPane);
  document.getElementById('closeSettingsBtn').addEventListener('click', showEditorPane);

  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      title: document.getElementById('setTitle').value,
      subtitle: document.getElementById('setSubtitle').value,
      author: document.getElementById('setAuthor').value,
      bio: document.getElementById('setBio').value,
      footer: document.getElementById('setFooter').value,
      siteUrl: document.getElementById('setSiteUrl').value,
      editorMode: document.getElementById('setEditorMode').value,
    };
    const newPw = document.getElementById('setNewPassword').value;
    if (newPw) {
      if (newPw.length < 6) {
        toast('新密码至少需要 6 位');
        return;
      }
      payload.newPassword = newPw;
    }
    const res = await fetch('/api/admin/site', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      toast('保存设置失败');
      return;
    }
    const { site } = await res.json();
    state.site = site;
    document.getElementById('adminBrand').textContent = site.title || '留白';
    if (newPw) {
      toast('密码已更新，请重新登录');
      setTimeout(showLogin, 900);
    } else {
      toast('站点设置已保存');
    }
  });

  postFilterInput.addEventListener('input', () => {
    state.filter = postFilterInput.value;
    renderPostList();
  });

  document.querySelectorAll('.mode-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchMode(tab.getAttribute('data-mode')));
  });

  toolbar.querySelectorAll('.tb-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyToolbarCommand(btn.getAttribute('data-cmd')));
  });

  imageFileInput.addEventListener('change', async () => {
    const file = imageFileInput.files?.[0];
    if (file) await uploadImageAndInsert(file);
    imageFileInput.value = '';
  });

  // Sync changes & dirty tracking
  [titleInput, slugInput, dateInput, tagsInput, coverInput, statusSelect].forEach((el) => {
    el.addEventListener('input', () => setDirty(true));
    el.addEventListener('change', () => setDirty(true));
  });
  pinnedInput.addEventListener('change', () => setDirty(true));

  wysiwygEditor.addEventListener('input', () => {
    syncMarkdownFromActiveEditor();
    setDirty(true);
  });
  wysiwygEditor.addEventListener('keydown', handleWysiwygShortcuts);
  wysiwygEditor.addEventListener('change', (e) => {
    if (e.target.matches('input[type="checkbox"]')) {
      e.target.closest('li')?.setAttribute('data-checked', String(e.target.checked));
      syncMarkdownFromActiveEditor();
      setDirty(true);
    }
  });

  markdownEditor.addEventListener('input', () => {
    state.markdown = markdownEditor.value;
    updateStats(state.markdown);
    setDirty(true);
  });

  splitMarkdownEditor.addEventListener('input', () => {
    state.markdown = splitMarkdownEditor.value;
    splitPreview.innerHTML = parseMarkdown(state.markdown || '');
    updateStats(state.markdown);
    setDirty(true);
  });

  // Paste & Drop images anywhere in the editor
  [wysiwygEditor, markdownEditor, splitMarkdownEditor].forEach((el) => {
    el.addEventListener('paste', async (e) => {
      const items = e.clipboardData?.items || [];
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          e.preventDefault();
          const file = item.getAsFile();
          if (file) await uploadImageAndInsert(file);
          return;
        }
      }
    });
    el.addEventListener('dragover', (e) => e.preventDefault());
    el.addEventListener('drop', async (e) => {
      const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
      if (file) {
        e.preventDefault();
        await uploadImageAndInsert(file);
      }
    });
  });

  document.getElementById('saveBtn').addEventListener('click', saveCurrentPost);
  deleteBtn.addEventListener('click', deleteCurrentPost);
  previewLiveBtn.addEventListener('click', () => {
    if (state.currentSlug) window.open(`/post/${encodeURIComponent(state.currentSlug)}`, '_blank');
  });
  document.getElementById('downloadMdBtn').addEventListener('click', () => {
    syncMarkdownFromActiveEditor();
    const blob = new Blob([state.markdown], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${slugInput.value.trim() || 'untitled'}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  // Global Cmd/Ctrl + S save
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      if (studioView.classList.contains('hidden') || state.showingSettings) return;
      e.preventDefault();
      saveCurrentPost();
    }
  });

  // Mobile sidebar toggles
  const mobileMenuBtn = document.getElementById('mobileMenuBtn');
  const mobileCloseBtn = document.getElementById('mobileCloseBtn');
  const syncMobileBtns = () => {
    const narrow = window.innerWidth <= 780;
    mobileMenuBtn.classList.toggle('hidden', !narrow);
    mobileCloseBtn.classList.toggle('hidden', !narrow);
  };
  syncMobileBtns();
  window.addEventListener('resize', syncMobileBtns);
  mobileMenuBtn.addEventListener('click', () => sidebar.classList.add('mobile-open'));
  mobileCloseBtn.addEventListener('click', () => sidebar.classList.remove('mobile-open'));
}

async function boot() {
  wireEvents();
  const res = await fetch('/api/auth/me');
  const { authenticated } = res.ok ? await res.json() : { authenticated: false };
  if (authenticated) {
    await enterStudio();
  } else {
    showLogin();
  }
}

boot();
