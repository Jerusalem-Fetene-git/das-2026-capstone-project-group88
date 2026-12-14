import { assertTransition } from '../domain/bookingStateMachine.js';
import { DomainError } from '../domain/errors.js';
import { newId, referenceCode } from '../domain/ids.js';
import { calculateRefund } from '../domain/refundPolicy.js';
import { requireQuantity, requireText, soldOutError } from '../domain/validation.js';
import { requireActor } from './eventService.js';

function toPublicBooking(booking) {
    const { id, userId, chargeId, ...visible } = booking;
    return visible;
}

export function createBookingService({
    repository,
    paymentGateway,
    seatService,
    ticketTokenService,
    holdMs = 10 * 60 * 1000,
    now = () => new Date(),
}) {
    async function getOwnBooking(actorId, reference) {
        const booking = await repository.findBookingByReference(String(reference).toUpperCase());
        if (!booking) throw new DomainError('NOT_FOUND', 'Booking not found');
        if (booking.userId !== actorId) {
            throw new DomainError('FORBIDDEN', 'Only the person who made this booking can do that');
        }
        return booking;
    }

    async function uniqueReference() {
        let reference;
        do {
            reference = referenceCode();
        } while (await repository.findBookingByReference(reference));
        return reference;
    }

    return {
        async book(actorId, input) {
            const userId = requireActor(actorId);
            if (input === null || typeof input !== 'object' || Array.isArray(input)) {
                throw new DomainError('VALIDATION', 'Request body must be a JSON object');
            }
            const { tierId, quantity } = input;
            requireText(tierId, 'tierId');
            requireQuantity(quantity);

            const tier = await repository.findTier(tierId);
            if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');
            const event = await repository.findEvent(tier.eventId);
            if (!event || event.status !== 'published') {
                throw new DomainError('INVALID_STATE', 'This event is not open for booking');
            }

            if (!(await repository.reserveSeats(tierId, quantity))) {
                throw soldOutError((await repository.findTier(tierId)) ?? tier);
            }

            const booking = {
                id: newId(),
                reference: await uniqueReference(),
                userId,
                eventId: event.id,
                tierId,
                quantity,
                amountCents: tier.priceCents * quantity,
                status: 'pending',
                createdAt: now().toISOString(),
            };
            try {
                return toPublicBooking(await repository.insertBooking(booking));
            } catch (error) {
                await repository.releaseSeats(tierId, quantity);
                throw error;
            }
        },

        async listMine(actorId) {
            const bookings = await repository.listBookingsForUser(requireActor(actorId));
            return Promise.all(
                bookings.map(async (booking) => {
                    const [event, tier] = await Promise.all([
                        repository.findEvent(booking.eventId),
                        repository.findTier(booking.tierId),
                    ]);
                    return {
                        ...toPublicBooking(booking),
                        event: event && { title: event.title, city: event.city, venue: event.venue, startsAt: event.startsAt },
                        tierName: tier?.name,
                        ticketToken:
                            booking.status === 'paid' && ticketTokenService
                                ? ticketTokenService.sign({
                                        reference: booking.reference,
                                        issuedAt: booking.paidAt || booking.createdAt,
                                    })
                                : undefined,
                    };
                }),
            );
        },

        async getBooking(actorId, reference) {
            return toPublicBooking(await getOwnBooking(requireActor(actorId), reference));
        },

        async pay(actorId, reference, input) {
            const booking = await getOwnBooking(requireActor(actorId), reference);
            const current = now();
            const pastHold =
                booking.status === 'pending' && current.getTime() - Date.parse(booking.createdAt) > holdMs;

            if (booking.expiredAt || pastHold) {
                if (pastHold) {
                    const expired = await repository.compareAndSetBookingStatus({
                        reference: booking.reference,
                        expectedStatus: 'pending',
                        nextStatus: 'cancelled',
                        cancelledAt: current.toISOString(),
                        expiredAt: current.toISOString(),
                    });
                    if (expired && seatService) {
                        await seatService.releaseAndOffer(booking.tierId, booking.quantity);
                    }
                }
                throw new DomainError('BOOKING_EXPIRED', 'This booking hold has expired');
            }

            assertTransition(booking.status, 'paid');
            const paymentToken = requireText(input?.paymentToken, 'paymentToken');

            const charge = await paymentGateway.charge({
                amountCents: booking.amountCents,
                paymentToken,
                idempotencyKey: booking.reference,
            });
            if (charge.status !== 'succeeded') {
                throw new DomainError('PAYMENT_DECLINED', 'The card was declined. Try another card.');
            }

            const paid = { ...booking, status: 'paid', chargeId: charge.chargeId, paidAt: current.toISOString() };
            const saved = await repository.updateBooking(paid);
            return {
                ...toPublicBooking(saved),
                ticketToken: ticketTokenService
                    ? ticketTokenService.sign({ reference: saved.reference, issuedAt: saved.paidAt })
                    : undefined,
            };
        },

        async cancel(actorId, reference) {
            const booking = await getOwnBooking(requireActor(actorId), reference);
            if (booking.status === 'cancelled' || booking.status === 'refunded') {
                throw new DomainError('INVALID_TRANSITION', `Booking is already ${booking.status}`);
            }

            const event = await repository.findEvent(booking.eventId);
            const current = now();
            let nextStatus = 'cancelled';
            let refund = { refundPercent: 0, refundCents: 0 };

            if (booking.status === 'paid') {
                refund = calculateRefund({
                    amountCents: booking.amountCents,
                    startsAt: event.startsAt,
                    now: current,
                });
                nextStatus = 'refunded';
            }

            assertTransition(booking.status, nextStatus);

            // Compare-and-set guarantees two concurrent cancels cannot both release seats
            const changed = await repository.compareAndSetBookingStatus({
                reference: booking.reference,
                expectedStatus: booking.status,
                nextStatus,
                refundCents: refund.refundCents,
                cancelledAt: current.toISOString(),
            });
            if (!changed) {
                throw new DomainError('INVALID_TRANSITION', 'Booking status changed concurrently');
            }

            if (booking.status === 'paid' && refund.refundCents > 0) {
                await paymentGateway.refund({
                    chargeId: booking.chargeId,
                    amountCents: refund.refundCents,
                    idempotencyKey: booking.reference,
                });
            }

            if (seatService) {
                await seatService.releaseAndOffer(booking.tierId, booking.quantity);
            } else {
                await repository.releaseSeats(booking.tierId, booking.quantity);
            }

            return {
                ...toPublicBooking(await repository.findBookingByReference(booking.reference)),
                refundPercent: refund.refundPercent,
            };
        },
    };
}