import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initTauriWindowBridge } from './tauri-bridge';
import App from './App';
import './index.css';

void initTauriWindowBridge().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
