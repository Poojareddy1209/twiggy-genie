import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUp, Check, CircleHelp, LoaderCircle, Sparkles, UtensilsCrossed } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { api, activityLabel, type SseEvent } from '../lib/api';
import type { ChatActivity, ChatCard, ChatResponse, ConversationMessage, Dish, MenuResponse, Restaurant } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { MenuCard, RestaurantCards } from '../components/FoodCards';
import { Notice } from '../components/Notice';

interface ViewMessage { role: 'user' | 'assistant'; content: string; cards?: ChatCard[]; confirmationTotal?: number }
const suggestions = [
  { title: 'Find my comfort food', prompt: 'Find vegetarian food near Bengaluru with a great rating.' },
  { title: 'Something under ₹400', prompt: 'Find a meal under ₹400 and show me the best options.' },
  { title: 'Keep it Jain', prompt: 'Find Jain-friendly restaurants and show me a few dishes.' }
];

export function ChatPage() {
  const { token, profile } = useAuth();
  const { conversationId: routeId } = useParams();
  const [conversationId, setConversationId] = useState<string | undefined>(routeId);
  const [messages, setMessages] = useState<ViewMessage[]>([]);
  const [activities, setActivities] = useState<ChatActivity[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [cartBusy, setCartBusy] = useState('');
  const [toast, setToast] = useState('');
  const [confirmation, setConfirmation] = useState<{ required: boolean; total?: number }>({ required: false });
  const bottom = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    setConversationId(routeId);
    setMessages([]); setActivities([]); setConfirmation({ required: false });
    if (!routeId || !token) return;
    let active = true;
    api.conversation(token, routeId).then(({ conversation }) => {
      if (active) setMessages(conversation.messages.filter(message => message.role !== 'tool').map((message: ConversationMessage) => ({ role: message.role as 'user' | 'assistant', content: message.content })));
    }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Conversation could not be loaded.'); });
    return () => { active = false; };
  }, [routeId, token]);

  useEffect(() => { if (typeof bottom.current?.scrollIntoView === 'function') bottom.current.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages, activities, loading]);
  useEffect(() => () => controller.current?.abort(), []);

  async function sendMessage(message: string) {
    if (!message.trim() || !token || loading) return;
    const text = message.trim();
    setMessages(rows => [...rows, { role: 'user', content: text }]);
    setDraft(''); setLoading(true); setError(''); setActivities([]);
    const streamedCards: ChatCard[] = [];
    controller.current = new AbortController();
    try {
      await api.streamChat(token, text, conversationId, (event: SseEvent) => {
        const data = event.data as Record<string, any>;
        if (event.event === 'conversation' && typeof data.conversationId === 'string') setConversationId(data.conversationId);
        else if (event.event === 'activity') {
          const activity = data as unknown as ChatActivity;
          setActivities(rows => [...rows, activity]);
          if (activity.type === 'tool_result' && activity.toolName === 'add_to_cart') window.dispatchEvent(new Event('twiggy:cart-updated'));
        } else if (event.event === 'cards' && Array.isArray(data.cards)) streamedCards.push(...data.cards as ChatCard[]);
        else if (event.event === 'message' && typeof data.content === 'string') setMessages(rows => [...rows, { role: 'assistant', content: data.content, cards: streamedCards }]);
        else if (event.event === 'done') {
          const done = data as unknown as ChatResponse;
          setConfirmation({ required: done.confirmationRequired, total: done.confirmationTotal });
          window.dispatchEvent(new Event('twiggy:cart-updated'));
        } else if (event.event === 'error') setError(typeof data.message === 'string' ? data.message : 'The assistant could not complete that request.');
      }, controller.current.signal);
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === 'AbortError')) setError(reason instanceof Error ? reason.message : 'The assistant could not complete that request.');
    } finally { setLoading(false); controller.current = null; }
  }

  async function addDish(dish: Dish) {
    if (!token) return;
    setCartBusy(dish.id); setToast('');
    try { await api.addToCart(token, dish.id); window.dispatchEvent(new Event('twiggy:cart-updated')); setToast(`${dish.name} added to your cart.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update the cart.'); }
    finally { setCartBusy(''); }
  }

  function onSubmit(event: FormEvent) { event.preventDefault(); void sendMessage(draft); }

  return <div className="chat-layout">
    <section className="chat-column">
      <div className="chat-heading"><div className="genie-avatar"><Sparkles size={19}/></div><div><p className="eyebrow">YOUR FOOD COMPANION</p><h1>Ask Genie</h1><p className="muted small">Thoughtful picks, tailored to your table.</p></div><span className="online-pill"><i/> Ready to help</span></div>
      <div className="chat-scroll">
        {messages.length === 0 && <div className="chat-welcome"><div className="welcome-glyph"><UtensilsCrossed size={26}/></div><p className="eyebrow">A little hungry?</p><h2>Tell me what sounds good.</h2><p className="muted">I’ll look through real menus and keep your preferences in mind.</p><div className="suggestion-grid">{suggestions.map(item => <button key={item.title} className="suggestion-card" onClick={() => void sendMessage(item.prompt)} disabled={loading}><span>{item.title}</span><ArrowUp size={15}/></button>)}</div></div>}
        {messages.map((message, index) => <div key={`${index}-${message.role}`} className={`message-row ${message.role}`}>
          {message.role === 'assistant' && <div className="message-avatar"><Sparkles size={14}/></div>}
          <div className="message-stack"><div className="message-bubble"><p>{message.content}</p></div>
            {message.cards?.map((card, cardIndex) => <div className="inline-card" key={`${card.type}-${cardIndex}`}>{renderCard(card, addDish, cartBusy)}</div>)}
            {message.role === 'assistant' && index === messages.length - 1 && confirmation.required && <div className="confirmation-callout"><div className="confirm-icon"><Check size={17}/></div><div><strong>Ready when you are</strong><p>Preview total: <b>₹{confirmation.total?.toLocaleString('en-IN') ?? '—'}</b>. The order will only be placed after you confirm.</p><button className="button-primary button-small" onClick={() => void sendMessage('Yes, please place it.')} disabled={loading}>Confirm and place order</button></div></div>}
          </div>
        </div>)}
        {loading && <div className="message-row assistant"><div className="message-avatar"><Sparkles size={14}/></div><div className="typing-bubble"><span/><span/><span/></div></div>}
        {error && <Notice kind="error">{error}</Notice>}
        {toast && <Notice kind="success">{toast}</Notice>}
        <div ref={bottom}/>
      </div>
      <form className="chat-composer" onSubmit={onSubmit}><label className="sr-only" htmlFor="chat-message">Message Genie</label><textarea id="chat-message" rows={1} maxLength={4000} value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendMessage(draft); } }} placeholder="Tell Genie what you’re craving…" disabled={loading}/><button className="send-button" type="submit" aria-label="Send message" disabled={loading || !draft.trim()}>{loading ? <LoaderCircle className="spin" size={19}/> : <ArrowUp size={20}/>}</button></form>
      <p className="composer-note">Genie checks current menus and server-side preferences. Always review the preview before confirming.</p>
    </section>
    <aside className="activity-panel"><div className="activity-panel-heading"><div><p className="eyebrow">LIVE WORKFLOW</p><h2>Genie’s steps</h2></div><span className="activity-spark"><Sparkles size={16}/></span></div>
      <p className="activity-intro">A clear view of what Genie is checking for you.</p>
      {activities.length ? <div className="activity-list">{activities.map((activity, index) => <div className={`activity-item ${activity.type === 'confirmation_required' ? 'activity-confirm' : ''}`} key={`${index}-${activity.type}`}><span className="activity-marker">{activity.type === 'thinking' ? <LoaderCircle size={14} className={loading ? 'spin' : ''}/> : activity.type === 'confirmation_required' ? <CircleHelp size={14}/> : <Check size={14}/>}</span><div><strong>{activityLabel(activity)}</strong>{activity.type === 'confirmation_required' && typeof activity.total === 'number' && <p>₹{activity.total.toLocaleString('en-IN')} · your confirmation needed</p>}{activity.type === 'tool_result' && activity.summary && <p>{activity.summary}</p>}</div></div>)}</div> : <div className="activity-idle"><span className="idle-dots"><i/><i/><i/></span><p>Your search, menu and order checks will appear here.</p></div>}
      <div className="profile-context"><span className="profile-context-icon"><Sparkles size={15}/></span><div><strong>Personalized for you</strong><p>{profile ? `${capitalize(profile.diet)} · ${profile.city}${profile.allergens.length ? ` · avoiding ${profile.allergens.map(value => value.replaceAll('_', ' ')).join(', ')}` : ''}` : 'Your server profile sets dietary and allergen checks.'}</p></div></div>
      <Link to="/profile" className="panel-link">Review your preferences <ArrowUp size={14}/></Link>
    </aside>
  </div>;
}

function renderCard(card: ChatCard, addDish: (dish: Dish) => void, busyDishId: string) {
  if (card.type === 'restaurants' && Array.isArray(card.data)) return <RestaurantCards rows={card.data as Restaurant[]} compact/>;
  if (card.type === 'menu' && card.data && typeof card.data === 'object') return <MenuCard value={card.data as MenuResponse} onAdd={addDish} busyDishId={busyDishId}/>;
  return null;
}

function capitalize(value: string) { return value[0]?.toUpperCase() + value.slice(1); }
