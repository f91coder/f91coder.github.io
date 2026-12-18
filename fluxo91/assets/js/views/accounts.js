// Contas: visao geral, extrato da conta, cadastro/edicao, ajuste de saldo, arquivar/excluir.
import {
  BASE, state, api, h, ic, raw, $, $$, onChange, money, moneyHtml, monthLabel, addMonths, dayLabel, toast, toastError, emptyState,
  skeletonRows, loadSpace, emit, openSheet, openMenu, confirmDialog, canEdit, accById, memberById, tint, busy, centsToInput, parseMoney,
  KIND_ACCOUNT, ACCOUNT_ICON, initials, setMainAccount,
} from '../core.js';
import { openTxForm, txRow } from './txform.js';
import { colorField, bindColorField, ccStyle } from '../color.js';

export const BANKS = [
  ['nubank', 'Nubank', '#820AD1'], ['itau', 'Itaú', '#EC7000'], ['bradesco', 'Bradesco', '#CC092F'], ['bb', 'Banco do Brasil', '#2A4CA6'],
  ['caixa', 'Caixa', '#005CA9'], ['santander', 'Santander', '#EC0000'], ['inter', 'Inter', '#FF7A00'], ['c6', 'C6 Bank', '#2B2B2B'],
  ['btg', 'BTG Pactual', '#0C2340'], ['picpay', 'PicPay', '#21C25E'], ['mercadopago', 'Mercado Pago', '#009EE3'], ['pagbank', 'PagBank', '#1BA357'],
  ['sicoob', 'Sicoob', '#00676B'], ['sicredi', 'Sicredi', '#3FA110'], ['xp', 'XP', '#1A1A1A'], ['neon', 'Neon', '#0087C8'], ['outro', 'Outro', '#6B6B70'],
];
export const bankName = (key) => BANKS.find((b) => b[0] === key)?.[1] || '';

export function openAccountForm(account = null, { kind = null, onSaved } = {}) {
  const editing = !!account;
  const a = account || { kind: kind || 'checking', institution: '', color: '#2B2B2B', initial: 0, in_total: true, owner_user_id: state.me.user.id, closing_day: 3, due_day: 10 };
  const others = state.accounts.filter((x) => x.kind !== 'credit_card' && x.id !== a.id && !x.archived);
  const isMain = !!a.id && a.id === state.space?.main_account_id;
  const s = openSheet({
    title: editing ? 'Editar conta' : a.kind === 'credit_card' ? 'Novo cartão' : 'Nova conta',
    body: h`<div class="stack">
      <div data-preview aria-hidden="true"></div>
      <div class="field"><label>Tipo</label><select class="select" data-k="kind">${Object.entries(KIND_ACCOUNT).map(([k, l]) => h`<option value="${k}" ${k === a.kind ? 'selected' : ''}>${l}</option>`)}</select></div>
      <div class="grid-2">
        <div class="field"><label>Banco</label><select class="select" data-k="institution"><option value="">—</option>${BANKS.map(([k, l]) => h`<option value="${k}" ${k === a.institution ? 'selected' : ''}>${l}</option>`)}</select></div>
        <div class="field"><label>Nome</label><input class="input" data-k="name" maxlength="60" value="${a.name || ''}" placeholder="Ex.: Nubank, Carteira"></div>
      </div>
      ${colorField(a.color)}
      <div data-cash>
        <div class="field"><label>${editing ? 'Saldo inicial' : 'Saldo atual'}</label><input class="input num" data-k="initial" inputmode="decimal" value="${centsToInput(a.initial || 0)}">
          <span class="hint">${editing ? 'Valor antes dos lançamentos registrados. Para acertar o saldo de hoje, use “Ajustar saldo”.' : 'Quanto tem nesta conta hoje. Os lançamentos que você registrar a partir de agora mudam esse valor.'}</span></div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:14px"><span><b style="font-weight:550">Somar no saldo total</b><br><small class="faint">Desligue para reservas que você não quer ver no total.</small></span><label class="switch"><input type="checkbox" data-k="in_total" ${a.in_total ? 'checked' : ''}><span></span></label></div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:14px"><span><b style="font-weight:550">Conta principal</b><br><small class="faint">Vem marcada nos lançamentos, nas compras do mercado e nas importações. Opcional e só para você.</small></span><label class="switch"><input type="checkbox" data-k="main" ${isMain ? 'checked' : ''}><span></span></label></div>
      </div>
      <div data-card class="stack">
        <div class="grid-2">
          <div class="field"><label>Limite</label><input class="input num" data-k="credit_limit" inputmode="decimal" value="${a.credit_limit ? centsToInput(a.credit_limit) : ''}" placeholder="Opcional"></div>
          <div class="field"><label>Paga com</label><select class="select" data-k="pay_account_id"><option value="">—</option>${others.map((x) => h`<option value="${x.id}" ${x.id === a.pay_account_id ? 'selected' : ''}>${x.name}</option>`)}</select></div>
          <div class="field"><label>Dia de fechamento</label><input class="input num" data-k="closing_day" type="number" min="1" max="31" value="${a.closing_day || 3}"></div>
          <div class="field"><label>Dia de vencimento</label><input class="input num" data-k="due_day" type="number" min="1" max="31" value="${a.due_day || 10}"></div>
        </div>
        <p class="hint faint" style="margin:0">Compras a partir do dia de fechamento entram na fatura seguinte.</p>
      </div>
      <details><summary class="faint" style="cursor:pointer;font-size:13.5px">Mais opções</summary><div class="stack" style="margin-top:12px">
        <div class="field"><label>Número da conta</label><input class="input" data-k="number" maxlength="40" value="${a.number || ''}" placeholder="Ex.: 12345-6"><span class="hint">Ajuda o Fluxo91 a reconhecer transferências entre as suas contas nos extratos.</span></div>
        ${state.members.length > 1 ? h`<div class="field"><label>Titular</label><select class="select" data-k="owner_user_id">${state.members.map((m) => h`<option value="${m.id}" ${m.id === a.owner_user_id ? 'selected' : ''}>${m.name}</option>`)}</select></div>` : ''}
      </div></details>
    </div>`,
    foot: h`<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-save>${editing ? 'Salvar' : 'Adicionar'}</button>`,
  });
  const el = s.el;
  const val = (k) => el.querySelector(`[data-k="${k}"]`);
  let color = a.color;
  const preview = el.querySelector('[data-preview]');
  const paintPreview = () => {
    const kind = val('kind').value;
    const name = val('name').value.trim() || bankName(val('institution').value) || KIND_ACCOUNT[kind];
    if (kind === 'credit_card') {
      const limit = val('credit_limit').value.trim() ? parseMoney(val('credit_limit').value) : 0;
      preview.innerHTML = String(h`<div class="cc-visual cc-mini" style="${ccStyle(color)}"><div class="cc-row"><span class="cc-name">${name}</span>${ic('credit-card')}</div>
        <div class="cc-row"><span class="cc-dots">•••• ••••</span><span class="money num" style="font-size:13px;opacity:.85">${limit ? `Limite ${money(limit)}` : ''}</span></div></div>`);
    } else {
      const raw_ = val('initial').value.trim();
      const cents = (raw_.startsWith('-') ? -1 : 1) * parseMoney(raw_);
      preview.innerHTML = String(h`<div class="acct-preview uc" style="--c:${color}"><span class="tile tinted tile-lg" style="--c:${color}">${ic(ACCOUNT_ICON[kind] || 'wallet')}</span>
        <span class="body"><b>${name}</b><small>${KIND_ACCOUNT[kind]}</small></span><span class="money num ${cents < 0 ? 'neg' : ''}">${money(cents)}</span></div>`);
    }
  };
  const sync = () => {
    const card = val('kind').value === 'credit_card';
    el.querySelector('[data-card]').hidden = !card;
    el.querySelector('[data-cash]').hidden = card;
    paintPreview();
  };
  const colors = bindColorField(el, (c) => { color = c; paintPreview(); });
  sync();
  val('kind').onchange = sync;
  ['name', 'initial', 'credit_limit'].forEach((k) => val(k).addEventListener('input', paintPreview));
  val('institution').onchange = () => {
    const bank = BANKS.find((b) => b[0] === val('institution').value);
    if (!bank) return;
    colors.set(bank[2]);
    if (!val('name').value.trim() || BANKS.some((b) => b[1] === val('name').value.trim() || `Cartão ${b[1]}` === val('name').value.trim())) {
      val('name').value = val('kind').value === 'credit_card' ? `Cartão ${bank[1]}` : bank[1];
    }
    paintPreview();
  };
  if (!editing) setTimeout(() => val('institution').focus(), 50);
  el.querySelector('[data-save]').onclick = (e) => busy(e.currentTarget, async () => {
    const kind = val('kind').value;
    const payload = {
      id: a.id, name: val('name').value.trim() || bankName(val('institution').value) || KIND_ACCOUNT[kind], kind, institution: val('institution').value, color,
      initial: kind === 'credit_card' ? 0 : (val('initial').value.trim().startsWith('-') ? -1 : 1) * parseMoney(val('initial').value),
      in_total: kind === 'credit_card' ? false : val('in_total').checked, number: val('number').value.trim(),
      owner_user_id: val('owner_user_id') ? +val('owner_user_id').value : a.owner_user_id,
      credit_limit: val('credit_limit').value.trim() ? parseMoney(val('credit_limit').value) : null,
      closing_day: +val('closing_day').value || 1, due_day: +val('due_day').value || 10, pay_account_id: val('pay_account_id').value ? +val('pay_account_id').value : null,
    };
    try {
      const r = await api('saveAccount', payload);
      const wantMain = kind !== 'credit_card' && val('main').checked;
      if (wantMain !== isMain || (wantMain && state.space.main_account_id !== r.id)) {
        try { await setMainAccount(wantMain ? r.id : null); } catch (err) { toastError(err); }
      }
      s.close();
      await loadSpace();
      emit('data');
      toast(editing ? 'Conta atualizada' : 'Conta adicionada');
      onSaved?.(r.id);
    } catch (err) { toastError(err); }
  });
}

function adjustBalance(acc) {
  const s = openSheet({
    title: 'Ajustar saldo',
    body: h`<div class="stack"><p class="muted" style="margin:0">Informe quanto ${acc.name} tem agora. O Fluxo91 recalcula o saldo inicial para bater, sem criar lançamento.</p>
      <div class="field"><label>Saldo de hoje</label><input class="input num" data-v inputmode="decimal" value="${centsToInput(acc.balance)}" autofocus></div></div>`,
    foot: h`<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>Ajustar</button>`,
  });
  s.el.querySelector('[data-ok]').onclick = (e) => busy(e.currentTarget, async () => {
    const raw_ = s.el.querySelector('[data-v]').value.trim();
    const desired = (raw_.startsWith('-') ? -1 : 1) * parseMoney(raw_);
    try {
      await api('saveAccount', { ...acc, initial: acc.initial + (desired - acc.balance) });
      s.close();
      await loadSpace(); emit('data');
      toast('Saldo ajustado');
    } catch (err) { toastError(err); }
  });
}

function accountTile(a) {
  return h`<span class="tile tinted" style="--c:${a.color}">${ic(ACCOUNT_ICON[a.kind] || 'wallet')}</span>`;
}

export async function render(page, { params, query, navigate }) {
  if (params.id) return renderDetail(page, +params.id, navigate);
  const off = onChange((what) => { if (what === 'space' || what === 'data') paint(); });

  function paint() {
    const mainId = state.space?.main_account_id;
    const active = state.accounts.filter((a) => !a.archived).sort((x, y) => (y.id === mainId) - (x.id === mainId));
    const groups = [
      ['Contas', active.filter((a) => !['investment', 'credit_card'].includes(a.kind))],
      ['Investimentos', active.filter((a) => a.kind === 'investment')],
      ['Cartões de crédito', active.filter((a) => a.kind === 'credit_card')],
    ];
    const archived = state.accounts.filter((a) => a.archived);
    const total = active.filter((a) => a.kind !== 'credit_card' && a.in_total).reduce((s, a) => s + a.balance, 0);
    const invest = active.filter((a) => a.kind === 'investment').reduce((s, a) => s + a.balance, 0);
    const debt = active.filter((a) => a.kind === 'credit_card').reduce((s, a) => s + (a.invoice ? Math.max(0, a.invoice.total - a.invoice.paid) : 0), 0);
    const openOf = (a) => (a.invoice ? Math.max(0, a.invoice.total - a.invoice.paid) : 0);
    const acctCard = (a) => {
      const isCard = a.kind === 'credit_card';
      const pct = isCard
        ? (a.credit_limit ? Math.min(100, Math.round((a.used / a.credit_limit) * 100)) : null)
        : (total > 0 && a.in_total && a.balance > 0 ? Math.round((a.balance / total) * 100) : null);
      const bank = bankName(a.institution);
      const kindText = isCard ? (a.credit_limit ? `Limite ${money(a.credit_limit)}` : 'Cartão de crédito') : `${KIND_ACCOUNT[a.kind]}${bank && bank !== a.name ? ` · ${bank}` : ''}`;
      const extras = [state.members.length > 1 && a.owner_user_id ? memberById(a.owner_user_id)?.name?.split(' ')[0] : null, !isCard && !a.in_total ? 'fora do total' : null].filter(Boolean);
      return h`<a class="card acct-card uc" style="--c:${a.color}" href="${BASE}/app/${isCard ? 'cartoes' : 'contas'}/${a.id}" data-link>
        <div class="top">${accountTile(a)}<div class="meta"><span class="name">${a.name}${a.id === mainId ? h` <span class="badge accent main-badge" title="Conta principal">${ic('star', 'i-xs')}Principal</span>` : ''}</span><span class="kind">${[kindText, ...extras].join(' · ')}</span></div></div>
        <div class="bal money num ${!isCard && a.balance < 0 ? 'neg' : ''}">${money(isCard ? openOf(a) : a.balance)}${isCard ? h`<small>fatura atual</small>` : a.balance_all !== a.balance ? h`<small>com previstos: ${money(a.balance_all)}</small>` : ''}</div>
        ${pct !== null
          ? h`<div class="foot"><span class="bar ${isCard && pct > 85 ? 'hot' : ''}"><i style="width:${Math.max(2, pct)}%"></i></span><span>${isCard ? `${pct}% do limite` : `${pct}% do total`}</span></div>`
          : h`<div class="foot"><span>${isCard ? 'Sem limite cadastrado' : a.in_total ? 'Sem saldo positivo' : 'Fora do saldo total'}</span></div>`}
      </a>`;
    };
    const groupSum = (list) => (list[0]?.kind === 'credit_card' ? list.reduce((s, a) => s + openOf(a), 0) : list.reduce((s, a) => s + a.balance, 0));
    page.innerHTML = String(h`<div class="page-head"><div><h2>Contas</h2><p>Saldos atualizados com o que já foi pago.</p></div>
      <div class="actions">${canEdit() ? h`<button class="btn btn-primary" data-new>${ic('plus', 'i-sm')}Nova conta</button>` : ''}</div></div>
      ${active.length ? h`<div class="card hero-balance cols-3" style="margin-bottom:16px">
        <div><div class="kpi-label">Saldo total</div><div class="kpi">${moneyHtml(total)}</div></div>
        <div class="stat"><div class="kpi-label">Investimentos</div><div class="kpi kpi-sm">${moneyHtml(invest)}</div></div>
        <div class="stat"><div class="kpi-label">Faturas em aberto</div><div class="kpi kpi-sm">${moneyHtml(debt)}</div></div></div>` : ''}
      ${active.length ? groups.filter(([, list]) => list.length).map(([title, list]) => h`<section class="acct-section"><h3>${title}<small class="money num">${list[0].kind === 'credit_card' ? `${money(groupSum(list))} em faturas` : money(groupSum(list))}</small></h3>
        <div class="acct-grid">${list.map(acctCard)}</div></section>`)
        : h`<div class="card">${emptyState({ icon: 'wallet', title: 'Nenhuma conta ainda', text: 'Cadastre suas contas e cartões para acompanhar saldos e faturas.', action: canEdit() ? h`<button class="btn btn-primary" data-new>${ic('plus', 'i-sm')}Adicionar a primeira</button>` : '' })}</div>`}
      ${archived.length ? h`<details class="card" style="margin-top:6px"><summary class="card-pad faint" style="cursor:pointer;padding:14px 20px">Arquivadas (${archived.length})</summary><div class="list" style="padding:0 0 8px">
        ${archived.map((a) => h`<a class="list-row" href="${BASE}/app/contas/${a.id}" data-link>${accountTile(a)}<span class="body"><span class="title">${a.name}</span><span class="sub">${KIND_ACCOUNT[a.kind]}</span></span><span class="amount"><span class="money num">${money(a.balance)}</span></span></a>`)}</div></details>` : ''}`);
    $$('[data-new]', page).forEach((b) => { b.onclick = () => openAccountForm(null, { onSaved: (id) => navigate(`contas/${id}`) }); });
  }
  paint();
  if (query.get('nova') === '1' && canEdit()) {
    history.replaceState({}, '', `${BASE}/app/contas`);
    openAccountForm(null, { kind: query.get('tipo') || null });
  }
  return () => off();
}

async function renderDetail(page, id, navigate) {
  let month = state.month || state.today.slice(0, 7);
  const acc0 = accById(id);
  if (!acc0) { navigate('contas', { replace: true }); return; }
  if (acc0.kind === 'credit_card') { navigate(`cartoes/${id}`, { replace: true }); return; }
  const off = onChange((what) => { if (what === 'data') load(); });

  page.innerHTML = String(h`<div class="page-head"><div style="display:flex;gap:12px;align-items:center"><a class="icon-btn" href="${BASE}/app/contas" data-link aria-label="Voltar">${ic('chevron-left')}</a><span data-tile></span><div><h2 data-name></h2><p data-kind></p></div></div>
      <div class="actions">${canEdit() ? h`<button class="btn" data-more aria-label="Mais ações">${ic('ellipsis')}</button><button class="btn btn-primary" data-add>${ic('plus', 'i-sm')}Lançamento</button>` : ''}</div></div>
    <div class="card hero-balance cols-3" style="margin-bottom:16px" data-head></div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:10px;flex-wrap:wrap"><div class="month-nav"><button data-prev aria-label="Mês anterior">${ic('chevron-left', 'i-sm')}</button><button class="label" data-cur></button><button data-next aria-label="Próximo mês">${ic('chevron-right', 'i-sm')}</button></div></div>
    <div class="card"><div class="list" data-list style="padding:4px 0 8px">${skeletonRows(5)}</div></div>`);

  async function load() {
    const acc = accById(id);
    if (!acc) { navigate('contas', { replace: true }); return; }
    $('[data-name]', page).textContent = acc.name;
    $('[data-tile]', page).innerHTML = String(h`<span class="tile tinted tile-lg" style="--c:${acc.color}">${ic(ACCOUNT_ICON[acc.kind] || 'wallet')}</span>`);
    $('[data-kind]', page).textContent = KIND_ACCOUNT[acc.kind] + (acc.id === state.space?.main_account_id ? ' · conta principal' : '') + (acc.archived ? ' · arquivada' : '');
    $('[data-cur]', page).textContent = monthLabel(month);
    try {
      const r = await api('transactions', undefined, { account_id: id, month, limit: 1000 });
      const sign = (t) => (t.kind === 'income' || (t.kind === 'transfer' && t.to_account_id === id) ? 1 : -1);
      const inflow = r.transactions.filter((t) => sign(t) > 0).reduce((s, t) => s + t.amount, 0);
      const outflow = r.transactions.filter((t) => sign(t) < 0).reduce((s, t) => s + t.amount, 0);
      $('[data-head]', page).innerHTML = String(h`<div><div class="kpi-label">Saldo atual</div><div class="kpi ${acc.balance < 0 ? 'neg' : ''}">${moneyHtml(acc.balance)}</div>
          ${acc.balance_all !== acc.balance ? h`<small class="faint">Com os previstos: ${moneyHtml(acc.balance_all)}</small>` : ''}</div>
        <div class="stat"><div class="kpi-label">Entrou em ${monthLabel(month, true)}</div><div class="kpi kpi-sm pos">${moneyHtml(inflow)}</div></div>
        <div class="stat"><div class="kpi-label">Saiu em ${monthLabel(month, true)}</div><div class="kpi kpi-sm">${moneyHtml(outflow)}</div></div>`);
      const list = $('[data-list]', page);
      if (!r.transactions.length) { list.innerHTML = String(emptyState({ icon: 'list-ordered', title: `Sem movimentação em ${monthLabel(month)}` })); return; }
      const groups = new Map();
      for (const t of r.transactions) { if (!groups.has(t.date)) groups.set(t.date, []); groups.get(t.date).push(t); }
      list.innerHTML = String(h`${[...groups.entries()].map(([date, txs]) => {
        const net = txs.reduce((s, t) => s + sign(t) * t.amount, 0);
        return h`<div class="day-head"><span>${dayLabel(date)}</span><span class="money num">${money(net, { signed: true })}</span></div>${txs.map((t) => txRow(t))}`;
      })}`);
      list.onclick = (e) => { const row = e.target.closest('[data-tx]'); const tx = row && r.transactions.find((t) => t.id === +row.dataset.tx); if (tx) openTxForm({ tx }); };
    } catch (err) { toastError(err); }
  }

  $('[data-prev]', page).onclick = () => { month = addMonths(month, -1); load(); };
  $('[data-next]', page).onclick = () => { month = addMonths(month, 1); load(); };
  $('[data-cur]', page).onclick = () => { month = state.today.slice(0, 7); load(); };
  $('[data-add]', page)?.addEventListener('click', () => openTxForm({ accountId: id }));
  $('[data-more]', page)?.addEventListener('click', (e) => {
    const acc = accById(id);
    openMenu(e.currentTarget, [
      { label: 'Editar conta', icon: 'pencil', onClick: () => openAccountForm(acc) },
      { label: 'Ajustar saldo', icon: 'refresh-cw', onClick: () => adjustBalance(acc) },
      { label: 'Transferir', icon: 'arrow-left-right', onClick: () => openTxForm({ kind: 'transfer', accountId: id }) },
      ...(acc.archived ? [] : [{ label: acc.id === state.space?.main_account_id ? 'Deixar de ser a principal' : 'Definir como principal', icon: 'star', onClick: async () => {
        const on = acc.id !== state.space?.main_account_id;
        try { await setMainAccount(on ? id : null); load(); toast(on ? `${acc.name} agora é a sua conta principal` : 'Sem conta principal'); } catch (err) { toastError(err); }
      } }]),
      'sep',
      { label: acc.archived ? 'Desarquivar' : 'Arquivar', icon: 'inbox', onClick: async () => { await api('archiveAccount', { id, archived: !acc.archived }); await loadSpace(); emit('data'); toast(acc.archived ? 'Conta reativada' : 'Conta arquivada'); } },
      { label: 'Excluir conta', icon: 'trash-2', danger: true, onClick: async () => {
        if (!(await confirmDialog({ title: `Excluir ${acc.name}?`, text: 'A conta e todos os lançamentos dela serão apagados. Se quiser só esconder, use “Arquivar”.', confirm: 'Excluir tudo', danger: true }))) return;
        try { await api('deleteAccountFin', { id }); await loadSpace(); emit('data'); toast('Conta excluída'); navigate('contas', { replace: true }); } catch (err) { toastError(err); }
      } },
    ]);
  });
  load();
  return () => off();
}
