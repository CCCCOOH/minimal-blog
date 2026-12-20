# 留白 · 极简轻量化博客

<p align="center">
  <img src="public/favicon.svg" width="56" height="56" alt="留白 白色简约球体图标">
</p>

<p align="center">
  支持<strong>本地文件系统</strong>与 <strong>Vercel + Postgres（Supabase / Neon）</strong>双模运行的极简个人博客，内置 <strong>Markdown + 所见即所得</strong> 三模写作后台、SEO 优化、浏览量 / 点赞 / 评论与后台数据看板。
</p>

<p align="center">
  <a href="https://minimal-blog-eta.vercel.app"><strong>在线预览 ↗</strong></a> ·
  <a href="https://minimal-blog-eta.vercel.app/admin">写作后台</a> ·
  <a href="https://minimal-blog-eta.vercel.app/rss.xml">RSS</a> ·
  <a href="https://minimal-blog-eta.vercel.app/sitemap.xml">Sitemap</a>
</p>

---

## 界面预览

### 前台首页（浅色 / 深色双主题）

| 温润纸白（Light） | 墨黑夜读（Dark） |
| --- | --- |
| ![前台首页浅色模式](docs/screenshots/home-light.png) | ![前台首页深色模式](docs/screenshots/home-dark.png) |

### 文章阅读页（排版、代码高亮、自定义任务勾选框、点赞与评论）

![文章阅读页截图](docs/screenshots/article-detail.png)

### 后台三模编辑器（所见即所得 / 分屏预览 / Markdown）

![后台所见即所得编辑器](docs/screenshots/admin-editor.png)

### 后台浏览数据看板（KPI 概览、14 天趋势图、文章排行与评论管理）

![后台浏览数据看板](docs/screenshots/admin-analytics.png)

---

## 核心特性

- **极简纸感美学**：温润纸白浅色主题 + 低对比度墨黑深色主题，单栏 `680px` 舒适阅读宽度、顶部阅读进度条、代码块一键复制、自定义圆角勾选框样式、白色简约球体站点图标（`favicon.svg`）。
- **三模写作后台**：
  - **所见即所得**：可视化编辑 + 格式化工具栏 + Markdown 实时快捷语法（`# `、`## `、`> `、`- `、`1. `、`[] `、`---`、```` ``` ````）
  - **分屏预览**：左侧源码、右侧实时渲染
  - **Markdown 源码**：纯净等宽编辑
  - 支持拖放 / `⌘V` 粘贴上传图片、草稿/发布管理、置顶、封面图、`⌘S` 保存、导出 `.md`。
- **互动与数据看板**：
  - 文章自动统计**浏览量**（标签页会话去重）、支持**点赞 / 取消点赞**、内置极简**评论区**（含蜜罐防机器人）。
  - 后台「**数据**」看板提供总浏览、今日浏览、总点赞、总评论、近 14 天浏览趋势柱状图、文章排行表及评论删除管理。
- **SEO 友好**：
  - 服务端动态注入 `<title>`、`<meta name="description">`、`<link rel="canonical">`、Open Graph、Twitter Card。
  - 首页注入 `Blog` JSON-LD，文章页注入 `BlogPosting` JSON-LD。
  - 内置 `/robots.txt`、带 `<lastmod>` 的 `/sitemap.xml` 与 `/rss.xml`。
- **双模存储（零切换成本）**：
  - 未配置 `DATABASE_URL` 时：文章以 `.md` 文件保存在 `data/posts/`，图片保存在 `data/uploads/`。
  - 配置 `DATABASE_URL`（或 `POSTGRES_URL`）时：自动切换至 **Postgres（兼容 Supabase / Neon / Vercel Postgres）**，首次请求自动建表并导入示例文章。

## 本地运行

```bash
npm install
npm start
```

- 阅读前台：http://127.0.0.1:3210
- 写作后台：http://127.0.0.1:3210/admin
- 默认密码：`admin123`（可通过环境变量 `ADMIN_PASSWORD` 覆盖，或在后台「设置」中修改）

## 部署到 Vercel（Supabase / Neon Postgres）

1. 将仓库导入 Vercel。
2. 在 [Neon](https://neon.tech) 或 [Supabase](https://supabase.com) 创建一个免费 Postgres 数据库，连接至项目（或手动配置 `DATABASE_URL`）。
3. 在 Vercel **Settings → Environment Variables** 中添加：
   - `DATABASE_URL` = 你的 Postgres 连接串
   - `ADMIN_PASSWORD` = 你的后台初始密码
4. 点击 **Deploy** 部署即可。
   - 首次访问会自动创建 `blog_site`、`blog_posts`、`blog_uploads`、`blog_post_stats`、`blog_daily_views`、`blog_comments` 六张表并导入示例文章。
   - 也可参考 [sql/schema.sql](sql/schema.sql) 手动建表。
   - 访问 `/api/health` 确认返回 `{"ok":true,"storage":"postgres"}`。
   - 受 Vercel Serverless 请求体限制，线上单图上传上限为 `3.2MB`（本地为 `8MB`）。

## 目录结构

```text
minimal-blog/
├── api/index.mjs        # Vercel Serverless 函数入口
├── server.mjs           # 本地 / Docker HTTP 服务入口
├── vercel.json          # Vercel 路由与文件打包配置
├── sql/schema.sql       # 可选的 Postgres 建表 SQL
├── docs/screenshots/    # README 实拍截图
├── lib/
│   ├── app.mjs          # 共享 HTTP 路由、SEO 注入与 API 处理
│   ├── store.mjs        # 双模存储调度（本地文件系统 / Postgres）
│   └── pg-store.mjs     # Postgres 持久化适配器（Supabase / Neon）
├── public/
│   ├── favicon.svg      # 白色简约球体站点图标
│   ├── index.html       # 阅读前台页面
│   ├── admin.html       # 写作后台页面
│   ├── css/style.css    # 极简双主题样式系统
│   └── js/
│       ├── md.js        # XSS 安全的 Markdown 解析与 HTML→Markdown 转换
│       ├── app.js       # 前台 SPA、点赞、评论与浏览统计逻辑
│       └── admin.js     # 三模编辑器、数据看板与后台逻辑
└── data/
    └── posts/           # 示例文章 .md 文件（同时用作 Postgres 首次导入种子）
```
