import { refreshFeatureFlags } from './features.js';
import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/geist/latin-400.css';
import '@fontsource/geist/latin-500.css';
import '@fontsource/geist/latin-600.css';
import '@fontsource/geist/latin-700.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import Root from './Root.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';
import './brand/terra-historica/terra-historica.css';
import './styles.css';
import './site/site.css';

refreshFeatureFlags().then(() => createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary><Root /></ErrorBoundary>
  </React.StrictMode>
));
