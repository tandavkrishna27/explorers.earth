import { createRoot } from 'react-dom/client';
import { AdminApp } from './routes';
import './admin.css';

createRoot(document.getElementById('admin')!).render(<AdminApp />);
