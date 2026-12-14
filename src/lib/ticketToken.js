import crypto from 'node:crypto';
import { DomainError } from '../domain/errors.js';

const PREFIX = 'tkt1';

export function createTicketTokenService({ secret = process.env.TICKET_SECRET } = {}) {
    if (!secret) {
        if (process.env.NODE_ENV === 'production') {
            throw new Error('TICKET_SECRET environment variable must be set in production');
        }
        secret = 'dev-only-ticket-secret-not-for-prod';
    }

    function sign({ reference, issuedAt }) {
        const payload = { reference, issuedAt };
        const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
        const sig = crypto
            .createHmac('sha256', secret)
            .update(`${PREFIX}.${encoded}`)
            .digest('base64url');
        return `${PREFIX}.${encoded}.${sig}`;
    }

    function verify(token) {
        if (typeof token !== 'string') {
            throw new DomainError('INVALID', 'Ticket code is invalid');
        }
        const parts = token.trim().split('.');
        if (parts.length !== 3 || parts[0] !== PREFIX) {
            throw new DomainError('INVALID', 'Ticket code is invalid');
        }

        const [, encoded, providedSig] = parts;
        const expectedSig = crypto
            .createHmac('sha256', secret)
            .update(`${PREFIX}.${encoded}`)
            .digest('base64url');

        const a = Buffer.from(providedSig, 'utf8');
        const b = Buffer.from(expectedSig, 'utf8');
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
            throw new DomainError('INVALID', 'Ticket code is invalid');
        }

        let payload;
        try {
            payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
        } catch {
            throw new DomainError('INVALID', 'Ticket code is invalid');
        }

        if (!payload?.reference || !payload?.issuedAt) {
            throw new DomainError('INVALID', 'Ticket code is invalid');
        }
        return payload;
    }

    return { sign, verify };
}