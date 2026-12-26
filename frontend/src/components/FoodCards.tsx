import { ArrowUpRight, Clock3, Heart, Leaf, MapPin, Plus, Star, Utensils } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Dish, MenuResponse, Restaurant } from '../types';

export function RestaurantCard({ restaurant, compact = false }: { restaurant: Restaurant; compact?: boolean }) {
  return <Link to={`/restaurants/${restaurant.id}`} className={`restaurant-card group ${compact ? 'restaurant-card-compact' : ''}`}>
    <div className="restaurant-card-art" aria-hidden="true"><span className="art-orbit orbit-one"/><span className="art-orbit orbit-two"/><Utensils size={34}/><span className="art-index">{restaurant.id}</span></div>
    <div className="restaurant-card-body">
      <div className="flex items-start justify-between gap-4"><div><p className="eyebrow">{restaurant.cuisine}</p><h3 className="restaurant-name">{restaurant.name}</h3></div><ArrowUpRight className="card-arrow" size={18}/></div>
      <div className="restaurant-meta"><span><Star size={14} fill="currentColor"/> {restaurant.rating.toFixed(1)}</span><span><MapPin size={14}/>{restaurant.city}</span><span className={restaurant.is_open ? 'status-open' : 'status-closed'}><i/>{restaurant.is_open ? 'Open' : 'Closed'}</span></div>
      {!compact && <p className="restaurant-description">{restaurant.description}</p>}
    </div>
  </Link>;
}

export function DishCard({ dish, onAdd, busy = false, disabled = false }: { dish: Dish; onAdd?: (dish: Dish) => void; busy?: boolean; disabled?: boolean }) {
  return <article className="dish-card">
    <div className="dish-monogram" aria-hidden="true"><span>{dish.name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()}</span><Leaf size={15} className={dish.veg_type === 'veg' ? 'text-green-700 dark:text-green-300' : 'text-orange-700 dark:text-orange-300'}/></div>
    <div className="dish-main"><div className="dish-title-row"><div><h3>{dish.name}</h3><p className="dish-description">{dish.veg_type === 'veg' ? 'Vegetarian' : dish.veg_type === 'egg' ? 'Contains egg' : 'Non vegetarian'}{dish.jain_friendly ? ' · Jain-friendly' : ''}</p></div><strong className="price">₹{dish.price}</strong></div>
      <div className="dish-badges"><span className="micro-badge"><Star size={12} fill="currentColor"/>{dish.rating.toFixed(1)}</span><span className="micro-badge"><Clock3 size={12}/>{dish.prep_minutes} min</span>{dish.jain_friendly && <span className="micro-badge badge-jain">Jain-friendly</span>}</div>
      <p className="allergen-line"><span>Allergens listed:</span> {dish.allergens.length ? dish.allergens.map(formatWord).join(', ') : 'none listed'}</p>
    </div>
    {onAdd && <button type="button" className="icon-button add-dish" aria-label={`Add ${dish.name} to cart`} title={`Add ${dish.name}`} onClick={() => onAdd(dish)} disabled={busy || disabled}>{busy ? <span className="tiny-spinner"/> : <Plus size={19}/>}</button>}
  </article>;
}

export function MenuCard({ value, onAdd, busyDishId }: { value: MenuResponse; onAdd?: (dish: Dish) => void; busyDishId?: string }) {
  return <section className="chat-menu-card">
    <div className="chat-menu-heading"><div><p className="eyebrow">{value.restaurant.cuisine} · {value.restaurant.city}</p><h3>{value.restaurant.name}</h3><p className="chat-menu-sub">{value.dishes.length} dishes shown{value.excludedDishCount ? ` · ${value.excludedDishCount} incompatible dishes filtered for your profile` : ''}</p></div><span className={value.restaurant.is_open ? 'status-open' : 'status-closed'}><i/>{value.restaurant.is_open ? 'Open now' : 'Closed'}</span></div>
    <div className="chat-menu-dishes">{value.dishes.slice(0, 4).map(dish => <DishCard key={dish.id} dish={dish} onAdd={onAdd} busy={busyDishId === dish.id} disabled={!value.restaurant.is_open}/>)}</div>
    <Link to={`/restaurants/${value.restaurant.id}`} className="text-link">Explore full menu <ArrowUpRight size={14}/></Link>
  </section>;
}

export function RestaurantCards({ rows, compact = false }: { rows: Restaurant[]; compact?: boolean }) {
  return <div className="restaurant-grid">{rows.map(restaurant => <RestaurantCard key={restaurant.id} restaurant={restaurant} compact={compact}/>)}</div>;
}

export function FavoriteButton() { return <button className="icon-button" aria-label="Save to favorites" title="Save to favorites"><Heart size={17}/></button>; }

function formatWord(value: string) { return value.replaceAll('_', ' '); }
