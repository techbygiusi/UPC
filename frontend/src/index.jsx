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
import { installCommandCopy } from './services/copyCommands';
import { installTabScroll } from './utils/tabScroll'; // 1.5.153: tab bars on phones
import { detectEdition } from './editions'; // 1.5.141: brand of an edition before sign-in

installCommandCopy();
installTabScroll();
detectEdition();

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </React.StrictMode>
);
