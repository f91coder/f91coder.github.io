// Graficos em SVG puro: rosca (categorias), barras (meses) e linha (saldo do mes). Dicas no hover/toque via data-tip.
import { h, raw } from './core.js';

export function donut(segments, { size = 168, thickness = 16, gap = 2 } = {}) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  if (!total) {
    return h`<svg class="chart" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Sem gastos"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="${thickness}"/></svg>`;
  }
  let offset = 0;
  const arcs = segments.filter((s) => s.value > 0).map((s) => {
    const len = (s.value / total) * c;
    const dash = Math.max(0.5, len - (segments.length > 1 ? gap : 0));
    const el = h`<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${s.color}" stroke-width="${thickness}" stroke-dasharray="${dash} ${c - dash}" stroke-dashoffset="${-offset}" data-tip="${s.tip || s.label}" style="transition:stroke-width .15s"/>`;
    offset += len;
    return el;
  });
  return h`<svg class="chart" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="transform:rotate(-90deg)" role="img" aria-label="Gastos por categoria">${arcs}</svg>`;
}

/** Barras agrupadas: entradas x saidas por mes. */
export function bars(items, { height = 170 } = {}) {
  const W = 640;
  const H = height;
  const top = 10;
  const bottom = 24;
  const max = Math.max(1, ...items.flatMap((i) => [i.income, i.expense]));
  const slot = W / Math.max(1, items.length);
  const bw = Math.min(18, slot / 4);
  const y = (v) => top + (H - top - bottom) * (1 - v / max);
  const gridVals = [0.5, 1].map((f) => max * f);
  return h`<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="width:100%;height:${H}px" role="img" aria-label="Entradas e saídas por mês">
    ${gridVals.map((v) => h`<line class="grid-line" x1="0" x2="${W}" y1="${y(v)}" y2="${y(v)}"/>`)}
    ${items.map((it, i) => {
      const cx = slot * i + slot / 2;
      return h`<g data-tip="${it.tip}">
        <rect x="${cx - bw - 2}" y="${y(it.income)}" width="${bw}" height="${Math.max(1.5, y(0) - y(it.income))}" rx="4" fill="var(--pos)" opacity=".85"/>
        <rect x="${cx + 2}" y="${y(it.expense)}" width="${bw}" height="${Math.max(1.5, y(0) - y(it.expense))}" rx="4" fill="var(--text)" opacity=".85"/>
        <rect x="${slot * i}" y="0" width="${slot}" height="${H}" fill="transparent"/>
        <text x="${cx}" y="${H - 6}" text-anchor="middle">${it.label}</text>
      </g>`;
    })}
  </svg>`;
}

/** Linha do saldo dia a dia, com area suave e marcacao de hoje. */
export function area(points, { height = 170, todayIndex = -1 } = {}) {
  const W = 640;
  const H = height;
  const pad = 8;
  const bottom = 22;
  if (!points.length) return raw('');
  const vals = points.map((p) => p.value);
  let min = Math.min(...vals);
  let max = Math.max(...vals);
  if (min === max) { min -= 100; max += 100; }
  const x = (i) => (points.length === 1 ? W / 2 : (i / (points.length - 1)) * W);
  const y = (v) => pad + (H - pad - bottom) * (1 - (v - min) / (max - min));
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const fill = `${line} L${W},${H - bottom} L0,${H - bottom} Z`;
  const zero = min < 0 && max > 0 ? y(0) : null;
  const ticks = [0, Math.floor((points.length - 1) / 2), points.length - 1];
  const t = todayIndex >= 0 ? todayIndex : -1;
  return h`<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="width:100%;height:${H}px" role="img" aria-label="Saldo ao longo do mês">
    <defs><linearGradient id="fxArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--text)" stop-opacity=".14"/><stop offset="1" stop-color="var(--text)" stop-opacity="0"/></linearGradient></defs>
    ${zero !== null ? h`<line class="grid-line" x1="0" x2="${W}" y1="${zero}" y2="${zero}"/>` : ''}
    <path d="${fill}" fill="url(#fxArea)"/>
    <path d="${line}" fill="none" stroke="var(--text)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
    ${t >= 0 ? h`<line x1="${x(t)}" x2="${x(t)}" y1="${pad}" y2="${H - bottom}" stroke="var(--text-3)" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/><circle cx="${x(t)}" cy="${y(points[t].value)}" r="4" fill="var(--accent)" stroke="var(--text)" stroke-width="1.5" vector-effect="non-scaling-stroke"/>` : ''}
    ${ticks.map((i) => h`<text x="${Math.min(W - 18, Math.max(18, x(i)))}" y="${H - 5}" text-anchor="middle">${points[i].label}</text>`)}
    ${points.map((p, i) => h`<rect x="${x(i) - W / points.length / 2}" y="0" width="${W / points.length}" height="${H}" fill="transparent" data-tip="${p.tip}"/>`)}
  </svg>`;
}

/** Liga as dicas (data-tip) de um container de grafico. */
export function attachTips(host) {
  let tip = host.querySelector('.chart-tip');
  if (!tip) { tip = document.createElement('div'); tip.className = 'chart-tip'; host.append(tip); }
  const show = (e) => {
    const target = e.target.closest('[data-tip]');
    if (!target || !host.contains(target)) { tip.style.opacity = '0'; return; }
    const hostBox = host.getBoundingClientRect();
    const point = e.touches ? e.touches[0] : e;
    tip.textContent = target.dataset.tip;
    tip.style.left = `${Math.min(hostBox.width - 60, Math.max(60, point.clientX - hostBox.left))}px`;
    tip.style.top = `${point.clientY - hostBox.top}px`;
    tip.style.opacity = '1';
  };
  host.addEventListener('pointermove', show);
  host.addEventListener('pointerdown', show);
  host.addEventListener('pointerleave', () => { tip.style.opacity = '0'; });
}
