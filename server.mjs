import http from 'node:http';
import { ensureDirs, getStorageMode } from './lib/store.mjs';
import { handleRequest } from './lib/app.mjs';

const PORT = Number(process.env.PORT || 3210);
const HOST = process.env.HOST || '127.0.0.1';

await ensureDirs();
const server = http.createServer(handleRequest);

server.listen(PORT, HOST, () => {
  const mode = getStorageMode();
  const modeLabel =
    mode === 'postgres'
      ? 'Postgres (DATABASE_URL)'
      : mode === 'sqlite'
        ? 'SQLite WAL 内置数据库 (data/blog.db)'
        : '本地文件系统 (data/)';
  console.log(`\n  ✦ 极简博客已启动`);
  console.log(`  · 存储引擎: ${modeLabel}`);
  console.log(`  · 阅读前台: http://${HOST}:${PORT}`);
  console.log(`  · 编辑后台: http://${HOST}:${PORT}/admin`);
  console.log(`  · 默认密码: ${process.env.ADMIN_PASSWORD ? '(已从 ADMIN_PASSWORD 读取)' : 'admin123 (可在后台设置修改)'}\n`);
});
