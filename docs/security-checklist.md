# Security Checklist

- **Passwords:** Per-user random salt + `scrypt` + `timingSafeEqual`; hashes are never returned by the API.
- **Login Tokens:** HS256 signed with `AUTH_SECRET`, `alg === 'HS256'` enforced, verified with `timingSafeEqual`, and expiry checked.
- **QR Ticket Tokens:** HMAC-SHA256 signed with a separate `TICKET_SECRET` env var (no production default); payload contains only `{ reference, issuedAt }` and zero PII.
- **Authorization:** Server-side `requireRole` (`organizer`, `attendee`, `staff`) and ownership checks on every protected route.
- **SQL Injection & Concurrency:** Parameterized `?` SQLite queries, atomic `reserveSeats`, compare-and-set cancel/expire, and atomic `UPDATE ... WHERE checked_in_at IS NULL` check-in.
- **HTTP Hardening:** `Content-Security-Policy` (no inline scripts), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and per-IP rate limiting on login and check-in.