// 1.5.158: whoever opens /board without a session comes back to it after signing in (password, code or Pocket ID).
const KEY = 'upc-return-path';
export function rememberBoard() { try { window.sessionStorage.setItem(KEY, '/board'); } catch (_) { /* storage unavailable */ } }
export function forgetReturnPath() { try { window.sessionStorage.removeItem(KEY); } catch (_) { /* storage unavailable */ } }
export function returnPath() { try { return window.sessionStorage.getItem(KEY) === '/board' ? '/board' : ''; } catch (_) { return ''; } }
