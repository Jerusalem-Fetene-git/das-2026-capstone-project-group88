export function createSeatService({ repository, now = () => new Date(), offerHoldMs = 15 * 60 * 1000 }) {
    async function offerNextInLine(tierId) {
        const tier = await repository.findTier(tierId);
        if (!tier) return null;

        const available = tier.capacity - tier.sold;
        if (available <= 0) return null;

        const next = await repository.findNextWaiting(tierId, available);
        if (!next) return null;

        // Hold the seats in the tier so nobody else can take them during the offer window
        if (!(await repository.reserveSeats(tierId, next.quantity))) {
            return null;
        }

        const current = now();
        const offerExpiresAt = new Date(current.getTime() + offerHoldMs).toISOString();
        const offered = await repository.offerWaitlist(next.id, current.toISOString(), offerExpiresAt);
        if (!offered) {
            await repository.releaseSeats(tierId, next.quantity);
            return null;
        }

        return repository.findWaitlistById(next.id);
    }

    async function releaseAndOffer(tierId, quantity) {
        const released = await repository.releaseSeats(tierId, quantity);
        if (!released) return null;
        return offerNextInLine(tierId);
    }

    return { offerNextInLine, releaseAndOffer };
}