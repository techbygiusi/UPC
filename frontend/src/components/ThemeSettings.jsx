// 1.5.127: theme choice. "Only for me": every account picks its theme under Appearance & language.
// "Share with friends": only an administrator picks it, in the admin mode under Portal settings,
// and it applies to everyone (the other accounts see which theme is set). The setup has no theme
// choice: every portal starts with Neon.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ThemePicker, { ThemeMini, effectName } from './ThemePicker';
import ThemeEditor from './ThemeEditor';
import { SettingsRow, SettingsSection, SettingsMessage } from './SettingsLayout';
import { SunIcon } from './Icons';
import { useAuth } from '../context/AuthContext';
import { adminApi, userApi, getErrorMessage } from '../services/api';
import { applyMotion, getMotion } from '../utils/motion';
import { applyTheme, effectiveTheme } from '../utils/theme';
import { effectOf, themeById, themeLabel } from '../themes/themeCss';

const TEXT = {
  de: {
    theme: 'Theme', themeText: 'Farben, Schriften und Formen des Portals. Gilt sofort, auch für E-Mails.',
    byAdmin: 'Vom Admin festgelegt. Bei „Share with friends“ wählt der Administrator das Theme für alle.',
    byAdminSelf: 'Bei „Share with friends“ gilt ein Theme für alle. Ändern im Admin-Modus unter Portal settings.',
    effect: 'Effekt', effectOff: 'Aus: sanfte Übergänge.',
    title: 'Theme', intro: 'Farben, Schriften und Formen für alle Benutzer. Gilt sofort, auch für E-Mails.',
    failed: 'Das Theme konnte nicht gespeichert werden.'
  },
  en: {
    theme: 'Theme', themeText: 'Colours, fonts and shapes of the portal. Applies at once, e-mails too.',
    byAdmin: 'Set by the administrator. With "Share with friends" the administrator picks the theme for everyone.',
    byAdminSelf: 'With "Share with friends" one theme applies to everyone. Change it in the admin mode under Portal settings.',
    effect: 'Effect', effectOff: 'Off: soft fades.',
    title: 'Theme', intro: 'Colours, fonts and shapes for every user. Applies at once, e-mails too.',
    failed: 'The theme could not be saved.'
  }
};

/** Puts the editor over the whole settings page (like the App Store page) while it is open. */
function EditorHost({ anchorRef, children }) {
  const [target, setTarget] = useState(null);
  useLayoutEffect(() => {
    const page = anchorRef.current?.closest('.settings-v8');
    if (!page) return undefined;
    page.classList.add('upc-te-open');
    document.body.classList.add('upc-te-page');
    setTarget(page);
    return () => {
      page.classList.remove('upc-te-open');
      document.body.classList.remove('upc-te-page');
    };
  }, [anchorRef]);
  return target ? createPortal(children, target) : null;
}

function useMotion() {
  const [motion, setMotion] = useState(getMotion);
  useEffect(() => {
    const handle = (event) => setMotion(event.detail?.style === 'soft' ? 'soft' : 'glitch');
    window.addEventListener('portal-motion-change', handle);
    return () => window.removeEventListener('portal-motion-change', handle);
  }, []);
  return motion;
}

function themeName(theme, language) {
  if (theme?.id === 'custom' && theme.custom) return theme.custom.name;
  return themeLabel(theme?.id, language);
}

/** Effect row: replaces "Glitch effects"; the switch keeps its meaning (off = soft fades). */
export function EffectRow({ language = 'en', theme }) {
  const text = TEXT[language] || TEXT.en;
  const motion = useMotion();
  const selection = theme?.id === 'custom' && theme.custom ? theme.custom : (theme?.id || 'neon');
  const fx = effectName(effectOf(selection), language);
  return (
    <SettingsRow title={`${text.effect}: ${fx.name}`} description={`${fx.text} ${text.effectOff}`}>
      <button type="button" role="switch" aria-checked={motion === 'glitch'} aria-label={text.effect} className={`toggle-clean ${motion === 'glitch' ? 'active' : ''}`} onClick={() => applyMotion(motion === 'glitch' ? 'soft' : 'glitch', { persist: true })}><span /></button>
    </SettingsRow>
  );
}

/**
 * Theme row with tiles and the editor. save({ id, custom }) stores the choice and returns
 * the stored { id, custom }.
 */
function ThemeChooser({ language, theme, save, description }) {
  const text = TEXT[language] || TEXT.en;
  const anchorRef = useRef(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const rounded = theme?.id === 'custom' ? (theme.custom?.radius || 0) > 0 : (themeById(theme?.id)?.r || 0) > 0;

  const choose = async (id) => {
    if (id === theme?.id) return;
    setError('');
    const before = theme;
    applyTheme({ id, custom: theme?.custom || null });
    try {
      await save({ id });
    } catch (err) {
      applyTheme(before);
      setError(getErrorMessage(err, text.failed));
    }
  };

  return (
    <div ref={anchorRef} className="settings-v8-row upc-theme-row">
      {description ? (
        <div className="settings-v8-row-text">
          <strong>{text.theme}</strong>
          <small>{description}</small>
        </div>
      ) : null}
      <ThemePicker language={language} value={theme?.id || 'neon'} custom={theme?.custom || null} rounded={rounded} onSelect={choose} onCustom={() => setEditing(true)} />
      {error ? <SettingsMessage tone="danger">{error}</SettingsMessage> : null}
      {editing ? (
        <EditorHost anchorRef={anchorRef}>
          <ThemeEditor
            language={language}
            initial={theme?.custom || null}
            startFrom={theme?.id && theme.id !== 'custom' ? theme.id : 'neon'}
            previous={theme}
            onSave={async (custom) => {
              try {
                const saved = await save({ id: 'custom', custom });
                applyTheme(saved);
              } catch (err) {
                throw new Error(getErrorMessage(err, text.failed));
              }
            }}
            onDelete={theme?.custom ? async () => {
              // 1.5.134: the tile and the values are cleared; an active custom theme falls back to Neon.
              try {
                const saved = await save({ id: theme?.id === 'custom' ? 'neon' : (theme?.id || 'neon'), custom: null });
                applyTheme(saved);
              } catch (err) {
                throw new Error(getErrorMessage(err, text.failed));
              }
            } : undefined}
            onClose={() => setEditing(false)}
          />
        </EditorHost>
      ) : null}
    </div>
  );
}

/** Rows for Appearance & language: theme (or who sets it) and effect. */
export function ThemeRows({ language = 'en' }) {
  const text = TEXT[language] || TEXT.en;
  const { user, applyUserPatch } = useAuth();
  const theme = effectiveTheme(user);
  const personal = user?.portalMode === 'personal';
  const perUser = !personal && !!user?.edition?.themePerUser; // 1.5.141: edition with one theme per account
  const save = async ({ id, custom }) => {
    const response = await userApi.updateTheme(id, custom);
    const own = response.data?.ownTheme || { id, custom: custom || null };
    applyUserPatch(perUser ? { ownTheme: own, preferredTheme: own.id } : { ownTheme: own, preferredTheme: own.id, portalTheme: own });
    return own;
  };
  return (
    <>
      {personal || perUser ? (
        <ThemeChooser language={language} theme={theme} save={save} description={text.themeText} />
      ) : (
        <SettingsRow title={`${text.theme}: ${themeName(theme, language)}`} description={user?.role === 'admin' ? text.byAdminSelf : text.byAdmin}>
          <span className="upc-theme-chip"><ThemeMini theme={theme?.id === 'custom' && theme.custom ? theme.custom : (theme?.id || 'neon')} /></span>
        </SettingsRow>
      )}
      <EffectRow language={language} theme={theme} />
    </>
  );
}

/** Portal settings (admin mode, "Share with friends"): one theme for everyone. */
export function PortalThemeSection({ language = 'en' }) {
  const text = TEXT[language] || TEXT.en;
  const { user, applyUserPatch } = useAuth();
  const [theme, setTheme] = useState(user?.portalTheme || { id: 'neon', custom: null });
  useEffect(() => {
    let active = true;
    adminApi.getPortalTheme().then((response) => { if (active && response.data?.theme) setTheme(response.data.theme); }).catch(() => {});
    return () => { active = false; };
  }, []);
  if (user?.portalMode === 'personal') return null;
  const save = async ({ id, custom }) => {
    const response = await adminApi.updatePortalTheme(id, custom);
    const saved = response.data?.theme || { id, custom: custom || null };
    setTheme(saved);
    applyUserPatch({ portalTheme: saved });
    return saved;
  };
  return (
    <SettingsSection id="settings-portal-theme" icon={SunIcon} title={text.title} description={text.intro}>
      <div className="settings-v8-rows">
        <ThemeChooser language={language} theme={theme} save={save} description={null} />
      </div>
    </SettingsSection>
  );
}
