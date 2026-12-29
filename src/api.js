import express from 'express';
import { bus } from './events.js';
import { addDays, isHm, isYmd, monthOf, today } from './dates.js';
import { getSetting, setSetting } from './db.js';
import * as tasks from './tasks.js';
import * as finance from './finance.js';
import * as habits from './habits.js';
import { search } from './search.js';

export const api = express.Router();
api.use(express.json({ limit: '100kb' }));

const id = (req) => Number.parseInt(req.params.id, 10);
const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (e) {
    next(e);
  }
};
const notFound = (res) => res.status(404).json({ error: 'No existe' });

// ---------- tareas ----------

api.get('/categories', (_req, res) => res.json({ categories: tasks.listCategories() }));
api.post('/categories', wrap((req, res) => res.status(201).json({ category: tasks.saveCategory(null, req.body ?? {}) })));
api.put('/categories/:id', wrap((req, res) => res.json({ category: tasks.saveCategory(id(req), req.body ?? {}) })));
api.delete('/categories/:id', (req, res) => (tasks.deleteCategory(id(req)) ? res.status(204).end() : notFound(res)));

api.get('/tasks', (req, res) => {
  res.json({
    tasks: tasks.listTasks({
      category: req.query.category ? Number(req.query.category) : undefined,
      status: req.query.status || undefined,
      undated: req.query.undated === '1',
    }),
  });
});
api.post('/tasks/bulk', wrap((req, res) => res.status(201).json({ tasks: tasks.createTasks(req.body?.tasks) })));
api.get('/tasks/:id', (req, res) => {
  const t = tasks.getTask(id(req));
  return t ? res.json({ task: t }) : notFound(res);
});
api.post('/tasks', wrap((req, res) => res.status(201).json({ task: tasks.createTask(req.body ?? {}) })));
api.put('/tasks/:id', wrap((req, res) => {
  const t = tasks.updateTask(id(req), req.body ?? {});
  return t ? res.json({ task: t }) : notFound(res);
}));
api.delete('/tasks/:id', (req, res) => (tasks.deleteTask(id(req)) ? res.status(204).end() : notFound(res)));
api.post('/tasks/:id/done', wrap((req, res) => {
  const t = tasks.setDone(id(req), req.body?.date, req.body?.done !== false);
  return t ? res.json({ task: t }) : notFound(res);
}));
api.post('/tasks/:id/skip', wrap((req, res) => {
  if (!isYmd(req.body?.date)) throw new Error('Fecha no válida');
  tasks.skipOccurrence(id(req), req.body.date, req.body?.skip !== false);
  res.json({ ok: true });
}));
api.post('/tasks/:id/subtasks/:sub', wrap((req, res) => {
  res.json({ task: tasks.toggleSubtask(id(req), Number(req.params.sub), Boolean(req.body?.done)) });
}));

/** Agenda: tareas por día, eventos y fijos en un rango. */
api.get('/agenda', (req, res) => {
  const from = isYmd(req.query.from) ? req.query.from : today();
  const to = isYmd(req.query.to) ? req.query.to : addDays(from, 7);
  res.json({
    from,
    to,
    today: today(),
    occurrences: tasks.occurrences(from, to),
    overdue: req.query.overdue === '1' ? tasks.overdue() : [],
    fixed: finance.recurringBetween(from, to),
  });
});

api.get('/stats', (req, res) => res.json(tasks.stats(Math.min(26, Math.max(1, Number(req.query.weeks) || 8)))));

api.get('/search', (req, res) => res.json(search(String(req.query.q ?? '').slice(0, 100))));

// ---------- ahorro ----------

api.get('/finance', (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : monthOf(today());
  res.json({
    month,
    accounts: finance.listAccounts(),
    categories: finance.listFinCategories(),
    summary: finance.monthSummary(month),
    goals: finance.listGoals(),
    recurring: finance.listRecurring(),
  });
});
api.get('/finance/year/:year', (req, res) => res.json(finance.yearSummary(Number(req.params.year) || new Date().getFullYear())));

api.get('/finance/transactions', (req, res) => {
  res.json({ transactions: finance.listTransactions({ month: req.query.month, account: req.query.account, category: req.query.category }) });
});
api.post('/finance/transactions', wrap((req, res) => res.status(201).json({ transaction: finance.createTransaction(req.body ?? {}) })));
api.put('/finance/transactions/:id', wrap((req, res) => {
  const t = finance.updateTransaction(id(req), req.body ?? {});
  return t ? res.json({ transaction: t }) : notFound(res);
}));
api.delete('/finance/transactions/:id', (req, res) => (finance.deleteTransaction(id(req)) ? res.status(204).end() : notFound(res)));

api.post('/finance/accounts', wrap((req, res) => res.status(201).json({ account: finance.saveAccount(null, req.body ?? {}) })));
api.put('/finance/accounts/:id', wrap((req, res) => res.json({ account: finance.saveAccount(id(req), req.body ?? {}) })));
api.delete('/finance/accounts/:id', wrap((req, res) => (finance.deleteAccount(id(req)) ? res.status(204).end() : notFound(res))));

api.post('/finance/categories', wrap((req, res) => res.status(201).json({ category: finance.saveFinCategory(null, req.body ?? {}) })));
api.put('/finance/categories/:id', wrap((req, res) => res.json({ category: finance.saveFinCategory(id(req), req.body ?? {}) })));
api.delete('/finance/categories/:id', (req, res) => (finance.deleteFinCategory(id(req)) ? res.status(204).end() : notFound(res)));

api.post('/finance/recurring', wrap((req, res) => res.status(201).json({ recurring: finance.saveRecurring(null, req.body ?? {}) })));
api.put('/finance/recurring/:id', wrap((req, res) => res.json({ recurring: finance.saveRecurring(id(req), req.body ?? {}) })));
api.delete('/finance/recurring/:id', (req, res) => (finance.deleteRecurring(id(req)) ? res.status(204).end() : notFound(res)));

api.post('/finance/goals', wrap((req, res) => res.status(201).json({ goal: finance.saveGoal(null, req.body ?? {}) })));
api.put('/finance/goals/:id', wrap((req, res) => res.json({ goal: finance.saveGoal(id(req), req.body ?? {}) })));
api.post('/finance/goals/:id/contribute', wrap((req, res) => {
  const g = finance.contributeGoal(id(req), req.body?.amount);
  return g ? res.json({ goal: g }) : notFound(res);
}));
api.delete('/finance/goals/:id', (req, res) => (finance.deleteGoal(id(req)) ? res.status(204).end() : notFound(res)));

// ---------- hábitos ----------

api.get('/habits', wrap((req, res) => res.json(habits.habitsWeek(req.query.from))));
api.post('/habits', wrap((req, res) => res.status(201).json({ habit: habits.saveHabit(null, req.body ?? {}) })));
api.put('/habits/:id', wrap((req, res) => {
  const x = habits.saveHabit(id(req), req.body ?? {});
  return x ? res.json({ habit: x }) : notFound(res);
}));
api.delete('/habits/:id', (req, res) => (habits.deleteHabit(id(req)) ? res.status(204).end() : notFound(res)));
api.post('/habits/:id/done', wrap((req, res) => (habits.markHabit(id(req), req.body?.date, req.body?.done !== false) ? res.json({ ok: true }) : notFound(res))));
api.put('/energy', wrap((req, res) => {
  habits.setEnergy(req.body?.date, req.body?.level);
  res.json({ ok: true });
}));

// ---------- resumen de la mañana ----------

api.get('/morning-summary', (_req, res) => res.json({ time: getSetting('morning_summary', '08:00') }));
api.put('/morning-summary', wrap((req, res) => {
  const time = req.body?.time;
  if (time !== '' && !isHm(time)) throw new Error('Hora no válida');
  setSetting('morning_summary', time);
  res.json({ time });
}));

// ---------- tiempo real ----------

api.get('/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  const onChange = (area) => res.write(`event: change\ndata: ${area}\n\n`);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  bus.on('change', onChange);
  req.on('close', () => {
    clearInterval(ping);
    bus.off('change', onChange);
  });
});

api.use((err, _req, res, _next) => {
  if (!(err instanceof Error) || !err.message) console.error(err);
  res.status(400).json({ error: err.message || 'Error' });
});
