// Inventory changes stay atomic in the repository. Once seats are released,
// the waitlist gets the first chance to reserve them as a timed offer.
export function createSeatService({ repository, waitlistService }) {
  return {
    async transitionAndRelease(booking, expectedStatus, updatedBooking) {
      const changed = await repository.transitionBooking(booking.reference, expectedStatus, updatedBooking, {
        releaseSeats: true,
      });
      if (changed) await waitlistService?.offerNext(booking.tierId);
      return changed;
    },

    async releaseSeats(tierId, quantity) {
      const released = await repository.releaseSeats(tierId, quantity);
      if (released) await waitlistService?.offerNext(tierId);
      return released;
    },
  };
}
