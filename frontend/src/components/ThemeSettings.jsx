// 1.5.127: theme choice. "Only for me": every account picks its theme under Appearance & language.
// "Share with friends": the administrator picks the default theme in the admin mode under Portal settings.
// 1.5.152: every other account may pick its own theme, which wins over the default ("Use default" goes
// back); the administrator always uses the default. The setup has no theme choice: every portal starts with Neon.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ThemePicker, { ThemeMini, effectName } from './ThemePicker';
import ThemeEditor from './ThemeEditor';
import { SettingsRow, SettingsSection, SettingsMessage } from './SettingsLayout';
import { SunIcon } from './Icons';
import { useAuth } from '../context/AuthContext';
import { adminApi, userApi, getErrorMessage } from '../services/api';
import { applyMotion, getMotion } from '../utils/motion';
import { applyTheme, effectiveTheme, ownThemeChosen } from '../utils/theme';
import { effectOf, themeById, themeLabel } from '../themes/themeCss';

const TEXT = {
  de: {
    theme: 'Theme', themeText: 'Farben, Schriften und Formen des Portals. Gilt sofort, auch für E-Mails.',
    byAdmin: 'Vom Admin festgelegt. Bei „Share with friends“ wählt der Administrator das Theme für alle.',
    byAdminSelf: 'Als Admin nutzt du immer das Standard-Theme. Ändern im Admin-Modus unter Portal-Einstellungen, es gilt für alle, die kein eigenes gewählt haben.',
    ownText: 'Farben, Schriften und Formen des Portals. Wählst du ein Theme, gilt deins statt des Standards. Gilt sofort, auch für E-Mails.',
    standard: 'Standard', standardOwn: 'Du nutzt dein eigenes Theme. Der Standard kommt vom Admin.',
    standardUsed: 'Du nutzt den Standard, den der Admin festlegt. Wählst du oben ein Theme, gilt deins.',
    useStandard: 'Standard verwenden',
    effect: 'Effekt', effectOff: 'Aus: sanfte Übergänge.',
    title: 'Theme', intro: 'Standard-Theme für alle, die kein eigenes gewählt haben, für dich als Admin, die Anmeldeseite und E-Mails. Gilt sofort.',
    failed: 'Das Theme konnte nicht gespeichert werden.'
  },
  en: {
    theme: 'Theme', themeText: 'Colours, fonts and shapes of the portal. Applies at once, e-mails too.',
    byAdmin: 'Set by the administrator. With "Share with friends" the administrator picks the theme for everyone.',
    byAdminSelf: 'As the administrator you always use the default theme. Change it in the admin mode under Portal settings; it applies to everyone who has not picked their own.',
    ownText: 'Colours, fonts and shapes of the portal. A theme you pick wins over the default. Applies at once, e-mails too.',
    standard: 'Default', standardOwn: 'You use your own theme. The default comes from the administrator.',
    standardUsed: 'You use the default the administrator sets. Pick a theme above and yours applies.',
    useStandard: 'Use default',
    effect: 'Effect', effectOff: 'Off: soft fades.',
    title: 'Theme', intro: 'Default theme for everyone who has not picked their own, for you as the administrator, the sign-in page and e-mails. Applies at once.',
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
function ThemeChooser({ language, theme, save, description, allowSame = false }) {
  const text = TEXT[language] || TEXT.en;
  const anchorRef = useRef(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const rounded = theme?.id === 'custom' ? (theme.custom?.radius || 0) > 0 : (themeById(theme?.id)?.r || 0) > 0;

  const choose = async (id) => {
    if (id === theme?.id && !allowSame) return; // 1.5.152: the tile of the default can be picked as own choice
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const theme = effectiveTheme(user);
  const personal = user?.portalMode === 'personal';
  // 1.5.152: in "Share with friends" every account except the administrator may pick its own theme
  // (an older backend without the field: only an edition with one theme per account, as 1.5.151)
  const allowed = typeof user?.ownThemeAllowed === 'boolean' ? user.ownThemeAllowed : !!user?.edition?.themePerUser;
  const perUser = !personal && allowed;
  const chosen = ownThemeChosen(user);
  const portal = user?.portalTheme || { id: 'neon', custom: null };
  const own = user?.ownTheme || { id: 'neon', custom: null };
  // tiles: the theme the account sees; the custom tile keeps the account's own values unless the default is custom
  const shown = perUser && !chosen && theme?.id !== 'custom' ? { id: theme?.id || 'neon', custom: own.custom || null } : theme;
  const save = async ({ id, custom }) => {
    const response = await userApi.updateTheme(id, custom);
    const saved = response.data?.ownTheme || { id, custom: custom || null };
    const patch = { ownTheme: saved, preferredTheme: saved.id };
    if (typeof response.data?.ownThemeChosen === 'boolean') patch.ownThemeChosen = response.data.ownThemeChosen;
    applyUserPatch(perUser ? patch : { ...patch, portalTheme: saved });
    return saved;
  };
  const useStandard = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await userApi.updateTheme('default');
      applyUserPatch({ ownThemeChosen: false, ownTheme: response.data?.ownTheme || own });
      applyTheme(portal);
    } catch (err) {
      setError(getErrorMessage(err, text.failed));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {personal || perUser ? (
        <ThemeChooser language={language} theme={shown} save={save} allowSame={perUser && !chosen} description={perUser ? text.ownText : text.themeText} />
      ) : (
        <SettingsRow className={user?.role === 'admin' ? 'upc-theme-admin-row' : ''} title={`${text.theme}: ${themeName(theme, language)}`} description={user?.role === 'admin' ? text.byAdminSelf : text.byAdmin}>
          <span className="upc-theme-chip"><ThemeMini theme={theme?.id === 'custom' && theme.custom ? theme.custom : (theme?.id || 'neon')} /></span>
        </SettingsRow>
      )}
      {perUser ? (
        <SettingsRow title={`${text.standard}: ${themeName(portal, language)}`} description={chosen ? text.standardOwn : text.standardUsed}>
          {chosen ? <button type="button" className="btn-secondary" onClick={useStandard} disabled={busy}>{text.useStandard}</button> : null}
        </SettingsRow>
      ) : null}
      {error ? <SettingsMessage tone="danger">{error}</SettingsMessage> : null}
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
