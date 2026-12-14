import { DomainError } from '../domain/errors.js';
import { requireText } from '../domain/validation.js';

export function createCheckinService({ repository, ticketTokenService, now = () => new Date() }) {
    return {
        async checkIn(staffId, input) {
            const token = requireText(input?.token, 'token');
            const { reference } = ticketTokenService.verify(token);

            const booking = await repository.findBookingByReference(reference);
            if (!booking) {
                throw new DomainError('INVALID', 'Ticket code is invalid');
            }
            if (input?.eventId && booking.eventId !== input.eventId) {
                throw new DomainError('WRONG_EVENT', 'This ticket belongs to a different event');
            }
            if (booking.status === 'cancelled' || booking.status === 'refunded') {
                throw new DomainError('INVALID_STATE', `Booking was ${booking.status} and cannot be admitted`);
            }
            if (booking.status === 'pending') {
                throw new DomainError('INVALID_STATE', 'Booking has not been paid');
            }

            const checkedInAt = now().toISOString();
            // Single atomic UPDATE: if two staff scan together, exactly one gets changes === 1
            const admitted = await repository.checkInBooking(reference, staffId, checkedInAt);
            if (!admitted) {
                const latest = await repository.findBookingByReference(reference);
                throw new DomainError(
                    'ALREADY_CHECKED_IN',
                    `Already checked in at ${latest?.checkedInAt ?? 'unknown time'}`,
                );
            }

            return {
                admitted: true,
                reference,
                eventId: booking.eventId,
                quantity: booking.quantity,
                checkedInAt,
            };
        },
    };
}