// Graficos: rosca (categorias) em SVG; linha do saldo e barras por mes com textos em HTML por cima,
// para que rotulos e pontos nao fiquem esticados em telas estreitas. Dicas no hover/toque via data-tip.
import { h, raw } from './core.js';

const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
/** Valor curto para eixos: "R$ 40,3 mil", "R$ 950", "−R$ 1,2 mil". */
export function axisMoney(cents) {
  const v = cents / 100;
  const text = Math.abs(v) >= 1000 ? compact.format(Math.abs(v)) : Math.round(Math.abs(v)).toLocaleString('pt-BR');
  return `${v < 0 ? '−' : ''}R$ ${text}`;
}

/** Marcas "redondas" do eixo (1, 2, 2,5 ou 5 x 10^n) cobrindo [min, max]. */
function niceTicks(min, max, count = 3) {
  if (min === max) { const pad = Math.max(10000, Math.abs(max) * 0.1); min -= pad; max += pad; }
  const rough = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= rough) || 10 * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v));
  return ticks;
}

/** Curva monotona (sem "passar do ponto") entre pontos [x, y]: um segmento cubico por intervalo. */
function monotoneSegments(pts) {
  const n = pts.length;
  if (n < 2) return [];
  const dx = []; const m = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; m[i] = (pts[i + 1][1] - pts[i][1]) / (dx[i] || 1); }
  const t = [m[0]];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  t[n - 1] = m[n - 2];
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i]; const b = t[i + 1] / m[i]; const s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  const f = (v) => v.toFixed(2);
  return pts.slice(0, -1).map(([x, y], i) => {
    const [x2, y2] = pts[i + 1]; const d = dx[i] / 3;
    return `C${f(x + d)},${f(y + d * t[i])} ${f(x2 - d)},${f(y2 - d * t[i + 1])} ${f(x2)},${f(y2)}`;
  });
}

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
    const el = h`<circle class="donut-arc" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${s.color}" stroke-width="${thickness}" stroke-dasharray="${dash} ${c - dash}" stroke-dashoffset="${-offset}" data-tip="${s.tip || s.label}"/>`;
    offset += len;
    return el;
  });
  return h`<svg class="chart" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="transform:rotate(-90deg)" role="img" aria-label="Gastos por categoria">${arcs}</svg>`;
}

/** Barras agrupadas (entradas x saidas por mes), em HTML. items: { label, income, expense, tip, current }. */
export function bars(items, { height = 176, fill = false } = {}) {
  const max = Math.max(1, ...items.flatMap((i) => [i.income, i.expense]));
  const ticks = niceTicks(0, max, 2).filter((v) => v >= 0);
  const top = ticks[ticks.length - 1] || max;
  const pct = (v) => Math.max(v > 0 ? 1.5 : 0, (v / top) * 100).toFixed(2);
  // fill: cresce ate a altura do card (no painel ele fica ao lado de uma lista mais alta), com `height` de minimo.
  return h`<div class="bc ${fill ? 'bc-fill' : ''}" style="${fill ? 'min-' : ''}height:${height}px" role="img" aria-label="Entradas e saídas por mês">
    <div class="bc-grid" aria-hidden="true">${ticks.map((v) => h`<span style="bottom:${((v / top) * 100).toFixed(2)}%"><em>${v ? axisMoney(v) : ''}</em></span>`)}</div>
    <div class="bc-cols">${items.map((it) => h`<div class="bc-col ${it.current ? 'cur' : ''}" data-tip="${it.tip}">
      <div class="bc-bars"><i class="in" style="height:${pct(it.income)}%"></i><i class="out" style="height:${pct(it.expense)}%"></i></div>
      <span class="bc-label">${it.label}</span></div>`)}</div>
  </div>`;
}

let lineId = 0;
/** Saldo dia a dia: curva suave, area em degrade, trecho futuro tracejado e marca de hoje. points: { label, value, tip }. */
export function area(points, { height = 196, todayIndex = -1 } = {}) {
  if (!points.length) return raw('');
  const W = 1000; const H = height; const top = 14; const bottom = 26;
  const vals = points.map((p) => p.value);
  const ticks = niceTicks(Math.min(...vals), Math.max(...vals), 3);
  const lo = ticks[0]; const hi = ticks[ticks.length - 1];
  const X = (i) => (points.length === 1 ? W / 2 : (i / (points.length - 1)) * W);
  const Y = (v) => top + (H - top - bottom) * (1 - (v - lo) / (hi - lo || 1));
  const pts = points.map((p, i) => [X(i), Y(p.value)]);
  const segs = monotoneSegments(pts);
  const start = `M${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)}`;
  const t = todayIndex >= 0 && todayIndex < points.length ? todayIndex : -1;
  const pastEnd = t >= 0 ? t : points.length - 1;
  const past = `${start} ${segs.slice(0, pastEnd).join(' ')}`;
  const future = t >= 0 && t < points.length - 1 ? `M${pts[t][0].toFixed(2)},${pts[t][1].toFixed(2)} ${segs.slice(t).join(' ')}` : '';
  const fill = `${start} ${segs.join(' ')} L${W},${H - bottom} L0,${H - bottom} Z`;
  const id = `lcFill${++lineId}`;
  const xTicks = [...new Set([0, 7, 14, 21, points.length - 1].filter((i) => i < points.length))];
  const series = JSON.stringify(points.map((p, i) => [+(pts[i][0] / W * 100).toFixed(3), +(pts[i][1] / H * 100).toFixed(3), p.tip]));
  // Os valores do eixo Y ficam numa coluna propria a esquerda (largura do maior rotulo), fora da area da linha.
  const yLabels = ticks.map((v) => axisMoney(v));
  const widest = yLabels.reduce((a, b) => (b.length > a.length ? b : a), '');
  return h`<div class="lc" style="height:${H}px" data-series="${series}">
    <div class="lc-y" aria-hidden="true"><i class="lc-sizer">${widest}</i>${ticks.map((v, i) => h`<span style="top:${(Y(v) / H * 100).toFixed(2)}%">${yLabels[i]}</span>`)}</div>
    <div class="lc-plot">
    <svg class="lc-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--lc-fill);stop-opacity:.42"/><stop offset="1" style="stop-color:var(--lc-fill);stop-opacity:0"/></linearGradient></defs>
      ${ticks.map((v) => h`<line class="lc-grid ${v === 0 && lo < 0 ? 'zero' : ''}" x1="0" x2="${W}" y1="${Y(v).toFixed(2)}" y2="${Y(v).toFixed(2)}" vector-effect="non-scaling-stroke"/>`)}
      <path d="${fill}" style="fill:url(#${id})"/>
      ${t >= 0 ? h`<line class="lc-now" x1="${X(t).toFixed(2)}" x2="${X(t).toFixed(2)}" y1="${top}" y2="${H - bottom}" vector-effect="non-scaling-stroke"/>` : ''}
      <path class="lc-line" d="${past}" vector-effect="non-scaling-stroke"/>
      ${future ? h`<path class="lc-line lc-future" d="${future}" vector-effect="non-scaling-stroke"/>` : ''}
    </svg>
    <div class="lc-x" aria-hidden="true">${xTicks.map((i) => h`<span style="left:${(X(i) / W * 100).toFixed(2)}%">${points[i].label}</span>`)}</div>
    ${t >= 0 ? h`<span class="lc-today" style="left:${(X(t) / W * 100).toFixed(2)}%;top:${(pts[t][1] / H * 100).toFixed(2)}%"><b>hoje</b></span>` : ''}
    <span class="lc-cursor" aria-hidden="true"><i class="lc-vline"></i><i class="lc-dot"></i></span>
    </div>
  </div>`;
}

/** Liga a leitura ponto a ponto do grafico de linha (mouse e toque). */
export function attachLine(host) {
  const lc = host.querySelector('.lc');
  if (!lc) return;
  let series = [];
  try { series = JSON.parse(lc.dataset.series || '[]'); } catch { return; }
  if (!series.length) return;
  let tip = host.querySelector('.chart-tip');
  if (!tip) { tip = document.createElement('div'); tip.className = 'chart-tip'; host.append(tip); }
  const cursor = lc.querySelector('.lc-cursor');
  const plot = lc.querySelector('.lc-plot') || lc;
  const show = (e) => {
    const box = plot.getBoundingClientRect();
    const point = e.touches ? e.touches[0] : e;
    const frac = Math.min(1, Math.max(0, (point.clientX - box.left) / box.width));
    const i = Math.round(frac * (series.length - 1));
    const [px, py, text] = series[i];
    cursor.style.left = `${px}%`;
    cursor.style.setProperty('--y', `${py}%`);
    cursor.classList.add('on');
    tip.textContent = text;
    const hostBox = host.getBoundingClientRect();
    const x = box.left - hostBox.left + (px / 100) * box.width;
    tip.style.left = `${Math.min(hostBox.width - 70, Math.max(70, x))}px`;
    tip.style.top = `${box.top - hostBox.top + (py / 100) * box.height - 10}px`;
    tip.style.opacity = '1';
  };
  const hide = () => { cursor.classList.remove('on'); tip.style.opacity = '0'; };
  lc.addEventListener('pointermove', show);
  lc.addEventListener('pointerdown', show);
  lc.addEventListener('pointerleave', hide);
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

/**
 * Colunas por periodo (dia/semana/mes/ano), uma ou duas series, com a marca do periodo de comparacao (traco fino).
 * items: { label, values: {key: centavos}, prev?: {key: centavos}, tip, current?, dim? }; series: [{ key, color }].
 */
export function columns(items, { height = 210, series = [{ key: 'v', color: 'var(--text)' }], label = 'Valores por período' } = {}) {
  if (!items.length) return raw('');
  const max = Math.max(1, ...items.flatMap((it) => series.flatMap((s) => [it.values[s.key] || 0, it.prev?.[s.key] || 0])));
  const ticks = niceTicks(0, max, 3).filter((v) => v >= 0);
  const top = ticks[ticks.length - 1] || max;
  const pct = (v) => Math.min(100, (v / top) * 100).toFixed(2);
  const every = Math.max(1, Math.ceil(items.length / 10));
  const density = items.length > 60 ? 'dense' : items.length > 24 ? 'mid' : '';
  return h`<div class="cc ${density}" style="height:${height}px" role="img" aria-label="${label}">
    <div class="bc-grid" aria-hidden="true">${ticks.map((v) => h`<span style="bottom:${pct(v)}%"><em>${v ? axisMoney(v) : ''}</em></span>`)}</div>
    <div class="cc-cols">${items.map((it, i) => h`<div class="cc-col ${it.current ? 'cur' : ''} ${it.dim ? 'dim' : ''}" data-tip="${it.tip}" data-col="${i}">
      <div class="cc-bars">${series.map((s) => {
        const v = it.values[s.key] || 0;
        const p = it.prev ? it.prev[s.key] : null;
        return h`<span class="cc-bar"><i style="height:${v > 0 ? `max(2px, ${pct(v)}%)` : '0'};background:${s.color}"></i>${p !== null && p !== undefined ? h`<b class="cc-ghost" style="bottom:${pct(p)}%"></b>` : ''}</span>`;
      })}</div>
      ${i % every === 0 || items.length <= 12 ? h`<span class="cc-label">${it.label}</span>` : ''}</div>`)}</div>
  </div>`;
}

/**
 * Varias linhas no mesmo eixo (ex.: acumulado do periodo x periodo de comparacao). Valores null interrompem a linha.
 * series: [{ name, color, values: [centavos|null], dashed? }]; labels: rotulos do eixo X; tips: texto da dica por indice.
 */
export function multiLine(series, { height = 220, labels = [], tips = [], label = 'Linhas', zero = true } = {}) {
  const n = Math.max(0, ...series.map((s) => s.values.length));
  const all = series.flatMap((s) => s.values.filter((v) => v !== null && v !== undefined));
  if (!n || !all.length) return raw('');
  const W = 1000; const H = height; const top = 14; const bottom = 26;
  const ticks = zero ? niceTicks(Math.min(0, ...all), Math.max(1, ...all), 3) : niceTicks(Math.min(...all), Math.max(...all), 3);
  const lo = ticks[0]; const hi = ticks[ticks.length - 1];
  const X = (i) => (n === 1 ? W / 2 : (i / (n - 1)) * W);
  const Y = (v) => top + (H - top - bottom) * (1 - (v - lo) / (hi - lo || 1));
  const f = (v) => v.toFixed(2);
  const paths = series.map((s) => {
    const runs = []; let run = [];
    s.values.forEach((v, i) => { if (v === null || v === undefined) { if (run.length) runs.push(run); run = []; } else run.push([X(i), Y(v)]); });
    if (run.length) runs.push(run);
    const d = runs.map((pts) => (pts.length === 1 ? `M${f(pts[0][0])},${f(pts[0][1])} l0.1,0` : `M${f(pts[0][0])},${f(pts[0][1])} ${monotoneSegments(pts).join(' ')}`)).join(' ');
    return h`<path class="ml-line ${s.dashed ? 'dashed' : ''}" d="${d}" style="stroke:${s.color}" vector-effect="non-scaling-stroke"/>`;
  });
  const xIdx = n <= 1 ? [0] : [...new Set([0, Math.round((n - 1) / 4), Math.round((n - 1) / 2), Math.round((3 * (n - 1)) / 4), n - 1])];
  const data = JSON.stringify({
    x: Array.from({ length: n }, (_, i) => +(X(i) / W * 100).toFixed(3)),
    y: series.map((s) => Array.from({ length: n }, (_, i) => (s.values[i] === null || s.values[i] === undefined ? null : +(Y(s.values[i]) / H * 100).toFixed(3)))),
    c: series.map((s) => s.color), t: tips,
  });
  const yLabels = ticks.map((v) => axisMoney(v));
  const widest = yLabels.reduce((a, b) => (b.length > a.length ? b : a), '');
  return h`<div class="lc ml" style="height:${H}px" data-multi="${data}" role="img" aria-label="${label}">
    <div class="lc-y" aria-hidden="true"><i class="lc-sizer">${widest}</i>${ticks.map((v, i) => h`<span style="top:${(Y(v) / H * 100).toFixed(2)}%">${yLabels[i]}</span>`)}</div>
    <div class="lc-plot">
    <svg class="lc-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      ${ticks.map((v) => h`<line class="lc-grid ${v === 0 ? 'zero' : ''}" x1="0" x2="${W}" y1="${f(Y(v))}" y2="${f(Y(v))}" vector-effect="non-scaling-stroke"/>`)}
      ${paths}
    </svg>
    <div class="lc-x" aria-hidden="true">${xIdx.map((i) => h`<span style="left:${(X(i) / W * 100).toFixed(2)}%">${labels[i] ?? ''}</span>`)}</div>
    <span class="lc-cursor" aria-hidden="true"><i class="lc-vline"></i>${series.map((s, k) => h`<i class="lc-dot" data-k="${k}" style="box-shadow:0 0 0 2.5px ${s.color}"></i>`)}</span>
    </div>
  </div>`;
}

/** Leitura do grafico de varias linhas: linha vertical, um ponto por serie e a dica do indice. */
export function attachMultiLine(host) {
  const lc = host.querySelector('.lc.ml');
  if (!lc) return;
  let d;
  try { d = JSON.parse(lc.dataset.multi || '{}'); } catch { return; }
  if (!d.x?.length) return;
  let tip = host.querySelector('.chart-tip');
  if (!tip) { tip = document.createElement('div'); tip.className = 'chart-tip'; host.append(tip); }
  const cursor = lc.querySelector('.lc-cursor');
  const plot = lc.querySelector('.lc-plot');
  const dots = [...cursor.querySelectorAll('.lc-dot')];
  const show = (e) => {
    const box = plot.getBoundingClientRect();
    const point = e.touches ? e.touches[0] : e;
    const frac = Math.min(1, Math.max(0, (point.clientX - box.left) / box.width));
    const i = Math.round(frac * (d.x.length - 1));
    cursor.style.left = `${d.x[i]}%`;
    let minY = 100;
    dots.forEach((dot, k) => {
      const y = d.y[k]?.[i];
      dot.style.display = y === null || y === undefined ? 'none' : '';
      if (y !== null && y !== undefined) { dot.style.top = `${y}%`; minY = Math.min(minY, y); }
    });
    cursor.classList.add('on');
    tip.textContent = d.t?.[i] || '';
    const hostBox = host.getBoundingClientRect();
    const x = box.left - hostBox.left + (d.x[i] / 100) * box.width;
    tip.style.left = `${Math.min(hostBox.width - 90, Math.max(90, x))}px`;
    tip.style.top = `${box.top - hostBox.top + (minY / 100) * box.height - 10}px`;
    tip.style.opacity = tip.textContent ? '1' : '0';
  };
  const hide = () => { cursor.classList.remove('on'); tip.style.opacity = '0'; };
  lc.addEventListener('pointermove', show);
  lc.addEventListener('pointerdown', show);
  lc.addEventListener('pointerleave', hide);
}
