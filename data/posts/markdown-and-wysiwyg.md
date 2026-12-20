---
title: "Markdown 与所见即所得：写作工具的平衡"
slug: "markdown-and-wysiwyg"
date: "2026-12-16"
updatedAt: "2026-12-16T08:30:00.000Z"
status: "published"
pinned: false
tags: ["技术", "工具"]
excerpt: "纯粹的源码高效但缺少直觉，纯粹的富文本直观却难以迁移。在同一个编辑器里自由切换三种视图，是一种舒服的折中。"
cover: ""
---

纯粹的源码高效但缺少直觉，纯粹的富文本直观却难以迁移。在同一个编辑器里自由切换三种视图，是一种舒服的折中。

## 三种编辑模式

| 模式 | 适合场景 | 特点 |
| --- | --- | --- |
| 所见即所得 | 灵感记录、长文写作 | 支持 `#`、`>`、`-` 等实时快捷输入 |
| 分屏预览 | 技术文档、排版校对 | 左侧源码、右侧实时渲染 |
| Markdown | 精细调整、批量粘贴 | 纯净等宽字体，零干扰 |

## 代码块示例

下面是一段极简的 HTTP 服务片段，点击右上角即可一键复制：

```js
import http from 'node:http';

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('你好，极简世界。');
});

server.listen(3210);
```

## 小清单

- [x] 支持 Markdown 语法与实时快捷输入
- [x] 支持图片拖放与剪贴板粘贴上传
- [x] 支持深色 / 浅色双主题切换
- [ ] 记录下一篇想写的文章
