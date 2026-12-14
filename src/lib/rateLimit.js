import { DomainError } from '../domain/errors.js';

export function createRateLimiter({ windowMs = 60_000, maxAttempts = 20, now = () => new Date() } = {}) {
    const buckets = new Map();

    return function checkLimit(key) {
        const currentMs = now().getTime();
        let bucket = buckets.get(key);
        if (!bucket || currentMs - bucket.start >= windowMs) {
            bucket = { start: currentMs, count: 0 };
            buckets.set(key, bucket);
        }
        bucket.count += 1;
        if (bucket.count > maxAttempts) {
            throw new DomainError('RATE_LIMITED', 'Too many attempts. Please try again shortly.');
        }
    };
}