import { checkinTicket } from '../api.js';
import { getSession } from '../session.js';

const statusEl = document.getElementById('staff-status');
const form = document.getElementById('checkin-form');
const tokenInput = document.getElementById('token-input');
const eventIdInput = document.getElementById('event-id-input');
const resultBox = document.getElementById('checkin-result');

const { user } = getSession();
if (!user || user.role !== 'staff') {
    statusEl.textContent = 'Please log in with a staff account on the Login page to scan tickets.';
} else {
    statusEl.textContent = `Signed in as staff: ${user.name || user.email}`;
}

form.addEventListener('submit', async (e) => {
    e.preventDefault();
    resultBox.hidden = false;
    resultBox.textContent = 'Verifying ticket...';
    try {
        const res = await checkinTicket({
            token: tokenInput.value.trim(),
            eventId: eventIdInput.value.trim() || undefined,
        });
        resultBox.textContent = `ADMITTED: Booking ${res.reference} (${res.quantity} ticket(s)) at ${res.checkedInAt}`;
        tokenInput.value = '';
    } catch (err) {
        resultBox.textContent = `REJECTED (${err.code || 'ERROR'}): ${err.message}`;
    }
});