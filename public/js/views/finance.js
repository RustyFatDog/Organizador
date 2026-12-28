// Apartado Ahorro: resumen, movimientos, presupuestos, objetivos, fijos y cuentas.
import { h, icon, mount, api, attempt, sheet, field, toast, confirmDialog, colorPicker, eur, eurShort, parseEuros, centsToInput, todayStr, monthStr, addMonths, monthLabel, dayLabel } from '../ui.js';
import { emit } from '../state.js';
import { barChart, hbarList, SERIES } from '../charts.js';

const TABS = [
  ['resumen', 'Resumen'],
  ['movimientos', 'Movimientos'],
  ['presupuestos', 'Presupuestos'],
  ['objetivos', 'Objetivos'],
  ['fijos', 'Fijos'],
  ['cuentas', 'Cuentas'],
];
const ACCOUNT_TYPES = { corriente: 'Cuenta corriente', ahorro: 'Ahorro', efectivo: 'Efectivo', otra: 'Otra' };

let month = monthStr();
let data = null;

export async function loadFinance() {
  data ??= await api(`finance?month=${month}`);
}

const accName = (id) => data.accounts.find((a) => a.id === id)?.name ?? '—';
const cat = (id) => data.categories.find((c) => c.id === id);

function amountInput(value) {
  return h('input', { type: 'text', inputmode: 'decimal', value: centsToInput(value), placeholder: '0,00', autocomplete: 'off', class: 'amount-input' });
}

function readAmount(input, { allowZero = false } = {}) {
  const v = parseEuros(input.value);
  if (!Number.isFinite(v) || v < 0 || (!allowZero && v === 0)) {
    input.focus();
    throw new Error('Escribe un importe válido');
  }
  return v;
}

async function save(fn, msg) {
  const r = await attempt(fn, msg);
  if (r !== undefined) emit('finance');
  return r;
}

// ---------- movimiento ----------

export function openTransactionEditor(tx = {}, finData = data) {
  data = finData ?? data;
  const isNew = !tx.id;
  let kind = tx.kind ?? 'expense';
  const amount = amountInput(tx.amount);
  const date = h('date-es', { value: tx.date ?? todayStr() });
  const account = h('select', {}, data.accounts.filter((a) => !a.archived || a.id === tx.account_id).map((a) => h('option', { value: a.id, selected: a.id === tx.account_id }, a.name)));
  const toAccount = h('select', {}, data.accounts.filter((a) => !a.archived || a.id === tx.to_account_id).map((a) => h('option', { value: a.id, selected: a.id === tx.to_account_id }, a.name)));
  const category = h('select');
  const note = h('input', { type: 'text', value: tx.note ?? '', maxlength: 300, placeholder: 'Ej.: Mercadona' });
  const kindBox = h('div', { class: 'segmented big', role: 'radiogroup', 'aria-label': 'Tipo' });

  const render = () => {
    kindBox.replaceChildren(
      ...[
        ['expense', 'Gasto'],
        ['income', 'Ingreso'],
        ['transfer', 'Traspaso'],
      ].map(([k, l]) => h('button', { type: 'button', class: `seg kind-${k}${kind === k ? ' is-on' : ''}`, role: 'radio', 'aria-checked': String(kind === k), onclick: () => ((kind = k), render()) }, l))
    );
    const cats = data.categories.filter((c) => c.kind === kind);
    const current = Number(category.value) || tx.category_id;
    category.replaceChildren(h('option', { value: '' }, 'Sin categoría'), ...cats.map((c) => h('option', { value: c.id, selected: c.id === current }, c.name)));
    catField.hidden = kind === 'transfer';
    toField.hidden = kind !== 'transfer';
    accField.querySelector('.field-label').textContent = kind === 'transfer' ? 'Desde' : 'Cuenta';
    if (kind === 'transfer' && toAccount.value === account.value) {
      const other = data.accounts.find((a) => String(a.id) !== account.value && !a.archived);
      if (other) toAccount.value = other.id;
    }
  };
  const catField = field('Categoría', category);
  const accField = field('Cuenta', account);
  const toField = field('Hacia', toAccount);

  const form = h(
    'form',
    {
      class: 'stack',
      onsubmit: async (e) => {
        e.preventDefault();
        let body;
        try {
          body = { kind, amount: readAmount(amount), date: date.value, account_id: Number(account.value), to_account_id: Number(toAccount.value), category_id: category.value ? Number(category.value) : null, note: note.value };
        } catch (err) {
          return toast(err.message, { error: true });
        }
        const r = await save(() => (isNew ? api('finance/transactions', { method: 'POST', body }) : api(`finance/transactions/${tx.id}`, { method: 'PUT', body })), isNew ? 'Movimiento apuntado' : 'Movimiento guardado');
        if (r) close();
      },
    },
    kindBox,
    field('Importe (€)', amount),
    h('div', { class: 'grid-2' }, catField, field('Fecha', date)),
    h('div', { class: 'grid-2' }, accField, toField),
    field('Nota', note),
    tx.recurring_id && h('p', { class: 'muted small' }, 'Apuntado automáticamente por un gasto/ingreso fijo.'),
    h(
      'div',
      { class: 'row between sheet-actions' },
      isNew
        ? h('span')
        : h(
            'button',
            {
              type: 'button',
              class: 'btn danger ghost',
              onclick: async () => {
                if (!(await confirmDialog('¿Borrar este movimiento?'))) return;
                if (await save(() => api(`finance/transactions/${tx.id}`, { method: 'DELETE' }).then(() => true), 'Movimiento borrado')) close();
              },
            },
            'Borrar'
          ),
      h('button', { type: 'submit', class: 'btn primary' }, isNew ? 'Apuntar' : 'Guardar')
    )
  );
  render();
  const { close } = sheet(isNew ? 'Nuevo movimiento' : 'Editar movimiento', form);
  if (isNew) setTimeout(() => amount.focus(), 50);
}

// ---------- secciones ----------

function monthNav(root) {
  return h(
    'div',
    { class: 'month-nav' },
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Mes anterior', onclick: () => ((month = addMonths(month, -1)), renderFinance(root, null, true)) }, icon('left')),
    h('strong', {}, monthLabel(month)),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Mes siguiente', onclick: () => ((month = addMonths(month, 1)), renderFinance(root, null, true)) }, icon('right'))
  );
}

async function summarySection() {
  const s = data.summary;
  const year = await api(`finance/year/${month.slice(0, 4)}`);
  const totalBalance = data.accounts.filter((a) => !a.archived).reduce((sum, a) => sum + a.balance, 0);
  const rate = s.income > 0 ? Math.round((s.saved / s.income) * 100) : null;
  const expenses = s.expenses.filter((c) => c.spent > 0).sort((a, b) => b.spent - a.spent);
  const monthsShort = ['E', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

  const goals = data.goals.filter((g) => !g.done);

  return [
    h(
      'section',
      { class: 'savings', 'aria-label': 'Ahorro del mes' },
      h('p', {}, 'Ahorrado este mes', h('strong', {}, eur(s.saved))),
      // La cinta es lo ingresado: un tramo por gasto y, al final, lo que queda.
      (s.income > 0 || s.expense > 0) &&
        h(
          'div',
          { class: 'ribbon', 'aria-hidden': 'true' },
          expenses.map((c) => h('i', { class: 'is-done', style: { flexGrow: c.spent, '--cat': c.color } })),
          s.saved > 0 && h('i', { class: 'is-saved', style: { flexGrow: s.saved } }, rate >= 20 && `${rate} %`)
        ),
      h('div', { class: 'row between' }, h('span', {}, 'Gastos ', h('b', {}, eur(s.expense))), h('span', {}, 'Ingresos ', h('b', {}, eur(s.income))))
    ),
    h(
      'div',
      { class: 'card pad' },
      h('h3', { class: 'sr-only' }, 'Gasto por categoría'),
      expenses.length
        ? hbarList(expenses.map((c) => ({ label: c.name, value: c.spent, color: c.color, max: c.budget || s.expense, extra: c.budget ? `de ${eur(c.budget)}` : `${Math.round((c.spent / s.expense) * 100)} % del gasto` })), { format: eur })
        : h('p', { class: 'empty small' }, 'Aún no hay gastos este mes.')
    ),
    s.pendingFixed.length > 0 &&
      h(
        'section',
        {},
        h('h3', { class: 'day-title' }, 'Falta este mes'),
        h('ul', { class: 'mini-list' }, s.pendingFixed.map((f) => h('li', { class: 'row between' }, h('span', {}, dayLabel(f.date), ' · ', f.name), h('span', { class: f.kind === 'expense' ? 'neg' : 'pos' }, f.kind === 'expense' ? '−' : '+', eur(f.amount)))))
      ),
    goals.map((g) =>
      h(
        'a',
        { class: 'goal-line', href: '#ahorro/objetivos' },
        h('span', { class: 'row between' }, h('strong', {}, g.name), h('span', { class: 'muted' }, `${eurShort(g.progress)} de ${eurShort(g.target)}`)),
        h('span', { class: 'ribbon', 'aria-hidden': 'true' }, Array.from({ length: 10 }, (_, i) => h('i', { class: g.progress / g.target >= (i + 1) / 10 ? 'is-saved' : undefined })))
      )
    ),
    h('div', { class: 'tile' }, h('span', { class: 'tile-label' }, 'Saldo total'), h('span', { class: 'tile-value' }, eur(totalBalance)), h('span', { class: 'tile-sub' }, `${data.accounts.filter((a) => !a.archived).length} cuentas`)),
    h(
      'div',
      { class: 'card pad' },
      h('h3', { class: 'card-title' }, `Año ${year.year}`, h('span', { class: 'muted small' }, ` · ahorrado ${eur(year.saved)}`)),
      barChart({
        title: `Ingresos y gastos por mes en ${year.year}`,
        series: [
          { key: 'income', name: 'Ingresos', color: SERIES.income },
          { key: 'expense', name: 'Gastos', color: SERIES.expense },
        ],
        format: eurShort,
        groups: year.months.map((m, i) => ({ label: monthsShort[i], fullLabel: `${monthLabel(m.month)} · ahorro ${eur(m.saved)}`, values: { income: m.income, expense: m.expense } })),
      })
    ),
  ];
}

/** Fila de un movimiento. Fuera de Ahorro, llama antes a loadFinance(). */
export function transactionRow(t, { showDate = false } = {}) {
  const c = cat(t.category_id);
  const sign = t.kind === 'expense' ? '−' : t.kind === 'income' ? '+' : '';
  const label = t.kind === 'transfer' ? `${accName(t.account_id)} → ${accName(t.to_account_id)}` : t.note || c?.name || (t.kind === 'expense' ? 'Gasto' : 'Ingreso');
  const meta = t.kind === 'transfer' ? ['Traspaso'] : [c?.name ?? 'Sin categoría', accName(t.account_id)];
  return h(
    'li',
    {},
    h(
      'button',
      { type: 'button', class: 'tx-row', onclick: () => openTransactionEditor(t) },
      h('span', { class: 'dot', style: { background: t.kind === 'transfer' ? '#9aa3a0' : c?.color ?? '#9aa3a0' } }),
      h('span', { class: 'grow' }, h('span', { class: 'block' }, label, t.recurring_id && [' ', icon('repeat')]), h('span', { class: 'muted small' }, [showDate && dayLabel(t.date), ...meta].filter(Boolean).join(' · '))),
      h('span', { class: `tx-amount ${t.kind === 'expense' ? 'neg' : t.kind === 'income' ? 'pos' : ''}` }, sign, eur(t.amount))
    )
  );
}

async function movementsSection(root) {
  const { transactions } = await api(`finance/transactions?month=${month}`);
  if (!transactions.length) return [h('p', { class: 'empty' }, 'No hay movimientos en ', monthLabel(month).toLowerCase(), '. ', h('button', { type: 'button', class: 'link', onclick: () => openTransactionEditor({}) }, 'Apuntar uno'))];
  const byDay = new Map();
  for (const t of transactions) {
    if (!byDay.has(t.date)) byDay.set(t.date, []);
    byDay.get(t.date).push(t);
  }
  void root;
  return [...byDay].map(([d, list]) =>
    h(
      'section',
      { class: 'day-block' },
      h('h3', { class: 'day-title' }, dayLabel(d)),
      h(
        'ul',
        { class: 'list' },
        list.map((t) => transactionRow(t))
      )
    )
  );
}

function budgetSection() {
  const list = data.summary.expenses.filter((c) => c.id);
  const withBudget = list.filter((c) => c.budget);
  const totalBudget = withBudget.reduce((s, c) => s + c.budget, 0);
  const totalSpent = withBudget.reduce((s, c) => s + c.spent, 0);
  const editBudget = (c) => {
    const amount = amountInput(c.budget);
    const { close } = sheet(
      `Presupuesto: ${c.name}`,
      h(
        'form',
        {
          class: 'stack',
          onsubmit: async (e) => {
            e.preventDefault();
            const v = amount.value.trim() ? parseEuros(amount.value) : null;
            if (v !== null && !(v > 0)) return toast('Escribe un importe válido', { error: true });
            if (await save(() => api(`finance/categories/${c.id}`, { method: 'PUT', body: { ...c, budget: v } }), 'Presupuesto guardado')) close();
          },
        },
        field('Límite al mes (€)', amount, 'Déjalo vacío para no tener límite. Te aviso al llegar al 80 % y al pasarte.'),
        h('div', { class: 'row end sheet-actions' }, h('button', { type: 'submit', class: 'btn primary' }, 'Guardar'))
      )
    );
    setTimeout(() => amount.focus(), 50);
  };

  return [
    withBudget.length > 0 &&
      h(
        'div',
        { class: 'card pad' },
        h('div', { class: 'row between' }, h('strong', {}, 'Total presupuestado'), h('span', {}, `${eur(totalSpent)} de ${eur(totalBudget)}`)),
        h('div', { class: 'bar' }, h('span', { class: totalSpent > totalBudget ? 'is-critical' : totalSpent > totalBudget * 0.8 ? 'is-warning' : '', style: { width: `${Math.min(100, (totalSpent / totalBudget) * 100)}%` } }))
      ),
    h(
      'ul',
      { class: 'list budget-list' },
      list.map((c) => {
        const pct = c.budget ? c.spent / c.budget : 0;
        const status = !c.budget ? '' : pct > 1 ? 'critical' : pct >= 0.8 ? 'warning' : 'good';
        return h(
          'li',
          {},
          h(
            'button',
            { type: 'button', class: 'budget-row', onclick: () => editBudget(c) },
            h('div', { class: 'row between' }, h('span', {}, h('span', { class: 'dot', style: { background: c.color } }), ' ', c.name), h('span', {}, c.budget ? `${eur(c.spent)} / ${eur(c.budget)}` : h('span', { class: 'muted' }, `${eur(c.spent)} · sin límite`))),
            c.budget > 0 &&
              h(
                'div',
                { class: 'row gap-s' },
                h('div', { class: 'bar grow' }, h('span', { class: `is-${status}`, style: { width: `${Math.min(100, pct * 100)}%` } })),
                h('span', { class: `status-label is-${status}` }, status === 'critical' ? `⚠ Te pasas ${eur(c.spent - c.budget)}` : status === 'warning' ? `● ${Math.round(pct * 100)} %` : `✓ Quedan ${eur(c.budget - c.spent)}`)
              )
          )
        );
      })
    ),
    h('p', { class: 'muted small' }, 'Toca una categoría para cambiar su límite. Las categorías se gestionan en Cuentas.'),
  ];
}

function goalsSection() {
  const edit = (g = {}) => {
    const isNew = !g.id;
    let color = g.color ?? '#c27c2c';
    const name = h('input', { type: 'text', value: g.name ?? '', placeholder: 'Ej.: Viaje a Japón', maxlength: 80 });
    const target = amountInput(g.target);
    const saved = amountInput(g.saved);
    const account = h('select', {}, h('option', { value: '' }, 'No, lo apunto a mano'), data.accounts.filter((a) => !a.archived).map((a) => h('option', { value: a.id, selected: a.id === g.account_id }, a.name)));
    const deadline = h('date-es', { value: g.deadline ?? '' });
    const savedField = field('Llevo ahorrado (€)', saved);
    const sync = () => (savedField.hidden = Boolean(account.value));
    account.addEventListener('change', sync);
    sync();
    const { close } = sheet(
      isNew ? 'Nuevo objetivo' : 'Editar objetivo',
      h(
        'form',
        {
          class: 'stack',
          onsubmit: async (e) => {
            e.preventDefault();
            let body;
            try {
              body = { name: name.value, target: readAmount(target), saved: account.value ? 0 : saved.value ? readAmount(saved, { allowZero: true }) : 0, account_id: account.value ? Number(account.value) : null, deadline: deadline.value || null, color, done: g.done };
            } catch (err) {
              return toast(err.message, { error: true });
            }
            if (await save(() => (isNew ? api('finance/goals', { method: 'POST', body }) : api(`finance/goals/${g.id}`, { method: 'PUT', body })), 'Objetivo guardado')) close();
          },
        },
        field('Nombre', name),
        h('div', { class: 'grid-2' }, field('Quiero ahorrar (€)', target), field('Para (opcional)', deadline)),
        field('¿Va unido a una cuenta?', account, 'Si eliges una cuenta, el progreso es su saldo.'),
        savedField,
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Color'), colorPicker(color, (c) => (color = c))),
        h(
          'div',
          { class: 'row between sheet-actions' },
          isNew
            ? h('span')
            : h(
                'button',
                {
                  type: 'button',
                  class: 'btn danger ghost',
                  onclick: async () => {
                    if (!(await confirmDialog(`¿Borrar el objetivo "${g.name}"?`))) return;
                    if (await save(() => api(`finance/goals/${g.id}`, { method: 'DELETE' }).then(() => true), 'Objetivo borrado')) close();
                  },
                },
                'Borrar'
              ),
          h('button', { type: 'submit', class: 'btn primary' }, 'Guardar')
        )
      )
    );
    if (isNew) setTimeout(() => name.focus(), 50);
  };

  const contribute = (g) => {
    const amount = amountInput();
    let sign = 1;
    const { close } = sheet(
      `Aportar a ${g.name}`,
      h(
        'form',
        {
          class: 'stack',
          onsubmit: async (e) => {
            e.preventDefault();
            let v;
            try {
              v = readAmount(amount);
            } catch (err) {
              return toast(err.message, { error: true });
            }
            if (await save(() => api(`finance/goals/${g.id}/contribute`, { method: 'POST', body: { amount: v * sign } }), sign > 0 ? 'Aportación guardada' : 'Retirada guardada')) close();
          },
        },
        field('Importe (€)', amount),
        h('div', { class: 'row between sheet-actions' }, h('button', { type: 'submit', class: 'btn ghost', onclick: () => (sign = -1) }, 'Retirar'), h('button', { type: 'submit', class: 'btn primary', onclick: () => (sign = 1) }, 'Aportar'))
      )
    );
    setTimeout(() => amount.focus(), 50);
  };

  return [
    data.goals.length
      ? h(
          'div',
          { class: 'goals' },
          data.goals.map((g) => {
            const pct = Math.min(1, g.progress / g.target);
            const left = Math.max(0, g.target - g.progress);
            let perMonth = null;
            if (g.deadline && left > 0) {
              const [y, m] = g.deadline.split('-').map(Number);
              const now = new Date();
              const months = Math.max(1, (y - now.getFullYear()) * 12 + (m - 1 - now.getMonth()));
              perMonth = Math.ceil(left / months);
            }
            return h(
              'article',
              { class: `card pad goal${pct >= 1 ? ' is-complete' : ''}`, style: { '--goal': g.color } },
              h('div', { class: 'row between' }, h('h3', { class: 'card-title' }, g.name), h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Editar ${g.name}`, onclick: () => edit(g) }, icon('edit'))),
              h('div', { class: 'goal-amounts' }, h('strong', {}, eur(g.progress)), h('span', { class: 'muted' }, ` de ${eur(g.target)}`), h('span', { class: 'goal-pct' }, `${Math.round(pct * 100)} %`)),
              h('div', { class: 'bar goal-bar' }, h('span', { style: { width: `${pct * 100}%` } })),
              h(
                'p',
                { class: 'muted small' },
                pct >= 1
                  ? 'Objetivo conseguido'
                  : [`Faltan ${eur(left)}`, g.deadline && ` · para el ${g.deadline.split('-').reverse().join('/')}`, perMonth && ` · unos ${eur(perMonth)} al mes`, g.account_id && ` · saldo de ${accName(g.account_id)}`]
              ),
              !g.account_id && pct < 1 && h('button', { type: 'button', class: 'btn block', onclick: () => contribute(g) }, '+ Aportar')
            );
          })
        )
      : h('p', { class: 'empty' }, 'Crea un objetivo: un viaje, un colchón para imprevistos, un capricho…'),
    h('button', { type: 'button', class: 'btn ghost block', onclick: () => edit() }, '+ Nuevo objetivo'),
  ];
}

function fixedSection() {
  const edit = (r = {}) => {
    const isNew = !r.id;
    let kind = r.kind ?? 'expense';
    const name = h('input', { type: 'text', value: r.name ?? '', placeholder: 'Ej.: Alquiler, Netflix, gimnasio', maxlength: 80 });
    const amount = amountInput(r.amount);
    const day = h('input', { type: 'number', min: 1, max: 31, value: r.day ?? new Date().getDate(), inputmode: 'numeric' });
    const account = h('select', {}, data.accounts.filter((a) => !a.archived).map((a) => h('option', { value: a.id, selected: a.id === r.account_id }, a.name)));
    const category = h('select');
    const start = h('month-es', { value: r.start_month ?? monthStr() });
    const end = h('month-es', { value: r.end_month ?? '', optional: true });
    const remind = h('input', { type: 'checkbox', checked: r.remind !== false });
    const active = h('input', { type: 'checkbox', checked: r.active !== false });
    const kindBox = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Tipo' });
    const render = () => {
      kindBox.replaceChildren(
        ...[
          ['expense', 'Gasto'],
          ['income', 'Ingreso'],
        ].map(([k, l]) => h('button', { type: 'button', class: `seg kind-${k}${kind === k ? ' is-on' : ''}`, role: 'radio', 'aria-checked': String(kind === k), onclick: () => ((kind = k), render()) }, l))
      );
      category.replaceChildren(h('option', { value: '' }, 'Sin categoría'), ...data.categories.filter((c) => c.kind === kind).map((c) => h('option', { value: c.id, selected: c.id === r.category_id }, c.name)));
    };
    render();
    const { close } = sheet(
      isNew ? 'Nuevo fijo' : 'Editar fijo',
      h(
        'form',
        {
          class: 'stack',
          onsubmit: async (e) => {
            e.preventDefault();
            let body;
            try {
              body = { name: name.value, kind, amount: readAmount(amount), day: Number(day.value), account_id: Number(account.value), category_id: category.value ? Number(category.value) : null, start_month: start.value, end_month: end.value || null, remind: remind.checked, active: active.checked };
            } catch (err) {
              return toast(err.message, { error: true });
            }
            if (await save(() => (isNew ? api('finance/recurring', { method: 'POST', body }) : api(`finance/recurring/${r.id}`, { method: 'PUT', body })), 'Fijo guardado')) close();
          },
        },
        kindBox,
        field('Nombre', name),
        h('div', { class: 'grid-2' }, field('Importe (€)', amount), field('Día del mes', day, 'Si el mes es más corto, el último día')),
        h('div', { class: 'grid-2' }, field('Cuenta', account), field('Categoría', category)),
        h('div', { class: 'grid-2' }, field('Desde', start), field('Hasta (opcional)', end)),
        h('label', { class: 'check' }, remind, h('span', {}, 'Avisarme el día del pago y mostrarlo en el calendario')),
        !isNew && h('label', { class: 'check' }, active, h('span', {}, 'Activo')),
        h('p', { class: 'muted small' }, 'Se apunta solo como movimiento cada mes al llegar el día.'),
        h(
          'div',
          { class: 'row between sheet-actions' },
          isNew
            ? h('span')
            : h(
                'button',
                {
                  type: 'button',
                  class: 'btn danger ghost',
                  onclick: async () => {
                    if (!(await confirmDialog(`¿Borrar "${r.name}"? Los movimientos ya apuntados se quedan.`))) return;
                    if (await save(() => api(`finance/recurring/${r.id}`, { method: 'DELETE' }).then(() => true), 'Fijo borrado')) close();
                  },
                },
                'Borrar'
              ),
          h('button', { type: 'submit', class: 'btn primary' }, 'Guardar')
        )
      )
    );
    if (isNew) setTimeout(() => name.focus(), 50);
  };

  const list = data.recurring;
  const monthlyOut = list.filter((r) => r.active && r.kind === 'expense').reduce((s, r) => s + r.amount, 0);
  const monthlyIn = list.filter((r) => r.active && r.kind === 'income').reduce((s, r) => s + r.amount, 0);
  return [
    list.length > 0 &&
      h(
        'div',
        { class: 'stat-tiles two' },
        h('div', { class: 'tile' }, h('span', { class: 'tile-label' }, 'Gastos fijos al mes'), h('span', { class: 'tile-value' }, eur(monthlyOut))),
        h('div', { class: 'tile' }, h('span', { class: 'tile-label' }, 'Ingresos fijos al mes'), h('span', { class: 'tile-value' }, eur(monthlyIn)))
      ),
    list.length
      ? h(
          'ul',
          { class: 'list' },
          list.map((r) =>
            h(
              'li',
              {},
              h(
                'button',
                { type: 'button', class: `tx-row${r.active ? '' : ' is-inactive'}`, onclick: () => edit(r) },
                h('span', { class: 'day-badge' }, r.day),
                h('span', { class: 'grow' }, h('span', { class: 'block' }, r.name, !r.active && ' (pausado)'), h('span', { class: 'muted small' }, [cat(r.category_id)?.name ?? 'Sin categoría', accName(r.account_id), r.remind ? '🔔' : ''].filter(Boolean).join(' · '))),
                h('span', { class: `tx-amount ${r.kind === 'expense' ? 'neg' : 'pos'}` }, r.kind === 'expense' ? '−' : '+', eur(r.amount))
              )
            )
          )
        )
      : h('p', { class: 'empty' }, 'Apunta aquí el alquiler, las suscripciones, la nómina… y se registrarán solos cada mes.'),
    h('button', { type: 'button', class: 'btn ghost block', onclick: () => edit() }, '+ Nuevo gasto o ingreso fijo'),
  ];
}

function accountsSection() {
  const editAccount = (a = {}) => {
    const isNew = !a.id;
    let color = a.color ?? '#3b6fb6';
    const name = h('input', { type: 'text', value: a.name ?? '', maxlength: 60, placeholder: 'Ej.: Cuenta BBVA' });
    const type = h('select', {}, Object.entries(ACCOUNT_TYPES).map(([k, l]) => h('option', { value: k, selected: k === (a.type ?? 'corriente') }, l)));
    const initial = h('input', { type: 'text', inputmode: 'decimal', value: a.initial_balance ? (a.initial_balance / 100).toFixed(2).replace('.', ',') : '', placeholder: '0,00' });
    const archived = h('input', { type: 'checkbox', checked: Boolean(a.archived) });
    const { close } = sheet(
      isNew ? 'Nueva cuenta' : 'Editar cuenta',
      h(
        'form',
        {
          class: 'stack',
          onsubmit: async (e) => {
            e.preventDefault();
            const raw = initial.value.trim();
            const neg = raw.startsWith('-');
            const v = raw ? parseEuros(raw.replace('-', '')) : 0;
            if (!Number.isFinite(v)) return toast('Saldo inicial no válido', { error: true });
            const body = { name: name.value, type: type.value, initial_balance: neg ? -v : v, color, archived: archived.checked };
            if (await save(() => (isNew ? api('finance/accounts', { method: 'POST', body }) : api(`finance/accounts/${a.id}`, { method: 'PUT', body })), 'Cuenta guardada')) close();
          },
        },
        field('Nombre', name),
        h('div', { class: 'grid-2' }, field('Tipo', type), field('Saldo inicial (€)', initial, 'Lo que tenía antes de empezar a apuntar')),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Color'), colorPicker(color, (c) => (color = c))),
        !isNew && h('label', { class: 'check' }, archived, h('span', {}, 'Archivada (no se usa, pero se conserva su historial)')),
        h(
          'div',
          { class: 'row between sheet-actions' },
          isNew
            ? h('span')
            : h(
                'button',
                {
                  type: 'button',
                  class: 'btn danger ghost',
                  onclick: async () => {
                    if (!(await confirmDialog(`¿Borrar la cuenta "${a.name}"?`))) return;
                    if (await save(() => api(`finance/accounts/${a.id}`, { method: 'DELETE' }).then(() => true), 'Cuenta borrada')) close();
                  },
                },
                'Borrar'
              ),
          h('button', { type: 'submit', class: 'btn primary' }, 'Guardar')
        )
      )
    );
    if (isNew) setTimeout(() => name.focus(), 50);
  };

  const editCat = (c = {}) => {
    const isNew = !c.id;
    let color = c.color ?? '#7a5cc4';
    const name = h('input', { type: 'text', value: c.name ?? '', maxlength: 60 });
    const kind = h('select', { disabled: !isNew }, h('option', { value: 'expense', selected: c.kind !== 'income' }, 'Gasto'), h('option', { value: 'income', selected: c.kind === 'income' }, 'Ingreso'));
    const { close } = sheet(
      isNew ? 'Nueva categoría' : 'Editar categoría',
      h(
        'form',
        {
          class: 'stack',
          onsubmit: async (e) => {
            e.preventDefault();
            const body = { name: name.value, kind: kind.value, color, budget: c.budget ?? null };
            if (await save(() => (isNew ? api('finance/categories', { method: 'POST', body }) : api(`finance/categories/${c.id}`, { method: 'PUT', body })), 'Categoría guardada')) close();
          },
        },
        h('div', { class: 'grid-2' }, field('Nombre', name), field('Tipo', kind)),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Color'), colorPicker(color, (x) => (color = x))),
        h(
          'div',
          { class: 'row between sheet-actions' },
          isNew
            ? h('span')
            : h(
                'button',
                {
                  type: 'button',
                  class: 'btn danger ghost',
                  onclick: async () => {
                    if (!(await confirmDialog(`¿Borrar "${c.name}"? Sus movimientos se quedan sin categoría.`))) return;
                    if (await save(() => api(`finance/categories/${c.id}`, { method: 'DELETE' }).then(() => true), 'Categoría borrada')) close();
                  },
                },
                'Borrar'
              ),
          h('button', { type: 'submit', class: 'btn primary' }, 'Guardar')
        )
      )
    );
    if (isNew) setTimeout(() => name.focus(), 50);
  };

  const catGroup = (k, title) =>
    h(
      'div',
      { class: 'card pad' },
      h('h3', { class: 'card-title' }, title),
      h('div', { class: 'chips' }, data.categories.filter((c) => c.kind === k).map((c) => h('button', { type: 'button', class: 'chip', onclick: () => editCat(c) }, h('span', { class: 'dot', style: { background: c.color } }), c.name)), h('button', { type: 'button', class: 'chip add', onclick: () => editCat({ kind: k }) }, '+ Añadir'))
    );

  return [
    h(
      'ul',
      { class: 'list' },
      data.accounts.map((a) =>
        h(
          'li',
          {},
          h(
            'button',
            { type: 'button', class: `tx-row${a.archived ? ' is-inactive' : ''}`, onclick: () => editAccount(a) },
            h('span', { class: 'dot big', style: { background: a.color } }),
            h('span', { class: 'grow' }, h('span', { class: 'block' }, a.name, a.archived && ' (archivada)'), h('span', { class: 'muted small' }, ACCOUNT_TYPES[a.type] ?? a.type)),
            h('span', { class: `tx-amount ${a.balance < 0 ? 'neg' : ''}` }, eur(a.balance))
          )
        )
      )
    ),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost grow', onclick: () => editAccount() }, '+ Nueva cuenta'), h('button', { type: 'button', class: 'btn ghost grow', onclick: () => openTransactionEditor({ kind: 'transfer' }) }, '⇄ Traspaso')),
    catGroup('expense', 'Categorías de gasto'),
    catGroup('income', 'Categorías de ingreso'),
  ];
}

export async function renderFinance(root, sub, keepSub = false) {
  if (keepSub) sub = root.dataset.sub;
  sub = TABS.some(([k]) => k === sub) ? sub : 'resumen';
  root.dataset.sub = sub;
  data = await api(`finance?month=${month}`);

  const tabs = h(
    'nav',
    { class: 'subtabs', 'aria-label': 'Secciones de Ahorro' },
    TABS.map(([k, l]) => h('a', { href: `#ahorro/${k}`, class: `subtab${k === sub ? ' is-active' : ''}`, 'aria-current': k === sub ? 'page' : undefined }, l))
  );
  const needsMonth = ['resumen', 'movimientos', 'presupuestos'].includes(sub);
  let body;
  if (sub === 'resumen') body = await summarySection();
  else if (sub === 'movimientos') body = await movementsSection(root);
  else if (sub === 'presupuestos') body = budgetSection();
  else if (sub === 'objetivos') body = goalsSection();
  else if (sub === 'fijos') body = fixedSection();
  else body = accountsSection();

  mount(root, tabs, needsMonth && monthNav(root), h('div', { class: 'stack' }, body));
}

export const financeData = () => data;
