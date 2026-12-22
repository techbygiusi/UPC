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
import { installCommandCopy } from './services/copyCommands';

installCommandCopy();

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </React.StrictMode>
);
