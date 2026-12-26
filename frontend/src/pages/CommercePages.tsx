import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, ArrowUpRight, Check, ChevronDown, Clock3, Compass, Filter, LoaderCircle, MapPin, Minus, Plus, ReceiptText, Search, ShieldCheck, Sparkles, Star, Trash2, Utensils, X } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import type { Allergen, Cart, ConversationSummary, Diet, Dish, Order, OrderPreview, ProfileDraft, Restaurant } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { DishCard, RestaurantCards } from '../components/FoodCards';
import { Notice } from '../components/Notice';

export function LandingPage() {
  const [featured, setFeatured] = useState<Restaurant[]>([]);
  useEffect(() => { api.restaurants({ open: true, minRating: 4 }).then(result => setFeatured(result.restaurants.slice(0, 3))).catch(() => undefined); }, []);
  return <div className="landing-page">
    <section className="hero-section"><div className="hero-copy"><p className="eyebrow hero-eyebrow"><span className="hero-spark"><Sparkles size={14}/></span> A more thoughtful way to order</p><h1>Good food.<br/><em>Good to you.</em></h1><p className="hero-lede">Meet your food companion that listens to your cravings, learns your preferences and finds the meal that feels right.</p><div className="hero-actions"><Link to="/chat" className="button-primary">Talk to Genie <ArrowRight size={17}/></Link><Link to="/restaurants" className="button-secondary">Explore restaurants <Compass size={16}/></Link></div><div className="hero-proof"><span><ShieldCheck size={15}/> Preferences checked by the server</span><span className="proof-divider"/><span><Sparkles size={14}/> Real menus, real totals</span></div></div>
      <div className="hero-art" aria-label="Illustration of a meal and a sparkle"><div className="hero-disc disc-back"/><div className="hero-disc disc-front"><div className="plate-rim"><div className="plate-food"><span className="food-leaf leaf-a"/><span className="food-leaf leaf-b"/><span className="food-slice slice-a"/><span className="food-slice slice-b"/><span className="food-seed seed-a"/><span className="food-seed seed-b"/><span className="food-seed seed-c"/></div></div></div><div className="hero-floating-note note-rating"><Star size={15} fill="currentColor"/><span>Picked for your taste</span></div><div className="hero-floating-note note-diet"><LeafTiny/><span>Preferences first</span></div><div className="hero-orbit orbit-large"/><span className="hero-sparkle sparkle-one">✦</span><span className="hero-sparkle sparkle-two">✧</span></div>
    </section>
    <section id="how" className="how-section"><div><p className="eyebrow">A better bite, in three steps</p><h2>From “hmm” to <em>mmm.</em></h2></div><div className="how-grid"><HowStep number="01" title="Tell Genie what you’re in the mood for" text="A craving, a budget, a dietary preference — say it naturally."/><HowStep number="02" title="Find something that fits" text="Explore real restaurants and menus with your preferences in mind."/><HowStep number="03" title="Review. Confirm. Enjoy." text="See the real cart total, then place your order only when you’re ready."/></div></section>
    <section className="featured-section"><div className="section-heading"><div><p className="eyebrow">A few local favorites</p><h2>Good things nearby</h2></div><Link to="/restaurants" className="text-link">See all restaurants <ArrowUpRight size={15}/></Link></div>{featured.length ? <RestaurantCards rows={featured}/> : <div className="landing-empty"><Utensils size={20}/> Explore restaurants to see what’s open in your city.</div>}</section>
  </div>;
}

export function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { setSession, token } = useAuth();
  const navigate = useNavigate();
  const evalEnabled = import.meta.env.VITE_ENABLE_EVAL_LOGIN === 'true';
  const [profile, setProfile] = useState<{ diet: Diet; city: string; allergens: Allergen[]; budget: string }>({ diet: 'veg', city: 'Bengaluru', allergens: [], budget: '' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (token) return <div className="auth-page"><div className="auth-card"><div className="auth-mark"><Sparkles/></div><p className="eyebrow">SESSION ACTIVE</p><h1>Welcome back.</h1><p className="muted">Your Genie is ready when you are.</p><Link to="/chat" className="button-primary full-button">Go to Genie <ArrowRight size={16}/></Link></div></div>;
  const useSession = (result: { token: string; profile: { diet: Diet; city: string; allergens: Allergen[]; defaultBudget?: number; email?: string; name?: string; deliveryAddress?: ProfileDraft['deliveryAddress'] } }) => {
    setSession(result.token, { diet: result.profile.diet, city: result.profile.city, allergens: result.profile.allergens, budget: result.profile.defaultBudget, email: result.profile.email, name: result.profile.name, deliveryAddress: result.profile.deliveryAddress });
    navigate('/chat');
  };
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      if (mode === 'login') useSession(await api.login(email, password));
      else useSession(await api.signup({ email, password, name, diet: profile.diet, city: profile.city.trim(), allergens: profile.allergens, ...(profile.budget ? { defaultBudget: Number(profile.budget) } : {}) }));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not complete account sign-in.'); }
    finally { setBusy(false); }
  }
  async function evalSession(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { const result = await api.devToken({ diet: profile.diet, city: profile.city.trim(), allergens: profile.allergens, ...(profile.budget ? { budget: Number(profile.budget) } : {}) }); setSession(result.token, { diet: profile.diet, city: profile.city.trim(), allergens: profile.allergens, ...(profile.budget ? { budget: Number(profile.budget) } : {}) }); navigate('/chat'); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not start evaluation session.'); }
    finally { setBusy(false); }
  }
  return <div className="auth-page"><div className="auth-card"><div className="auth-mark"><Sparkles size={22}/></div><p className="eyebrow">{mode === 'login' ? 'YOUR TABLE IS WAITING' : 'MAKE ROOM FOR GOOD FOOD'}</p><h1>{mode === 'login' ? 'Welcome back.' : 'Let’s get to know you.'}</h1><p className="muted">{mode === 'login' ? 'Sign in to pick up where your cravings left off.' : 'Create your account and tell Genie what works for you.'}</p>
    <form className="stack-form" onSubmit={submit}>
      {mode === 'signup' && <label>Your name<input value={name} onChange={event => setName(event.target.value)} required maxLength={80} autoComplete="name"/></label>}
      <label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} required maxLength={254} autoComplete="email"/></label>
      <label>Password<input type="password" value={password} onChange={event => setPassword(event.target.value)} required minLength={mode === 'signup' ? 10 : 1} maxLength={128} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}/>{mode === 'signup' && <small>Use at least 10 characters.</small>}</label>
      {mode === 'signup' && <><label>Dietary preference<select value={profile.diet} onChange={event => setProfile({ ...profile, diet: event.target.value as Diet })}><option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">No preference</option></select></label><label>City<input value={profile.city} onChange={event => setProfile({ ...profile, city: event.target.value })} required maxLength={80}/></label><label>Default budget (INR, optional)<input type="number" min="1" max="100000" value={profile.budget} onChange={event => setProfile({ ...profile, budget: event.target.value })} placeholder="500"/></label><fieldset><legend>Allergens to avoid</legend><div className="allergen-options">{allergenOptions.map(item => <label key={item.value} className="check-option"><input type="checkbox" checked={profile.allergens.includes(item.value)} onChange={() => setProfile({ ...profile, allergens: profile.allergens.includes(item.value) ? profile.allergens.filter(value => value !== item.value) : [...profile.allergens, item.value] })}/><span>{item.label}</span></label>)}</div></fieldset></>}
      {error && <Notice kind="error">{error}</Notice>}<button className="button-primary full-button" type="submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17}/> : null}{mode === 'login' ? 'Sign in' : 'Create account'} <ArrowRight size={16}/></button>
    </form>
    {evalEnabled && <form className="stack-form eval-form" onSubmit={evalSession}><Notice kind="info"><strong>Evaluation only.</strong> Creates a temporary user through the development-only token endpoint.</Notice><button className="button-secondary full-button" type="submit" disabled={busy}>Start evaluation session</button></form>}
    <p className="auth-switch">{mode === 'login' ? 'New to Twiggy Genie?' : 'Already have an account?'} <Link to={mode === 'login' ? '/signup' : '/login'}>{mode === 'login' ? 'Create an account' : 'Sign in'}</Link></p>
  </div></div>;
}
export function RestaurantsPage() {
  const { profile } = useAuth();
  const [city, setCity] = useState(profile?.city ?? '');
  const [cuisine, setCuisine] = useState('');
  const [rating, setRating] = useState('');
  const [open, setOpen] = useState(true);
  const [rows, setRows] = useState<Restaurant[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [searchKey, setSearchKey] = useState(0);
  useEffect(() => { let active = true; setBusy(true); setError(''); api.restaurants({ city: city.trim() || undefined, cuisine: cuisine.trim() || undefined, open, minRating: rating ? Number(rating) : undefined }).then(result => { if (active) setRows(result.restaurants); }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Restaurants could not be loaded.'); }).finally(() => { if (active) setBusy(false); }); return () => { active = false; }; }, [searchKey]);
  function submit(event: FormEvent) { event.preventDefault(); setSearchKey(value => value + 1); }
  return <div className="page-wrap"><PageTitle kicker="FIND YOUR NEXT FAVORITE" title="A good meal is close." text="Browse real restaurants, then take a closer look at the menu."/>
    <form className="filter-bar" onSubmit={submit}><label className="filter-search"><Search size={17}/><input aria-label="City" placeholder="City" value={city} onChange={event => setCity(event.target.value)}/></label><label className="filter-search"><Utensils size={16}/><input aria-label="Cuisine" placeholder="Cuisine" value={cuisine} onChange={event => setCuisine(event.target.value)}/></label><label className="filter-select"><Star size={16}/><select aria-label="Minimum rating" value={rating} onChange={event => setRating(event.target.value)}><option value="">Any rating</option><option value="4">4.0+</option><option value="4.5">4.5+</option></select><ChevronDown size={14}/></label><label className="open-switch"><input type="checkbox" checked={open} onChange={event => setOpen(event.target.checked)}/> Open now</label><button className="button-primary filter-submit" type="submit"><Filter size={15}/> Find places</button></form>
    <div className="results-row"><span>{busy ? 'Looking around…' : `${rows.length} ${rows.length === 1 ? 'place' : 'places'} found`}</span><span className="muted"><MapPin size={14}/>{city || 'All cities'}</span></div>
    {error && <Notice kind="error">{error}</Notice>}{busy ? <CardSkeleton/> : rows.length ? <RestaurantCards rows={rows}/> : <EmptyState title="No places found" text="Try another city, cuisine or rating."/>}
  </div>;
}

export function MenuPage() {
  const { id = '' } = useParams();
  const { token } = useAuth();
  const [menu, setMenu] = useState<{ restaurant: Restaurant; dishes: Dish[] } | null>(null);
  const [busy, setBusy] = useState(true);
  const [adding, setAdding] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => { let active = true; setBusy(true); api.menu(id).then(result => { if (active) setMenu(result); }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Menu could not be loaded.'); }).finally(() => { if (active) setBusy(false); }); return () => { active = false; }; }, [id]);
  async function add(dish: Dish) { if (!token) return; setAdding(dish.id); setError(''); setNotice(''); try { await api.addToCart(token, dish.id); window.dispatchEvent(new Event('twiggy:cart-updated')); setNotice(`${dish.name} added to your cart.`); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not add this dish.'); } finally { setAdding(''); } }
  if (busy) return <div className="page-wrap"><CardSkeleton/></div>;
  if (!menu) return <div className="page-wrap"><Notice kind="error">{error || 'Restaurant not found.'}</Notice><Link to="/restaurants" className="text-link">Back to restaurants</Link></div>;
  return <div className="page-wrap"><Link to="/restaurants" className="back-link">← All restaurants</Link><div className="menu-hero"><div className="menu-hero-art"><Utensils size={36}/><span>{menu.restaurant.id}</span></div><div className="menu-hero-copy"><p className="eyebrow">{menu.restaurant.cuisine} · {menu.restaurant.city}</p><h1>{menu.restaurant.name}</h1><p>{menu.restaurant.description}</p><div className="restaurant-meta"><span><Star size={14} fill="currentColor"/>{menu.restaurant.rating.toFixed(1)}</span><span className={menu.restaurant.is_open ? 'status-open' : 'status-closed'}><i/>{menu.restaurant.is_open ? 'Open now' : 'Closed'}</span><span><Clock3 size={14}/>{menu.restaurant.open_hours}</span></div></div></div>
    <div className="section-heading menu-list-heading"><div><p className="eyebrow">MADE TO ORDER</p><h2>On the menu <span className="count-pill">{menu.dishes.length}</span></h2></div></div><Notice>Diet and allergen details below come from the menu data. No dish is marked “allergen safe”; the server checks your profile when you add an item.</Notice>{notice && <Notice kind="success">{notice}</Notice>}{error && <Notice kind="error">{error}</Notice>}<div className="dish-list">{menu.dishes.map(dish => <DishCard key={dish.id} dish={dish} onAdd={add} busy={adding === dish.id} disabled={!menu.restaurant.is_open}/>)}</div>
  </div>;
}

export function CartPage() {
  const { token } = useAuth();
  const [cart, setCart] = useState<Cart | null>(null);
  const [busy, setBusy] = useState(true);
  const [working, setWorking] = useState('');
  const [error, setError] = useState('');
  const navigate = useNavigate();
  async function load() { if (!token) return; setError(''); try { setCart(await api.cart(token)); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Cart could not be loaded.'); } finally { setBusy(false); } }
  useEffect(() => { void load(); }, [token]);
  async function quantity(dishId: string, next: number) { if (!token) return; setWorking(dishId); setError(''); try { setCart(await api.setCartQuantity(token, dishId, next)); window.dispatchEvent(new Event('twiggy:cart-updated')); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update quantity.'); await load(); } finally { setWorking(''); } }
  async function remove(dishId: string) { if (!token) return; setWorking(dishId); try { setCart(await api.removeFromCart(token, dishId)); window.dispatchEvent(new Event('twiggy:cart-updated')); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not remove that item.'); } finally { setWorking(''); } }
  if (busy) return <div className="page-wrap"><CardSkeleton/></div>;
  if (!cart?.items.length) return <div className="page-wrap"><PageTitle kicker="YOUR ORDER SO FAR" title="Your cart is taking a breather." text="Find a dish that sounds right and it’ll be waiting here."/><EmptyState title="Nothing on the table yet" text="Your cart will show current server-calculated prices and totals."/><Link to="/restaurants" className="button-primary">Find a restaurant <ArrowRight size={16}/></Link></div>;
  return <div className="page-wrap"><PageTitle kicker="YOUR ORDER SO FAR" title="A little something good." text="Prices and totals are calculated by the server."/>{error && <Notice kind="error">{error}</Notice>}<div className="checkout-layout"><div className="cart-lines">{cart.items.map(item => <article key={item.dishId} className="cart-line"><div className="cart-line-art"><Utensils size={19}/></div><div className="cart-line-main"><h3>{item.name}</h3><p>₹{item.unitPrice} each · line total ₹{item.lineTotal}</p><div className="quantity-control"><button aria-label={`Decrease ${item.name}`} onClick={() => void quantity(item.dishId, item.quantity - 1)} disabled={working === item.dishId}><Minus size={14}/></button><span>{item.quantity}</span><button aria-label={`Increase ${item.name}`} onClick={() => void quantity(item.dishId, item.quantity + 1)} disabled={working === item.dishId || item.quantity >= 99}><Plus size={14}/></button></div></div><strong className="price">₹{item.lineTotal.toLocaleString('en-IN')}</strong><button className="icon-button remove-button" aria-label={`Remove ${item.name}`} onClick={() => void remove(item.dishId)} disabled={working === item.dishId}><Trash2 size={16}/></button></article>)}</div><aside className="summary-card"><p className="eyebrow">ORDER SUMMARY</p><div className="summary-row"><span>{cart.itemCount} items</span><span>₹{cart.subtotal.toLocaleString('en-IN')}</span></div><div className="summary-row summary-total"><strong>Total</strong><strong>₹{cart.total.toLocaleString('en-IN')}</strong></div><p className="muted tiny">The final amount is revalidated in your order preview.</p><button className="button-primary full-button" onClick={() => navigate('/checkout')}>Review order <ArrowRight size={16}/></button><button className="button-quiet full-button" onClick={async () => { await api.clearCart(token!); setCart(await api.cart(token!)); window.dispatchEvent(new Event('twiggy:cart-updated')); }}>Clear cart</button></aside></div></div>;
}

export function CheckoutPage() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [confirmedHigh, setConfirmedHigh] = useState(false);
  const [error, setError] = useState('');
  async function makePreview() { if (!token) return; setLoading(true); setError(''); setConfirmedHigh(false); try { setPreview(await api.previewOrder(token)); } catch (reason) { setPreview(null); const apiError = reason as ApiError; if (apiError.code === 'ADDRESS_REQUIRED') setError('Your profile has no delivery address. Login/profile management is not available yet. Add an address in your profile before reviewing this order, or ask Genie to preview with an address in chat.'); else setError(reason instanceof Error ? reason.message : 'Could not preview this order.'); } finally { setLoading(false); } }
  useEffect(() => { void makePreview(); }, [token]);
  async function place() { if (!token || !preview || (preview.requiresRenewedConfirmation && !confirmedHigh)) return; setPlacing(true); setError(''); try { const result = await api.placeOrder(token, preview.confirmationId, preview.requiresRenewedConfirmation); window.dispatchEvent(new Event('twiggy:cart-updated')); navigate(`/orders/${result.order.id}`, { state: { justPlaced: true } }); } catch (reason) { setError(reason instanceof Error ? reason.message : 'The order could not be placed.'); setPreview(null); } finally { setPlacing(false); } }
  return <div className="page-wrap narrow-page"><Link to="/cart" className="back-link">← Back to cart</Link><PageTitle kicker="ONE LAST LOOK" title="Review your order." text="This preview uses the current menu prices and server checks."/>
    {loading && <div className="loading-inline"><LoaderCircle className="spin"/> Calculating your order preview…</div>}{error && <Notice kind="error">{error}</Notice>}{!preview && !loading && <button className="button-secondary" onClick={() => void makePreview()}>Try preview again <ArrowRight size={16}/></button>}
    {preview && <div className="preview-card"><div className="preview-heading"><div className="confirm-icon"><ReceiptText size={18}/></div><div><p className="eyebrow">SERVER-CALCULATED PREVIEW</p><h2>Here’s the real total.</h2></div><span className="expires-note"><Clock3 size={14}/> Expires {new Date(preview.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></div><div className="preview-lines">{preview.items.map(item => <div className="preview-line" key={item.dishId}><span><b>{item.quantity}×</b> {item.name}</span><strong>₹{item.lineTotal.toLocaleString('en-IN')}</strong></div>)}</div><div className="summary-row summary-total"><strong>Total due</strong><strong className="preview-total">₹{preview.total.toLocaleString('en-IN')}</strong></div>
      {preview.requiresRenewedConfirmation && <label className="high-confirm-check"><input type="checkbox" checked={confirmedHigh} onChange={event => setConfirmedHigh(event.target.checked)}/><span>I have reviewed and explicitly confirm this order total above ₹2,000.</span></label>}
      <div className="preview-actions"><button className="button-primary full-button" onClick={() => void place()} disabled={placing || (preview.requiresRenewedConfirmation && !confirmedHigh)}>{placing ? <LoaderCircle className="spin" size={17}/> : <Check size={17}/>}Confirm and place order</button><Link className="button-quiet full-button centered" to="/cart">Keep editing my cart</Link></div><p className="checkout-safety"><ShieldCheck size={15}/> Your order is not placed until you press the confirmation button.</p>
    </div>}
  </div>;
}

export function OrderPage() {
  const { orderId = '' } = useParams();
  const { token } = useAuth();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  useEffect(() => { let active = true; setBusy(true); api.order(token!, orderId).then(result => { if (active) setOrder(result.order); }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Order not found.'); }).finally(() => { if (active) setBusy(false); }); return () => { active = false; }; }, [orderId, token]);
  async function cancel() { if (!order) return; setCancelling(true); setError(''); try { setOrder((await api.cancelOrder(token!, order.id)).order); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Order could not be cancelled.'); } finally { setCancelling(false); } }
  if (busy) return <div className="page-wrap"><CardSkeleton/></div>;
  if (!order) return <div className="page-wrap"><Notice kind="error">{error || 'Order not found.'}</Notice><Link to="/chat" className="button-primary">Return to Genie <ArrowRight size={16}/></Link></div>;
  const status = order.status.toLowerCase().replaceAll('_', ' ');
  return <div className="page-wrap narrow-page"><div className="order-status-hero"><div className="order-status-icon"><Check size={25}/></div><p className="eyebrow">ORDER {order.id.slice(-6).toUpperCase()}</p><h1>{order.status === 'CANCELLED' ? 'Order cancelled.' : 'Order is on its way.'}</h1><p className="muted">Current status: <strong className="capitalize">{status}</strong></p>{order.estimatedDeliveryAt && <p className="eta-line"><Clock3 size={16}/> Estimated delivery {new Date(order.estimatedDeliveryAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>}</div>{error && <Notice kind="error">{error}</Notice>}<div className="order-detail-card"><div className="section-heading"><div><p className="eyebrow">ORDER DETAILS</p><h2>Your order</h2></div><span className="status-chip">{status}</span></div>{order.items?.map(item => <div className="preview-line" key={item.dishId}><span><b>{item.quantity}×</b> {item.name}</span><strong>₹{item.lineTotal.toLocaleString('en-IN')}</strong></div>)}<div className="summary-row summary-total"><strong>Total</strong><strong>₹{order.total.toLocaleString('en-IN')}</strong></div>{order.deliveryAddress && <p className="delivery-address"><MapPin size={15}/>{order.deliveryAddress.line1}{order.deliveryAddress.line2 ? `, ${order.deliveryAddress.line2}` : ''}, {order.deliveryAddress.city}</p>}{['PLACED', 'ACCEPTED'].includes(order.status) && <button className="button-danger" disabled={cancelling} onClick={() => void cancel()}>{cancelling ? <LoaderCircle className="spin" size={15}/> : <X size={15}/>}Cancel order</button>}</div><Link to="/chat" className="button-secondary">Back to Genie <ArrowRight size={16}/></Link></div>;
}

export function HistoryPage() {
  const { token } = useAuth();
  const [rows, setRows] = useState<ConversationSummary[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => { let active = true; api.conversations(token!).then(result => { if (active) setRows(result.conversations); }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'History could not be loaded.'); }).finally(() => { if (active) setBusy(false); }); return () => { active = false; }; }, [token]);
  return <div className="page-wrap"><PageTitle kicker="YOUR RECENT CRAVINGS" title="Conversations." text="Pick up a food search or order conversation where you left off."/>{error && <Notice kind="error">{error}</Notice>}{busy ? <CardSkeleton/> : rows.length ? <div className="history-list">{rows.map(row => <Link key={row.id} to={`/chat/${row.id}`} className="history-card"><div className="history-icon"><Sparkles size={17}/></div><div className="history-copy"><h3>{row.title || 'Food conversation'}</h3><p>{row.messageCount} messages · {new Date(row.lastActivityAt).toLocaleString()}</p></div><ArrowUpRight size={18}/></Link>)}</div> : <EmptyState title="Your next conversation starts here" text="Ask Genie to find a dish or restaurant that fits." action={<Link to="/chat" className="text-link">Start a chat <ArrowRight size={15}/></Link>}/>}</div>;
}

export function ProfilePage() {
  const { token, profile: sessionProfile, setSession } = useAuth();
  const [draft, setDraft] = useState<ProfileDraft | null>(sessionProfile);
  const [name, setName] = useState(sessionProfile?.name ?? '');
  const [line1, setLine1] = useState(sessionProfile?.deliveryAddress?.line1 ?? '');
  const [line2, setLine2] = useState(sessionProfile?.deliveryAddress?.line2 ?? '');
  const [postalCode, setPostalCode] = useState(sessionProfile?.deliveryAddress?.postalCode ?? '');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => { let active = true; api.profile(token!).then(({ profile: value }) => { if (!active) return; const next = { diet: value.diet, city: value.city, allergens: value.allergens, budget: value.defaultBudget, email: value.email, name: value.name, deliveryAddress: value.deliveryAddress }; setDraft(next); setName(value.name); setLine1(value.deliveryAddress?.line1 ?? ''); setLine2(value.deliveryAddress?.line2 ?? ''); setPostalCode(value.deliveryAddress?.postalCode ?? ''); }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Profile could not be loaded.'); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [token]);
  async function save(event: FormEvent) { event.preventDefault(); if (!draft) return; setBusy(true); setError(''); setSaved(false); try { const { profile: value } = await api.updateProfile(token!, { name: name.trim(), diet: draft.diet, city: draft.city.trim(), allergens: draft.allergens, defaultBudget: draft.budget ? Number(draft.budget) : null, deliveryAddress: line1.trim() ? { line1: line1.trim(), ...(line2.trim() ? { line2: line2.trim() } : {}), city: draft.city.trim(), ...(postalCode.trim() ? { postalCode: postalCode.trim() } : {}) } : null }); const next = { diet: value.diet, city: value.city, allergens: value.allergens, budget: value.defaultBudget, email: value.email, name: value.name, deliveryAddress: value.deliveryAddress }; setDraft(next); setSession(token!, next); setSaved(true); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Profile could not be saved.'); } finally { setBusy(false); } }
  return <div className="page-wrap narrow-page"><PageTitle kicker="YOUR PREFERENCES" title="What feels right for you." text="Genie uses these preferences to guide suggestions. The backend checks every cart action."/>
    {loading ? <CardSkeleton/> : draft ? <form className="profile-card stack-form" onSubmit={save}><div className="profile-card-head"><div className="profile-symbol"><Sparkles size={18}/></div><div><p className="eyebrow">YOUR ACCOUNT</p><h2>Your table, your way</h2></div></div><ProfileValue label="Email" value={draft.email ?? 'Account email'}/><label>Name<input value={name} onChange={event => setName(event.target.value)} required maxLength={80}/></label><label>Dietary preference<select value={draft.diet} onChange={event => setDraft({ ...draft, diet: event.target.value as Diet })}><option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">No preference</option></select></label><label>City<input value={draft.city} onChange={event => setDraft({ ...draft, city: event.target.value })} required maxLength={80}/></label><label>Default budget (INR)<input type="number" min="1" max="100000" value={draft.budget ?? ''} onChange={event => setDraft({ ...draft, budget: event.target.value ? Number(event.target.value) : undefined })}/></label><fieldset><legend>Allergens to avoid</legend><div className="allergen-options">{allergenOptions.map(item => <label key={item.value} className="check-option"><input type="checkbox" checked={draft.allergens.includes(item.value)} onChange={() => setDraft({ ...draft, allergens: draft.allergens.includes(item.value) ? draft.allergens.filter(value => value !== item.value) : [...draft.allergens, item.value] })}/><span>{item.label}</span></label>)}</div></fieldset><label>Delivery address<input value={line1} onChange={event => setLine1(event.target.value)} maxLength={200} placeholder="Address line 1"/></label><label>Address details<input value={line2} onChange={event => setLine2(event.target.value)} maxLength={200} placeholder="Apartment, floor (optional)"/></label><label>Postal code<input value={postalCode} onChange={event => setPostalCode(event.target.value)} maxLength={20}/></label>{error && <Notice kind="error">{error}</Notice>}{saved && <Notice kind="success">Profile saved.</Notice>}<button className="button-primary full-button" type="submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17}/> : null}Save preferences</button></form> : <Notice kind="error">{error || 'Profile could not be loaded.'}</Notice>}
  </div>;
}

function PageTitle({ kicker, title, text }: { kicker: string; title: string; text: string }) { return <header className="page-title"><p className="eyebrow">{kicker}</p><h1>{title}</h1><p className="muted">{text}</p></header>; }
function HowStep({ number, title, text }: { number: string; title: string; text: string }) { return <article className="how-step"><span>{number}</span><div><h3>{title}</h3><p>{text}</p></div></article>; }
function EmptyState({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) { return <div className="empty-state"><div className="empty-illustration"><Utensils size={23}/></div><h2>{title}</h2><p>{text}</p>{action}</div>; }
function CardSkeleton() { return <div className="skeleton-grid" aria-label="Loading"><i/><i/><i/></div>; }
function ProfileValue({ label, value }: { label: string; value: string }) { return <div className="profile-value"><span>{label}</span><strong>{value}</strong></div>; }
function LeafTiny() { return <span className="leaf-tiny">✳</span>; }
const allergenOptions: Array<{ value: Allergen; label: string }> = [{ value: 'dairy', label: 'Dairy' }, { value: 'egg', label: 'Egg' }, { value: 'gluten', label: 'Gluten' }, { value: 'peanut', label: 'Peanut' }, { value: 'shellfish', label: 'Shellfish' }, { value: 'soy', label: 'Soy' }, { value: 'tree_nut', label: 'Tree nut' }];
