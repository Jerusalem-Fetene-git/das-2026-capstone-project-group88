// public/js/pages/organizer.js
import { addTier, createEvent, listMyEvents, publishEvent, unpublishEvent } from '../api.js';
import { getSession } from '../session.js';

const statusEl = document.getElementById('org-status');
const listEl = document.getElementById('org-events-list');

function el(tag, text, attrs = {}) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
}

async function loadOrganizerEvents() {
    const { user } = getSession();
    if (!user || user.role !== 'organizer') {
        statusEl.textContent = 'Log in with an organizer account to manage events.';
        return;
    }

    statusEl.textContent = 'Loading events...';
    try {
        const { events } = await listMyEvents();
        statusEl.textContent = '';
        listEl.replaceChildren();

        for (const evt of events) {
            const card = el('article', undefined, { class: 'card' });
            card.appendChild(el('h3', `${evt.title} (${evt.status})`));
            card.appendChild(el('p', `${evt.city} · ${evt.venue || 'TBA'} · ${evt.startsAt}`));

            const pubBtn = el('button', evt.status === 'published' ? 'Unpublish' : 'Publish', { type: 'button' });
            pubBtn.addEventListener('click', async () => {
                try {
                    if (evt.status === 'published') await unpublishEvent(evt.id);
                    else await publishEvent(evt.id);
                    await loadOrganizerEvents();
                } catch (err) {
                    statusEl.textContent = err.message;
                }
            });
            card.appendChild(pubBtn);

            const tierForm = el('form');
            const nameIn = el('input', undefined, { type: 'text', placeholder: 'Tier name', required: 'true' });
            const priceIn = el('input', undefined, { type: 'number', placeholder: 'Price (?)', min: '0', required: 'true' });
            const capIn = el('input', undefined, { type: 'number', placeholder: 'Capacity', min: '1', required: 'true' });
            const addBtn = el('button', 'Add tier', { type: 'submit' });
            tierForm.append(nameIn, priceIn, capIn, addBtn);
            tierForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                try {
                    await addTier(evt.id, {
                        name: nameIn.value,
                        priceCents: Math.round(Number(priceIn.value) * 100),
                        capacity: Number(capIn.value),
                    });
                    await loadOrganizerEvents();
                } catch (err) {
                    statusEl.textContent = err.message;
                }
            });
            card.appendChild(tierForm);

            listEl.appendChild(card);
        }
    } catch (err) {
        statusEl.textContent = err.message;
    }
}

document.getElementById('create-event-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await createEvent({
            title: document.getElementById('evt-title').value,
            city: document.getElementById('evt-city').value,
            venue: document.getElementById('evt-venue').value,
            startsAt: new Date(document.getElementById('evt-starts').value).toISOString(),
        });
        e.target.reset();
        await loadOrganizerEvents();
    } catch (err) {
        statusEl.textContent = err.message;
    }
});

loadOrganizerEvents();