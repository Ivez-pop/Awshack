import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/onda.css';
import App from './App';

document.body.className = 'm-text';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
