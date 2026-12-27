import React, { Suspense, lazy, useEffect } from 'react';
import MfaRequiredScreen from './components/MfaRequiredScreen';
import ConfirmHost from './components/ConfirmHost';
import ConnectionBanner from './components/ConnectionBanner';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import { homePathFor, isPersonalAdmin } from './components/AdminModeSwitch';
import Setup from './pages/Setup';
import Login from './pages/Login';
import ResetPassword from './pages/ResetPassword';
import SetPassword from './pages/SetPassword';
import AdminModeStart from './pages/AdminModeStart';
import { EditionShell, editionBrand } from './editions'; // 1.5.140: an edition may bring its own shell (desktop mode)
// 1.3.117: large pages load on demand – users never download the admin area,
// the console (xterm) only loads when a console is opened.
const UserDashboard = lazy(() => import('./pages/UserDashboard'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const ConsolePage = lazy(() => import('./pages/ConsolePage'));
const AppFilesPage = lazy(() => import('./pages/AppFilesPage'));
const ServerFilesPage = lazy(() => import('./pages/ServerFilesPage'));
const HomeBoardPage = lazy(() => import('./pages/HomeBoardPage')); // 1.5.158
const OnboardingTour = lazy(() => import('./components/OnboardingTour')); // 1.5.156
import PresenceReporter from './components/PresenceReporter'; // 1.5.158
import { useDocumentTheme } from './components/ThemeButton';
import { installMotionWiring } from './utils/motion';
import { usePortalLanguageRuntime } from './i18n';
import { BrandMark } from './components/BrandLogo';


function useVisibleViewportHeight() {
  useEffect(() => {
    const root = document.documentElement;
    let frame = 0;

    const updateViewportHeight = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const viewport = window.visualViewport;
        const height = viewport?.height || window.innerHeight || document.documentElement.clientHeight;
        if (height > 0) root.style.setProperty('--portal-viewport-height', `${Math.round(height)}px`);
      });
    };

    updateViewportHeight();
    window.addEventListener('resize', updateViewportHeight, { passive: true });
    window.addEventListener('orientationchange', updateViewportHeight, { passive: true });
    window.visualViewport?.addEventListener('resize', updateViewportHeight, { passive: true });
    window.visualViewport?.addEventListener('scroll', updateViewportHeight, { passive: true });

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', updateViewportHeight);
      window.removeEventListener('orientationchange', updateViewportHeight);
      window.visualViewport?.removeEventListener('resize', updateViewportHeight);
      window.visualViewport?.removeEventListener('scroll', updateViewportHeight);
      root.style.removeProperty('--portal-viewport-height');
    };
  }, []);
}


function useGlobalTransientMessages() {
  useEffect(() => {
    const timers = new Map();
    const fadeTimers = new Map();
    const selector = '.alert-success, .alert-danger, .inline-notice.success, .inline-notice.danger, .test-result.success, .test-result.error';
    const connectivityPattern = /(?:not reachable|unreachable|offline|connection refused|refused the connection|timed out|timeout|could not be resolved|backend unavailable|backend is unavailable|nicht erreichbar|verbindung abgelehnt|zeitüberschreitung|konnte nicht aufgelöst werden|ist offline)/i;

    const clearTimers = (element) => {
      const timer = timers.get(element);
      if (timer) window.clearTimeout(timer);
      timers.delete(element);
      const fadeTimer = fadeTimers.get(element);
      if (fadeTimer) window.clearTimeout(fadeTimer);
      fadeTimers.delete(element);
    };

    const schedule = (element) => {
      if (!(element instanceof HTMLElement)) return;
      clearTimers(element);
      element.classList.remove('message-auto-dismiss');
      element.style.removeProperty('display');
      const text = String(element.textContent || '').trim();
      if (element.dataset.persistent === 'true' || connectivityPattern.test(text)) return;
      const success = element.matches('.alert-success, .inline-notice.success, .test-result.success');
      const danger = element.matches('.alert-danger, .inline-notice.danger, .test-result.error');
      const delay = success ? 10000 : danger ? 30000 : 0;
      if (!delay) return;
      const timer = window.setTimeout(() => {
        element.classList.add('message-auto-dismiss');
        const fadeTimer = window.setTimeout(() => {
          element.style.display = 'none';
        }, 180);
        fadeTimers.set(element, fadeTimer);
      }, delay);
      timers.set(element, timer);
    };

    const scan = (node) => {
      if (!(node instanceof Element)) return;
      if (node.matches(selector)) schedule(node);
      node.querySelectorAll(selector).forEach(schedule);
    };

    scan(document.body);
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'childList') {
          mutation.addedNodes.forEach((node) => {
            if (node instanceof Element) scan(node);
          });
          if (mutation.target instanceof Element) {
            const message = mutation.target.closest(selector);
            if (message) schedule(message);
          }
        } else if (mutation.type === 'characterData') {
          const message = mutation.target.parentElement?.closest(selector);
          if (message) schedule(message);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    return () => {
      observer.disconnect();
      timers.forEach((timer) => window.clearTimeout(timer));
      fadeTimers.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);
}

function FullscreenLoader() {
  return (
    <div className="app-loader app-boot-loader" role="status" aria-live="polite" aria-label="Portal is loading">
      <div className="app-boot-mark" aria-hidden="true">
        <BrandMark size={54} />
      </div>
      <div className="app-boot-dots" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}

function FullscreenError({ title, text }) {
  return (
    <div className="app-loader app-error">
      <div className="app-error-card">
        <p className="eyebrow">{editionBrand()?.title || 'UPC · Ultimate Private Cloud'}</p>{/* 1.5.159: name of an edition */}
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
    </div>
  );
}

function PrivateRoute({ children, requiredRole = null }) {
  const { isAuthenticated, user, loading, setupRequired } = useAuth();

  if (loading) {
    return <FullscreenLoader text="Lädt..." />;
  }

  if (setupRequired) {
    return <Navigate to="/setup" />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" />;
  }

  // 1.5.51: "Only for me": the administrator also uses the user view.
  if (requiredRole && user?.role !== requiredRole && !(requiredRole === 'user' && isPersonalAdmin(user))) {
    return <Navigate to="/login" />;
  }

  return children;
}

export default function App() {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('__portalRefresh')) return;
    url.searchParams.delete('__portalRefresh');
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
  }, []);

  useDocumentTheme();
  useEffect(() => { installMotionWiring(); }, []);
  usePortalLanguageRuntime();
  useVisibleViewportHeight();
  useGlobalTransientMessages();
  const { setupRequired, loading, isAuthenticated, user, error } = useAuth();

  if (loading) {
    return <FullscreenLoader text="Initialisierung..." />;
  }

  // 1.4.0: 2FA required by policy but not set up – nothing else is reachable.
  if (isAuthenticated && user?.mfaSetupRequired) {
    return <Suspense fallback={<FullscreenLoader />}><MfaRequiredScreen /></Suspense>;
  }

  if (error && !isAuthenticated && error.includes('Backend')) {
    return <FullscreenError title="Backend nicht erreichbar" text={error} />;
  }

  return (
    <BrowserRouter>
      {/* 1.4.199: confirmation dialogs of the classic pages (services/confirm.js) */}
      <ConfirmHost />
      <ConnectionBanner />
      {/* 1.5.156: setup tour after sign-in (UPC); above the routes so it can move between the views */}
      <Suspense fallback={null}><OnboardingTour /></Suspense>
      {/* 1.5.158: which page this tab shows, for "Active now" of the administrators */}
      <PresenceReporter />
      <Suspense fallback={<FullscreenLoader />}>
      <Routes>
        <Route
          path="/setup"
          element={setupRequired ? <Setup /> : <Navigate to={isAuthenticated ? (homePathFor(user)) : '/login'} />}
        />

        <Route
          path="/login"
          element={
            setupRequired ?
              <Navigate to="/setup" /> :
              isAuthenticated ?
                <Navigate to={homePathFor(user)} /> :
                <Login />
          }
        />

        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/set-password" element={<SetPassword />} />
        {/* 1.5.17: admin mode tab (opened from the account menu) */}
        <Route path="/admin-mode" element={<AdminModeStart />} />

        {/* 1.5.158: start page: /board (signed in) and /board/<key> (public link) */}
        <Route path="/board" element={<HomeBoardPage />} />
        <Route path="/board/:key" element={<HomeBoardPage />} />
        <Route path="/cluster-health" element={<HomeBoardPage />} />

        <Route
          path="/dashboard"
          element={
            <PrivateRoute requiredRole="user">
              <EditionShell where="user" user={user}><UserDashboard /></EditionShell>
            </PrivateRoute>
          }
        />

        <Route
          path="/admin"
          element={
            <PrivateRoute requiredRole="admin">
              <EditionShell where="admin" user={user}><AdminDashboard /></EditionShell>
            </PrivateRoute>
          }
        />

        <Route
          path="/apps/:deploymentId/files"
          element={
            <PrivateRoute requiredRole="user">
              <AppFilesPage />
            </PrivateRoute>
          }
        />

        <Route
          path="/servers/:resourceId/files"
          element={
            <PrivateRoute requiredRole="user">
              <ServerFilesPage />
            </PrivateRoute>
          }
        />

        <Route
          path="/admin/servers/:resourceId/files"
          element={
            <PrivateRoute requiredRole="admin">
              <ServerFilesPage admin />
            </PrivateRoute>
          }
        />

        <Route
          path="/console/:resourceId"
          element={
            <PrivateRoute requiredRole="user">
              <ConsolePage />
            </PrivateRoute>
          }
        />

        <Route
          path="/"
          element={
            setupRequired ?
              <Navigate to="/setup" /> :
              isAuthenticated ?
                <Navigate to={homePathFor(user)} /> :
                <Navigate to="/login" />
          }
        />

        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
