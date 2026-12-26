import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App, ErrorBoundary } from './App';
import { AuthProvider } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import './styles.css';

createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><AuthProvider><ThemeProvider><BrowserRouter><App/></BrowserRouter></ThemeProvider></AuthProvider></ErrorBoundary></StrictMode>);
