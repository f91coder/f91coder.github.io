// Lancamentos: lista do mes agrupada por dia, busca, filtros e acoes em lote.
import {
  state, api, h, ic, raw, $, $$, onChange, money, monthLabel, addMonths, dayLabel, toast, toastError, emptyState, skeletonRows,
  loadSpace, emit, openSheet, canEdit, catById, tint, confirmDialog,
} from '../core.js';
import { openTxForm, txRow } from './txform.js';

export async function render(page, { query }) {
  const f = {
    month: query.get('month') || state.month || state.today.slice(0, 7),
    kind: query.get('kind') || '', status: query.get('status') || '', account_id: query.get('account') || '',
    category_id: query.get('category') || '', member: query.get('member') || '', q: query.get('q') || '',
  };
  let items = [];
  let selecting = false;
  const selected = new Set();
  const off = onChange((what) => { if (what === 'data') load(); });

  const memberOpts = state.members.length > 1;
  page.innerHTML = String(h`<div class="page-head">
      <div class="month-nav"><button data-prev aria-label="Mês anterior">${ic('chevron-left', 'i-sm')}</button><button class="label" data-cur></button><button data-next aria-label="Próximo mês">${ic('chevron-right', 'i-sm')}</button></div>
      <div class="actions">
        ${canEdit() ? h`<button class="btn btn-sm" data-select>${ic('list-checks', 'i-sm')}Selecionar</button>` : ''}
        <button class="btn btn-sm" data-filters>${ic('sliders-horizontal', 'i-sm')}Filtros<span class="badge count" data-fcount hidden></span></button>
      </div>
    </div>
    <div class="input-group" style="margin-bottom:12px">${ic('search')}<input class="input" type="search" data-q placeholder="Buscar por descrição ou observação" value="${f.q}"></div>
    <div class="chips" data-kind-chips style="margin-bottom:14px">
      ${[['', 'Tudo'], ['expense', 'Despesas'], ['income', 'Receitas'], ['transfer', 'Transferências']].map(([k, l]) => h`<button class="chip" data-kind="${k}" aria-pressed="${f.kind === k}">${l}</button>`)}
      <button class="chip" data-status="pending" aria-pressed="${f.status === 'pending'}">${ic('calendar-clock', 'i-sm')}A pagar/receber</button>
    </div>
    <div class="card" style="margin-bottom:14px"><div class="card-pad" style="display:flex;gap:22px;flex-wrap:wrap;padding:14px 20px" data-totals></div></div>
    <div class="card"><div class="list" data-list style="padding:4px 0 8px">${skeletonRows(6)}</div></div>
    <div data-bulk hidden style="position:sticky;bottom:calc(var(--bottombar, 0px) + 12px);margin-top:12px;z-index:20"></div>`);
  const qs = (s) => $(s, page);

  function syncUrl() {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ month: f.month, kind: f.kind, status: f.status, account: f.account_id, category: f.category_id, member: f.member, q: f.q })) if (v) p.set(k, v);
    history.replaceState({}, '', `${location.pathname}?${p}`);
    state.month = f.month;
    qs('[data-cur]').textContent = monthLabel(f.month);
    const n = [f.account_id, f.category_id, f.member].filter(Boolean).length;
    qs('[data-fcount]').textContent = n;
    qs('[data-fcount]').hidden = !n;
    $$('[data-kind]', page).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === f.kind)));
    qs('[data-status]').setAttribute('aria-pressed', String(f.status === 'pending'));
  }

  async function load() {
    syncUrl();
    try {
      const r = await api('transactions', undefined, { month: f.month, kind: f.kind, status: f.status, account_id: f.account_id, category_id: f.category_id, member: f.member, q: f.q });
      items = r.transactions;
      const t = r.totals;
      qs('[data-totals]').innerHTML = String(h`
        <div><div class="kpi-label">Receitas</div><div class="kpi-sm pos"><span class="money num">${money(t.income, { signed: true })}</span></div></div>
        <div><div class="kpi-label">Despesas</div><div class="kpi-sm"><span class="money num">${money(-t.expense, { signed: true })}</span></div></div>
        <div><div class="kpi-label">Resultado</div><div class="kpi-sm ${t.income - t.expense < 0 ? 'neg' : ''}"><span class="money num">${money(t.income - t.expense, { signed: true })}</span></div></div>
        <div style="margin-left:auto;align-self:center" class="faint">${t.count} lançamento${t.count === 1 ? '' : 's'}</div>`);
      renderList();
    } catch (err) { toastError(err); }
  }

  function renderList() {
    const list = qs('[data-list]');
    if (!items.length) {
      const filtered = f.kind || f.status || f.account_id || f.category_id || f.member || f.q;
      list.innerHTML = String(emptyState({
        icon: filtered ? 'filter-x' : 'list-ordered',
        title: filtered ? 'Nada com esses filtros' : `Nenhum lançamento em ${monthLabel(f.month)}`,
        text: filtered ? 'Tente limpar a busca ou os filtros.' : 'Adicione um lançamento ou importe o extrato do banco.',
        action: filtered ? h`<button class="btn btn-sm" data-clear>Limpar filtros</button>` : canEdit() ? h`<button class="btn btn-primary btn-sm" data-add>${ic('plus', 'i-sm')}Novo lançamento</button>` : '',
      }));
      return;
    }
    const groups = new Map();
    for (const t of items) { if (!groups.has(t.date)) groups.set(t.date, []); groups.get(t.date).push(t); }
    list.innerHTML = String(h`${[...groups.entries()].map(([date, txs]) => {
      const net = txs.reduce((s, t) => s + (t.kind === 'income' ? t.amount : t.kind === 'expense' ? -t.amount : 0), 0);
      return h`<div class="day-head"><span>${dayLabel(date)}</span><span class="money num ${net > 0 ? 'pos' : ''}">${net ? money(net, { signed: true }) : ''}</span></div>${txs.map((t) => txRow(t, { selectable: selecting, selected: selected.has(t.id) }))}`;
    })}`);
  }

  function renderBulk() {
    const bar = qs('[data-bulk]');
    bar.hidden = !selecting;
    if (!selecting) return;
    bar.innerHTML = String(h`<div class="card" style="display:flex;align-items:center;gap:8px;padding:10px 12px;box-shadow:var(--shadow-pop);flex-wrap:wrap">
      <b style="margin-right:auto;padding-left:6px">${selected.size} selecionado${selected.size === 1 ? '' : 's'}</b>
      <button class="btn btn-sm" data-b="all">Todos</button>
      <button class="btn btn-sm" data-b="category" ${selected.size ? '' : 'disabled'}>${ic('tag', 'i-sm')}Categoria</button>
      <button class="btn btn-sm" data-b="paid" ${selected.size ? '' : 'disabled'}>${ic('check', 'i-sm')}Pago</button>
      <button class="btn btn-sm btn-danger" data-b="delete" ${selected.size ? '' : 'disabled'}>${ic('trash-2', 'i-sm')}</button>
      <button class="btn btn-sm btn-ghost" data-b="done">Concluir</button></div>`);
  }

  async function bulk(op, extra = {}) {
    const ids = [...selected];
    try {
      await api('bulkTransactions', { op, ids, ...extra });
      await loadSpace();
      selected.clear();
      if (op === 'delete') toast(`${ids.length} excluído${ids.length === 1 ? '' : 's'}`, { action: { label: 'Desfazer', fn: async () => { await api('restoreTransactions', { ids }); await loadSpace(); emit('data'); } } });
      else toast('Pronto');
      emit('data');
      renderBulk();
    } catch (err) { toastError(err); }
  }

  function pickCategory() {
    const kinds = new Set(items.filter((t) => selected.has(t.id)).map((t) => t.kind));
    const kind = kinds.has('income') && !kinds.has('expense') ? 'income' : 'expense';
    const s = openSheet({
      title: 'Mudar categoria',
      body: h`<p class="muted" style="margin:0 0 12px;font-size:14px">Vale para os lançamentos de ${kind === 'income' ? 'receita' : 'despesa'} selecionados. O Fluxo91 aprende e usa nas próximas importações.</p>
        <div class="cat-grid">${state.categories.filter((c) => c.kind === kind && !c.archived).map((c) => h`<button class="cat-opt" data-c="${c.id}"><span class="tile" style="background:${tint(c.color, 16)};color:${c.color}">${ic(c.icon)}</span><span>${c.name}</span></button>`)}</div>`,
    });
    s.el.addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (b) { s.close(); bulk('category', { category_id: +b.dataset.c }); } });
  }

  function filtersSheet() {
    const accounts = state.accounts;
    const s = openSheet({
      title: 'Filtros',
      body: h`<div class="stack">
        <div class="field"><label>Conta ou cartão</label><select class="select" data-f="account_id"><option value="">Todas</option>${accounts.map((a) => h`<option value="${a.id}" ${String(a.id) === f.account_id ? 'selected' : ''}>${a.name}</option>`)}</select></div>
        <div class="field"><label>Categoria</label><select class="select" data-f="category_id"><option value="">Todas</option><option value="none" ${f.category_id === 'none' ? 'selected' : ''}>Sem categoria</option>
          <optgroup label="Despesas">${state.categories.filter((c) => c.kind === 'expense').map((c) => h`<option value="${c.id}" ${String(c.id) === f.category_id ? 'selected' : ''}>${c.name}</option>`)}</optgroup>
          <optgroup label="Receitas">${state.categories.filter((c) => c.kind === 'income').map((c) => h`<option value="${c.id}" ${String(c.id) === f.category_id ? 'selected' : ''}>${c.name}</option>`)}</optgroup></select></div>
        ${memberOpts ? h`<div class="field"><label>Lançado por</label><select class="select" data-f="member"><option value="">Qualquer pessoa</option>${state.members.map((m) => h`<option value="${m.id}" ${String(m.id) === f.member ? 'selected' : ''}>${m.name}</option>`)}</select></div>` : ''}
        <div class="field"><label>Situação</label><select class="select" data-f="status"><option value="">Todas</option><option value="paid" ${f.status === 'paid' ? 'selected' : ''}>Pagos/recebidos</option><option value="pending" ${f.status === 'pending' ? 'selected' : ''}>A pagar/receber</option></select></div>
      </div>`,
      foot: h`<button class="btn btn-ghost" data-reset>Limpar</button><span class="grow"></span><button class="btn btn-primary" data-apply>Aplicar</button>`,
    });
    s.el.querySelector('[data-apply]').onclick = () => { $$('[data-f]', s.el).forEach((el) => { f[el.dataset.f] = el.value; }); s.close(); load(); };
    s.el.querySelector('[data-reset]').onclick = () => { f.account_id = f.category_id = f.member = f.status = ''; s.close(); load(); };
  }

  qs('[data-prev]').onclick = () => { f.month = addMonths(f.month, -1); load(); };
  qs('[data-next]').onclick = () => { f.month = addMonths(f.month, 1); load(); };
  qs('[data-cur]').onclick = () => { f.month = state.today.slice(0, 7); load(); };
  qs('[data-filters]').onclick = filtersSheet;
  let timer;
  qs('[data-q]').addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { f.q = e.target.value.trim(); load(); }, 280); });
  qs('[data-kind-chips]').addEventListener('click', (e) => {
    const k = e.target.closest('[data-kind]');
    if (k) { f.kind = k.dataset.kind; load(); return; }
    if (e.target.closest('[data-status]')) { f.status = f.status === 'pending' ? '' : 'pending'; load(); }
  });
  qs('[data-select]')?.addEventListener('click', () => { selecting = !selecting; selected.clear(); renderList(); renderBulk(); });
  page.addEventListener('click', async (e) => {
    if (e.target.closest('[data-clear]')) { Object.assign(f, { kind: '', status: '', account_id: '', category_id: '', member: '', q: '' }); qs('[data-q]').value = ''; load(); return; }
    if (e.target.closest('[data-add]')) { openTxForm({}); return; }
    const b = e.target.closest('[data-b]');
    if (b) {
      const op = b.dataset.b;
      if (op === 'done') { selecting = false; selected.clear(); renderList(); renderBulk(); }
      else if (op === 'all') { const all = selected.size === items.length; selected.clear(); if (!all) items.forEach((t) => selected.add(t.id)); renderList(); renderBulk(); }
      else if (op === 'category') pickCategory();
      else if (op === 'paid') bulk('status', { status: 'paid' });
      else if (op === 'delete' && await confirmDialog({ title: `Excluir ${selected.size} lançamento${selected.size === 1 ? '' : 's'}?`, text: 'Você pode desfazer logo em seguida.', confirm: 'Excluir', danger: true })) bulk('delete');
      return;
    }
    const row = e.target.closest('[data-tx]');
    if (!row) return;
    const tx = items.find((t) => t.id === +row.dataset.tx);
    if (!tx) return;
    if (selecting) {
      if (selected.has(tx.id)) selected.delete(tx.id); else selected.add(tx.id);
      renderList(); renderBulk();
    } else openTxForm({ tx });
  });

  load();
  if (query.get('novo') === '1') openTxForm({});
  return () => off();
}
