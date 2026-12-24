/**
 * 1.5.139: a small Markdown renderer for the preview of the file manager (README, notes,
 * changelogs). The text is escaped first, so HTML inside the file is shown as text and can
 * never run. Links only open http(s) and mail addresses, in a new tab; images are shown
 * as links (no requests to other sites while reading a file).
 */
const esc = (text) => String(text).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function safeUrl(url) {
  const value = String(url || '').trim();
  if (/^(https?:\/\/|mailto:)/i.test(value)) return value;
  if (/^#[\w-]*$/.test(value)) return value;
  return '';
}

// Inline formatting of one escaped line: code, links, bold, italics, strike through.
function inline(raw) {
  const codes = [];
  let text = String(raw).replace(/`([^`]+)`/g, (_, code) => { codes.push(code); return `\u0000${codes.length - 1}\u0000`; });
  text = esc(text);
  text = text.replace(/!?\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (match, label, url) => {
    const href = safeUrl(url.replace(/&amp;/g, '&'));
    const shown = label || url;
    return href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${shown}</a>` : shown;
  });
  text = text.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (match, lead, url) => `${lead}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
  text = text.replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a, b) => `<strong>${a || b}</strong>`);
  text = text.replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\*)/g, '$1<em>$2</em>').replace(/(^|[^_\w])_([^_\s][^_]*)_(?!\w)/g, '$1<em>$2</em>');
  text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  return text.replace(/\u0000(\d+)\u0000/g, (_, index) => `<code>${esc(codes[Number(index)])}</code>`);
}

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());

export function renderMarkdown(source) {
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const paragraph = [];
  const flush = () => { if (paragraph.length) { out.push(`<p>${paragraph.map(inline).join('<br>')}</p>`); paragraph.length = 0; } };
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^\s*(```|~~~)\s*([\w+-]*)/);
    if (fence) {
      flush();
      const body = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) { body.push(lines[i]); i += 1; }
      i += 1;
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }
    if (!line.trim()) { flush(); i += 1; continue; }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) { flush(); out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`); i += 1; continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push('<hr>'); i += 1; continue; }
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      flush();
      const head = cells(line);
      const align = cells(lines[i + 1]).map((cell) => (/^:-+:$/.test(cell) ? 'center' : /-+:$/.test(cell) ? 'right' : ''));
      const style = (index) => (align[index] ? ` style="text-align:${align[index]}"` : '');
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(cells(lines[i])); i += 1; }
      out.push(`<table><thead><tr>${head.map((cell, index) => `<th${style(index)}>${inline(cell)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${head.map((_, index) => `<td${style(index)}>${inline(row[index] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const quote = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) { quote.push(lines[i].replace(/^\s*>\s?/, '')); i += 1; }
      out.push(`<blockquote>${renderMarkdown(quote.join('\n'))}</blockquote>`);
      continue;
    }
    const item = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (item) {
      flush();
      const ordered = /\d/.test(item[2]);
      const items = [];
      while (i < lines.length) {
        const next = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (next && /\d/.test(next[2]) === ordered) { items.push({ depth: Math.floor(next[1].replace(/\t/g, '  ').length / 2), text: next[3] }); i += 1; }
        else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) { items[items.length - 1].text += ` ${lines[i].trim()}`; i += 1; }
        else break;
      }
      const tag = ordered ? 'ol' : 'ul';
      let html = '';
      let depth = -1;
      items.forEach((entry) => {
        const level = Math.min(entry.depth, depth + 1);
        if (level > depth) html += `<${tag}>`.repeat(level - depth);
        else { html += `</li>${`</${tag}></li>`.repeat(depth - level)}`; }
        const task = entry.text.match(/^\[( |x|X)\]\s+(.*)$/);
        html += task ? `<li class="is-task"><span class="fm-md-box${task[1] === ' ' ? '' : ' is-done'}" aria-hidden="true"></span>${inline(task[2])}` : `<li>${inline(entry.text)}`;
        depth = level;
      });
      html += `</li>${`</${tag}></li>`.repeat(Math.max(depth, 0))}</${tag}>`;
      out.push(html);
      continue;
    }
    paragraph.push(line.trim());
    i += 1;
  }
  flush();
  return out.join('\n');
}
