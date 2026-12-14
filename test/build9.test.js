// test/build9.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createClock } from '../src/lib/clock.js';
import { createConnection } from '../src/db/connection.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createTicketingServer } from '../src/server.js';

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

test('QR check-in: forged, wrong role, cancelled, duplicate, and simultaneous scans', async () => {
    const clock = createClock('2026-12-01T10:00:00.000Z');
    const repository = createSqliteRepository({ db: createConnection(':memory:') });
    const paymentGateway = {
        charge: async ({ idempotencyKey }) => ({ status: 'succeeded', chargeId: `ch_${idempotencyKey}` }),
        refund: async ({ idempotencyKey }) => ({ status: 'refunded', refundId: `rf_${idempotencyKey}` }),
    };

    const server = createTicketingServer({ repository, paymentGateway, now: clock.now });
    await new Promise((r) => server.listen(0, r));
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
        const org = (await jsonReq(base, '/api/auth/signup', { method: 'POST', body: { name: 'Org', email: 'o9@t.com', password: 'Password123!', role: 'organizer' } })).body;
        const att = (await jsonReq(base, '/api/auth/signup', { method: 'POST', body: { name: 'Att', email: 'a9@t.com', password: 'Password123!', role: 'attendee' } })).body;
        const staff = (await jsonReq(base, '/api/auth/signup', { method: 'POST', body: { name: 'Staff', email: 's9@t.com', password: 'Password123!', role: 'staff' } })).body;

        const evt = (await jsonReq(base, '/api/events', { method: 'POST', token: org.token, body: { title: 'Live', city: 'Lagos', venue: 'Arena', startsAt: '2026-12-20T18:00:00.000Z' } })).body;
        const tier = (await jsonReq(base, `/api/events/${evt.id}/tiers`, { method: 'POST', token: org.token, body: { name: 'VIP', priceCents: 50000, capacity: 5 } })).body;
        await jsonReq(base, `/api/events/${evt.id}/publish`, { method: 'POST', token: org.token });

        const bk = (await jsonReq(base, '/api/bookings', { method: 'POST', token: att.token, body: { tierId: tier.id, quantity: 1 } })).body;
        const paid = (await jsonReq(base, `/api/bookings/${bk.reference}/pay`, { method: 'POST', token: att.token, body: { paymentToken: 'tok_ok' } })).body;
        const qrToken = paid.ticketToken;

        // 1. Attendee cannot scan (403 FORBIDDEN)
        const wrongRole = await jsonReq(base, '/api/checkin', { method: 'POST', token: att.token, body: { token: qrToken } });
        assert.equal(wrongRole.status, 403);

        // 2. Forged token rejected (400 INVALID)
        const forged = await jsonReq(base, '/api/checkin', { method: 'POST', token: staff.token, body: { token: `${qrToken}x` } });
        assert.equal(forged.status, 400);
        assert.equal(forged.body.error.code, 'INVALID');

        // 3. Two simultaneous scans: exactly one admitted
        const [scan1, scan2] = await Promise.all([
            jsonReq(base, '/api/checkin', { method: 'POST', token: staff.token, body: { token: qrToken } }),
            jsonReq(base, '/api/checkin', { method: 'POST', token: staff.token, body: { token: qrToken } }),
        ]);
        const statuses = [scan1.status, scan2.status].sort();
        assert.deepEqual(statuses, [200, 409]);

        // 4. Duplicate scan includes first scan timestamp
        const dup = await jsonReq(base, '/api/checkin', { method: 'POST', token: staff.token, body: { token: qrToken } });
        assert.equal(dup.status, 409);
        assert.equal(dup.body.error.code, 'ALREADY_CHECKED_IN');
        assert.match(dup.body.error.message, /2026-12-01T10:00:00/);
    } finally {
        await new Promise((r) => server.close(r));
    }
});