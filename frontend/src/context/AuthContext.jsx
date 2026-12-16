import React, { createContext, useContext, useState, useEffect } from 'react';
import { authApi, userApi, getErrorMessage } from '../services/api';
import { readStoredLanguage, storeLanguage } from '../components/LanguageSwitch';
import { getSavedTheme, setDocumentTheme } from '../components/ThemeButton';
import { userStorageKey, isAdminContext, clearAdminContext } from '../services/portalContext';
import { applyMotion, normalizeMotion } from '../utils/motion';

const AuthContext = createContext();

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [setupRequired, setSetupRequired] = useState(false);
  const [setupStatus, setSetupStatus] = useState(null);

  const refreshSetupStatus = async () => {
    const setupRes = await authApi.setupRequired();
    setSetupStatus(setupRes.data);
    setSetupRequired(Boolean(setupRes.data.setupRequired));
    return setupRes.data;
  };

  useEffect(() => {
    const initAuth = async () => {
      try {
        // 1.4.0: the session is an HttpOnly cookie; the stored user only says
        // that a session may exist and is confirmed by /auth/verify.
        const storedUser = localStorage.getItem(userStorageKey());
        const storedToken = storedUser ? 'cookie' : null;

        if (storedUser) {
          const parsedUser = JSON.parse(storedUser);
          setToken('cookie');
          setUser(parsedUser);
          if (parsedUser?.preferredLanguage) storeLanguage(parsedUser.preferredLanguage, { persist: false });
          if (parsedUser?.preferredTheme) setDocumentTheme(parsedUser.preferredTheme, { persist: false });
        }

        const setupState = await refreshSetupStatus();

        if (storedToken) {
          try {
            const verifyResponse = await authApi.verify();
            if (verifyResponse.data?.user) {
              const serverUser = verifyResponse.data.user;
              setToken('cookie');
              const preferredLanguage = serverUser.preferredLanguage || readStoredLanguage();
              const verifiedUser = { ...serverUser, preferredLanguage };
              localStorage.setItem(userStorageKey(), JSON.stringify(verifiedUser));
              setUser(verifiedUser);
              storeLanguage(preferredLanguage, { persist: false });
              setDocumentTheme(serverUser.preferredTheme || 'light', { persist: false });
              if (!serverUser.preferredLanguage) {
                await userApi.updateLanguage(preferredLanguage);
              }
            }
          } catch (err) {
            localStorage.removeItem('token');
            localStorage.removeItem(userStorageKey());
            setToken(null);
            setUser(null);
          }
        }

        if (setupState.setupRequired) {
          localStorage.removeItem('token');
          localStorage.removeItem(userStorageKey());
          setToken(null);
          setUser(null);
        }
      } catch (err) {
        setError('Das Backend ist aktuell nicht erreichbar. Bitte prüfe Docker Compose und den Reverse Proxy.');
      } finally {
        setLoading(false);
      }
    };

    initAuth();
  }, []);


  useEffect(() => {
    const handleLanguageChange = async (event) => {
      if (!token || !user?.id || event.detail?.persist === false) return;
      const language = event.detail?.language || readStoredLanguage();
      if (!['en', 'de'].includes(language)) return;
      try {
        const response = await userApi.updateLanguage(language);
        const preferredLanguage = response.data?.preferredLanguage || language;
        setUser(current => {
          if (!current) return current;
          const next = { ...current, preferredLanguage };
          localStorage.setItem(userStorageKey(), JSON.stringify(next));
          return next;
        });
      } catch (_) {
        // Keep the local language active if the server is temporarily unavailable.
      }
    };

    window.addEventListener('portal-language-change', handleLanguageChange);
    return () => window.removeEventListener('portal-language-change', handleLanguageChange);
  }, [token, user?.id]);


  useEffect(() => {
    const handleThemeChange = async (event) => {
      if (event.detail?.persist === false) return; // 1.4.173: applied from the account, nothing to save
      const theme = event.detail?.theme || getSavedTheme();
      if (!['light', 'dark'].includes(theme)) return;
      if (!user?.id) return;
      try {
        const response = await userApi.updateTheme(theme);
        const preferredTheme = response.data?.preferredTheme || theme;
        setUser(current => {
          if (!current) return current;
          const next = { ...current, preferredTheme };
          localStorage.setItem(userStorageKey(), JSON.stringify(next));
          return next;
        });
      } catch (_) {
      }
    };

    window.addEventListener('portal-theme-change', handleThemeChange);
    return () => window.removeEventListener('portal-theme-change', handleThemeChange);
  }, [user?.id]);


  // 1.4.2: menu layout per account (list / rail / tabs) – applied at once,
  // saved in the background.
  useEffect(() => {
    const handleNavStyle = async (event) => {
      const style = event.detail?.style;
      if (!['list', 'collapsible'].includes(style) || !user?.id) return;
      setUser(current => {
        if (!current) return current;
        const next = { ...current, navStyle: style };
        try { localStorage.setItem(userStorageKey(), JSON.stringify(next)); } catch (_) { /* storage unavailable */ }
        return next;
      });
      try { await userApi.updateNavStyle(style); } catch (_) { /* keep the local choice */ }
    };
    window.addEventListener('portal-nav-style-change', handleNavStyle);
    return () => window.removeEventListener('portal-nav-style-change', handleNavStyle);
  }, [user?.id]);

  // 1.5.49: glitch effects on or off per account (users.motion_style); applied whenever the
  // account is known, a change from the settings is saved in the background.
  useEffect(() => {
    if (user?.motionStyle) applyMotion(user.motionStyle);
  }, [user?.motionStyle]);

  useEffect(() => {
    const handleMotion = async (event) => {
      if (!event.detail?.persist || !user?.id) return;
      const style = normalizeMotion(event.detail.style);
      setUser(current => {
        if (!current) return current;
        const next = { ...current, motionStyle: style };
        try { localStorage.setItem(userStorageKey(), JSON.stringify(next)); } catch (_) { /* storage unavailable */ }
        return next;
      });
      try { await userApi.updateMotionStyle(style); } catch (_) { /* keep the local choice */ }
    };
    window.addEventListener('portal-motion-change', handleMotion);
    return () => window.removeEventListener('portal-motion-change', handleMotion);
  }, [user?.id]);

  // 1.5.49: an administrator switched between sharing with friends and personal use.
  useEffect(() => {
    const handleMode = (event) => {
      const mode = event.detail?.mode === 'personal' ? 'personal' : 'shared';
      setUser(current => {
        if (!current) return current;
        const next = { ...current, portalMode: mode };
        try { localStorage.setItem(userStorageKey(), JSON.stringify(next)); } catch (_) { /* storage unavailable */ }
        return next;
      });
    };
    window.addEventListener('portal-mode-change', handleMode);
    return () => window.removeEventListener('portal-mode-change', handleMode);
  }, []);

  const login = async (email, password) => {
    try {
      setError(null);
      const setupState = await refreshSetupStatus();

      if (setupState.setupRequired) {
        throw new Error('Die Erstkonfiguration ist noch nicht abgeschlossen.');
      }

      const response = await authApi.login(email, password, readStoredLanguage());
      if (response.data?.mfaRequired) return { mfaRequired: true, mfaToken: response.data.mfaToken };
      const { user: userData } = response.data;

      localStorage.setItem(userStorageKey(), JSON.stringify(userData));

      setToken('cookie');
      setUser(userData);
      storeLanguage(userData.preferredLanguage || 'en', { persist: false });
      setDocumentTheme(userData.preferredTheme || 'light', { persist: false });
      setSetupRequired(false);
      return userData;
    } catch (err) {
      const message = getErrorMessage(err, 'Anmeldung fehlgeschlagen.');
      setError(message);
      throw new Error(message);
    }
  };

  const setup = async (adminData, proxmoxData, smtpData, portalMode = 'shared') => {
    try {
      setError(null);
      const response = await authApi.setup({
        adminName: adminData.name,
        adminEmail: adminData.email,
        adminPassword: adminData.password,
        proxmoxName: proxmoxData.name,
        proxmoxUrl: proxmoxData.url,
        proxmoxApiToken: proxmoxData.apiToken,
        smtpHost: smtpData.smtpHost,
        smtpPort: smtpData.smtpPort,
        smtpUser: smtpData.smtpUser,
        smtpPassword: smtpData.smtpPassword,
        portalMode,
        preferredLanguage: 'en' // 1.5.48: setup is English only; the language can be changed later in the settings
      });

      const { user: userData } = response.data;

      localStorage.setItem(userStorageKey(), JSON.stringify(userData));

      setToken('cookie');
      setUser(userData);
      storeLanguage(userData.preferredLanguage || readStoredLanguage(), { persist: false });
      setDocumentTheme('dark', { persist: false });
      await refreshSetupStatus();
      return userData;
    } catch (err) {
      const message = getErrorMessage(err, 'Erstkonfiguration fehlgeschlagen.');
      setError(message);
      throw new Error(message);
    }
  };

  // 1.4.186: after a Pocket ID (OIDC) sign-in the backend has set the session cookie;
  // this loads the user like a normal login.
  const completeSsoLogin = async () => {
    const response = await authApi.verify();
    const userData = response.data?.user;
    if (!userData) throw new Error('Anmeldung fehlgeschlagen.');
    localStorage.setItem(userStorageKey(), JSON.stringify(userData));
    setToken('cookie');
    setUser(userData);
    storeLanguage(userData.preferredLanguage || 'en', { persist: false });
    setDocumentTheme(userData.preferredTheme || 'light', { persist: false });
    return userData;
  };

  // Second login step (TOTP or recovery code).
  const verifyMfaLogin = async (mfaToken, code) => {
    try {
      setError(null);
      const response = await authApi.mfaLogin(mfaToken, code);
      const userData = response.data?.user;
      localStorage.setItem(userStorageKey(), JSON.stringify(userData));
      setToken('cookie');
      setUser(userData);
      storeLanguage(userData.preferredLanguage || 'en', { persist: false });
      setDocumentTheme(userData.preferredTheme || 'light', { persist: false });
      return userData;
    } catch (err) {
      const message = getErrorMessage(err, 'Anmeldung fehlgeschlagen.');
      throw new Error(message);
    }
  };

  // Reloads the user from the server (e.g. after the required MFA setup).
  const refreshUser = async () => {
    const response = await authApi.verify();
    const serverUser = response.data?.user;
    if (serverUser) {
      setUser(current => {
        const next = { ...(current || {}), ...serverUser };
        localStorage.setItem(userStorageKey(), JSON.stringify(next));
        return next;
      });
    }
    return serverUser;
  };

  useEffect(() => {
    const onMfaRequired = () => setUser(current => (current ? { ...current, mfaSetupRequired: true } : current));
    window.addEventListener('portal-mfa-required', onMfaRequired);
    return () => window.removeEventListener('portal-mfa-required', onMfaRequired);
  }, []);

  const logout = async () => {
    const adminTab = isAdminContext();
    try {
      await authApi.logout();
    } catch (err) {
    } finally {
      localStorage.removeItem('token');
      localStorage.removeItem(userStorageKey());
      setToken(null);
      setUser(null);
      setError(null);
    }
    // 1.5.17: logging out in the admin mode tab only ends the admin mode; the tab
    // closes (it was opened from the account menu) or returns to the own account.
    if (adminTab) {
      clearAdminContext();
      try { window.close(); } catch (_) { /* not closable */ }
      window.setTimeout(() => window.location.replace('/dashboard'), 150);
    }
  };

  const applyUserPatch = (patch) => {
    setUser(current => {
      if (!current) return current;
      const next = { ...current, ...patch };
      localStorage.setItem(userStorageKey(), JSON.stringify(next));
      return next;
    });
  };


  const changeEmail = async (email) => {
    try {
      setError(null);
      const response = await userApi.updateEmail(email);
      const nextEmail = response.data?.email || email;
      applyUserPatch({ email: nextEmail });
      return nextEmail;
    } catch (err) {
      const message = getErrorMessage(err, 'E-Mail-Adresse konnte nicht geändert werden.');
      setError(message);
      throw new Error(message);
    }
  };

  const changePassword = async (currentPassword, newPassword) => {
    try {
      setError(null);
      await authApi.changePassword(currentPassword, newPassword);
      return true;
    } catch (err) {
      const message = getErrorMessage(err, 'Passwortänderung fehlgeschlagen.');
      setError(message);
      throw new Error(message);
    }
  };

  const value = {
    user,
    token,
    loading,
    error,
    setupRequired,
    setupStatus,
    refreshSetupStatus,
    login,
    verifyMfaLogin,
    completeSsoLogin,
    refreshUser,
    setup,
    logout,
    changeEmail,
    changePassword,
    applyUserPatch,
    isAdmin: user?.role === 'admin',
    isAuthenticated: !!token
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth muss innerhalb des AuthProviders verwendet werden.');
  }
  return context;
}
