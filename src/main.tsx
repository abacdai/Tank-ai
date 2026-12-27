import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { installAntiCopyGuards } from './utils/antiCopy.ts';
import './index.css';

installAntiCopyGuards();

createRoot(document.getElementById('root')!).render(<App />);
