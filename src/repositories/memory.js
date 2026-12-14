// Build 4: a repository that keeps everything in memory.
// It only reads and writes. Every rule lives in the services.
// Build 5 adds src/repositories/sqlite.js with the same async methods. The
// server uses SQLite; this one stays for fast tests and comparison.
//
// Records are copied in and out, so a caller can never change stored data by
// editing an object it was handed. That is how a real database behaves too.

const copy = (record) => (record === undefined ? undefined : structuredClone(record));

export function createMemoryRepository() {
  const users = new Map(); // userId -> user
  const events = new Map(); // eventId -> event
  const tiers = new Map(); // tierId -> tier
  const bookings = new Map(); // reference -> booking  (O(1) lookup by reference)
  const waitlist = [];

  return {
    async insertUser(user) {
      if ([...users.values()].some((existing) => existing.email === user.email)) {
        throw new Error('UNIQUE constraint failed: users.email');
      }
      users.set(user.id, copy(user));
      return copy(user);
    },
    async findUserByEmail(email) {
      return copy([...users.values()].find((user) => user.email === email));
    },
    async findUserById(id) {
      return copy(users.get(id));
    },

    async insertEvent(event) {
      events.set(event.id, copy(event));
      return copy(event);
    },
    async findEvent(id) {
      return copy(events.get(id));
    },
    async updateEvent(event) {
      events.set(event.id, copy(event));
      return copy(event);
    },
    async listEvents() {
      return [...events.values()].map(copy);
    },
    async listEventsByOrganizer(organizerId) {
      return [...events.values()].filter((event) => event.organizerId === organizerId).map(copy);
    },

    async insertTier(tier) {
      tiers.set(tier.id, copy(tier));
      return copy(tier);
    },
    async findTier(id) {
      return copy(tiers.get(id));
    },
    async updateTier(tier) {
      tiers.set(tier.id, copy(tier));
      return copy(tier);
    },
    async listTiersForEvent(eventId) {
      return [...tiers.values()].filter((tier) => tier.eventId === eventId).map(copy);
    },

    // The same contract as sqlite.js: check and take the seats in one step.
    // There is no `await` between the check and the change, and JavaScript
    // runs one piece of code at a time, so no other request can get in between.
    async reserveSeats(tierId, quantity) {
      const tier = tiers.get(tierId);
      if (!tier || tier.sold + quantity > tier.capacity) return false;
      tier.sold += quantity;
      return true;
    },
    async releaseSeats(tierId, quantity) {
      const tier = tiers.get(tierId);
      if (!tier || tier.sold < quantity) return false;
      tier.sold -= quantity;
      return true;
    },

    async insertBooking(booking) {
      bookings.set(booking.reference, copy(booking));
      return copy(booking);
    },
    async findBookingByReference(reference) {
      return copy(bookings.get(reference));
    },
    async listBookingsForUser(userId) {
      // Newest first, the same order as sqlite.js.
      return [...bookings.values()].filter((booking) => booking.userId === userId).reverse().map(copy);
    },
    async updateBooking(booking) {
      bookings.set(booking.reference, copy(booking));
      return copy(booking);
    },
          async compareAndSetBookingStatus({ reference, expectedStatus, nextStatus, refundCents = 0, cancelledAt = null, expiredAt = null }) {
      const existing = bookings.get(reference);
      if (!existing || existing.status !== expectedStatus) return false;
      existing.status = nextStatus;
      existing.refundCents = refundCents;
      if (cancelledAt !== null) existing.cancelledAt = cancelledAt;
      if (expiredAt !== null) existing.expiredAt = expiredAt;
      return true;
    },
    async listExpiredPendingBookings(cutoffIso) {
      return [...bookings.values()]
        .filter((b) => b.status === 'pending' && b.createdAt <= cutoffIso)
        .map(copy);
    },
    async checkInBooking(reference, staffId, nowIso) {
      const existing = bookings.get(reference);
      if (!existing || existing.status !== 'paid' || existing.checkedInAt) return false;
      existing.status = 'checked_in';
      existing.checkedInAt = nowIso;
      existing.checkedInBy = staffId;
      return true;
    },
    async insertWaitlist(entry) {
      const saved = { ...copy(entry), seq: waitlist.length + 1 };
      waitlist.push(saved);
      return copy(saved);
    },
    async findWaitlistById(id) {
      return copy(waitlist.find((w) => w.id === id));
    },
    async findActiveWaitlist(userId, tierId) {
      return copy(waitlist.find((w) => w.userId === userId && w.tierId === tierId && (w.status === 'waiting' || w.status === 'offered')));
    },
    async findNextWaiting(tierId, maxQuantity) {
      return copy(waitlist.find((w) => w.tierId === tierId && w.status === 'waiting' && w.quantity <= maxQuantity));
    },
    async offerWaitlist(id, offeredAt, offerExpiresAt) {
      const w = waitlist.find((item) => item.id === id && item.status === 'waiting');
      if (!w) return false;
      w.status = 'offered';
      w.offeredAt = offeredAt;
      w.offerExpiresAt = offerExpiresAt;
      return true;
    },
    async acceptWaitlist(id) {
      const w = waitlist.find((item) => item.id === id && item.status === 'offered');
      if (!w) return false;
      w.status = 'accepted';
      return true;
    },
    async expireWaitlist(id) {
      const w = waitlist.find((item) => item.id === id && item.status === 'offered');
      if (!w) return false;
      w.status = 'expired';
      return true;
    },
    async listExpiredWaitlistOffers(nowIso) {
      return waitlist
        .filter((w) => w.status === 'offered' && w.offerExpiresAt && w.offerExpiresAt <= nowIso)
        .map(copy);
    },
    async listWaitlistForUser(userId) {
      return waitlist.filter((w) => w.userId === userId).slice().reverse().map(copy);
    },
    close() {},
  };
}
