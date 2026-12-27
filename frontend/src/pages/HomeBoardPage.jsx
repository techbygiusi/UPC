import React, { lazy, useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import HomeBoard from '../components/homeboard/HomeBoard';
import useHomeBoard from '../components/homeboard/useHomeBoard';
import { homePathFor } from '../components/AdminModeSwitch';
import { readStoredLanguage } from '../components/LanguageSwitch';
import { useAuth } from '../context/AuthContext';
import { forgetReturnPath, rememberBoard } from '../utils/returnPath';

const ClusterHealthDisplay = lazy(() => import('./ClusterHealthDisplay'));

// 1.5.158: /board (signed in, everybody gets their own page) and /board/<key> (public link).
// With HOME_BOARD=0 both show the grid dashboard from before 1.5.158.
function Board({ shareKey, isAuthenticated, user }) {
  const navigate = useNavigate();
  const { state } = useLocation();
  const { board, error, code } = useHomeBoard(shareKey);
  const [language, setLanguage] = useState(readStoredLanguage);
  const de = language === 'de';
  useEffect(() => {
    const update = () => setLanguage(readStoredLanguage());
    window.addEventListener('portal-language-change', update);
    return () => window.removeEventListener('portal-language-change', update);
  }, []);
  useEffect(() => { document.title = de ? 'Startseite' : 'Home'; }, [de]);

  if (code === 'HOME_BOARD_OFF') return <ClusterHealthDisplay />;
  if (code === 'HOME_BOARD_LINK' && shareKey === 'open') { rememberBoard(); return <Navigate to="/login" replace />; }
  const signIn = () => { if (!isAuthenticated) rememberBoard(); navigate(isAuthenticated ? '/board' : '/login'); };
  const button = <button type="button" className="btn-secondary" onClick={signIn}>{isAuthenticated ? (de ? 'Meine Startseite' : 'My home') : (de ? 'Anmelden' : 'Sign in')}</button>;
  const from = /^\/(?:dashboard|admin)(?:[/?]|$)/.test(state?.from || '') ? state.from : homePathFor(user);
  const back = <button type="button" className="btn-secondary" onClick={() => navigate(from)}>{de ? 'Zum Portal' : 'To the portal'}</button>;
  if (!board) {
    return (
      <div className="hb-boot" data-no-i18n="true">
        {code ? <><strong>{de ? 'Link nicht aktiv' : 'Link not active'}</strong><span>{de ? 'Dieser Link wird nicht (mehr) geteilt.' : 'This link is not shared (any more).'}</span>{button}</>
          : error ? <span>{error}</span> : <span>{de ? 'Wird geladen…' : 'Loading…'}</span>}
      </div>
    );
  }
  return <HomeBoard board={board} language={language} action={shareKey ? button : back} />;
}

export default function HomeBoardPage() {
  const { key = '' } = useParams();
  const { isAuthenticated, user } = useAuth();
  useEffect(() => { if (isAuthenticated) forgetReturnPath(); }, [isAuthenticated]);
  // without a session /board asks for the open page (CUSTOM_DASHBOARD_OPEN=true) and otherwise leads to the sign-in
  const shareKey = key || (isAuthenticated ? '' : 'open');
  return <Board key={shareKey} shareKey={shareKey} isAuthenticated={isAuthenticated} user={user} />;
}
