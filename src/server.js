import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createAppServer } from './http/app.js';
import { Router } from './http/router.js';
import { registerApiRoutes } from './http/routes.js';
import { createMaintenanceJob } from './jobs/maintenance.js';
import { systemClock } from './lib/clock.js';
import { createMockPaymentGateway } from './lib/mockPaymentGateway.js';
import { createRateLimiter } from './lib/rateLimit.js';
import { createTicketTokenService } from './lib/ticketToken.js';
import { createSqliteRepository } from './repositories/sqlite.js';
import { createAuthService } from './services/authService.js';
import { createBookingService } from './services/bookingService.js';
import { createCheckinService } from './services/checkinService.js';
import { createEventService } from './services/eventService.js';
import { createSeatService } from './services/seatService.js';
import { createWaitlistService } from './services/waitlistService.js';
import { AUTH_SECRET, DATABASE_PATH, PORT, TICKET_SECRET } from './config.js';

export function createTicketingServer({
    repository = createSqliteRepository(),
    paymentGateway = createMockPaymentGateway(),
    authSecret = AUTH_SECRET ?? (process.env.NODE_ENV === 'production' ? undefined : randomBytes(32).toString('hex')),
    ticketSecret = TICKET_SECRET ?? (process.env.NODE_ENV === 'production' ? undefined : randomBytes(32).toString('hex')),
    now = systemClock.now,
    holdMs = 10 * 60 * 1000,
    offerHoldMs = 15 * 60 * 1000,
} = {}) {
    if (!authSecret) throw new Error('AUTH_SECRET is required in production');
    if (!ticketSecret) throw new Error('TICKET_SECRET is required in production');

    const ticketTokenService = createTicketTokenService({ secret: ticketSecret });
    const seatService = createSeatService({ repository, now, offerHoldMs });
    const eventService = createEventService({ repository, now });
    const bookingService = createBookingService({
        repository,
        paymentGateway,
        seatService,
        ticketTokenService,
        holdMs,
        now,
    });
    const waitlistService = createWaitlistService({ repository, seatService, now });
    const checkinService = createCheckinService({ repository, ticketTokenService, now });
    const authService = createAuthService({ repository, authSecret, now });
    const maintenance = createMaintenanceJob({ repository, seatService, holdMs, now });

    const loginLimiter = createRateLimiter({ windowMs: 60_000, maxAttempts: 20, now });
    const checkinLimiter = createRateLimiter({ windowMs: 60_000, maxAttempts: 60, now });

    const router = registerApiRoutes(new Router(), {
        eventService,
        bookingService,
        waitlistService,
        checkinService,
        authService,
        authSecret,
        now,
        loginLimiter,
        checkinLimiter,
    });

    const server = createAppServer({ router });
    server.maintenance = maintenance;
    return server;
}

export function startServer(port = PORT, databasePath = DATABASE_PATH) {
    const repository = createSqliteRepository({ path: databasePath });
    const server = createTicketingServer({ repository });
    const stopMaintenance = server.maintenance.start(5000);

    server.on('close', () => {
        stopMaintenance();
        repository.close();
    });

    server.listen(port, () => {
        console.log(`Event ticketing server listening on port ${port}`);
        console.log(`Data is stored in ${databasePath}`);
        if (!AUTH_SECRET) console.log('AUTH_SECRET is not set: logins end when the server restarts.');
        if (!TICKET_SECRET) console.log('TICKET_SECRET is not set: ticket QR codes reset when the server restarts.');
    });

    const shutDown = () => server.close(() => process.exit(0));
    process.once('SIGINT', shutDown);
    process.once('SIGTERM', shutDown);
    return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    startServer();
}