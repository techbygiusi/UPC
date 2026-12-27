import React from 'react';
import { returnPath } from '../utils/returnPath';
import { useLocation, useNavigate } from 'react-router-dom';

/**
 * 1.5.51: usage "Only for me". The administrator starts in the user view; this switch at the top
 * right changes into the administration and back (like the admin mode of the shared portal).
 */
export function isPersonalAdmin(user) {
  return user?.role === 'admin' && user?.portalMode === 'personal';
}

export function homePathFor(user) {
  const back = returnPath(); // 1.5.158: /board opened without a session
  if (back) return back;
  if (user?.role !== 'admin') return '/dashboard';
  return isPersonalAdmin(user) ? '/dashboard' : '/admin';
}

// 1.5.57: the switch sits in the account menu (top right), not in the top bar.
export default function AdminModeSwitch({ user, language = 'en', onChange, keys = [] }) {
  const navigate = useNavigate();
  const location = useLocation();
  if (!isPersonalAdmin(user)) return null;
  const on = location.pathname === '/admin' || location.pathname.startsWith('/admin/');
  const label = language === 'de' ? 'Adminmodus' : 'Admin mode';
  return (
    <label className={`admin-mode-switch account-menu-switch ${on ? 'is-on' : ''}`} role="menuitem">
      <span>{label}</span>
      {keys.length ? <span className="account-menu-keys" aria-hidden="true"><kbd>{keys.join(' ')}</kbd></span> : null}
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        className={`toggle-clean ${on ? 'active' : ''}`}
        onClick={() => { onChange?.(); navigate(on ? '/dashboard' : '/admin'); }}
      ><span /></button>
    </label>
  );
}
