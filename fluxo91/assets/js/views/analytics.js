// Analises: periodo, agrupamento (dia/semana/mes/ano), comparativo e filtros; graficos, rankings e calendario.
// Os lancamentos do periodo (e do periodo de comparacao) vem de uma vez da API; tudo o mais e calculado aqui.
import {
  BASE, state, api, h, ic, raw, $, $$, onChange, money, moneyHtml, monthLabel, addMonths, addDays, ymd, dayLabel, toastError,
  emptyState, openSheet, catById, accById, activeAccounts, store,
} from '../core.js';
import { columns, multiLine, attachTips, attachMultiLine } from '../charts.js';
import { openTxForm, txRow } from './txform.js';

const PRESETS = [
  ['mes', 'Este mês'], ['mes-1', 'Mês passado'], ['3m', 'Últimos 3 meses'], ['6m', 'Últimos 6 meses'], ['12m', 'Últimos 12 meses'],
  ['ano', 'Este ano'], ['ano-1', 'Ano passado'], ['tudo', 'Todo o período'], ['custom', 'Personalizado…'],
];
const GROUPS = [['dia', 'Dia'], ['semana', 'Semana'], ['mes', 'Mês'], ['ano', 'Ano']];
const GROUP_NOUN = { dia: 'dia', semana: 'semana', mes: 'mês', ano: 'ano' };
const WEEK = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];
const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MAX_COLS = 400;
const KEYS = ['tab', 'p', 'de', 'ate', 'g', 'c', 't', 'contas', 'cats', 'q', 'est', 'st'];
const DEFAULTS = { tab: 'geral', p: '6m', de: '', ate: '', g: '', c: 'anterior', t: 'e', contas: '', cats: '', q: '', est: '', st: '' };

// ── Datas ──
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d || 1); };
const monthEnd = (ym) => ymd(new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0));
const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);
const shiftYear = (s, n) => { const y = +s.slice(0, 4) + n; const m = +s.slice(5, 7); return ymd(new Date(y, m - 1, Math.min(+s.slice(8, 10), new Date(y, m, 0).getDate()))); };
const isMonthAligned = (a, b) => a.endsWith('-01') && b === monthEnd(b.slice(0, 7));
const monthsSpan = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7)) + 1;
const short = (s) => `${+s.slice(8, 10)} ${MONTHS_SHORT[+s.slice(5, 7) - 1]}`;
const fullDate = (s) => `${short(s)} ${s.slice(0, 4)}`;

function periodOf(f, bounds) {
  const t = state.today; const ym = t.slice(0, 7);
  switch (f.p) {
    case 'mes': return [`${ym}-01`, monthEnd(ym)];
    case 'mes-1': { const m = addMonths(ym, -1); return [`${m}-01`, monthEnd(m)]; }
    case '3m': case '6m': case '12m': { const m = addMonths(ym, -(parseInt(f.p, 10) - 1)); return [`${m}-01`, monthEnd(ym)]; }
    case 'ano': return [`${t.slice(0, 4)}-01-01`, `${t.slice(0, 4)}-12-31`];
    case 'ano-1': { const y = +t.slice(0, 4) - 1; return [`${y}-01-01`, `${y}-12-31`]; }
    case 'tudo': return [bounds?.min || `${ym}-01`, bounds?.max && bounds.max > t ? bounds.max : t];
    default: {
      let a = /^\d{4}-\d{2}-\d{2}$/.test(f.de) ? f.de : `${ym}-01`;
      let b = /^\d{4}-\d{2}-\d{2}$/.test(f.ate) ? f.ate : t;
      if (a > b) [a, b] = [b, a];
      return [a, b];
    }
  }
}
function comparisonOf(f, [a, b]) {
  if (f.c === 'nao' || f.p === 'tudo') return null;
  if (f.c === 'ano') return [shiftYear(a, -1), shiftYear(b, -1)];
  if (isMonthAligned(a, b)) {
    const n = monthsSpan(a, b);
    const first = addMonths(a.slice(0, 7), -n);
    return [`${first}-01`, monthEnd(addMonths(a.slice(0, 7), -1))];
  }
  const len = diffDays(a, b) + 1;
  return [addDays(a, -len), addDays(a, -1)];
}
function comparisonName(f, cur, cmp) {
  if (!cmp) return '';
  if (f.c === 'ano') return `mesmo período de ${cmp[0].slice(0, 4)}`;
  if (isMonthAligned(...cmp) && monthsSpan(...cmp) === 1) return monthLabel(cmp[0].slice(0, 7));
  if (isMonthAligned(...cmp) && monthsSpan(...cmp) === 12 && cmp[0].endsWith('-01-01')) return cmp[0].slice(0, 4);
  return 'período anterior';
}
function autoGroup(a, b) {
  const days = diffDays(a, b) + 1;
  return days <= 45 ? 'dia' : days <= 140 ? 'semana' : days <= 1500 ? 'mes' : 'ano';
}
function bucketKey(date, g) {
  if (g === 'dia') return date;
  if (g === 'mes') return date.slice(0, 7);
  if (g === 'ano') return date.slice(0, 4);
  const d = parse(date); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(d);
}
const nextKey = (k, g) => (g === 'dia' ? addDays(k, 1) : g === 'semana' ? addDays(k, 7) : g === 'mes' ? addMonths(k, 1) : String(+k + 1));
function bucketList(a, b, g) {
  const out = []; const last = bucketKey(b, g);
  for (let k = bucketKey(a, g); k <= last && out.length <= MAX_COLS + 1; k = nextKey(k, g)) out.push(k);
  return out;
}
function bucketLabel(k, g) {
  if (g === 'dia') return `${+k.slice(8, 10)}/${k.slice(5, 7)}`;
  if (g === 'semana') return `${+k.slice(8, 10)}/${k.slice(5, 7)}`;
  if (g === 'mes') return monthLabel(k, true);
  return k;
}
function bucketTitle(k, g) {
  if (g === 'dia') return dayLabel(k);
  if (g === 'semana') return `Semana de ${fullDate(k)}`;
  if (g === 'mes') return monthLabel(k);
  return k;
}
const bucketHasToday = (k, g) => bucketKey(state.today, g) === k;
const bucketIsFuture = (k, g) => k > bucketKey(state.today, g);

// ── Texto ──
const STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'pelo', 'pela', 'para', 'compra', 'no', 'na', 'debito', 'credito', 'transferencia', 'enviada',
  'recebida', 'recebido', 'pix', 'ted', 'doc', 'ltda', 'sa', 'me', 'eireli', 'epp', 'pagamento', 'pag', 'boleto', 'com', 'br', 'www', 'the', 'via', 'cartao']);
export const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Estabelecimento: descricao sem numeros, pontuacao e palavras genericas (primeiras 3 palavras). */
export function placeKey(desc) {
  const words = norm(desc).split(' ').filter((w) => w.length > 1 && !/^\d+$/.test(w) && !STOP.has(w));
  return words.slice(0, 3).join(' ') || norm(desc).slice(0, 30) || '—';
}
/** Nome para exibir: sem numeros soltos (codigos, parcelas, terminais) nem pontuacao sobrando nas pontas. */
const cleanPlace = (s) => String(s).replace(/(^|\s)[#*]?\d[\d./:-]*(?=\s|$)/g, ' ').replace(/\s{2,}/g, ' ').replace(/^[\s\-–·*]+|[\s\-–·*]+$/g, '') || s;
const pct = (cur, prev) => (prev ? Math.round(((cur - prev) / prev) * 100) : null);

/** Selo de variacao: a cor diz se e bom ou ruim (gasto subir e ruim), a seta diz a direcao. */
function delta(cur, prev, { goodUp = false, show = true } = {}) {
  if (!show || prev === null || prev === undefined) return '';
  if (!prev) return cur ? h`<span class="delta flat">novo</span>` : '';
  const p = pct(cur, prev);
  if (!p) return h`<span class="delta flat">igual</span>`;
  const up = p > 0;
  return h`<span class="delta ${up === goodUp ? 'up' : 'down'}">${ic(up ? 'arrow-up' : 'arrow-down', 'i-xs')}${Math.abs(p) > 999 ? '999+' : Math.abs(p)}%</span>`;
}

// ── Dados ──
let cache = null; // { from, to, rows, min, max }
function rowsFromApi(list) {
  return list.map((r) => ({ id: r[0], date: r[1], kind: r[2], v: r[3], acc: r[4], cat: r[5], desc: r[6], pend: !!r[7], by: r[8], n: norm(r[6]), pk: placeKey(r[6]) }));
}
async function ensure(from, to, all = false) {
  if (cache && !all && cache.from <= from && cache.to >= to) return cache;
  if (cache && all && cache.all) return cache;
  const d = await api('analytics', undefined, all ? {} : { from, to });
  cache = { from: d.from, to: d.to, min: d.min, max: d.max, rows: rowsFromApi(d.rows), truncated: d.truncated, all };
  return cache;
}

function readFilters(query) {
  const f = { ...DEFAULTS };
  const hasQuery = KEYS.some((k) => query.get(k));
  const src = hasQuery ? query : new URLSearchParams(store.get('fx_an') || '');
  KEYS.forEach((k) => { if (src.get(k) !== null) f[k] = src.get(k); });
  if (!PRESETS.some(([k]) => k === f.p)) f.p = DEFAULTS.p;
  if (!['e', 'i', 'ambos'].includes(f.t)) f.t = 'e';
  if (!['anterior', 'ano', 'nao'].includes(f.c)) f.c = 'anterior';
  if (!['geral', 'mercado'].includes(f.tab)) f.tab = 'geral';
  return f;
}
function writeFilters(f) {
  const qs = new URLSearchParams();
  KEYS.forEach((k) => { if (f[k] && f[k] !== DEFAULTS[k]) qs.set(k, f[k]); });
  const s = qs.toString();
  history.replaceState({}, '', `${BASE}/app/analises${s ? `?${s}` : ''}`);
  store.set('fx_an', s);
}

function applyFilters(rows, f) {
  const accs = f.contas ? new Set(f.contas.split(',').map(Number)) : null;
  const cats = f.cats ? new Set(f.cats.split(',')) : null;
  const q = f.q ? norm(f.q) : '';
  return rows.filter((r) => (!accs || accs.has(r.acc))
    && (!cats || cats.has(r.cat === null ? 'none' : String(r.cat)))
    && (!q || r.n.includes(q))
    && (!f.est || r.pk === f.est)
    && (!f.st || (f.st === 'pending' ? r.pend : !r.pend)));
}
const inRange = (rows, [a, b]) => rows.filter((r) => r.date >= a && r.date <= b);
const sum = (rows, kind) => rows.reduce((s, r) => s + (r.kind === kind ? r.v : 0), 0);
const count = (rows, kind) => rows.reduce((s, r) => s + (r.kind === kind ? 1 : 0), 0);

export async function render(page, { query }) {
  const f = readFilters(query);
  let bounds = cache ? { min: cache.min, max: cache.max } : null;
  let listLimit = 40;
  let catsAll = false;
  let placeQuery = '';
  let showTable = false;
  let loadToken = 0;
  const off = onChange((what) => { if (what === 'data') { cache = null; load(); } });

  page.innerHTML = String(h`<div class="page-head an-head"><div><h2>Análises</h2><p data-range-text>Carregando…</p></div>
      <div class="actions"><div class="segmented" data-tabs role="tablist">
        <button data-tab="geral" aria-pressed="${f.tab === 'geral'}">${ic('chart-column', 'i-sm')}Finanças</button>
        <button data-tab="mercado" aria-pressed="${f.tab === 'mercado'}">${ic('shopping-cart', 'i-sm')}Mercado</button></div></div></div>
    <div class="an-filters card" data-filters></div>
    <div class="an-chips" data-chips></div>
    <div class="dash an-body" data-body>${raw(`<div class="card span-12" style="height:120px"><div class="skeleton" style="height:100%;border-radius:16px"></div></div>`)}</div>`);

  const body = $('[data-body]', page);
  $$('[data-tab]', page).forEach((b) => { b.onclick = () => { f.tab = b.dataset.tab; $$('[data-tab]', page).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); change(); }; });

  function change({ resetList = true } = {}) {
    if (resetList) listLimit = 40;
    writeFilters(f);
    paintFilters();
    load();
  }

  function paintFilters() {
    const geral = f.tab === 'geral';
    const nFilters = [f.contas, f.cats, f.q, f.st].filter(Boolean).length;
    $('[data-filters]', page).innerHTML = String(h`
      <label class="an-field"><span>${ic('calendar-days', 'i-sm')}</span><select class="select" data-k="p" aria-label="Período">${PRESETS.map(([k, l]) => h`<option value="${k}" ${k === f.p ? 'selected' : ''}>${l}</option>`)}</select></label>
      ${f.p === 'custom' ? h`<span class="an-dates"><input class="input" type="date" data-k="de" value="${f.de}" aria-label="De"><span class="faint">até</span><input class="input" type="date" data-k="ate" value="${f.ate}" aria-label="Até"></span>` : ''}
      <div class="segmented" data-group role="group" aria-label="Agrupar por">${GROUPS.map(([k, l]) => h`<button data-g="${k}" aria-pressed="${(f.g || '') === k}">${l}</button>`)}</div>
      <label class="an-field"><span>${ic('arrow-left-right', 'i-sm')}</span><select class="select" data-k="c" aria-label="Comparar com" ${f.p === 'tudo' ? 'disabled' : ''}>
        <option value="anterior" ${f.c === 'anterior' ? 'selected' : ''}>vs. período anterior</option>
        <option value="ano" ${f.c === 'ano' ? 'selected' : ''}>vs. mesmo período do ano anterior</option>
        <option value="nao" ${f.c === 'nao' ? 'selected' : ''}>Sem comparação</option></select></label>
      ${geral ? h`<div class="segmented" data-type role="group" aria-label="Tipo">
        <button data-t="e" aria-pressed="${f.t === 'e'}">Despesas</button><button data-t="i" aria-pressed="${f.t === 'i'}">Receitas</button><button data-t="ambos" aria-pressed="${f.t === 'ambos'}">Ambos</button></div>
        <button class="btn btn-sm" data-open-filters>${ic('sliders-horizontal', 'i-sm')}Filtros${nFilters ? h`<span class="badge count">${nFilters}</span>` : ''}</button>` : ''}`);
    const el = $('[data-filters]', page);
    $$('select[data-k], input[data-k]', el).forEach((inp) => {
      inp.onchange = () => {
        f[inp.dataset.k] = inp.value;
        if (inp.dataset.k === 'p' && inp.value === 'custom' && !f.de) {
          const cur = periodOf({ ...f, p: 'mes' }, bounds);
          f.de = cur[0]; f.ate = state.today;
        }
        change();
      };
    });
    $$('[data-g]', el).forEach((b) => { b.onclick = () => { f.g = f.g === b.dataset.g ? '' : b.dataset.g; change(); }; });
    $$('[data-t]', el).forEach((b) => { b.onclick = () => { f.t = b.dataset.t; change(); }; });
    $('[data-open-filters]', el)?.addEventListener('click', openFilters);
    paintChips();
  }

  function paintChips() {
    const chips = [];
    if (f.tab === 'geral') {
      if (f.contas) chips.push(['contas', `Conta: ${f.contas.split(',').map((id) => accById(+id)?.name || '?').join(', ')}`]);
      if (f.cats) chips.push(['cats', `Categoria: ${f.cats.split(',').map((id) => (id === 'none' ? 'Sem categoria' : catById(+id)?.name || '?')).join(', ')}`]);
      if (f.est) chips.push(['est', `Estabelecimento: ${placeName(f.est)}`]);
      if (f.q) chips.push(['q', `Descrição contém “${f.q}”`]);
      if (f.st) chips.push(['st', f.st === 'pending' ? 'Só pendentes' : 'Só pagos']);
    }
    $('[data-chips]', page).innerHTML = String(chips.length ? h`${chips.map(([k, label]) => h`<button class="chip an-chip" data-clear="${k}">${label}${ic('x', 'i-xs')}</button>`)}
      ${chips.length > 1 ? h`<button class="chip an-chip ghost" data-clear="all">${ic('filter-x', 'i-xs')}Limpar filtros</button>` : ''}` : '');
    $$('[data-clear]', page).forEach((b) => {
      b.onclick = () => {
        if (b.dataset.clear === 'all') ['contas', 'cats', 'est', 'q', 'st'].forEach((k) => { f[k] = ''; });
        else f[b.dataset.clear] = '';
        change();
      };
    });
  }

  let placeNames = new Map();
  const placeName = (key) => placeNames.get(key) || key;

  function openFilters() {
    const accs = activeAccounts();
    const selAcc = new Set(f.contas ? f.contas.split(',') : []);
    const selCat = new Set(f.cats ? f.cats.split(',') : []);
    const kinds = f.t === 'i' ? ['income'] : f.t === 'e' ? ['expense'] : ['expense', 'income'];
    const cats = state.categories.filter((c) => kinds.includes(c.kind) && !c.archived);
    let st = f.st;
    const s = openSheet({
      title: 'Filtros',
      body: h`<div class="stack">
        <div class="field"><label>Contas e cartões</label><div class="chips" data-accs>${accs.map((a) => h`<button class="chip" data-v="${a.id}" aria-pressed="${selAcc.has(String(a.id))}"><i class="cdot" style="--c:${a.color}"></i>${a.name}</button>`)}</div></div>
        <div class="field"><label>Categorias</label><div class="chips" data-cats>${cats.map((c) => h`<button class="chip" data-v="${c.id}" aria-pressed="${selCat.has(String(c.id))}"><i class="cdot" style="--c:${c.color}"></i>${c.name}</button>`)}<button class="chip" data-v="none" aria-pressed="${selCat.has('none')}">Sem categoria</button></div></div>
        <div class="field"><label for="an-q">Descrição contém</label><input class="input" id="an-q" maxlength="60" value="${f.q}" placeholder="Ex.: uber, farmácia, aluguel"></div>
        <div class="field"><label>Situação</label><div class="segmented full" data-st><button data-v="" aria-pressed="${!st}">Todos</button><button data-v="paid" aria-pressed="${st === 'paid'}">Pagos</button><button data-v="pending" aria-pressed="${st === 'pending'}">Pendentes</button></div></div>
      </div>`,
      foot: h`<button class="btn" data-reset>Limpar</button><span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-apply>Aplicar</button>`,
    });
    const toggle = (set) => (e) => { const b = e.target.closest('[data-v]'); if (!b) return; const v = b.dataset.v; if (set.has(v)) set.delete(v); else set.add(v); b.setAttribute('aria-pressed', String(set.has(v))); };
    s.el.querySelector('[data-accs]').onclick = toggle(selAcc);
    s.el.querySelector('[data-cats]').onclick = toggle(selCat);
    s.el.querySelector('[data-st]').onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; st = b.dataset.v; $$('[data-st] button', s.el).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
    s.el.querySelector('[data-reset]').onclick = () => { selAcc.clear(); selCat.clear(); st = ''; s.el.querySelector('#an-q').value = ''; $$('[aria-pressed]', s.el).forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.v === '' && x.closest('[data-st]') !== null))); };
    s.el.querySelector('[data-apply]').onclick = () => {
      f.contas = [...selAcc].join(','); f.cats = [...selCat].join(','); f.q = s.el.querySelector('#an-q').value.trim(); f.st = st;
      s.close(); change();
    };
  }

  async function load() {
    const token = ++loadToken;
    body.classList.add('is-loading');
    try {
      if (f.p === 'tudo' && !bounds) { await ensure(null, null, true); bounds = { min: cache.min, max: cache.max }; }
      const cur = periodOf(f, bounds);
      const cmp = comparisonOf(f, cur);
      if (f.tab === 'mercado') { await renderShopping(cur, cmp, token); return; }
      const from = cmp ? (cmp[0] < cur[0] ? cmp[0] : cur[0]) : cur[0];
      const to = cmp ? (cmp[1] > cur[1] ? cmp[1] : cur[1]) : cur[1];
      const data = await ensure(from, to);
      bounds = { min: data.min, max: data.max };
      if (token !== loadToken) return;
      paintGeneral(data, cur, cmp);
    } catch (err) {
      if (token === loadToken) { toastError(err); body.innerHTML = String(h`<div class="card span-12">${emptyState({ icon: 'circle-alert', title: 'Não foi possível carregar as análises', text: 'Verifique a conexão e tente de novo.' })}</div>`); }
    } finally {
      if (token === loadToken) body.classList.remove('is-loading');
    }
  }

  function rangeText(cur, cmp) {
    const same = cur[0].slice(0, 4) === cur[1].slice(0, 4);
    const txt = isMonthAligned(...cur) && monthsSpan(...cur) === 1 ? monthLabel(cur[0].slice(0, 7))
      : `${same ? short(cur[0]) : fullDate(cur[0])} – ${fullDate(cur[1])}`;
    return `${txt[0].toUpperCase()}${txt.slice(1)}${cmp ? ` · comparando com ${comparisonName(f, cur, cmp)}` : ''}`;
  }

  // ── Financas ──
  function paintGeneral(data, cur, cmp) {
    $('[data-range-text]', page).textContent = rangeText(cur, cmp);
    const filtered = applyFilters(data.rows, f);
    const rows = inRange(filtered, cur);
    const prevRows = cmp ? inRange(filtered, cmp) : null;
    const mk = f.t === 'i' ? 'i' : 'e';
    const goodUp = mk === 'i';
    const kindWord = mk === 'i' ? 'receitas' : 'despesas';
    placeNames = new Map();
    {
      const votes = new Map();
      for (const r of data.rows) {
        const m = votes.get(r.pk) || new Map();
        m.set(r.desc, (m.get(r.desc) || 0) + 1);
        votes.set(r.pk, m);
      }
      votes.forEach((m, k) => { placeNames.set(k, cleanPlace([...m.entries()].sort((a, b) => b[1] - a[1])[0][0])); });
    }
    paintChips();

    if (!data.rows.length) {
      body.innerHTML = String(h`<div class="card span-12">${emptyState({ icon: 'chart-column', title: 'Ainda não há lançamentos', text: 'Lance ou importe um extrato e as análises aparecem aqui.', action: h`<a class="btn btn-primary" href="${BASE}/app/importar" data-link>${ic('file-up', 'i-sm')}Importar extrato</a>` })}</div>`);
      return;
    }

    // Agrupamento (escala sozinho se passar do limite de colunas).
    let g = f.g || autoGroup(...cur);
    let scaled = false;
    while (bucketList(cur[0], cur[1], g).length > MAX_COLS && g !== 'ano') { g = g === 'dia' ? 'semana' : g === 'semana' ? 'mes' : 'ano'; scaled = true; }
    const keys = bucketList(cur[0], cur[1], g);
    const prevKeys = cmp ? bucketList(cmp[0], cmp[1], g) : [];
    const agg = (list, ks) => {
      const m = new Map(ks.map((k) => [k, { e: 0, i: 0, ne: 0, ni: 0 }]));
      for (const r of list) {
        const b = m.get(bucketKey(r.date, g));
        if (!b) continue;
        b[r.kind] += r.v; b[r.kind === 'e' ? 'ne' : 'ni']++;
      }
      return ks.map((k) => m.get(k));
    };
    const series = agg(rows, keys);
    const prevSeries = cmp ? agg(prevRows, prevKeys) : [];

    // KPIs
    const E = sum(rows, 'e'); const I = sum(rows, 'i');
    const pE = prevRows ? sum(prevRows, 'e') : null; const pI = prevRows ? sum(prevRows, 'i') : null;
    const N = count(rows, mk); const pN = prevRows ? count(prevRows, mk) : null;
    const M = mk === 'i' ? I : E; const pM = mk === 'i' ? pI : pE;
    const elapsed = keys.filter((k) => !bucketIsFuture(k, g)).length || keys.length;
    const avg = Math.round(M / Math.max(1, elapsed));
    const pElapsed = prevKeys.length || 1;
    const pAvg = prevRows ? Math.round(pM / pElapsed) : null;
    const ticket = N ? Math.round(M / N) : 0;
    const pTicket = prevRows && pN ? Math.round(pM / pN) : prevRows ? 0 : null;
    const cmpName = comparisonName(f, cur, cmp);
    const tile = (label, value, d, extra = '') => h`<div class="an-stat"><div class="kpi-label">${label}</div><div class="kpi kpi-sm">${value}</div>
      <div class="an-delta">${d || ''}${d && cmp ? h`<small>vs ${cmpName}</small>` : extra ? h`<small>${extra}</small>` : ''}</div></div>`;
    const res = I - E; const pRes = prevRows ? pI - pE : null;
    const kpis = h`<section class="card span-12 an-kpis">
      ${tile('Despesas', moneyHtml(E), delta(E, pE, { goodUp: false }), `${count(rows, 'e')} lançamentos`)}
      ${tile('Receitas', h`<span class="pos">${moneyHtml(I)}</span>`, delta(I, pI, { goodUp: true }), `${count(rows, 'i')} lançamentos`)}
      ${tile('Resultado', h`<span class="${res < 0 ? 'neg' : ''}">${moneyHtml(res, { signed: true })}</span>`, cmp ? h`<span class="delta ${res - pRes >= 0 ? 'up' : 'down'}">${money(res - pRes, { signed: true })}</span>` : '', 'receitas − despesas')}
      ${tile(`Média por ${GROUP_NOUN[g]}`, moneyHtml(avg), delta(avg, pAvg, { goodUp }), kindWord)}
      ${tile('Lançamentos', h`<span class="num">${N.toLocaleString('pt-BR')}</span>`, delta(N, pN, { goodUp: true }), kindWord)}
      ${tile('Ticket médio', moneyHtml(ticket), delta(ticket, pTicket, { goodUp }), `por lançamento de ${kindWord}`)}
    </section>`;

    // Evolucao
    const ser = f.t === 'ambos' ? [{ key: 'i', color: 'var(--pos)' }, { key: 'e', color: 'var(--text)' }] : [{ key: mk, color: mk === 'i' ? 'var(--pos)' : 'var(--text)' }];
    const items = keys.map((k, i) => {
      const s = series[i]; const p = cmp ? prevSeries[i] : null;
      const parts = ser.map((x) => {
        const v = s[x.key]; const pv = p ? p[x.key] : null;
        const name = x.key === 'i' ? 'receitas' : 'despesas';
        return `${name} ${money(v)}${p ? ` (antes ${money(pv)}${pv ? `, ${pct(v, pv) > 0 ? '+' : ''}${pct(v, pv)}%` : ''})` : ''}`;
      });
      return {
        label: bucketLabel(k, g), values: { e: s.e, i: s.i }, prev: p ? { e: p.e, i: p.i } : null,
        tip: `${bucketTitle(k, g)} · ${parts.join(' · ')}`, current: bucketHasToday(k, g), dim: bucketIsFuture(k, g),
      };
    });
    const tableRows = keys.map((k, i) => {
      const v = series[i][mk]; const pv = cmp && prevSeries[i] ? prevSeries[i][mk] : null;
      return h`<tr><td>${bucketTitle(k, g)}</td><td class="num">${money(v)}</td>${cmp ? h`<td class="num">${pv === null ? '—' : money(pv)}</td><td>${pv === null ? '' : delta(v, pv, { goodUp })}</td>` : ''}</tr>`;
    });
    const evo = h`<section class="card span-12"><div class="card-head"><h3>${f.t === 'ambos' ? 'Receitas e despesas' : mk === 'i' ? 'Receitas' : 'Despesas'} por ${GROUP_NOUN[g]}</h3>
        <button class="link" data-table>${ic(showTable ? 'chart-column' : 'list-ordered', 'i-sm')}${showTable ? 'Gráfico' : 'Tabela'}</button></div>
      ${scaled ? h`<p class="faint an-note">Período longo: agrupado por ${GROUP_NOUN[g]} para caber na tela.</p>` : ''}
      ${showTable ? h`<div class="an-table-wrap"><table class="an-table"><thead><tr><th>Período</th><th>${mk === 'i' ? 'Receitas' : 'Despesas'}</th>${cmp ? h`<th>${cmpName}</th><th>Variação</th>` : ''}</tr></thead><tbody>${tableRows}</tbody></table></div>`
        : h`<div class="chart-host" data-evo>${columns(items, { series: ser, height: 230, label: 'Valores por período' })}</div>`}
      <div class="chart-legend">${ser.map((x) => h`<span><i style="background:${x.color}"></i>${x.key === 'i' ? 'Receitas' : 'Despesas'}</span>`)}${cmp ? h`<span><i class="ghost-key"></i>${cmpName}</span>` : ''}${g === 'mes' || g === 'ano' ? h`<span class="faint">Toque numa coluna para detalhar</span>` : ''}</div>
    </section>`;

    // Acumulado: dia a dia no periodo x comparacao (alinhado pelo n-esimo dia).
    const days = Math.min(diffDays(cur[0], cur[1]) + 1, 1200);
    const cum = (list, start, n, limitDate) => {
      const byDay = new Map();
      for (const r of list) if (r.kind === mk) byDay.set(r.date, (byDay.get(r.date) || 0) + r.v);
      const out = []; let acc = 0;
      for (let i = 0; i < n; i++) {
        const d = addDays(start, i);
        if (limitDate && d > limitDate) { out.push(null); continue; }
        acc += byDay.get(d) || 0; out.push(acc);
      }
      return out;
    };
    const lastData = rows.reduce((m, r) => (r.date > m ? r.date : m), cur[0]);
    const curLimit = cur[1] > state.today ? (lastData > state.today ? lastData : state.today) : null;
    const curCum = cum(rows, cur[0], days, curLimit);
    const cmpDays = cmp ? diffDays(cmp[0], cmp[1]) + 1 : 0;
    const prevCum = cmp ? cum(prevRows, cmp[0], Math.min(days, cmpDays)) : [];
    const lineSeries = [{ name: 'Período', color: mk === 'i' ? 'var(--pos)' : 'var(--text)', values: curCum }];
    if (cmp) lineSeries.push({ name: cmpName, color: 'var(--text-3)', values: prevCum, dashed: true });
    const lineLabels = Array.from({ length: days }, (_, i) => short(addDays(cur[0], i)));
    const lineTips = Array.from({ length: days }, (_, i) => `${short(addDays(cur[0], i))}: ${curCum[i] === null ? '—' : money(curCum[i])}${cmp && prevCum[i] !== undefined && prevCum[i] !== null ? ` · ${cmpName} ${money(prevCum[i])}` : ''}`);
    const lastCur = [...curCum].reverse().find((v) => v !== null) ?? 0;
    const idxCur = curCum.findLastIndex((v) => v !== null);
    const sameDayPrev = cmp && idxCur >= 0 ? prevCum[Math.min(idxCur, prevCum.length - 1)] : null;
    const cumCard = h`<section class="card span-7"><div class="card-head"><h3>Acumulado no período</h3>
        ${sameDayPrev !== null && sameDayPrev !== undefined ? h`<span class="an-head-delta">${delta(lastCur, sameDayPrev, { goodUp })}<small class="faint">no mesmo ponto</small></span>` : ''}</div>
      <div class="chart-host" data-cum>${days > 1 ? multiLine(lineSeries, { height: 220, labels: lineLabels, tips: lineTips, label: 'Acumulado' }) : emptyState({ icon: 'chart-line', title: 'Período de um dia' })}</div>
      <div class="chart-legend"><span><i style="background:${lineSeries[0].color}"></i>${rangeText(cur, null)}</span>${cmp ? h`<span><i class="dash-key"></i>${cmpName}</span>` : ''}</div></section>`;

    // Dia da semana: media por dia (so dias ja passados contam no divisor).
    const endForAvg = cur[1] > state.today && cur[0] <= state.today ? state.today : cur[1];
    const wdCount = Array(7).fill(0);
    for (let d = cur[0], i = 0; d <= endForAvg && i < 4000; d = addDays(d, 1), i++) wdCount[(parse(d).getDay() + 6) % 7]++;
    const wdSum = Array(7).fill(0);
    for (const r of rows) if (r.kind === mk && r.date <= endForAvg) wdSum[(parse(r.date).getDay() + 6) % 7] += r.v;
    const wdAvg = wdSum.map((s, i) => (wdCount[i] ? Math.round(s / wdCount[i]) : 0));
    const wdMax = Math.max(...wdAvg);
    const wdItems = wdAvg.map((v, i) => ({ label: WEEK[i], values: { v }, tip: `${WEEK[i]} · média ${money(v)} por dia · total ${money(wdSum[i])}`, dim: v !== wdMax || !v }));
    const topDay = wdMax ? WEEK[wdAvg.indexOf(wdMax)] : null;
    const weekCard = h`<section class="card span-5"><div class="card-head"><h3>Por dia da semana</h3><span class="faint" style="font-size:12.5px">média por dia</span></div>
      ${topDay ? h`<p class="an-callout">Você ${mk === 'i' ? 'recebe' : 'gasta'} mais às <b>${topDay === 'sáb' || topDay === 'dom' ? (topDay === 'sáb' ? 'sábados' : 'domingos') : `${topDay}s`}</b>: em média ${money(wdMax)}.</p>` : ''}
      <div class="chart-host" data-week>${columns(wdItems, { series: [{ key: 'v', color: mk === 'i' ? 'var(--pos)' : 'var(--text)' }], height: 170, label: 'Média por dia da semana' })}</div></section>`;

    // Categorias (ranking com barra, % e variacao).
    const byCat = new Map(); const byCatPrev = new Map();
    for (const r of rows) if (r.kind === mk) byCat.set(r.cat, (byCat.get(r.cat) || 0) + r.v);
    if (prevRows) for (const r of prevRows) if (r.kind === mk) byCatPrev.set(r.cat, (byCatPrev.get(r.cat) || 0) + r.v);
    const catList = [...byCat.entries()].sort((a, b) => b[1] - a[1]);
    const catMax = catList[0]?.[1] || 1;
    const catShown = catsAll ? catList : catList.slice(0, 10);
    const catCard = h`<section class="card span-6"><div class="card-head"><h3>Por categoria</h3><span class="faint" style="font-size:12.5px">${catList.length} ${catList.length === 1 ? 'categoria' : 'categorias'}</span></div>
      ${catList.length ? h`<div class="rank" data-cats-rank>${catShown.map(([id, v]) => {
        const c = catById(id);
        const color = c?.color || 'var(--text-3)';
        return h`<button class="rank-row" data-cat="${id === null ? 'none' : id}" title="Filtrar por ${c?.name || 'Sem categoria'}">
          <span class="rank-name"><i class="cdot" style="--c:${color}"></i><span class="ellipsis">${c?.name || 'Sem categoria'}</span></span>
          <span class="rank-bar"><i class="uc" style="--c:${color};width:${Math.max(1.5, (v / catMax) * 100).toFixed(1)}%"></i></span>
          <span class="rank-val"><b class="money num">${money(v)}</b><small>${M ? Math.round((v / M) * 100) : 0}%</small></span>
          <span class="rank-delta">${delta(v, prevRows ? byCatPrev.get(id) || 0 : null, { goodUp })}</span></button>`;
      })}</div>${catList.length > 10 ? h`<button class="link an-more" data-cats-all>${catsAll ? 'Mostrar menos' : `Mostrar todas (${catList.length})`}</button>` : ''}`
        : emptyState({ icon: 'tag', title: `Sem ${kindWord} no período` })}</section>`;

    // Estabelecimentos
    const byPlace = new Map(); const byPlacePrev = new Map();
    for (const r of rows) if (r.kind === mk) { const p = byPlace.get(r.pk) || { v: 0, n: 0 }; p.v += r.v; p.n++; byPlace.set(r.pk, p); }
    if (prevRows) for (const r of prevRows) if (r.kind === mk) byPlacePrev.set(r.pk, (byPlacePrev.get(r.pk) || 0) + r.v);
    const placeCard = h`<section class="card span-6"><div class="card-head"><h3>Por estabelecimento</h3><span class="faint" style="font-size:12.5px">${byPlace.size} ${byPlace.size === 1 ? 'nome' : 'nomes'}</span></div>
      <div class="an-search"><span>${ic('search', 'i-sm')}</span><input class="input" data-place-q placeholder="Buscar estabelecimento" value="${placeQuery}" aria-label="Buscar estabelecimento"></div>
      <div class="place-list" data-places></div></section>`;

    // Calendario (mapa de calor do periodo, ate 53 semanas terminando no fim do periodo).
    const heatEnd = cur[1];
    const heatStartRaw = diffDays(cur[0], cur[1]) > 370 ? addDays(cur[1], -370) : cur[0];
    const heatStart = bucketKey(heatStartRaw, 'semana');
    const daySum = new Map(); const dayN = new Map();
    for (const r of rows) if (r.kind === mk) { daySum.set(r.date, (daySum.get(r.date) || 0) + r.v); dayN.set(r.date, (dayN.get(r.date) || 0) + 1); }
    const vals = [...daySum.entries()].filter(([d]) => d >= heatStartRaw && d <= heatEnd).map(([, v]) => v).sort((a, b) => a - b);
    const q = (p) => vals[Math.min(vals.length - 1, Math.floor(p * vals.length))] || 0;
    const cuts = [q(0.2), q(0.4), q(0.6), q(0.8)];
    const level = (v) => (!v ? 0 : v <= cuts[0] ? 1 : v <= cuts[1] ? 2 : v <= cuts[2] ? 3 : v <= cuts[3] ? 4 : 5);
    const weeks = [];
    for (let w = heatStart; w <= heatEnd; w = addDays(w, 7)) weeks.push(w);
    const heatCard = h`<section class="card span-7"><div class="card-head"><h3>Calendário de ${kindWord}</h3><span class="faint" style="font-size:12.5px">${heatStartRaw !== cur[0] ? 'últimas 53 semanas do período' : 'cada quadrado é um dia'}</span></div>
      <div class="heat-wrap"><div class="heat" style="--weeks:${weeks.length}" data-heat>
        <div class="heat-days" aria-hidden="true">${WEEK.map((d, i) => h`<span>${i % 2 === 0 ? d : ''}</span>`)}</div>
        <div class="heat-grid">${weeks.map((w) => h`<div class="heat-col">${w.slice(8, 10) <= '07' ? h`<em>${MONTHS_SHORT[+w.slice(5, 7) - 1]}</em>` : ''}${Array.from({ length: 7 }, (_, i) => {
          const d = addDays(w, i);
          if (d < heatStartRaw || d > heatEnd) return raw('<i class="out"></i>');
          const v = daySum.get(d) || 0;
          return h`<i class="l${level(v)}" data-day="${d}" data-tip="${dayLabel(d)} · ${money(v)}${dayN.get(d) ? ` · ${dayN.get(d)} lançamento${dayN.get(d) > 1 ? 's' : ''}` : ''}"></i>`;
        })}</div>`)}</div></div></div>
      <div class="heat-legend"><span>Menos</span>${[0, 1, 2, 3, 4, 5].map((l) => h`<i class="l${l}"></i>`)}<span>Mais</span></div></section>`;

    // Maiores lancamentos
    const largest = rows.filter((r) => r.kind === mk).sort((a, b) => b.v - a.v).slice(0, 7);
    const asTx = (r) => ({ id: r.id, kind: r.kind === 'i' ? 'income' : 'expense', amount: r.v, date: r.date, description: r.desc, account_id: r.acc, category_id: r.cat, status: r.pend ? 'pending' : 'paid' });
    const bigCard = h`<section class="card span-5"><div class="card-head"><h3>Maiores ${kindWord}</h3></div>
      <div class="list" style="padding:6px 0 8px">${largest.length ? largest.map((r) => txRow(asTx(r), { showDate: true })) : emptyState({ icon: 'list-ordered', title: `Sem ${kindWord} no período` })}</div></section>`;

    // Lista filtrada
    const listRows = rows.filter((r) => (f.t === 'ambos' ? true : r.kind === mk)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
    const listCard = h`<section class="card span-12"><div class="card-head"><h3>Lançamentos do período</h3><span class="faint" style="font-size:12.5px">${listRows.length.toLocaleString('pt-BR')} · ${money(listRows.reduce((s, r) => s + (r.kind === 'i' ? r.v : -r.v), 0), { signed: true })}</span></div>
      <div class="list" style="padding:6px 0 8px" data-list>${listRows.length ? listRows.slice(0, listLimit).map((r) => txRow(asTx(r), { showDate: true })) : emptyState({ icon: 'filter-x', title: 'Nenhum lançamento com esses filtros' })}</div>
      ${listRows.length > listLimit ? h`<button class="btn btn-sm an-more-btn" data-list-more>Mostrar mais (${(listRows.length - listLimit).toLocaleString('pt-BR')})</button>` : ''}</section>`;

    body.innerHTML = String(h`${data.truncated ? h`<div class="callout warn span-12">${ic('triangle-alert')}<span>Período com lançamentos demais: mostrando só os primeiros 60 mil. Escolha um período menor.</span></div>` : ''}
      ${kpis}${evo}${cumCard}${weekCard}${catCard}${placeCard}${heatCard}${bigCard}${listCard}`);

    // Interacoes
    ['[data-evo]', '[data-week]'].forEach((s) => { const host = $(s, body); if (host) attachTips(host); });
    const cumHost = $('[data-cum]', body); if (cumHost) attachMultiLine(cumHost);
    $('[data-table]', body).onclick = () => { showTable = !showTable; paintGeneral(data, cur, cmp); };
    $('[data-evo]', body)?.addEventListener('click', (e) => {
      const col = e.target.closest('[data-col]');
      if (!col || (g !== 'mes' && g !== 'ano')) return;
      const k = keys[+col.dataset.col];
      if (g === 'mes') { f.p = 'custom'; f.de = `${k}-01`; f.ate = monthEnd(k); f.g = 'dia'; } else { f.p = 'custom'; f.de = `${k}-01-01`; f.ate = `${k}-12-31`; f.g = 'mes'; }
      change();
    });
    $('[data-cats-rank]', body)?.addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (b) { f.cats = b.dataset.cat; change(); } });
    $('[data-cats-all]', body)?.addEventListener('click', () => { catsAll = !catsAll; paintGeneral(data, cur, cmp); });
    $('[data-list-more]', body)?.addEventListener('click', () => { listLimit += 80; paintGeneral(data, cur, cmp); });
    const heat = $('[data-heat]', body);
    if (heat) {
      attachTips(heat.closest('section'));
      heat.addEventListener('click', (e) => { const c = e.target.closest('[data-day]'); if (c) dayDetail(c.dataset.day, rows.filter((r) => r.date === c.dataset.day && r.kind === mk), asTx); });
      const wrap = heat.closest('.heat-wrap');
      const room = wrap.clientWidth - 40 - 40;
      heat.style.setProperty('--cell', `${Math.max(11, Math.min(22, Math.floor(room / weeks.length) - 3))}px`);
      wrap.scrollLeft = wrap.scrollWidth;
    }
    body.onclick = async (e) => {
      const row = e.target.closest('[data-tx]');
      if (!row || !body.contains(row)) return;
      const r = data.rows.find((x) => x.id === +row.dataset.tx);
      if (r) openFull(r);
    };

    const placesEl = $('[data-places]', body);
    const paintPlaces = () => {
      const qq = norm(placeQuery);
      const list = [...byPlace.entries()].filter(([k]) => !qq || k.includes(qq) || norm(placeName(k)).includes(qq)).sort((a, b) => b[1].v - a[1].v);
      const max = list[0]?.[1].v || 1;
      placesEl.innerHTML = String(list.length ? h`${list.slice(0, 12).map(([k, p]) => h`<button class="place-row" data-place="${k}" title="Filtrar por ${placeName(k)}">
          <span class="place-name"><b class="ellipsis">${placeName(k)}</b><small>${p.n}× · média ${money(Math.round(p.v / p.n))}</small><span class="rank-bar thin"><i style="width:${Math.max(1.5, (p.v / max) * 100).toFixed(1)}%"></i></span></span>
          <span class="rank-val"><b class="money num">${money(p.v)}</b>${delta(p.v, prevRows ? byPlacePrev.get(k) || 0 : null, { goodUp })}</span></button>`)}
        ${list.length > 12 ? h`<p class="faint an-note">+ ${list.length - 12} outros. Busque pelo nome para ver.</p>` : ''}` : emptyState({ icon: 'store', title: qq ? 'Nada encontrado' : `Sem ${kindWord} no período` }));
    };
    paintPlaces();
    $('[data-place-q]', body).addEventListener('input', (e) => { placeQuery = e.target.value; paintPlaces(); });
    placesEl.addEventListener('click', (e) => { const b = e.target.closest('[data-place]'); if (b) { f.est = b.dataset.place; change(); } });
  }

  async function openFull(r) {
    try {
      const d = await api('transactions', undefined, { from: r.date, to: r.date, limit: 1000 });
      const tx = d.transactions.find((t) => t.id === r.id);
      if (tx) openTxForm({ tx });
    } catch (err) { toastError(err); }
  }

  function dayDetail(day, list, asTx) {
    const total = list.reduce((s, r) => s + r.v, 0);
    const s = openSheet({
      title: dayLabel(day),
      body: h`<p class="muted" style="margin:0 0 8px">${list.length ? `${list.length} lançamento${list.length > 1 ? 's' : ''} · ${money(total)}` : 'Nada neste dia.'}</p>
        <div class="list" style="margin:0 -22px">${list.map((r) => txRow(asTx(r)))}</div>`,
    });
    s.el.addEventListener('click', (e) => { const row = e.target.closest('[data-tx]'); const r = row && list.find((x) => x.id === +row.dataset.tx); if (r) { s.close(); openFull(r); } });
  }

  // ── Mercado ──
  async function renderShopping(cur, cmp, token) {
    $('[data-range-text]', page).textContent = rangeText(cur, cmp);
    const from = cmp && cmp[0] < cur[0] ? cmp[0] : cur[0];
    const to = cmp && cmp[1] > cur[1] ? cmp[1] : cur[1];
    const d = await api('shopStats', undefined, { from, to });
    if (token !== loadToken) return;
    const lists = d.lists.filter((l) => l.date >= cur[0] && l.date <= cur[1]);
    const prevLists = cmp ? d.lists.filter((l) => l.date >= cmp[0] && l.date <= cmp[1]) : null;
    if (!d.lists.length && !lists.length) {
      body.innerHTML = String(h`<div class="card span-12">${emptyState({ icon: 'shopping-cart', title: 'Nenhuma compra finalizada no período', text: 'Monte a lista do mercado, marque os itens no carrinho e finalize informando o valor pago no caixa. As análises de preços aparecem aqui.', action: h`<a class="btn btn-primary" href="${BASE}/app/mercado" data-link>${ic('shopping-cart', 'i-sm')}Ir para o Mercado</a>` })}</div>`);
      return;
    }
    const ids = new Set(lists.map((l) => l.id));
    const prevIds = new Set((prevLists || []).map((l) => l.id));
    const listById = new Map(d.lists.map((l) => [l.id, l]));
    const items = d.items.map((i) => ({ list: i[0], key: i[1], name: i[2], section: i[3], qty: i[4], unit: i[5], price: i[6], date: listById.get(i[0])?.date }));
    const curItems = items.filter((i) => ids.has(i.list));
    const prevItems = items.filter((i) => prevIds.has(i.list));
    const paid = lists.reduce((s, l) => s + l.paid, 0);
    const pPaid = prevLists ? prevLists.reduce((s, l) => s + l.paid, 0) : null;
    const saved = lists.reduce((s, l) => s + Math.max(0, l.items_amount - l.paid), 0);
    const avg = lists.length ? Math.round(paid / lists.length) : 0;
    const pAvg = prevLists ? (prevLists.length ? Math.round(pPaid / prevLists.length) : 0) : null;
    const cmpName = comparisonName(f, cur, cmp);

    // Indice da cesta: itens comprados no inicio e no fim do periodo (mesmo nome e unidade), pesados pela ultima quantidade.
    const byKey = new Map();
    for (const it of curItems.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.list - b.list))) {
      const k = `${it.key}|${it.unit}`;
      const e = byKey.get(k) || { name: it.name, unit: it.unit, key: it.key, buys: [] };
      e.name = it.name; e.buys.push(it);
      byKey.set(k, e);
    }
    const changes = [...byKey.values()].filter((e) => new Set(e.buys.map((b) => b.list)).size >= 2).map((e) => {
      const first = e.buys[0]; const last = e.buys[e.buys.length - 1];
      return { ...e, first: first.price, last: last.price, pct: first.price ? ((last.price - first.price) / first.price) * 100 : 0, weight: last.qty * first.price, weightNow: last.qty * last.price };
    });
    const wBefore = changes.reduce((s, c) => s + c.weight, 0);
    const wNow = changes.reduce((s, c) => s + c.weightNow, 0);
    const basket = wBefore ? ((wNow - wBefore) / wBefore) * 100 : null;
    const spentBy = new Map();
    for (const it of curItems) { const k = `${it.key}|${it.unit}`; const e = spentBy.get(k) || { name: it.name, v: 0, n: 0, qty: 0, unit: it.unit }; e.v += Math.round(it.qty * it.price); e.n++; e.qty += it.qty; spentBy.set(k, e); }
    const topItems = [...spentBy.values()].sort((a, b) => b.v - a.v).slice(0, 10);
    const topMax = topItems[0]?.v || 1;

    // Colunas por mes: valor pago, com a marca da soma dos itens (antes do desconto).
    const months = bucketList(cur[0], cur[1], 'mes');
    const mItems = months.map((m) => {
      const ls = lists.filter((l) => l.date.startsWith(m));
      const p = ls.reduce((s, l) => s + l.paid, 0); const sumI = ls.reduce((s, l) => s + l.items_amount, 0);
      return { label: monthLabel(m, true), values: { v: p }, prev: ls.length ? { v: sumI } : null, tip: `${monthLabel(m)} · pago ${money(p)} · soma dos itens ${money(sumI)} · ${ls.length} compra${ls.length === 1 ? '' : 's'}`, current: m === state.today.slice(0, 7) };
    });
    const unitLabel = (u) => ({ un: 'un', kg: 'kg', L: 'L', pct: 'pct', cx: 'cx', dz: 'dz', fd: 'fardo' }[u] || u);
    const priceRows = changes.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct)).slice(0, 14);
    const maxChange = Math.max(1, ...priceRows.map((c) => Math.abs(c.pct)));
    const historyOptions = [...byKey.values()].filter((e) => e.buys.length >= 2).sort((a, b) => b.buys.length - a.buys.length);

    body.innerHTML = String(h`
      <section class="card span-12 an-kpis five">
        <div class="an-stat"><div class="kpi-label">Gasto no mercado</div><div class="kpi kpi-sm">${moneyHtml(paid)}</div><div class="an-delta">${delta(paid, pPaid)}${cmp ? h`<small>vs ${cmpName}</small>` : ''}</div></div>
        <div class="an-stat"><div class="kpi-label">Compras</div><div class="kpi kpi-sm num">${lists.length}</div><div class="an-delta">${delta(lists.length, prevLists ? prevLists.length : null, { goodUp: true })}<small>${curItems.length} itens comprados</small></div></div>
        <div class="an-stat"><div class="kpi-label">Média por compra</div><div class="kpi kpi-sm">${moneyHtml(avg)}</div><div class="an-delta">${delta(avg, pAvg)}</div></div>
        <div class="an-stat"><div class="kpi-label">Economia no caixa</div><div class="kpi kpi-sm pos">${moneyHtml(saved)}</div><div class="an-delta"><small>descontos sobre a soma dos itens</small></div></div>
        <div class="an-stat"><div class="kpi-label">Variação da cesta</div><div class="kpi kpi-sm ${basket > 0 ? 'neg' : basket < 0 ? 'pos' : ''}">${basket === null ? '—' : `${basket > 0 ? '+' : ''}${basket.toFixed(1).replace('.', ',')}%`}</div><div class="an-delta"><small>${changes.length ? `${changes.length} ${changes.length === 1 ? 'item repetido' : 'itens repetidos'} no período` : 'repita itens para comparar preços'}</small></div></div>
      </section>
      <section class="card span-7"><div class="card-head"><h3>Gasto por mês</h3></div>
        <div class="chart-host" data-shop-months>${columns(mItems, { series: [{ key: 'v', color: 'var(--text)' }], height: 210, label: 'Gasto no mercado por mês' })}</div>
        <div class="chart-legend"><span><i style="background:var(--text)"></i>Pago no caixa</span><span><i class="ghost-key"></i>Soma dos itens</span></div></section>
      <section class="card span-5"><div class="card-head"><h3>Preços que mais mudaram</h3><span class="faint" style="font-size:12.5px">1ª x última compra</span></div>
        ${priceRows.length ? h`<div class="rank">${priceRows.map((c) => h`<div class="rank-row static">
          <span class="rank-name"><span class="ellipsis">${c.name}</span><small class="faint">${money(c.first)} → ${money(c.last)}/${unitLabel(c.unit)}</small></span>
          <span class="div-bar"><i class="${c.pct > 0 ? 'up' : 'down'}" style="width:${Math.max(c.pct ? 2 : 0, (Math.abs(c.pct) / maxChange) * 48).toFixed(1)}%"></i></span>
          <span class="rank-val"><b class="${c.pct > 0 ? 'neg' : c.pct < 0 ? 'pos' : ''}">${c.pct > 0 ? '↑' : c.pct < 0 ? '↓' : '='} ${Math.abs(c.pct).toFixed(0)}%</b></span></div>`)}</div>`
          : emptyState({ icon: 'scale', title: 'Ainda sem comparação de preços', text: 'Quando um item aparecer em duas compras do período, a variação aparece aqui.' })}</section>
      <section class="card span-7"><div class="card-head"><h3>Histórico de preço</h3>
        ${historyOptions.length ? h`<select class="select select-sm" data-hist aria-label="Item">${historyOptions.map((e, i) => h`<option value="${i}">${e.name} (${unitLabel(e.unit)})</option>`)}</select>` : ''}</div>
        <div class="chart-host" data-hist-chart>${historyOptions.length ? '' : emptyState({ icon: 'chart-line', title: 'Compre o mesmo item mais de uma vez', text: 'O preço de cada compra vira uma linha do tempo.' })}</div></section>
      <section class="card span-5"><div class="card-head"><h3>Itens com mais gasto</h3></div>
        ${topItems.length ? h`<div class="rank">${topItems.map((t) => h`<div class="rank-row static">
          <span class="rank-name"><span class="ellipsis">${t.name}</span><small class="faint">${t.n}× · ${t.qty.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${unitLabel(t.unit)}</small></span>
          <span class="rank-bar"><i style="width:${Math.max(1.5, (t.v / topMax) * 100).toFixed(1)}%"></i></span>
          <span class="rank-val"><b class="money num">${money(t.v)}</b></span></div>`)}</div>` : emptyState({ icon: 'shopping-basket', title: 'Sem itens no período' })}</section>
      <section class="card span-12"><div class="card-head"><h3>Compras do período</h3><a class="link" href="${BASE}/app/mercado" data-link>Mercado ${ic('chevron-right', 'i-sm')}</a></div>
        <div class="list" style="padding:6px 0 8px">${lists.length ? [...lists].reverse().map((l) => h`<a class="list-row" href="${BASE}/app/mercado/${l.id}" data-link>
          <span class="tile tinted" style="--c:#3E8E41">${ic('shopping-cart')}</span>
          <span class="body"><span class="title">${l.name}</span><span class="sub">${[dayLabel(l.date), l.store, accById(l.account_id)?.name].filter(Boolean).join(' · ')}</span></span>
          <span class="amount"><span class="money num">${money(l.paid)}</span>${l.items_amount > l.paid ? h`<small class="pos">economizou ${money(l.items_amount - l.paid)}</small>` : ''}</span></a>`) : emptyState({ icon: 'shopping-cart', title: 'Nenhuma compra neste período' })}</div></section>`);

    attachTips($('[data-shop-months]', body));
    const hist = $('[data-hist]', body);
    const paintHist = () => {
      const e = historyOptions[+hist.value];
      const host = $('[data-hist-chart]', body);
      const pts = e.buys;
      host.innerHTML = String(multiLine([{ name: e.name, color: 'var(--text)', values: pts.map((b) => b.price) }], {
        height: 200, labels: pts.map((b) => short(b.date)), tips: pts.map((b) => `${fullDate(b.date)} · ${money(b.price)}/${unitLabel(b.unit)}${listById.get(b.list)?.store ? ` · ${listById.get(b.list).store}` : ''}`), label: `Preço de ${e.name}`, zero: false,
      }));
      attachMultiLine(host);
    };
    if (hist) { hist.onchange = paintHist; paintHist(); }
  }

  paintFilters();
  load();
  return () => off();
}
