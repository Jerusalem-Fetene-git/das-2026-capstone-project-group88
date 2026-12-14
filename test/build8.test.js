// test/build8.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateRefund } from '../src/domain/refundPolicy.js';
import { createClock } from '../src/lib/clock.js';
import { createConnection } from '../src/db/connection.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createTicketingServer } from '../src/server.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

async function jsonReq(base, path, { method = 'GET', token, body } = {}) {
    const res = await fetch(`${base}${path}`, {
        method,
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
}

test('refund policy boundaries and whole-cent floor', () => {
    const startsAt = '2026-12-20T12:00:00.000Z';
    const startMs = Date.parse(startsAt);

    assert.equal(calculateRefund({ amountCents: 250001, startsAt, now: new Date(startMs - 7 * DAY) }).refundCents, 250001);
    assert.equal(calculateRefund({ amountCents: 250001, startsAt, now: new Date(startMs - (6 * DAY + 23 * HOUR)) }).refundCents, 125000);
    assert.equal(calculateRefund({ amountCents: 250001, startsAt, now: new Date(startMs - 2 * DAY) }).refundCents, 125000);
    assert.equal(calculateRefund({ amountCents: 250001, startsAt, now: new Date(startMs - (1 * DAY + 23 * HOUR)) }).refundCents, 0);
    assert.throws(() => calculateRefund({ amountCents: 250001, startsAt, now: new Date(startMs) }), { code: 'EVENT_STARTED' });
});

test('double cancel, FIFO waitlist offer expiry, and unpaid hold expiry', async () => {
    const clock = createClock('2026-12-01T10:00:00.000Z');
    const repository = createSqliteRepository({ db: createConnection(':memory:') });
    const paymentGateway = {
        charge: async ({ idempotencyKey }) => ({ status: 'succeeded', chargeId: `ch_${idempotencyKey}` }),
        refund: async ({ idempotencyKey }) => ({ status: 'refunded', refundId: `rf_${idempotencyKey}` }),
    };

    const server = createTicketingServer({
        repository,
        paymentGateway,
        now: clock.now,
        holdMs: 10 * 60 * 1000,
        offerHoldMs: 15 * 60 * 1000,
    });

    await new Promise((r) => server.listen(0, r));
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
        const org = (await jsonReq(base, '/api/auth/signup', { method: 'POST', body: { name: 'Org', email: 'o@t.com', password: 'Password123!', role: 'organizer' } })).body;
        const ada = (await jsonReq(base, '/api/auth/signup', { method: 'POST', body: { name: 'Ada', email: 'a@t.com', password: 'Password123!', role: 'attendee' } })).body;
        const bayo = (await jsonReq(base, '/api/auth/signup', { method: 'POST', body: { name: 'Bayo', email: 'b@t.com', password: 'Password123!', role: 'attendee' } })).body;
        const chidi = (await jsonReq(base, '/api/auth/signup', { method: 'POST', body: { name: 'Chidi', email: 'c@t.com', password: 'Password123!', role: 'attendee' } })).body;

        const evt = (await jsonReq(base, '/api/events', {
            method: 'POST',
            token: org.token,
            body: { title: 'Summit', city: 'Lagos', venue: 'Hall', startsAt: '2026-12-15T10:00:00.000Z' },
        })).body;
        const tier = (await jsonReq(base, `/api/events/${evt.id}/tiers`, {
            method: 'POST',
            token: org.token,
            body: { name: 'GA', priceCents: 100000, capacity: 1 },
        })).body;
        await jsonReq(base, `/api/events/${evt.id}/publish`, { method: 'POST', token: org.token });

        // Ada books & pays
        const bkAda = (await jsonReq(base, '/api/bookings', { method: 'POST', token: ada.token, body: { tierId: tier.id, quantity: 1 } })).body;
        await jsonReq(base, `/api/bookings/${bkAda.reference}/pay`, { method: 'POST', token: ada.token, body: { paymentToken: 'tok_ok' } });

        // Bayo then Chidi join waitlist
        const wlBayo = (await jsonReq(base, '/api/waitlist', { method: 'POST', token: bayo.token, body: { tierId: tier.id, quantity: 1 } })).body;
        const wlChidi = (await jsonReq(base, '/api/waitlist', { method: 'POST', token: chidi.token, body: { tierId: tier.id, quantity: 1 } })).body;

        // Ada cancels 14 days out -> 100% refund, Bayo gets offer
        const cancel1 = await jsonReq(base, `/api/bookings/${bkAda.reference}/cancel`, { method: 'POST', token: ada.token });
        assert.equal(cancel1.status, 200);
        assert.equal(cancel1.body.refundCents, 100000);

        // Cancelling twice is rejected
        const cancel2 = await jsonReq(base, `/api/bookings/${bkAda.reference}/cancel`, { method: 'POST', token: ada.token });
        assert.equal(cancel2.status, 409);

        // Advance clock past Bayo's 15m offer -> passes to Chidi
        clock.advance(15 * 60 * 1000 + 1);
        await server.maintenance.runOnce();

        const bayoAccept = await jsonReq(base, `/api/waitlist/${wlBayo.id}/accept`, { method: 'POST', token: bayo.token });
        assert.equal(bayoAccept.status, 409);
        assert.equal(bayoAccept.body.error.code, 'OFFER_EXPIRED');

        // Chidi accepts, holds unpaid for >10m -> expires
        const chidiAccept = await jsonReq(base, `/api/waitlist/${wlChidi.id}/accept`, { method: 'POST', token: chidi.token });
        assert.equal(chidiAccept.status, 201 || 200);

        clock.advance(10 * 60 * 1000 + 1);
        await server.maintenance.runOnce();

        const payExpired = await jsonReq(base, `/api/bookings/${chidiAccept.body.booking.reference}/pay`, {
            method: 'POST',
            token: chidi.token,
            body: { paymentToken: 'tok_ok' },
        });
        assert.equal(payExpired.status, 409);
        assert.equal(payExpired.body.error.code, 'BOOKING_EXPIRED');
    } finally {
        await new Promise((r) => server.close(r));
    }
});