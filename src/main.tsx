import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { loadExperiences } from './features/auction/experiences/registry';

// Experiences load first (each one isolated, so a broken folder can't blank the app).
loadExperiences().finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
});
