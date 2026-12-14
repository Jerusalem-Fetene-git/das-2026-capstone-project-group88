// public/js/pages/checkin.js
import { checkinTicket } from '../api.js';

const form = document.getElementById('checkin-form');
const tokenInput = document.getElementById('token-input');
const eventIdInput = document.getElementById('event-id-input');
const resultBox = document.getElementById('checkin-result');

form.addEventListener('submit', async (e) => {
    e.preventDefault();
    resultBox.textContent = 'Checking ticket...';
    try {
        const res = await checkinTicket({
            token: tokenInput.value.trim(),
            eventId: eventIdInput.value.trim() || undefined,
        });
        resultBox.textContent = `ADMITTED: ${res.reference} (${res.quantity} ticket(s)) at ${res.checkedInAt}`;
        tokenInput.value = '';
    } catch (err) {
        resultBox.textContent = `REJECTED (${err.code || 'ERROR'}): ${err.message}`;
    }
});