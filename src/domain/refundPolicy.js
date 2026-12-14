import { DomainError } from './errors.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function toMs(value) {
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number') return value;
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) throw new DomainError('VALIDATION', 'Invalid date value');
    return ms;
}

export function calculateRefund({ amountCents, startsAt, now }) {
    const startMs = toMs(startsAt);
    const nowMs = toMs(now);

    if (nowMs >= startMs) {
        throw new DomainError('EVENT_STARTED', 'Cannot cancel a booking after the event has started');
    }

    const remainingMs = startMs - nowMs;

    if (remainingMs >= 7 * DAY_MS) {
        return { refundPercent: 100, refundCents: amountCents };
    }
    if (remainingMs >= 2 * DAY_MS) {
        return { refundPercent: 50, refundCents: Math.floor((amountCents * 50) / 100) };
    }
    return { refundPercent: 0, refundCents: 0 };
}