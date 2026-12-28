// Gráficas SVG sencillas con tooltip y vista en tabla (sin librerías).
import { h, svg } from './ui.js';

const chartWidth = () => Math.round(Math.max(320, Math.min(900, (document.querySelector('main')?.clientWidth ?? 640) - 34)));

function tooltipLayer(container) {
  const tip = h('div', { class: 'chart-tip', role: 'status', hidden: true });
  container.append(tip);
  return {
    show(evt, lines) {
      tip.replaceChildren(...lines.map((l, i) => h(i ? 'div' : 'strong', {}, l)));
      tip.hidden = false;
      const box = container.getBoundingClientRect();
      const x = (evt.clientX ?? box.left + box.width / 2) - box.left;
      const y = (evt.clientY ?? box.top) - box.top;
      tip.style.left = `${Math.min(Math.max(8, x + 12), box.width - tip.offsetWidth - 8)}px`;
      tip.style.top = `${Math.max(0, y - tip.offsetHeight - 10)}px`;
    },
    hide() {
      tip.hidden = true;
    },
  };
}

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v);
}

/**
 * Barras agrupadas o apiladas.
 * groups: [{ label, values: { [serieKey]: number } }]
 * series: [{ key, name, color }]
 */
export function barChart({ groups, series, stacked = false, format = String, height = 220, title }) {
  const W = chartWidth();
  const pad = { l: 56, r: 8, t: 12, b: 28 };
  const ih = height - pad.t - pad.b;
  const iw = W - pad.l - pad.r;
  const totals = groups.map((g) => (stacked ? series.reduce((s, x) => s + Math.max(0, g.values[x.key] || 0), 0) : Math.max(0, ...series.map((x) => g.values[x.key] || 0))));
  const max = niceMax(Math.max(...totals, 0));
  const y = (v) => pad.t + ih - (v / max) * ih;
  const band = iw / groups.length;
  const gap = 2; // separación entre barras
  const barW = stacked ? Math.min(36, band * 0.6) : Math.min(22, (band * 0.7) / series.length);

  const wrap = h('figure', { class: 'chart' });
  const tip = tooltipLayer(wrap);
  const root = svg('svg', { viewBox: `0 0 ${W} ${height}`, role: 'img', 'aria-label': title ?? 'Gráfica' });

  // Rejilla
  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i;
    root.append(
      svg('line', { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v), class: i ? 'grid' : 'axis' }),
      svg('text', { x: pad.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'tick' }, format(v))
    );
  }

  groups.forEach((g, gi) => {
    const cx = pad.l + band * gi + band / 2;
    root.append(svg('text', { x: cx, y: height - 8, 'text-anchor': 'middle', class: 'tick' }, g.label));
    const lines = [g.fullLabel ?? g.label, ...series.map((s) => `${s.name}: ${format(g.values[s.key] || 0)}`)];
    let acc = 0;
    series.forEach((s, si) => {
      const v = Math.max(0, g.values[s.key] || 0);
      if (!v) return;
      let x, top, bh;
      if (stacked) {
        x = cx - barW / 2;
        top = y(acc + v);
        bh = y(acc) - y(acc + v) - (acc ? gap : 0);
        acc += v;
      } else {
        const total = series.length * barW + (series.length - 1) * gap;
        x = cx - total / 2 + si * (barW + gap);
        top = y(v);
        bh = y(0) - y(v);
      }
      if (bh <= 0) return;
      const r = Math.min(4, barW / 2, bh);
      // Esquinas redondeadas solo en el extremo del dato.
      const d = `M${x},${top + bh} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${top + bh} Z`;
      root.append(svg('path', { d, fill: s.color, class: 'bar' }));
    });
    // Zona sensible más grande que la barra.
    root.append(
      svg('rect', {
        x: pad.l + band * gi,
        y: pad.t,
        width: band,
        height: ih,
        class: 'hit',
        tabindex: 0,
        'aria-label': lines.join(', '),
        onpointermove: (e) => tip.show(e, lines),
        onpointerdown: (e) => tip.show(e, lines),
        onpointerleave: () => tip.hide(),
        onfocus: (e) => tip.show({ clientX: e.target.getBoundingClientRect().left, clientY: e.target.getBoundingClientRect().top + 30 }, lines),
        onblur: () => tip.hide(),
      })
    );
  });
  wrap.append(root);

  if (series.length > 1) {
    wrap.append(h('figcaption', { class: 'legend' }, series.map((s) => h('span', { class: 'legend-item' }, h('span', { class: 'swatch-sm', style: { background: s.color } }), s.name))));
  }

  // Vista en tabla
  const table = h(
    'table',
    { class: 'data-table' },
    h('thead', {}, h('tr', {}, h('th', {}, ''), series.map((s) => h('th', {}, s.name)))),
    h('tbody', {}, groups.map((g) => h('tr', {}, h('th', {}, g.fullLabel ?? g.label), series.map((s) => h('td', {}, format(g.values[s.key] || 0))))))
  );
  wrap.append(h('details', { class: 'table-toggle' }, h('summary', {}, 'Ver tabla'), table));
  return wrap;
}

/** Barras horizontales con etiqueta (gasto por categoría, presupuestos). */
export function hbarList(items, { format = String, max } = {}) {
  const top = max ?? Math.max(1, ...items.map((i) => i.value));
  return h(
    'ul',
    { class: 'hbars' },
    items.map((i) =>
      h(
        'li',
        {},
        h('div', { class: 'row between' }, h('span', { class: 'hbar-label' }, h('span', { class: 'dot', style: { background: i.color } }), i.label), h('span', { class: 'hbar-value' }, format(i.value), i.extra ? h('span', { class: 'muted' }, ' ', i.extra) : '')),
        h('div', { class: 'hbar-track' }, h('span', { class: `hbar-fill${i.status ? ' is-' + i.status : ''}`, style: { width: `${Math.min(100, (i.value / (i.max ?? top)) * 100)}%`, background: i.status ? undefined : i.color } }))
      )
    )
  );
}

// Colores de las series fijas (validados para daltonismo, modo claro y oscuro).
export const SERIES = {
  income: 'var(--series-1)',
  expense: 'var(--series-2)',
};
