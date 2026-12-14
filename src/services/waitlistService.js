import { DomainError } from '../domain/errors.js';
import { newId, referenceCode } from '../domain/ids.js';
import { requireQuantity, requireText } from '../domain/validation.js';
import { requireActor } from './eventService.js';

export function createWaitlistService({ repository, seatService, now = () => new Date() }) {
    async function uniqueReference() {
        let reference;
        do {
            reference = referenceCode();
        } while (await repository.findBookingByReference(reference));
        return reference;
    }

    return {
        async join(actorId, input) {
            const userId = requireActor(actorId);
            const tierId = requireText(input?.tierId, 'tierId');
            const quantity = input?.quantity ?? 1;
            requireQuantity(quantity);

            const tier = await repository.findTier(tierId);
            if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');

            const event = await repository.findEvent(tier.eventId);
            if (!event || event.status !== 'published') {
                throw new DomainError('INVALID_STATE', 'Event is not published');
            }

            if (tier.capacity - tier.sold >= quantity) {
                throw new DomainError('NOT_SOLD_OUT', 'This tier still has seats available');
            }
            if (await repository.findActiveWaitlist(userId, tierId)) {
                throw new DomainError('ALREADY_ON_WAITLIST', 'You are already on the waitlist for this tier');
            }

            return repository.insertWaitlist({
                id: newId(),
                eventId: event.id,
                tierId,
                userId,
                quantity,
                createdAt: now().toISOString(),
            });
        },

        async accept(actorId, waitlistId) {
            const userId = requireActor(actorId);
            const entry = await repository.findWaitlistById(waitlistId);
            if (!entry) throw new DomainError('NOT_FOUND', 'Waitlist entry not found');
            if (entry.userId !== userId) throw new DomainError('FORBIDDEN', 'Not your waitlist offer');

            const current = now();
            const expiredByTime =
                entry.status === 'offered' && current.getTime() > Date.parse(entry.offerExpiresAt);

            if (entry.status === 'expired' || expiredByTime) {
                if (entry.status === 'offered' && (await repository.expireWaitlist(entry.id))) {
                    await seatService.releaseAndOffer(entry.tierId, entry.quantity);
                }
                throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
            }

            if (entry.status !== 'offered') {
                throw new DomainError('INVALID_STATE', 'No active offer to accept');
            }
            if (!(await repository.acceptWaitlist(entry.id))) {
                throw new DomainError('OFFER_EXPIRED', 'This waitlist offer is no longer active');
            }

            const tier = await repository.findTier(entry.tierId);
            // Seats are already held by the offer; convert directly into a pending booking
            const booking = await repository.insertBooking({
                id: newId(),
                reference: await uniqueReference(),
                userId,
                eventId: entry.eventId,
                tierId: entry.tierId,
                quantity: entry.quantity,
                amountCents: tier.priceCents * entry.quantity,
                status: 'pending',
                createdAt: current.toISOString(),
            });

            return { entry: await repository.findWaitlistById(entry.id), booking };
        },

        async listMine(actorId) {
            const entries = await repository.listWaitlistForUser(requireActor(actorId));
            return Promise.all(
                entries.map(async (entry) => {
                    const [event, tier] = await Promise.all([
                        repository.findEvent(entry.eventId),
                        repository.findTier(entry.tierId),
                    ]);
                    return {
                        ...entry,
                        event: event && {
                            title: event.title,
                            city: event.city,
                            venue: event.venue,
                            startsAt: event.startsAt,
                        },
                        tierName: tier?.name,
                    };
                }),
            );
        },
    };
}