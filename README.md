# 留白 · 极简轻量化博客

支持**本地文件系统**与 **Vercel + Postgres（Supabase / Neon）**双模运行的极简个人博客，内置 **Markdown + 所见即所得** 三模写作后台。

## 特性

- **极简纸感美学**：温润纸白浅色主题 + 低对比度墨黑深色主题，单栏阅读排版、顶部阅读进度条、代码块一键复制。
- **三模后台编辑器**：
  - **所见即所得**：可视化编辑 + 格式化工具栏 + Markdown 实时快捷语法（`# `、`## `、`> `、`- `、`1. `、`[] `、`---`、```` ``` ````）
  - **分屏预览**：左侧源码、右侧实时渲染
  - **Markdown 源码**：纯净等宽编辑
- **双模存储（零切换成本）**：
  - 未配置 `DATABASE_URL` 时：文章以 `.md` 文件保存在 `data/posts/`，图片保存在 `data/uploads/`。
  - 配置 `DATABASE_URL`（或 `POSTGRES_URL`）时：自动切换至 **Postgres（兼容 Supabase / Neon / Vercel Postgres）**，首次请求自动建表并导入示例文章，图片直接存库并通过 `/uploads/:filename` 永久缓存分发。
- **开箱即用**：内置 `⌘K` 全文搜索、标签筛选、按年归档、草稿/发布管理、置顶、`.md` 导出、RSS (`/rss.xml`)、Sitemap (`/sitemap.xml`)。

## 本地运行

```bash
cd minimal-blog
npm install
npm start
```

- 阅读前台：http://127.0.0.1:3210
- 写作后台：http://127.0.0.1:3210/admin
- 默认密码：`admin123`（可通过环境变量 `ADMIN_PASSWORD` 指定，也可在后台「设置」中修改）

## 部署到 Vercel（Supabase / Neon Postgres）

1. 将 `minimal-blog` 目录推送到 GitHub 仓库（如果放在子目录，在 Vercel 项目设置中将 **Root Directory** 设为 `minimal-blog`）。
2. 在 [Neon](https://neon.tech) 或 [Supabase](https://supabase.com) 创建一个免费 Postgres 数据库，复制连接串（Supabase 建议使用 Session/Transaction pooler URI）。
3. 在 Vercel 项目 **Settings → Environment Variables** 中添加：
   - `DATABASE_URL` = 你的 Postgres 连接串
   - `ADMIN_PASSWORD` = 你的后台初始密码（强烈建议修改）
4. 点击 **Deploy** 部署即可。
   - 首次访问会自动创建 `blog_site`、`blog_posts`、`blog_uploads` 三张表并导入示例文章，无需手动执行 SQL。
   - 如需提前手动建表，可直接运行 [sql/schema.sql](sql/schema.sql)。
   - 访问 `/api/health` 可确认当前存储模式（应返回 `{"ok":true,"storage":"postgres"}`）。
   - 注意：受 Vercel Serverless 请求体大小限制，线上单张图片上传上限为 `3.2MB`（本地为 `8MB`）。

## 目录结构

```text
minimal-blog/
├── api/index.mjs        # Vercel Serverless 函数入口
├── server.mjs           # 本地 / Docker HTTP 服务入口
├── vercel.json          # Vercel 路由与文件打包配置
├── sql/schema.sql       # 可选的 Postgres 建表 SQL
├── lib/
│   ├── app.mjs          # 共享 HTTP 路由与 API 处理
│   ├── store.mjs        # 双模存储调度（本地文件系统 / Postgres）
│   └── pg-store.mjs     # Postgres 持久化适配器（Supabase / Neon）
├── public/
│   ├── index.html       # 阅读前台页面
│   ├── admin.html       # 写作后台页面
│   ├── css/style.css    # 极简双主题样式系统
│   └── js/
│       ├── md.js        # XSS 安全的 Markdown 解析与 HTML→Markdown 转换
│       ├── app.js       # 前台 SPA 逻辑
│       └── admin.js     # 三模编辑器与后台逻辑
└── data/
    └── posts/           # 示例文章 .md 文件（同时用作 Postgres 首次导入种子）
```
