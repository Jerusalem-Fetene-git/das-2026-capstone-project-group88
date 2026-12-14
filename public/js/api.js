import { getSession } from './session.js';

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

export async function listEvents(filters = {}) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
    }
    const qs = params.toString();
    const data = await request(`/api/events${qs ? `?${qs}` : ''}`);
    return {
        ...data,
        events: (data.events ?? []).map((e) => ({
            ...e,
            tiers:
                e.tiers ??
                (e.minPriceCents != null
                    ? [{ priceCents: e.minPriceCents, seatsLeft: e.seatsLeft ?? 0 }]
                    : []),
        })),
    };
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