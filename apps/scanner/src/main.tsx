import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@cep/ui/styles.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// Offline app shell. Not covered by automated tests.
if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('./sw.js');
