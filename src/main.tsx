import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import { HccVideoPlayerModule } from './modules/video-player';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <div className="h-full"><HccVideoPlayerModule /></div>
  </React.StrictMode>,
);
