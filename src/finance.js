/** Apartado Ahorro. Todos los importes son enteros en céntimos de euro. */
import { db, tx } from './db.js';
import { bus } from './events.js';
import { addMonths, daysInMonth, isYmd, monthOf, pad, today } from './dates.js';

const KINDS = ['expense', 'income'];
const ACCOUNT_TYPES = ['corriente', 'ahorro', 'efectivo', 'otra'];
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const color = (c, f = '#6b7280') => (/^#[0-9a-f]{6}$/i.test(String(c)) ? String(c) : f);

function cents(v, { allowZero = false, allowNegative = false } = {}) {
  const n = Number(v);
  if (!Number.isInteger(n) || Math.abs(n) > 1e11) throw new Error('Importe no válido');
  if (!allowNegative && n < 0) throw new Error('El importe no puede ser negativo');
  if (!allowZero && n === 0) throw new Error('El importe no puede ser cero');
  return n;
}

const changed = () => bus.emit('change', 'finance');

// ---------- cuentas ----------

const balanceSql = `
  a.initial_balance
  + COALESCE((SELECT SUM(amount) FROM transactions WHERE account_id = a.id AND kind = 'income' AND date <= :today), 0)
  - COALESCE((SELECT SUM(amount) FROM transactions WHERE account_id = a.id AND kind IN ('expense', 'transfer') AND date <= :today), 0)
  + COALESCE((SELECT SUM(amount) FROM transactions WHERE to_account_id = a.id AND kind = 'transfer' AND date <= :today), 0)`;

export function listAccounts({ includeArchived = true } = {}) {
  return db
    .prepare(`SELECT a.*, (${balanceSql}) AS balance FROM accounts a ${includeArchived ? '' : 'WHERE archived = 0'} ORDER BY archived, sort, id`)
    .all({ today: today() })
    .map((a) => ({ ...a, archived: Boolean(a.archived) }));
}

export function accountBalance(id) {
  return db.prepare(`SELECT (${balanceSql}) AS b FROM accounts a WHERE a.id = :id`).get({ id, today: today() })?.b ?? 0;
}

export function saveAccount(id, input) {
  const name = str(input.name, 60);
  if (!name) throw new Error('Falta el nombre');
  const type = ACCOUNT_TYPES.includes(input.type) ? input.type : 'otra';
  const initial = cents(input.initial_balance ?? 0, { allowZero: true, allowNegative: true });
  if (id) {
    db.prepare('UPDATE accounts SET name = ?, type = ?, initial_balance = ?, color = ?, archived = ? WHERE id = ?').run(
      name,
      type,
      initial,
      color(input.color, '#3b6fb6'),
      input.archived ? 1 : 0,
      id
    );
  } else {
    const sort = db.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS s FROM accounts').get().s;
    id = Number(
      db.prepare('INSERT INTO accounts (name, type, initial_balance, color, sort) VALUES (?, ?, ?, ?, ?)').run(name, type, initial, color(input.color, '#3b6fb6'), sort).lastInsertRowid
    );
  }
  changed();
  return listAccounts().find((a) => a.id === id);
}

export function deleteAccount(id) {
  const used = db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE account_id = ? OR to_account_id = ?').get(id, id).n;
  if (used) throw new Error('La cuenta tiene movimientos: archívala en lugar de borrarla');
  const r = db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
  changed();
  return r.changes > 0;
}

// ---------- categorías ----------

export function listFinCategories() {
  return db.prepare('SELECT * FROM fin_categories ORDER BY kind, sort, id').all();
}

export function saveFinCategory(id, input) {
  const name = str(input.name, 60);
  if (!name) throw new Error('Falta el nombre');
  const kind = KINDS.includes(input.kind) ? input.kind : 'expense';
  const budget = kind === 'expense' && input.budget ? cents(input.budget) : null;
  if (id) {
    db.prepare('UPDATE fin_categories SET name = ?, kind = ?, color = ?, budget = ? WHERE id = ?').run(name, kind, color(input.color), budget, id);
  } else {
    const sort = db.prepare('SELECT COALESCE(MAX(sort), -1) + 1 AS s FROM fin_categories').get().s;
    id = Number(db.prepare('INSERT INTO fin_categories (name, kind, color, budget, sort) VALUES (?, ?, ?, ?, ?)').run(name, kind, color(input.color), budget, sort).lastInsertRowid);
  }
  changed();
  return db.prepare('SELECT * FROM fin_categories WHERE id = ?').get(id);
}

export function deleteFinCategory(id) {
  const r = db.prepare('DELETE FROM fin_categories WHERE id = ?').run(id);
  changed();
  return r.changes > 0;
}

// ---------- movimientos ----------

function cleanTx(input) {
  const kind = ['expense', 'income', 'transfer'].includes(input.kind) ? input.kind : null;
  if (!kind) throw new Error('Tipo de movimiento no válido');
  if (!isYmd(input.date)) throw new Error('Fecha no válida');
  const account = Number(input.account_id);
  if (!db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(account)) throw new Error('Elige una cuenta');
  const t = {
    date: input.date,
    kind,
    amount: cents(input.amount),
    account_id: account,
    to_account_id: null,
    category_id: null,
    note: str(input.note, 300),
  };
  if (kind === 'transfer') {
    t.to_account_id = Number(input.to_account_id);
    if (!db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(t.to_account_id)) throw new Error('Elige la cuenta de destino');
    if (t.to_account_id === account) throw new Error('Las cuentas de origen y destino deben ser distintas');
  } else if (input.category_id) {
    const cat = db.prepare('SELECT kind FROM fin_categories WHERE id = ?').get(Number(input.category_id));
    if (!cat || cat.kind !== kind) throw new Error('Categoría no válida para este tipo de movimiento');
    t.category_id = Number(input.category_id);
  }
  return t;
}

export function listTransactions({ month, account, category, limit = 500 } = {}) {
  const where = [];
  const args = {};
  if (month) {
    where.push("substr(t.date, 1, 7) = :month");
    args.month = month;
  }
  if (account) {
    where.push('(t.account_id = :account OR t.to_account_id = :account)');
    args.account = Number(account);
  }
  if (category) {
    where.push('t.category_id = :category');
    args.category = Number(category);
  }
  args.limit = Math.min(2000, Number(limit) || 500);
  return db
    .prepare(
      `SELECT t.* FROM transactions t ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY t.date DESC, t.id DESC LIMIT :limit`
    )
    .all(args);
}

export function createTransaction(input, { recurringId = null } = {}) {
  const t = cleanTx(input);
  const id = Number(
    db
      .prepare(
        `INSERT INTO transactions (date, kind, amount, account_id, to_account_id, category_id, note, recurring_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(t.date, t.kind, t.amount, t.account_id, t.to_account_id, t.category_id, t.note, recurringId).lastInsertRowid
  );
  const row = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
  changed();
  if (row.kind === 'expense') bus.emit('expense-added', row);
  return row;
}

export function updateTransaction(id, input) {
  const existing = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
  if (!existing) return null;
  const t = cleanTx({ ...existing, ...input });
  db.prepare(
    `UPDATE transactions SET date = ?, kind = ?, amount = ?, account_id = ?, to_account_id = ?, category_id = ?, note = ? WHERE id = ?`
  ).run(t.date, t.kind, t.amount, t.account_id, t.to_account_id, t.category_id, t.note, id);
  const row = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
  changed();
  if (row.kind === 'expense') bus.emit('expense-added', row);
  return row;
}

export function deleteTransaction(id) {
  const r = db.prepare('DELETE FROM transactions WHERE id = ?').run(id);
  changed();
  return r.changes > 0;
}

// ---------- gastos e ingresos fijos ----------

function cleanRecurring(input) {
  const kind = KINDS.includes(input.kind) ? input.kind : 'expense';
  const day = Number.parseInt(input.day, 10);
  if (!(day >= 1 && day <= 31)) throw new Error('Día del mes no válido');
  const startMonth = /^\d{4}-\d{2}$/.test(input.start_month) ? input.start_month : monthOf(today());
  const endMonth = /^\d{4}-\d{2}$/.test(input.end_month) ? input.end_month : null;
  const account = Number(input.account_id);
  if (!db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(account)) throw new Error('Elige una cuenta');
  let category = input.category_id ? Number(input.category_id) : null;
  if (category && db.prepare('SELECT kind FROM fin_categories WHERE id = ?').get(category)?.kind !== kind) category = null;
  const name = str(input.name, 80);
  if (!name) throw new Error('Falta el nombre');
  return {
    name,
    kind,
    amount: cents(input.amount),
    account_id: account,
    category_id: category,
    day,
    start_month: startMonth,
    end_month: endMonth,
    remind: input.remind === false || input.remind === 0 ? 0 : 1,
    active: input.active === false || input.active === 0 ? 0 : 1,
  };
}

export function listRecurring() {
  return db
    .prepare('SELECT * FROM recurring ORDER BY active DESC, day, name')
    .all()
    .map((r) => ({ ...r, remind: Boolean(r.remind), active: Boolean(r.active) }));
}

export function saveRecurring(id, input) {
  const r = cleanRecurring(input);
  if (id) {
    db.prepare(
      `UPDATE recurring SET name = ?, kind = ?, amount = ?, account_id = ?, category_id = ?, day = ?, start_month = ?, end_month = ?, remind = ?, active = ? WHERE id = ?`
    ).run(r.name, r.kind, r.amount, r.account_id, r.category_id, r.day, r.start_month, r.end_month, r.remind, r.active, id);
  } else {
    id = Number(
      db
        .prepare(
          `INSERT INTO recurring (name, kind, amount, account_id, category_id, day, start_month, end_month, remind, active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(r.name, r.kind, r.amount, r.account_id, r.category_id, r.day, r.start_month, r.end_month, r.remind, r.active).lastInsertRowid
    );
  }
  runRecurring();
  changed();
  return listRecurring().find((x) => x.id === id);
}

export function deleteRecurring(id) {
  const r = db.prepare('DELETE FROM recurring WHERE id = ?').run(id);
  changed();
  return r.changes > 0;
}

/** Fecha real de cobro/pago de un fijo en un mes (si el mes es más corto, el último día). */
export function recurringDate(rec, month) {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${pad(Math.min(rec.day, daysInMonth(y, m)))}`;
}

/** Apunta los fijos que ya han llegado a su día y aún no se habían apuntado. */
export function runRecurring() {
  const now = today();
  const current = monthOf(now);
  const created = [];
  const has = db.prepare('SELECT 1 FROM recurring_runs WHERE recurring_id = ? AND month = ?');
  const mark = db.prepare('INSERT INTO recurring_runs (recurring_id, month) VALUES (?, ?)');
  for (const rec of listRecurring().filter((r) => r.active)) {
    // Como mucho 24 meses hacia atrás para no inundar si la fecha de inicio es muy antigua.
    let month = rec.start_month < addMonths(current, -24) ? addMonths(current, -24) : rec.start_month;
    for (; month <= current && (!rec.end_month || month <= rec.end_month); month = addMonths(month, 1)) {
      const date = recurringDate(rec, month);
      if (date > now || has.get(rec.id, month)) continue;
      tx(() => {
        mark.run(rec.id, month);
        created.push(
          createTransaction(
            { date, kind: rec.kind, amount: rec.amount, account_id: rec.account_id, category_id: rec.category_id, note: rec.name },
            { recurringId: rec.id }
          )
        );
      });
    }
  }
  return created;
}

/** Fijos que caen entre from y to (para el calendario). */
export function recurringBetween(from, to) {
  const out = [];
  for (const rec of listRecurring().filter((r) => r.active)) {
    for (let month = monthOf(from); month <= monthOf(to); month = addMonths(month, 1)) {
      if (month < rec.start_month || (rec.end_month && month > rec.end_month)) continue;
      const date = recurringDate(rec, month);
      if (date >= from && date <= to) out.push({ ...rec, date });
    }
  }
  return out;
}

// ---------- objetivos ----------

export function listGoals() {
  return db
    .prepare('SELECT * FROM goals ORDER BY done, (deadline IS NULL), deadline, id')
    .all()
    .map((g) => ({ ...g, done: Boolean(g.done), progress: g.account_id ? Math.max(0, accountBalance(g.account_id)) : g.saved }));
}

export function saveGoal(id, input) {
  const name = str(input.name, 80);
  if (!name) throw new Error('Falta el nombre');
  const target = cents(input.target);
  const saved = cents(input.saved ?? 0, { allowZero: true });
  const account = input.account_id ? Number(input.account_id) : null;
  const deadline = isYmd(input.deadline) ? input.deadline : null;
  if (id) {
    db.prepare('UPDATE goals SET name = ?, target = ?, saved = ?, account_id = ?, deadline = ?, color = ?, done = ? WHERE id = ?').run(
      name,
      target,
      saved,
      account,
      deadline,
      color(input.color, '#c27c2c'),
      input.done ? 1 : 0,
      id
    );
  } else {
    id = Number(
      db.prepare('INSERT INTO goals (name, target, saved, account_id, deadline, color) VALUES (?, ?, ?, ?, ?, ?)').run(name, target, saved, account, deadline, color(input.color, '#c27c2c')).lastInsertRowid
    );
  }
  changed();
  return listGoals().find((g) => g.id === id);
}

export function contributeGoal(id, amount) {
  const g = db.prepare('SELECT * FROM goals WHERE id = ?').get(id);
  if (!g) return null;
  const n = cents(amount, { allowNegative: true });
  db.prepare('UPDATE goals SET saved = MAX(0, saved + ?) WHERE id = ?').run(n, id);
  changed();
  return listGoals().find((x) => x.id === id);
}

export function deleteGoal(id) {
  const r = db.prepare('DELETE FROM goals WHERE id = ?').run(id);
  changed();
  return r.changes > 0;
}

// ---------- resúmenes ----------

export function monthSummary(month) {
  const totals = db
    .prepare(
      `SELECT kind, SUM(amount) AS total FROM transactions WHERE substr(date, 1, 7) = ? AND kind IN ('income', 'expense') GROUP BY kind`
    )
    .all(month);
  const income = totals.find((t) => t.kind === 'income')?.total ?? 0;
  const expense = totals.find((t) => t.kind === 'expense')?.total ?? 0;

  const spent = Object.fromEntries(
    db
      .prepare(
        `SELECT COALESCE(category_id, 0) AS c, SUM(amount) AS total FROM transactions WHERE substr(date, 1, 7) = ? AND kind = 'expense' GROUP BY c`
      )
      .all(month)
      .map((r) => [r.c, r.total])
  );
  const earned = Object.fromEntries(
    db
      .prepare(
        `SELECT COALESCE(category_id, 0) AS c, SUM(amount) AS total FROM transactions WHERE substr(date, 1, 7) = ? AND kind = 'income' GROUP BY c`
      )
      .all(month)
      .map((r) => [r.c, r.total])
  );

  const cats = listFinCategories();
  const expenses = cats
    .filter((c) => c.kind === 'expense')
    .map((c) => ({ ...c, spent: spent[c.id] ?? 0 }))
    .concat(spent[0] ? [{ id: 0, name: 'Sin categoría', color: '#9aa3a0', kind: 'expense', budget: null, spent: spent[0] }] : []);
  const incomes = cats
    .filter((c) => c.kind === 'income')
    .map((c) => ({ ...c, earned: earned[c.id] ?? 0 }))
    .concat(earned[0] ? [{ id: 0, name: 'Sin categoría', color: '#9aa3a0', kind: 'income', earned: earned[0] }] : []);

  // Fijos que faltan por llegar este mes.
  const pendingFixed = recurringBetween(`${month}-01`, `${month}-31`)
    .filter((r) => !db.prepare('SELECT 1 FROM recurring_runs WHERE recurring_id = ? AND month = ?').get(r.id, month))
    .map((r) => ({ id: r.id, name: r.name, kind: r.kind, amount: r.amount, date: r.date }));

  return { month, income, expense, saved: income - expense, expenses, incomes, pendingFixed };
}

export function yearSummary(year) {
  const rows = db
    .prepare(
      `SELECT substr(date, 1, 7) AS month, kind, SUM(amount) AS total FROM transactions
       WHERE substr(date, 1, 4) = ? AND kind IN ('income', 'expense') GROUP BY month, kind`
    )
    .all(String(year));
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`).map((m) => {
    const income = rows.find((r) => r.month === m && r.kind === 'income')?.total ?? 0;
    const expense = rows.find((r) => r.month === m && r.kind === 'expense')?.total ?? 0;
    return { month: m, income, expense, saved: income - expense };
  });
  return {
    year: Number(year),
    months,
    income: months.reduce((s, m) => s + m.income, 0),
    expense: months.reduce((s, m) => s + m.expense, 0),
    saved: months.reduce((s, m) => s + m.saved, 0),
  };
}

/** Gasto del mes en una categoría (para los avisos de presupuesto). */
export function categorySpent(categoryId, month) {
  return (
    db
      .prepare(`SELECT COALESCE(SUM(amount), 0) AS s FROM transactions WHERE category_id = ? AND kind = 'expense' AND substr(date, 1, 7) = ?`)
      .get(categoryId, month).s
  );
}
