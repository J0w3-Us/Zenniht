// Must stay first: it initializes crypto.randomUUID before imported modules use it.
import './lib/polyfills';
import '@fontsource-variable/geist';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ZenitPage } from './pages/ZenitPage';
import './index.css';

const requestedPath = window.location.pathname.replace(/\/+$/, '') || '/';
if (requestedPath !== '/zenit') {
  window.history.replaceState(
    null,
    '',
    `/zenit${window.location.search}${window.location.hash}`,
  );
}

document.documentElement.lang = 'es';
document.documentElement.classList.add('dark');
document.title = 'ZENIT | Asistente de Inventario';

const root = createRoot(document.getElementById('root')!);
root.render(
  <StrictMode>
    <ErrorBoundary>
      <ZenitPage />
    </ErrorBoundary>
  </StrictMode>,
);
