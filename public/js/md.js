// Zero-dependency Markdown <-> HTML engine (shared by Node SSR/RSS and Browser WYSIWYG)

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeUrl(url, allowRelative = true) {
  const raw = String(url ?? '').trim();
  if (!raw) return '';
  if (allowRelative && (raw.startsWith('/') || raw.startsWith('#') || raw.startsWith('./') || raw.startsWith('../'))) {
    return raw;
  }
  if (/^(https?:|mailto:)/i.test(raw)) return raw;
  if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(raw)) return raw;
  return '';
}

function renderInline(text) {
  const tokens = [];
  const stash = (html) => {
    const idx = tokens.push(html) - 1;
    return `\u0000T${idx}\u0000`;
  };

  let s = String(text ?? '');

  // Inline code first (protects content inside backticks)
  s = s.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${escapeHtml(code)}</code>`));

  // Images: ![alt](url "title")
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, alt, url, title) => {
    const safe = sanitizeUrl(url);
    if (!safe) return escapeHtml(alt);
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
    return stash(`<img src="${escapeHtml(safe)}" alt="${escapeHtml(alt)}" loading="lazy"${titleAttr}>`);
  });

  // Links: [label](url "title")
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, label, url, title) => {
    const safe = sanitizeUrl(url);
    const inner = renderInline(label);
    if (!safe) return inner;
    const isExt = /^https?:/i.test(safe);
    const extAttrs = isExt ? ' target="_blank" rel="noopener noreferrer"' : '';
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
    return stash(`<a href="${escapeHtml(safe)}"${extAttrs}${titleAttr}>${inner}</a>`);
  });

  // Escape remaining HTML text
  s = escapeHtml(s);

  // Bold + Italic
  s = s.replace(/\*\*\*([^*\n]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  s = s.replace(/___([^_\n]+)___/g, '<strong><em>$1</em></strong>');

  // Bold
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');

  // Italic
  s = s.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  s = s.replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,!?;:])/g, '$1<em>$2</em>');

  // Strikethrough
  s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

  // Restore stashed tokens
  return s.replace(/\u0000T(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] ?? '');
}

function splitTableRow(line) {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|')) row = row.slice(0, -1);
  return row.split('|').map((cell) => cell.trim());
}

function isTableDivider(line) {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function highlightCode(code, lang) {
  const escaped = escapeHtml(code);
  const l = String(lang || '').toLowerCase();
  if (!l || ['text', 'txt', 'plain', 'md', 'markdown'].includes(l)) return escaped;

  const placeholders = [];
  const hold = (cls, match) => {
    const idx = placeholders.push(`<span class="tok-${cls}">${match}</span>`) - 1;
    return `\u0001H${idx}\u0001`;
  };

  let out = escaped;
  // Comments
  out = out.replace(/(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*)/g, (m) => hold('com', m));
  // Strings
  out = out.replace(/(&quot;(?:\\.|[^&])*?&quot;|&#39;(?:\\.|[^&])*?&#39;|`[^`]*`)/g, (m) => hold('str', m));
  // Numbers
  out = out.replace(/\b(\d+(?:\.\d+)?)\b/g, (m) => hold('num', m));
  // Keywords
  const kw = /\b(const|let|var|function|return|async|await|import|export|from|default|if|else|for|while|switch|case|break|continue|try|catch|finally|throw|new|class|extends|true|false|null|undefined|def|elif|pass|with|as|lambda|yield|fn|pub|struct|enum|impl|match|mut|type|interface)\b/g;
  out = out.replace(kw, (m) => hold('kw', m));

  return out.replace(/\u0001H(\d+)\u0001/g, (_, idx) => placeholders[Number(idx)] ?? '');
}

export function parseMarkdown(markdown, { forEditor = false } = {}) {
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^```([\w+-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing fence
      const rawCode = codeLines.join('\n');
      if (forEditor) {
        html.push(`<pre data-lang="${escapeHtml(lang)}"><code class="language-${escapeHtml(lang)}">${escapeHtml(rawCode)}</code></pre>`);
      } else {
        const langLabel = lang ? `<span class="code-lang">${escapeHtml(lang)}</span>` : '';
        html.push(
          `<div class="code-block" data-lang="${escapeHtml(lang)}">` +
          `<div class="code-bar">${langLabel}<button type="button" class="code-copy" aria-label="复制代码">复制</button></div>` +
          `<pre><code class="language-${escapeHtml(lang)}">${highlightCode(rawCode, lang)}</code></pre>` +
          `</div>`
        );
      }
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2];
      const slug = content
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, '')
        .trim()
        .replace(/\s+/g, '-');
      const idAttr = !forEditor && slug ? ` id="${escapeHtml(slug)}"` : '';
      html.push(`<h${level}${idAttr}>${renderInline(content)}</h${level}>`);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\s*(?:\1\s*){2,}$/.test(line)) {
      html.push('<hr>');
      i++;
      continue;
    }

    // Table
    if (line.includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
      const headers = splitTableRow(line);
      const alignments = splitTableRow(lines[i + 1]).map((cell) => {
        if (cell.startsWith(':') && cell.endsWith(':')) return 'center';
        if (cell.endsWith(':')) return 'right';
        return 'left';
      });
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers
        .map((h, idx) => `<th style="text-align:${alignments[idx] || 'left'}">${renderInline(h)}</th>`)
        .join('')}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map(
          (r) =>
            `<tr>${headers
              .map((_, idx) => `<td style="text-align:${alignments[idx] || 'left'}">${renderInline(r[idx] || '')}</td>`)
              .join('')}</tr>`
        )
        .join('')}</tbody>`;
      html.push(forEditor ? `<table>${thead}${tbody}</table>` : `<div class="table-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      html.push(`<blockquote>${parseMarkdown(quoteLines.join('\n'), { forEditor })}</blockquote>`);
      continue;
    }

    // Task list / Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const isTask = /^\s*[-*+]\s+\[[ xX]\]\s+/.test(line);
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const rawItem = lines[i].replace(/^\s*[-*+]\s+/, '');
        const taskMatch = rawItem.match(/^\[([ xX])\]\s+(.*)$/);
        if (taskMatch) {
          const checked = taskMatch[1].toLowerCase() === 'x';
          items.push(
            `<li class="task-item" data-checked="${checked}">` +
            `<input type="checkbox"${checked ? ' checked' : ''}${forEditor ? '' : ' disabled'}> ` +
            `<span>${renderInline(taskMatch[2])}</span></li>`
          );
        } else {
          items.push(`<li>${renderInline(rawItem)}</li>`);
        }
        i++;
      }
      html.push(`<ul${isTask ? ' class="task-list"' : ''}>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ''))}</li>`);
        i++;
      }
      html.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (gather consecutive normal lines)
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^\s*([-*_])\s*(?:\1\s*){2,}$/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    html.push(`<p>${paraLines.map(renderInline).join('<br>')}</p>`);
  }

  return html.join('\n');
}

// --- Browser HTML -> Markdown serializer (for WYSIWYG mode) ---

function serializeInlineNode(node) {
  if (node.nodeType === 3) {
    return node.nodeValue || '';
  }
  if (node.nodeType !== 1) return '';
  const tag = node.tagName.toLowerCase();
  if (tag === 'br') return '\n';
  if (tag === 'input' && node.type === 'checkbox') return '';
  if (tag === 'img') {
    const src = node.getAttribute('src') || '';
    const alt = node.getAttribute('alt') || '';
    return src ? `![${alt}](${src})` : '';
  }
  const inner = Array.from(node.childNodes).map(serializeInlineNode).join('');
  if (tag === 'code') return `\`${node.textContent || ''}\``;
  if (tag === 'strong' || tag === 'b') return inner ? `**${inner}**` : '';
  if (tag === 'em' || tag === 'i') return inner ? `*${inner}*` : '';
  if (tag === 'del' || tag === 's' || tag === 'strike') return inner ? `~~${inner}~~` : '';
  if (tag === 'a') {
    const href = node.getAttribute('href') || '';
    return href ? `[${inner || href}](${href})` : inner;
  }
  return inner;
}

function serializeTable(tableEl) {
  const rows = Array.from(tableEl.querySelectorAll('tr'));
  if (!rows.length) return '';
  const matrix = rows.map((tr) =>
    Array.from(tr.children).map((cell) => serializeInlineNode(cell).replace(/\n/g, ' ').trim())
  );
  const colCount = Math.max(...matrix.map((r) => r.length), 1);
  const padRow = (r) => {
    const cols = [...r];
    while (cols.length < colCount) cols.push('');
    return `| ${cols.join(' | ')} |`;
  };
  const header = padRow(matrix[0]);
  const divider = `| ${Array(colCount).fill('---').join(' | ')} |`;
  const body = matrix.slice(1).map(padRow);
  return [header, divider, ...body].join('\n');
}

function serializeBlockNode(node) {
  if (node.nodeType === 3) {
    const text = (node.nodeValue || '').trim();
    return text ? text : '';
  }
  if (node.nodeType !== 1) return '';
  const tag = node.tagName.toLowerCase();

  if (/^h[1-6]$/.test(tag)) {
    const level = Number(tag[1]);
    const text = serializeInlineNode(node).replace(/\n/g, ' ').trim();
    return text ? `${'#'.repeat(level)} ${text}` : '';
  }
  if (tag === 'hr') return '---';
  if (tag === 'pre') {
    const codeEl = node.querySelector('code');
    const lang = node.getAttribute('data-lang') ||
      (codeEl?.className.match(/language-([\w+-]+)/)?.[1] || '');
    const code = (codeEl ? codeEl.textContent : node.textContent) || '';
    return `\`\`\`${lang}\n${code.replace(/\n$/, '')}\n\`\`\``;
  }
  if (tag === 'blockquote') {
    const inner = Array.from(node.childNodes)
      .map(serializeBlockNode)
      .filter(Boolean)
      .join('\n\n');
    return inner
      .split('\n')
      .map((line) => (line ? `> ${line}` : '>'))
      .join('\n');
  }
  if (tag === 'ul') {
    const items = Array.from(node.children).filter((c) => c.tagName.toLowerCase() === 'li');
    return items
      .map((li) => {
        const cb = li.querySelector('input[type="checkbox"]');
        const text = serializeInlineNode(li).replace(/\n/g, ' ').trim();
        if (cb || li.classList.contains('task-item')) {
          const checked = cb ? cb.checked : li.getAttribute('data-checked') === 'true';
          return `- [${checked ? 'x' : ' '}] ${text}`;
        }
        return `- ${text}`;
      })
      .join('\n');
  }
  if (tag === 'ol') {
    const items = Array.from(node.children).filter((c) => c.tagName.toLowerCase() === 'li');
    return items
      .map((li, idx) => `${idx + 1}. ${serializeInlineNode(li).replace(/\n/g, ' ').trim()}`)
      .join('\n');
  }
  if (tag === 'table') {
    return serializeTable(node);
  }
  if (tag === 'p' || tag === 'div') {
    // Handle nested block elements created by contentEditable pasting
    const hasBlockChild = Array.from(node.children).some((c) =>
      /^(p|div|h[1-6]|ul|ol|blockquote|pre|table|hr)$/i.test(c.tagName)
    );
    if (hasBlockChild) {
      return Array.from(node.childNodes).map(serializeBlockNode).filter(Boolean).join('\n\n');
    }
    const text = serializeInlineNode(node).replace(/\u00a0/g, ' ').trim();
    return text;
  }
  return serializeInlineNode(node).trim();
}

export function htmlToMarkdown(rootEl) {
  if (!rootEl) return '';
  const blocks = Array.from(rootEl.childNodes)
    .map(serializeBlockNode)
    .map((b) => b.replace(/\r\n/g, '\n').trim())
    .filter(Boolean);
  return blocks.join('\n\n');
}
