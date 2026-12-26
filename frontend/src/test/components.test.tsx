import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DishCard, RestaurantCard } from '../components/FoodCards';
import type { Dish, Restaurant } from '../types';
import { AuthProvider } from '../contexts/AuthContext';
import { ChatPage } from '../pages/ChatPage';
import { api } from '../lib/api';

const restaurant: Restaurant = { id: 'R001', name: 'Garden Table', city: 'Bengaluru', cuisine: 'Indian', description: 'A quiet neighborhood kitchen.', lat: 0, lng: 0, rating: 4.5, open_hours: '09:00-21:00', is_open: true, price_band: 2 };
const dish: Dish = { id: 'D0003', restaurant_id: 'R001', name: 'Garden bowl', veg_type: 'veg', jain_friendly: true, spice_level: 1, allergens: ['dairy'], price: 240, prep_minutes: 18, rating: 4.4 };

describe('food cards', () => {
  it('renders restaurant details and availability from API data', () => {
    render(<MemoryRouter><RestaurantCard restaurant={restaurant}/></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Garden Table' })).toBeInTheDocument();
    expect(screen.getByText('Open')).toBeInTheDocument();
    expect(screen.getByText('Bengaluru')).toBeInTheDocument();
  });

  it('renders explicit dietary and allergen fields without claiming a dish is safe', () => {
    const add = vi.fn();
    render(<DishCard dish={dish} onAdd={add}/>);
    expect(screen.getByText(/Vegetarian · Jain-friendly/)).toBeInTheDocument();
    expect(screen.getByText('dairy')).toBeInTheDocument();
    expect(screen.queryByText(/safe/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add Garden bowl to cart' }));
    expect(add).toHaveBeenCalledWith(dish);
  });
});

describe('chat interaction and explicit confirmation UI', () => {
  it('streams an answer and requires a click before sending the explicit confirmation turn', async () => {
    sessionStorage.setItem('twiggy.token', 'frontend-test-token');
    sessionStorage.setItem('twiggy.profile', JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' }));
    const streamChat = vi.spyOn(api, 'streamChat').mockImplementation(async (_token, message, _id, onEvent) => {
      if (message === 'Find a meal') {
        onEvent({ event: 'conversation', data: { conversationId: '111111111111111111111111' } });
        onEvent({ event: 'activity', data: { type: 'tool_call', toolName: 'search_restaurants' } });
        onEvent({ event: 'message', data: { content: 'I found a few places.' } });
        onEvent({ event: 'done', data: { conversationId: '111111111111111111111111', message: 'I found a few places.', confirmationRequired: true, confirmationTotal: 480, activities: [] } });
      } else {
        onEvent({ event: 'message', data: { content: 'Your order was placed.' } });
        onEvent({ event: 'done', data: { conversationId: '111111111111111111111111', message: 'Your order was placed.', confirmationRequired: false, activities: [] } });
      }
    });
    render(<AuthProvider><MemoryRouter initialEntries={['/chat']}><ChatPage/></MemoryRouter></AuthProvider>);
    const input = screen.getByLabelText('Message Genie');
    fireEvent.change(input, { target: { value: 'Find a meal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(await screen.findByText('I found a few places.')).toBeInTheDocument();
    expect(await screen.findByText(/Preview total:/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and place order' }));
    expect(await screen.findByText('Your order was placed.')).toBeInTheDocument();
    expect(streamChat).toHaveBeenNthCalledWith(2, 'frontend-test-token', 'Yes, please place it.', '111111111111111111111111', expect.any(Function), expect.any(AbortSignal));
    sessionStorage.clear();
  });
});
