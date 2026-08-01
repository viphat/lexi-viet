import { createRoot } from 'react-dom/client';
import { DashboardApp } from './App';
import '../shared/blue-horizon.css';
import './style.css';

createRoot(document.getElementById('root')!).render(<DashboardApp />);
