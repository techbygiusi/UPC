import React, { useEffect, useState } from 'react';
import PreferenceSlider from './PreferenceSlider';
import { SunIcon } from './Icons';
import { applyMotion, getMotion } from '../utils/motion';
import { SettingsSection, SettingsRow } from './SettingsLayout';

const COPY = {
  en: {
    title: 'Appearance & language',
    intro: 'Adjust how the portal looks and which language it uses.',
    glitch: 'Glitch effects',
    glitchText: 'Short glitch effects when you open a page, a menu or flip a switch. Off: soft fades instead.',
    language: 'Language',
    languageText: 'Language of the portal interface.',
    light: 'Light',
    dark: 'Dark',
    menu: 'Admin menu',
    menuText: 'Layout of the menu on the left for this account.',
    list: 'List', collapsible: 'Collapsible'
  },
  de: {
    title: 'Darstellung & Sprache',
    intro: 'Lege fest, wie das Portal aussieht und in welcher Sprache es angezeigt wird.',
    glitch: 'Glitch-Effekte',
    glitchText: 'Kurze Glitch-Effekte beim Öffnen einer Seite, eines Menüs oder beim Umschalten. Aus: sanfte Übergänge.',
    language: 'Sprache',
    languageText: 'Sprache der Portal-Oberfläche.',
    light: 'Hell',
    dark: 'Dunkel',
    menu: 'Admin-Menü',
    menuText: 'Aufbau des Menüs links für diesen Account.',
    list: 'Liste', collapsible: 'Klappbar'
  }
};

// 1.4.2: small previews for the three menu layouts.
function NavStylePreview({ style }) {
  if (style === 'collapsible') return <span className="nav-style-preview collapsible" aria-hidden="true"><i className="h c" /><i /><i /><i className="h c closed" /><i className="h c closed" /></span>;
  return <span className="nav-style-preview" aria-hidden="true"><i className="h" /><i /><i /><i className="h" /><i /></span>;
}

export default function AppearanceSettingsSection({ language = 'en', theme, setTheme, onLanguageChange, navStyle = null, onNavStyleChange = null }) {
  const text = COPY[language] || COPY.en;
  const [motion, setMotion] = useState(getMotion);
  useEffect(() => {
    const handle = (event) => setMotion(event.detail?.style === 'soft' ? 'soft' : 'glitch');
    window.addEventListener('portal-motion-change', handle);
    return () => window.removeEventListener('portal-motion-change', handle);
  }, []);
  return (
    <SettingsSection id="settings-appearance" icon={SunIcon} title={text.title} description={text.intro}>
      <div className="settings-v8-rows">
        {/* 1.5.49: only the dark theme exists; instead the account chooses glitch effects or soft fades. */}
        <SettingsRow title={text.glitch} description={text.glitchText}>
          <button type="button" role="switch" aria-checked={motion === 'glitch'} aria-label={text.glitch} className={`toggle-clean ${motion === 'glitch' ? 'active' : ''}`} onClick={() => applyMotion(motion === 'glitch' ? 'soft' : 'glitch', { persist: true })}><span /></button>
        </SettingsRow>
        <SettingsRow title={text.language} description={text.languageText}>
          <PreferenceSlider
            value={language}
            ariaLabel={text.language}
            onChange={onLanguageChange}
            compact
            className="settings-v8-segmented"
            options={[
              { value: 'en', label: 'English' },
              { value: 'de', label: 'Deutsch' }
            ]}
          />
        </SettingsRow>
        {navStyle && onNavStyleChange ? (
          <SettingsRow title={text.menu} description={text.menuText}>
            <div className="nav-style-choice" role="radiogroup" aria-label={text.menu}>
              {['list', 'collapsible'].map((style) => (
                <button key={style} type="button" role="radio" aria-checked={navStyle === style} className={`nav-style-option ${navStyle === style ? 'active' : ''}`} onClick={() => onNavStyleChange(style)}>
                  <NavStylePreview style={style} />
                  <span>{text[style]}</span>
                </button>
              ))}
            </div>
          </SettingsRow>
        ) : null}
      </div>
    </SettingsSection>
  );
}
