// public/js/pages/login.js
import { login, signup } from '../api.js';
import { clearSession, getSession, setSession } from '../session.js';

const statusEl = document.getElementById('session-status');
const logoutBtn = document.getElementById('logout-btn');

function renderSession() {
    const { user } = getSession();
    if (user) {
        statusEl.textContent = `Signed in as ${user.name || user.email} (${user.role})`;
        logoutBtn.hidden = false;
    } else {
        statusEl.textContent = 'Not signed in.';
        logoutBtn.hidden = true;
    }
}

function redirectByRole(role) {
    if (role === 'organizer') window.location.href = '/organizer';
    else if (role === 'staff') window.location.href = '/checkin';
    else window.location.href = '/tickets';
}

document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    statusEl.textContent = 'Signing in...';
    try {
        const res = await login({
            email: document.getElementById('login-email').value,
            password: document.getElementById('login-password').value,
        });
        setSession(res.token, res.user);
        redirectByRole(res.user.role);
    } catch (err) {
        statusEl.textContent = err.message;
    }
});

document.getElementById('signup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    statusEl.textContent = 'Creating account...';
    try {
        const res = await signup({
            name: document.getElementById('signup-name').value,
            email: document.getElementById('signup-email').value,
            password: document.getElementById('signup-password').value,
            role: document.getElementById('signup-role').value,
        });
        setSession(res.token, res.user);
        redirectByRole(res.user.role);
    } catch (err) {
        statusEl.textContent = err.message;
    }
});

logoutBtn.addEventListener('click', () => {
    clearSession();
    renderSession();
});

renderSession();