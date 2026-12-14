export function createMaintenanceJob({
    repository,
    seatService,
    holdMs = 10 * 60 * 1000,
    now = () => new Date(),
}) {
    async function runOnce() {
        const current = now();
        const nowIso = current.toISOString();
        const cutoffIso = new Date(current.getTime() - holdMs).toISOString();

        let expiredBookings = 0;
        let expiredOffers = 0;

        // 1. Cancel unpaid pending bookings older than holdMs and offer freed seats to waitlist
        const stalePending = await repository.listExpiredPendingBookings(cutoffIso);
        for (const booking of stalePending) {
            const changed = await repository.compareAndSetBookingStatus({
                reference: booking.reference,
                expectedStatus: 'pending',
                nextStatus: 'cancelled',
                refundCents: 0,
                cancelledAt: nowIso,
                expiredAt: nowIso,
            });
            if (!changed) continue;
            await seatService.releaseAndOffer(booking.tierId, booking.quantity);
            expiredBookings += 1;
        }

        // 2. Expire lapsed waitlist offers and pass seats to the next waiting person
        const staleOffers = await repository.listExpiredWaitlistOffers(nowIso);
        for (const offer of staleOffers) {
            const changed = await repository.expireWaitlist(offer.id);
            if (!changed) continue;
            await seatService.releaseAndOffer(offer.tierId, offer.quantity);
            expiredOffers += 1;
        }

        return { expiredBookings, expiredOffers };
    }

    function start(intervalMs = 5000) {
        const timer = setInterval(() => {
            runOnce().catch((err) => console.error('[maintenance]', err));
        }, intervalMs);
        timer.unref();
        return () => clearInterval(timer);
    }

    return { runOnce, start };
}