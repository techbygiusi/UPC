// 1.5.128: terminal colours from the active theme.
// 1.5.130: the colours are tokens (--term-*, computed in themes/themeCss.js and set by the Neon kit), so
// the terminal only reads them. Called at start and after every theme change ("upc-theme-change").
const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
const camel = (name) => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

/** Theme for xterm.js from the tokens; `base` is used for a token that cannot be read. */
export function terminalTheme(base = {}) {
  try {
    const css = getComputedStyle(document.body);
    const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    const theme = {
      background: v('--term-bg', base.background),
      foreground: v('--term-fg', base.foreground),
      cursor: v('--term-cursor', base.cursor),
      cursorAccent: v('--term-cursor-accent', base.cursorAccent),
      selectionBackground: v('--term-selection', base.selectionBackground),
      selectionInactiveBackground: v('--term-selection', base.selectionInactiveBackground)
    };
    NAMES.forEach((name) => {
      theme[name] = v(`--term-${name}`, base[name]);
      theme[camel(`bright-${name}`)] = v(`--term-bright-${name}`, base[camel(`bright-${name}`)]);
    });
    return theme;
  } catch (_) {
    return { ...base };
  }
}

/** Font of the terminal: always a monospace font (--term-font). */
export function terminalFont(fallback) {
  try { return getComputedStyle(document.body).getPropertyValue('--term-font').trim() || fallback; } catch (_) { return fallback; }
}
