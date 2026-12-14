// public/js/pages/tickets.js
import { acceptWaitlistOffer, cancelBooking, listMyBookings, listWaitlist, pay } from '../api.js';
import { createQrSvg } from '../qr.js';
import { getSession } from '../session.js';

const statusEl = document.getElementById('tickets-status');
const bookingsEl = document.getElementById('bookings-list');
const waitlistEl = document.getElementById('waitlist-list');

const formatNaira = (cents) => `?${Math.floor(cents / 100).toLocaleString('en-NG')}`;
const DAY_MS = 24 * 60 * 60 * 1000;

function previewRefund(amountCents, startsAt) {
    const leftMs = Date.parse(startsAt) - Date.now();
    if (leftMs >= 7 * DAY_MS) return { pct: 100, cents: amountCents };
    if (leftMs >= 2 * DAY_MS) return { pct: 50, cents: Math.floor((amountCents * 50) / 100) };
    return { pct: 0, cents: 0 };
}

function el(tag, text, attrs = {}) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
}

async function loadAll() {
    const { user } = getSession();
    if (!user) {
        statusEl.textContent = 'Please log in as an attendee to view your bookings.';
        return;
    }

    statusEl.textContent = 'Loading...';
    try {
        const [{ bookings }, { entries }] = await Promise.all([listMyBookings(), listWaitlist()]);
        statusEl.textContent = '';

        bookingsEl.replaceChildren();
        if (bookings.length === 0) bookingsEl.appendChild(el('p', 'No bookings yet.'));

        for (const b of bookings) {
            const card = el('article', undefined, { class: 'card' });
            card.appendChild(el('h3', `${b.event?.title ?? b.eventId} — ${b.reference}`));
            card.appendChild(
                el('p', `${b.tierName ?? ''} × ${b.quantity} · ${formatNaira(b.amountCents)} · Status: ${b.status}`),
            );

            if (b.refundCents > 0) {
                card.appendChild(el('p', `Refunded: ${formatNaira(b.refundCents)}`));
            }

            if (b.status === 'paid' && b.ticketToken) {
                const qrWrap = el('div');
                qrWrap.appendChild(createQrSvg(b.ticketToken));
                qrWrap.appendChild(el('p', `QR Code Token: ${b.ticketToken}`));
                card.appendChild(qrWrap);
            }

            if (b.status === 'pending') {
                const payBtn = el('button', 'Pay (Mock Success)', { type: 'button' });
                payBtn.addEventListener('click', async () => {
                    try {
                        await pay(b.reference, 'tok_success');
                        await loadAll();
                    } catch (err) {
                        statusEl.textContent = err.message;
                    }
                });
                card.appendChild(payBtn);
            }

            if (b.status === 'pending' || b.status === 'paid') {
                const cancelBtn = el('button', 'Cancel booking', { type: 'button' });
                cancelBtn.addEventListener('click', async () => {
                    let msg = `Cancel booking ${b.reference}?`;
                    if (b.status === 'paid' && b.event?.startsAt) {
                        const r = previewRefund(b.amountCents, b.event.startsAt);
                        msg = `Cancel booking ${b.reference}? Policy refund: ${formatNaira(r.cents)} (${r.pct}%).`;
                    }
                    if (!window.confirm(msg)) return;
                    try {
                        await cancelBooking(b.reference);
                        await loadAll();
                    } catch (err) {
                        statusEl.textContent = err.message;
                    }
                });
                card.appendChild(cancelBtn);
            }

            bookingsEl.appendChild(card);
        }

        waitlistEl.replaceChildren();
        if (entries.length === 0) waitlistEl.appendChild(el('p', 'You are not on any waitlist.'));

        for (const w of entries) {
            const card = el('article', undefined, { class: 'card' });
            card.appendChild(el('h3', `${w.event?.title ?? w.eventId} — ${w.tierName ?? w.tierId}`));
            card.appendChild(el('p', `Quantity: ${w.quantity} · Status: ${w.status}`));

            if (w.status === 'offered' && w.offerExpiresAt) {
                const timerEl = el('p', '');
                const updateTimer = () => {
                    const sec = Math.max(0, Math.floor((Date.parse(w.offerExpiresAt) - Date.now()) / 1000));
                    timerEl.textContent = sec > 0
                        ? `Offer expires in ${Math.floor(sec / 60)}m ${sec % 60}s`
                        : 'Offer expired';
                };
                updateTimer();
                setInterval(updateTimer, 1000);
                card.appendChild(timerEl);

                const acceptBtn = el('button', 'Accept offer', { type: 'button' });
                acceptBtn.addEventListener('click', async () => {
                    try {
                        await acceptWaitlistOffer(w.id);
                        await loadAll();
                    } catch (err) {
                        statusEl.textContent = err.message;
                    }
                });
                card.appendChild(acceptBtn);
            }

            waitlistEl.appendChild(card);
        }
    } catch (err) {
        statusEl.textContent = err.message;
    }
}

loadAll();