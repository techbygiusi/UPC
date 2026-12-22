import React from 'react';
import PreferenceSlider from './PreferenceSlider';
import { SunIcon } from './Icons';
import { ThemeRows } from './ThemeSettings';
import { SettingsSection, SettingsRow } from './SettingsLayout';

const COPY = {
  en: {
    title: 'Appearance & language',
    intro: 'Adjust how the portal looks and which language it uses.',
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
  return (
    <SettingsSection id="settings-appearance" icon={SunIcon} title={text.title} description={text.intro}>
      <div className="settings-v8-rows">
        {/* 1.5.127: themes and the effect of the theme instead of "Glitch effects" (off: soft fades). */}
        <ThemeRows language={language} />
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
