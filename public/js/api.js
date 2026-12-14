// The API seam. Pages call only these functions and never call fetch.
// For now they read from mockData.js and return the same shapes as the real API
// (docs/api-examples.md). In Build 7 this ONE file switches to fetch('/api/...').

import { mockEvents } from './mockData.js';
import { getSession } from './session.js';

const DELAY_MS = 300;          // pretend network time, so pages need a loading state
const HOLD_SECONDS = 10 * 60;  // how long a pending booking holds its seats (mock only)
const SUCCESS_TOKEN = 'tok_success';

// A working copy, so bookings change what the pages see.
const events = structuredClone(mockEvents);
const bookings = new Map();
let bookingCounter = 0;

function wait() {
  return new Promise((resolve) => setTimeout(resolve, DELAY_MS));
}

// Same shape as the real error body: { code, message }, plus the HTTP status.
function apiError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function copy(value) {
  return structuredClone(value);
}

function lowestPrice(event) {
  return Math.min(...event.tiers.map((t) => t.priceCents));
}

function seatsLeft(event) {
  return event.tiers.reduce((sum, t) => sum + t.seatsLeft, 0);
}

// GET /api/events -> { events: [...] }
export async function listEvents({ q = '', city = '', maxPriceCents, onlyAvailable = false, sort = 'date' } = {}) {
  await wait();
  const needle = q.trim().toLowerCase();
  let result = events.filter((e) => e.status === 'published');
  if (needle) result = result.filter((e) => `${e.title} ${e.venue}`.toLowerCase().includes(needle));
  if (city) result = result.filter((e) => e.city.toLowerCase() === city.toLowerCase());
  if (Number.isFinite(maxPriceCents)) result = result.filter((e) => lowestPrice(e) <= maxPriceCents);
  if (onlyAvailable) result = result.filter((e) => seatsLeft(e) > 0);

  const sorters = {
    date: (a, b) => a.startsAt.localeCompare(b.startsAt),
    price: (a, b) => lowestPrice(a) - lowestPrice(b),
    availability: (a, b) => seatsLeft(b) - seatsLeft(a),
  };
  result = [...result].sort(sorters[sort] ?? sorters.date);
  return { events: copy(result) };
}

// GET /api/events/:id -> the event with its tiers
export async function getEvent(id) {
  await wait();
  const event = events.find((e) => e.id === id && e.status === 'published');
  if (!event) throw apiError(404, 'NOT_FOUND', 'No such event');
  return copy(event);
}

// POST /api/bookings -> a pending booking
export async function createBooking({ tierId, quantity }) {
  await wait();
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
    throw apiError(400, 'VALIDATION', 'Quantity must be a whole number from 1 to 10');
  }
  const event = events.find((e) => e.tiers.some((t) => t.id === tierId));
  const tier = event?.tiers.find((t) => t.id === tierId);
  if (!tier) throw apiError(404, 'NOT_FOUND', 'No such ticket tier');
  if (quantity > tier.seatsLeft) {
    throw apiError(409, 'SOLD_OUT', `Only ${tier.seatsLeft} ticket(s) left in ${tier.name}`);
  }
  tier.sold += quantity;
  tier.seatsLeft -= quantity;

  bookingCounter += 1;
  const booking = {
    reference: `BK-${String(bookingCounter).padStart(4, '0')}`,
    eventId: event.id,
    tierId,
    quantity,
    amountCents: tier.priceCents * quantity,
    status: 'pending',
    holdUntil: new Date(Date.now() + HOLD_SECONDS * 1000).toISOString(), // the real API gets this in Build 8
  };
  bookings.set(booking.reference, booking);
  return copy(booking);
}

// POST /api/bookings/:reference/pay. tok_success pays, anything else is declined.
export async function pay(reference, paymentToken) {
  await wait();
  const booking = bookings.get(reference);
  if (!booking) throw apiError(404, 'NOT_FOUND', 'No such booking');
  if (booking.status === 'paid') return copy(booking);
  if (paymentToken !== SUCCESS_TOKEN) {
    // The booking stays pending, so the user can try again.
    throw apiError(402, 'PAYMENT_DECLINED', 'Card declined');
  }
  booking.status = 'paid';
  return copy(booking);
}


async function request(path, { method = 'GET', body } = {}) {
  const { token } = getSession();
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Request failed (${res.status})`);
    err.code = data?.error?.code || 'REQUEST_FAILED';
    err.status = res.status;
    throw err;
  }
  return data;
}

export function listEvents(filters = {}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  }
  const qs = params.toString();
  return request(`/api/events${qs ? `?${qs}` : ''}`);
}

export function getEvent(id) {
  return request(`/api/events/${encodeURIComponent(id)}`);
}

export function createBooking(arg1, arg2) {
  const body = typeof arg1 === 'string' ? { tierId: arg1, quantity: arg2 } : arg1;
  return request('/api/bookings', { method: 'POST', body });
}

export function pay(arg1, arg2) {
  const reference = typeof arg1 === 'string' ? arg1 : arg1.reference;
  const paymentToken = typeof arg1 === 'string' ? arg2 : arg1.paymentToken;
  return request(`/api/bookings/${encodeURIComponent(reference)}/pay`, {
    method: 'POST',
    body: { paymentToken },
  });
}

export const signup = (body) => request('/api/auth/signup', { method: 'POST', body });
export const login = (body) => request('/api/auth/login', { method: 'POST', body });
export const getMe = () => request('/api/auth/me');
export const listMyBookings = () => request('/api/bookings');
export const cancelBooking = (ref) => request(`/api/bookings/${encodeURIComponent(ref)}/cancel`, { method: 'POST' });

export const listMyEvents = () => request('/api/my/events');
export const createEvent = (body) => request('/api/events', { method: 'POST', body });
export const addTier = (eventId, body) => request(`/api/events/${encodeURIComponent(eventId)}/tiers`, { method: 'POST', body });
export const publishEvent = (eventId) => request(`/api/events/${encodeURIComponent(eventId)}/publish`, { method: 'POST' });
export const unpublishEvent = (eventId) => request(`/api/events/${encodeURIComponent(eventId)}/unpublish`, { method: 'POST' });

export const joinWaitlist = (body) => request('/api/waitlist', { method: 'POST', body });
export const listWaitlist = () => request('/api/waitlist');
export const acceptWaitlistOffer = (id) => request(`/api/waitlist/${encodeURIComponent(id)}/accept`, { method: 'POST' });
export const checkinTicket = (body) => request('/api/checkin', { method: 'POST', body });
