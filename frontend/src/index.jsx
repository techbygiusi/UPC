import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AuthProvider } from './context/AuthContext';
import './styles/globals.css';
import './styles/selfhosted.css';
import './styles/theme-fonts.css'; // 1.5.127
import './styles/theme-effects.css'; // 1.5.127
import './styles/theme-ui.css'; // 1.5.127
import './styles/serverDetail.css';
import './styles/pageLayout.css'; // 1.5.153
import './styles/appStore.css'; // 1.5.158: App Store showcase
import { installCommandCopy } from './services/copyCommands';
import { installTabScroll } from './utils/tabScroll'; // 1.5.153: tab bars on phones
import { detectEdition } from './editions'; // 1.5.141: brand of an edition before sign-in
import { installThemedFavicon } from './utils/brandIcon'; // 1.5.158: tab icon in the theme colours

installCommandCopy();
installTabScroll();
detectEdition();
installThemedFavicon();

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </React.StrictMode>
);
