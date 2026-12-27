// Ajustes: color, calendarios, avisos y acceso.
import { h, icon, mount, api, attempt, field, toast, confirmDialog } from '../ui.js';
import { state, emit } from '../state.js';
import { pushSupported, isStandalone, isIOS, currentSubscription, enablePush, disablePush, testPush } from '../push.js';

function timeAgo(sqlDate) {
  if (!sqlDate) return 'nunca';
  const d = new Date(sqlDate.replace(' ', 'T') + 'Z');
  const min = Math.round((Date.now() - d) / 60000);
  if (min < 1) return 'ahora mismo';
  if (min < 60) return `hace ${min} min`;
  return d.toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

// Los demás tonos salen de este en styles.css. Contraste medido en claro y oscuro: mídelo también si añades alguno.
const THEMES = [
  ['Chocolate', ''],
  ['Burdeos', '#6b2233'],
  ['Frambuesa', '#9c3560'],
  ['Terracota', '#8f4428'],
  ['Bosque', '#24473a'],
  ['Petróleo', '#17505a'],
  ['Noche', '#22375a'],
  ['Lavanda', '#5d4a8a'],
];

function colorCard() {
  return h(
    'section',
    { class: 'card pad', 'aria-labelledby': 'color-title' },
    h('h2', { class: 'card-title', id: 'color-title' }, 'Color de la app'),
    h(
      'div',
      { class: 'themes', role: 'radiogroup', 'aria-labelledby': 'color-title' },
      THEMES.map(([name, color]) =>
        h(
          'label',
          { class: 'theme', style: { '--swatch': color || '#3b2821' } },
          h('input', { type: 'radio', name: 'app-color', class: 'sr-only', checked: window.appTheme.get() === color, onchange: () => window.appTheme.set(color) }),
          h('span', { class: 'theme-swatch' }, icon('check')),
          name
        )
      )
    ),
    h('p', { class: 'muted small' }, 'Se guarda en este dispositivo')
  );
}

async function calendarsCard(root, params) {
  const info = await api('/api/calendars');
  const writable = info.calendars.filter((c) => !c.read_only);

  const icloudUser = h('input', { type: 'email', placeholder: 'tu-apple-id@icloud.com', autocomplete: 'username' });
  const icloudPass = h('input', { type: 'password', placeholder: 'xxxx-xxxx-xxxx-xxxx', autocomplete: 'off' });
  const icloudForm = h(
    'form',
    {
      class: 'stack',
      hidden: true,
      onsubmit: async (e) => {
        e.preventDefault();
        const btn = e.submitter;
        btn.disabled = true;
        btn.textContent = 'Conectando…';
        const r = await attempt(() => api('/api/calendars/icloud', { method: 'POST', body: { username: icloudUser.value, password: icloudPass.value } }), 'iCloud conectado');
        btn.disabled = false;
        btn.textContent = 'Conectar iCloud';
        if (r) {
          emit('calendar');
          renderSettings(root, params);
        }
      },
    },
    h(
      'p',
      { class: 'muted small' },
      'Necesitas una ',
      h('strong', {}, 'contraseña específica de app'),
      ' (no la de tu Apple ID): en appleid.apple.com → Inicio de sesión y seguridad → Contraseñas específicas de app → Generar. Escríbela tú aquí; se guarda solo en tu servidor.'
    ),
    field('Apple ID', icloudUser),
    field('Contraseña de app', icloudPass),
    h('div', { class: 'row end' }, h('button', { type: 'submit', class: 'btn primary' }, 'Conectar iCloud'))
  );

  const targetSel = h(
    'select',
    {
      onchange: async (e) => {
        if (await attempt(() => api('/api/calendars/settings', { method: 'POST', body: { taskCalendar: e.target.value || null } }), 'Guardado: las tareas se enviarán a ese calendario')) emit('calendar');
      },
    },
    h('option', { value: '' }, 'No enviar las tareas'),
    writable.map((c) => h('option', { value: c.id, selected: c.id === info.taskCalendar }, `${c.name} (${info.accounts.find((a) => a.id === c.account_id)?.provider === 'google' ? 'Google' : 'iCloud'})`))
  );

  const catMap = { ...info.categoryCalendars };
  const catRows = state.categories.map((c) =>
    h(
      'div',
      { class: 'row between' },
      h('span', {}, h('span', { class: 'dot', style: { background: c.color } }), ' ', c.name),
      h(
        'select',
        {
          'aria-label': `Calendario para ${c.name}`,
          onchange: async (e) => {
            if (e.target.value) catMap[c.id] = Number(e.target.value);
            else delete catMap[c.id];
            await attempt(() => api('/api/calendars/settings', { method: 'POST', body: { categoryCalendars: catMap } }), 'Guardado');
          },
        },
        h('option', { value: '' }, 'El de por defecto'),
        writable.map((w) => h('option', { value: w.id, selected: Number(catMap[c.id]) === w.id }, w.name))
      )
    )
  );

  return h(
    'section',
    { class: 'card pad stack' },
    h('h2', { class: 'card-title' }, icon('calendar'), 'Calendarios'),
    params.get('error') && h('p', { class: 'notice is-error' }, params.get('error')),
    params.get('ok') === 'google' && h('p', { class: 'notice' }, '✓ Google Calendar conectado'),
    info.lastError && h('p', { class: 'notice is-error' }, 'Último error: ', info.lastError.message),
    info.accounts.length
      ? h(
          'ul',
          { class: 'accounts' },
          info.accounts.map((a) =>
            h(
              'li',
              { class: 'stack-s' },
              h(
                'div',
                { class: 'row between' },
                h('span', {}, h('strong', {}, a.provider === 'google' ? 'Google' : 'iCloud'), ' · ', a.name, h('span', { class: 'muted small block' }, `Sincronizado ${timeAgo(a.last_sync)}`, a.last_error ? ` · ⚠ ${a.last_error}` : '')),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'btn danger ghost small',
                    onclick: async () => {
                      if (!(await confirmDialog(`¿Desconectar ${a.name}? Los eventos ya creados en ese calendario se quedan allí.`, { ok: 'Desconectar' }))) return;
                      if (await attempt(() => api(`/api/calendars/accounts/${a.id}`, { method: 'DELETE' }), 'Cuenta desconectada')) renderSettings(root, params);
                    },
                  },
                  'Desconectar'
                )
              ),
              h(
                'ul',
                { class: 'cal-list' },
                info.calendars
                  .filter((c) => c.account_id === a.id)
                  .map((c) =>
                    h(
                      'li',
                      {},
                      h(
                        'label',
                        { class: 'check' },
                        h('input', {
                          type: 'checkbox',
                          checked: Boolean(c.visible),
                          onchange: (e) => attempt(() => api(`/api/calendars/calendars/${c.id}`, { method: 'PATCH', body: { visible: e.target.checked } })),
                        }),
                        h('span', { class: 'dot', style: { background: c.color } }),
                        h('span', {}, c.name, c.read_only ? h('span', { class: 'muted small' }, ' · solo lectura') : '')
                      )
                    )
                  )
              )
            )
          )
        )
      : h('p', { class: 'muted' }, 'Conecta tus calendarios para ver tus eventos junto a las tareas y que las tareas con fecha aparezcan también en ellos.'),
    h(
      'div',
      { class: 'row wrap' },
      info.google.configured
        ? h('a', { class: 'btn', href: '/api/calendars/google/connect' }, '+ Conectar Google Calendar')
        : h('span', { class: 'muted small' }, 'Google: falta configurar el servidor (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET y PUBLIC_URL). Mira el README.'),
      h('button', { type: 'button', class: 'btn', onclick: () => (icloudForm.hidden = !icloudForm.hidden) }, '+ Conectar iCloud')
    ),
    icloudForm,
    info.accounts.length > 0 &&
      h(
        'div',
        { class: 'stack' },
        !info.taskCalendar && !Object.keys(info.categoryCalendars).length &&
          h('p', { class: 'notice is-error' }, 'Ahora mismo las tareas no se envían a ningún calendario. Elige uno aquí debajo.'),
        field('Enviar las tareas con fecha a', targetSel, 'Se crean como eventos; si los mueves desde Google o Apple, la tarea también cambia.'),
        writable.length > 1 && h('details', {}, h('summary', {}, 'Un calendario distinto por categoría'), h('div', { class: 'stack-s' }, catRows)),
        h(
          'button',
          {
            type: 'button',
            class: 'btn ghost',
            onclick: async (e) => {
              e.target.disabled = true;
              await attempt(() => api('/api/calendars/sync', { method: 'POST', body: {} }), 'Calendarios sincronizados');
              renderSettings(root, params);
            },
          },
          icon('repeat'), 'Sincronizar ahora'
        )
      )
  );
}

async function pushCard() {
  const { time } = await api('/api/morning-summary');
  const hours = ['06:00', '06:30', '07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00'];
  const summary = h(
    'select',
    { onchange: (e) => attempt(() => api('/api/morning-summary', { method: 'PUT', body: { time: e.target.value } }), 'Guardado') },
    h('option', { value: '' }, 'No enviar'),
    hours.map((t) => h('option', { value: t, selected: t === time }, `A las ${t}`))
  );
  const status = h('p', { class: 'muted' });
  const actions = h('div', { class: 'row wrap' });
  const card = h('section', { class: 'card pad stack' }, h('h2', { class: 'card-title' }, icon('bell'), 'Avisos en este dispositivo'), status, actions, field('Resumen de la mañana', summary), h('p', { class: 'muted small' }, 'Un aviso con las tareas, los eventos y los pagos del día. Si no hay nada, no llega.'));

  const render = async () => {
    actions.replaceChildren();
    if (!window.isSecureContext) {
      status.textContent = 'Los avisos necesitan que abras la app con https:// (tu dominio).';
      return;
    }
    if (!pushSupported()) {
      status.textContent = isIOS() && !isStandalone()
        ? 'En iPhone, primero añade la app a la pantalla de inicio: botón Compartir → "Añadir a pantalla de inicio". Después ábrela desde el icono y vuelve aquí.'
        : 'Este navegador no admite notificaciones push.';
      return;
    }
    if (Notification.permission === 'denied') {
      status.textContent = isIOS() ? 'Has bloqueado las notificaciones. Permítelas en Ajustes del iPhone → Notificaciones → Nicole.' : 'Has bloqueado las notificaciones para esta web. Permítelas en los ajustes del navegador.';
      return;
    }
    const sub = await currentSubscription();
    status.textContent = sub
      ? 'Activados: recibirás los avisos de tareas, los pagos fijos del día y cuando te acerques a un presupuesto.'
      : 'Recibe avisos de tus tareas, de los pagos fijos y de los presupuestos aunque tengas la app cerrada.';
    actions.append(
      sub
        ? h('button', { type: 'button', class: 'btn', onclick: () => attempt(disablePush, 'Avisos desactivados').then(render) }, 'Desactivar')
        : h('button', { type: 'button', class: 'btn primary', onclick: () => attempt(enablePush, 'Avisos activados').then(render) }, 'Activar avisos'),
      sub ? h('button', { type: 'button', class: 'btn ghost', onclick: () => attempt(testPush, 'Aviso de prueba enviado') }, 'Enviar prueba') : ''
    );
  };
  await render();
  return card;
}

function accessCard() {
  const current = h('input', { type: 'password', autocomplete: 'current-password' });
  const next = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8 });
  return h(
    'section',
    { class: 'card pad stack' },
    h('h2', { class: 'card-title' }, icon('lock'), 'Acceso'),
    h(
      'details',
      {},
      h('summary', {}, 'Cambiar la contraseña'),
      h(
        'form',
        {
          class: 'stack',
          onsubmit: async (e) => {
            e.preventDefault();
            if (await attempt(() => api('/api/auth/password', { method: 'POST', body: { current: current.value, password: next.value } }), 'Contraseña cambiada. Se ha cerrado la sesión en el resto de dispositivos.')) {
              current.value = next.value = '';
            }
          },
        },
        field('Contraseña actual', current),
        field('Nueva contraseña', next, 'Al menos 8 caracteres'),
        h('div', { class: 'row end' }, h('button', { type: 'submit', class: 'btn primary' }, 'Cambiar'))
      )
    ),
    h(
      'button',
      {
        type: 'button',
        class: 'btn ghost',
        onclick: async () => {
          await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
          location.href = '/login.html';
        },
      },
      'Cerrar sesión'
    )
  );
}

export async function renderSettings(root, params) {
  const [cal, push] = await Promise.all([calendarsCard(root, params), pushCard()]);
  mount(root, h('a', { href: '#mas', class: 'link' }, icon('left'), 'Más'), colorCard(), cal, push, accessCard());
  void toast;
}
