// 1.4.199: one confirmation dialog for the classic pages instead of the browser's own
// window.confirm / window.alert (which ignore the portal design, the theme and the language of
// their buttons). Usage: `if (!(await portalConfirm('Delete …?', { danger: true }))) return;`
// The dialog itself is rendered by <ConfirmHost /> (mounted once in App.jsx).
let listener = null;
const queue = [];

export function registerConfirmHost(handler) {
  listener = handler;
  if (handler) while (queue.length) handler(queue.shift());
  return () => { if (listener === handler) listener = null; };
}

function ask(request) {
  return new Promise((resolve) => {
    const entry = { ...request, resolve };
    if (listener) listener(entry); else queue.push(entry);
  });
}

/**
 * Resolves to true when the user confirms. `message` may start with a heading
 * followed by an empty line ("Name\n\nQuestion").
 * options: { title, confirmLabel, cancelLabel, danger }
 */
export function portalConfirm(message, options = {}) {
  return ask({ kind: 'confirm', message: String(message || ''), ...options });
}

/** A notice the user has to acknowledge (replaces window.alert). */
export function portalAlert(message, options = {}) {
  return ask({ kind: 'alert', message: String(message || ''), ...options });
}
