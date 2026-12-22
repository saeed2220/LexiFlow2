import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './styles/fonts.ts';
import './index.css';

if (
  'serviceWorker' in navigator &&
  (window.location.protocol === 'http:' ||
    window.location.protocol === 'https:')
) {
  registerSW({immediate: true});
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
