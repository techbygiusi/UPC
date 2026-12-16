/**
 * 1.5.3: small syntax highlighting for the editor of the file manager (configs, YAML,
 * JSON, .env, shell, logs, XML). It only colours; the text itself is never changed.
 * Returns HTML with escaped content.
 */
const esc = (text) => text.replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[char]));
const span = (kind, text) => `<span class="fm-t-${kind}">${esc(text)}</span>`;

const BY_EXTENSION = {
  json: 'json', jsonc: 'json', yml: 'yaml', yaml: 'yaml', env: 'ini', ini: 'ini', conf: 'ini', cfg: 'ini', cnf: 'ini', properties: 'ini', toml: 'ini',
  service: 'ini', sh: 'sh', bash: 'sh', zsh: 'sh', profile: 'sh', log: 'log', xml: 'xml', html: 'xml', htm: 'xml', svg: 'xml'
};

export function languageOf(name) {
  const lower = String(name || '').toLowerCase();
  if (lower === '.env' || lower.startsWith('.env.') || lower.endsWith('.env')) return 'ini';
  if (lower === 'dockerfile' || lower.startsWith('dockerfile.')) return 'sh';
  if (/\.log(\.\d+)?$/.test(lower) || lower.endsWith('.out')) return 'log';
  return BY_EXTENSION[lower.split('.').pop()] || 'text';
}

// Strings, trailing comments, booleans, variables and numbers in the rest of a line.
function generic(text, { comments = true } = {}) {
  const pattern = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|((?:^|\s)#.*$)|\b(true|false|null|yes|no|on|off)\b|(\$\{[^}]*\}|\$\w+)|(-?\b\d+(?:\.\d+)?\b)/gi;
  let out = '';
  let last = 0;
  let match;
  while ((match = pattern.exec(text))) {
    if (match[2] && !comments) continue;
    out += esc(text.slice(last, match.index));
    out += match[1] ? span('s', match[1]) : match[2] ? span('c', match[2]) : match[3] ? span('b', match[3]) : match[4] ? span('v', match[4]) : span('n', match[5]);
    last = match.index + match[0].length;
  }
  return out + esc(text.slice(last));
}

const LINE = {
  json(line) {
    const pattern = /("(?:[^"\\]|\\.)*")(\s*:)?|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|(\/\/.*$)/g;
    let out = '';
    let last = 0;
    let match;
    while ((match = pattern.exec(line))) {
      out += esc(line.slice(last, match.index));
      if (match[1]) out += span(match[2] ? 'k' : 's', match[1]) + esc(match[2] || '');
      else out += match[3] ? span('b', match[3]) : match[4] ? span('n', match[4]) : span('c', match[5]);
      last = match.index + match[0].length;
    }
    return out + esc(line.slice(last));
  },
  yaml(line) {
    if (/^\s*#/.test(line)) return span('c', line);
    const key = /^(\s*(?:-\s+)?)([^\s#:'"][^:#]*?|"[^"]*"|'[^']*')(\s*:)(?=\s|$)/.exec(line);
    if (key) return esc(key[1]) + span('k', key[2]) + esc(key[3]) + generic(line.slice(key[0].length));
    return generic(line);
  },
  ini(line) {
    if (/^\s*[#;]/.test(line)) return span('c', line);
    if (/^\s*\[.*\]\s*$/.test(line)) return span('k', line);
    const key = /^(\s*(?:export\s+)?)([\w.-]+)(\s*[=:])/.exec(line);
    if (key) return esc(key[1]) + span('k', key[2]) + esc(key[3]) + generic(line.slice(key[0].length));
    return generic(line);
  },
  sh(line) {
    if (/^\s*#/.test(line)) return span('c', line);
    return generic(line).replace(/(^|[\s;(])(if|then|else|elif|fi|for|while|do|done|case|esac|function|return|exit|export|local|FROM|RUN|CMD|COPY|ENV|EXPOSE|ENTRYPOINT|WORKDIR|ARG|VOLUME|USER)(?=[\s;)]|$)/g,
      (all, lead, word) => `${lead}<span class="fm-t-b">${word}</span>`);
  },
  log(line) {
    const pattern = /(\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}[\w.:+-]*|\b\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\b)|\b(ERROR|ERR|FATAL|CRITICAL|CRIT|PANIC|FAILED|FAILURE)\b|\b(WARN|WARNING)\b|\b(INFO|NOTICE)\b|\b(DEBUG|TRACE)\b/gi;
    let out = '';
    let last = 0;
    let match;
    while ((match = pattern.exec(line))) {
      out += esc(line.slice(last, match.index));
      out += match[1] ? span('c', match[1]) : match[2] ? span('e', match[2]) : match[3] ? span('n', match[3]) : match[4] ? span('k', match[4]) : span('c', match[5]);
      last = match.index + match[0].length;
    }
    return out + esc(line.slice(last));
  },
  xml(line) {
    const pattern = /(<!--.*?-->)|(<\/?[\w:.-]+|\/?>)|("(?:[^"\\]|\\.)*"|'[^']*')/g;
    let out = '';
    let last = 0;
    let match;
    while ((match = pattern.exec(line))) {
      out += esc(line.slice(last, match.index));
      out += match[1] ? span('c', match[1]) : match[2] ? span('k', match[2]) : span('s', match[3]);
      last = match.index + match[0].length;
    }
    return out + esc(line.slice(last));
  }
};

export function highlight(text, language) {
  const line = LINE[language];
  if (!line) return esc(text);
  return text.split('\n').map(line).join('\n');
}
