import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { ArrowRight, Compass, History, Moon, ShoppingBasket, Sparkles, Sun, UserRound, UtensilsCrossed } from 'lucide-react';
import { Link, NavLink, Outlet, Route, Routes } from 'react-router-dom';
import { useAuth } from './contexts/AuthContext';
import { useTheme } from './contexts/ThemeContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { Notice } from './components/Notice';
import { api } from './lib/api';
import { AuthPage, CartPage, CheckoutPage, HistoryPage, LandingPage, MenuPage, OrderPage, ProfilePage, RestaurantsPage } from './pages/CommercePages';
import { ChatPage } from './pages/ChatPage';

export function App() {
  return <Routes>
    <Route path="/" element={<PublicShell/>}><Route index element={<LandingPage/>}/><Route path="login" element={<AuthPage mode="login"/>}/><Route path="signup" element={<AuthPage mode="signup"/>}/></Route>
    <Route element={<ProtectedRoute/>}><Route element={<AppShell/>}>
      <Route path="chat" element={<ChatPage/>}/><Route path="chat/:conversationId" element={<ChatPage/>}/><Route path="restaurants" element={<RestaurantsPage/>}/><Route path="restaurants/:id" element={<MenuPage/>}/><Route path="cart" element={<CartPage/>}/><Route path="checkout" element={<CheckoutPage/>}/><Route path="orders/:orderId" element={<OrderPage/>}/><Route path="history" element={<HistoryPage/>}/><Route path="profile" element={<ProfilePage/>}/>
    </Route></Route>
    <Route path="*" element={<NotFound/>}/>
  </Routes>;
}

function PublicShell() {
  const { token } = useAuth();
  return <><header className="public-header"><Brand/><nav className="public-links"><Link to="/restaurants">Discover</Link><a href="#how">How it works</a></nav><div className="public-actions"><ThemeToggle/><Link className="public-login" to={token ? '/chat' : '/login'}>{token ? 'Open Genie' : 'Sign in'}</Link><Link className="button-primary button-small" to={token ? '/chat' : '/signup'}>{token ? 'Start a chat' : 'Get started'} <ArrowRight size={15}/></Link></div></header><main className="public-main"><Outlet/></main><footer className="site-footer"><Brand/><span>Food that feels like you.</span><span>Thoughtful choices, checked server-side.</span></footer></>;
}

function AppShell() {
  const { token, profile, signOut } = useAuth();
  const [cartCount, setCartCount] = useState(0);
  async function refreshCart() { if (!token) { setCartCount(0); return; } try { setCartCount((await api.cart(token)).itemCount); } catch { setCartCount(0); } }
  useEffect(() => {
    void refreshCart();
    const handle = () => { void refreshCart(); };
    window.addEventListener('twiggy:cart-updated', handle);
    return () => window.removeEventListener('twiggy:cart-updated', handle);
  }, [token]);
  return <div className="app-shell"><header className="app-header"><Link to="/chat" className="brand-link"><Brand/></Link><nav className="main-nav"><MainLink to="/chat" icon={<Sparkles size={16}/>} label="Genie"/><MainLink to="/restaurants" icon={<Compass size={16}/>} label="Discover"/><MainLink to="/history" icon={<History size={16}/>} label="History"/></nav><div className="header-actions"><span className="city-tag"><span className="city-dot"/>{profile?.city || 'Your city'}</span><ThemeToggle/><Link to="/cart" className="cart-nav" aria-label={`Cart, ${cartCount} items`}><ShoppingBasket size={18}/><span>Cart</span>{cartCount > 0 && <b>{cartCount > 99 ? '99+' : cartCount}</b>}</Link><Link to="/profile" className="profile-nav" aria-label="Profile"><UserRound size={17}/></Link><button className="logout-button" onClick={signOut}>Sign out</button></div></header><main className="shell-main"><Outlet/></main><nav className="mobile-nav"><MobileLink to="/chat" icon={<Sparkles size={18}/>} label="Genie"/><MobileLink to="/restaurants" icon={<Compass size={18}/>} label="Discover"/><MobileLink to="/cart" icon={<ShoppingBasket size={18}/>} label="Cart"/><MobileLink to="/history" icon={<History size={18}/>} label="History"/></nav></div>;
}

function Brand() { return <span className="brand"><span className="brand-icon"><Sparkles size={17}/></span><span>Twiggy<span className="brand-genie">Genie</span></span></span>; }
function MainLink({ to, icon, label }: { to: string; icon: ReactNode; label: string }) { return <NavLink to={to} className={({ isActive }) => `main-nav-link ${isActive ? 'active' : ''}`}>{icon}{label}</NavLink>; }
function MobileLink({ to, icon, label }: { to: string; icon: ReactNode; label: string }) { return <NavLink to={to} className={({ isActive }) => `mobile-nav-link ${isActive ? 'active' : ''}`}>{icon}<span>{label}</span></NavLink>; }
function ThemeToggle() { const { dark, toggle } = useTheme(); return <button className="theme-toggle" onClick={toggle} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} title={dark ? 'Light theme' : 'Dark theme'}>{dark ? <Sun size={17}/> : <Moon size={17}/>}</button>; }

function NotFound() { return <div className="not-found"><div className="empty-illustration"><UtensilsCrossed size={23}/></div><p className="eyebrow">WRONG TABLE</p><h1>That page wandered off.</h1><Link to="/" className="button-primary">Back home <ArrowRight size={16}/></Link></div>; }

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('Twiggy Genie frontend error', error.name, info.componentStack?.slice(0, 300)); }
  render() { return this.state.failed ? <div className="error-boundary"><Notice kind="error"><strong>Something went wrong.</strong><br/>Your order data hasn’t been changed by this screen.</Notice><button className="button-secondary" onClick={() => { this.setState({ failed: false }); window.location.assign('/'); }}>Return home</button></div> : this.props.children; }
}
