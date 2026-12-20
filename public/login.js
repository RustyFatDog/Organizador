const $ = (s) => document.querySelector(s);

async function post(path, body) {
  const res = await fetch(`/api/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

function showError(msg) {
  const el = $('#login-error');
  el.textContent = msg;
  el.hidden = !msg;
}

function handle(form, fn) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true;
    showError('');
    try {
      await fn();
      location.href = '/';
    } catch (err) {
      showError(err.message);
    } finally {
      btn.disabled = false;
    }
  });
}

const status = await fetch('/api/auth/status').then((r) => r.json());
if (status.loggedIn) location.href = '/';
else if (status.needsSetup) $('#setup-form').hidden = false;
else $('#login-form').hidden = false;

handle($('#login-form'), () => post('login', { password: $('#password').value }));
handle($('#setup-form'), () => post('setup', { code: $('#setup-code').value, password: $('#setup-password').value }));
