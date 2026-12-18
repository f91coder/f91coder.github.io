// Cartoes de credito: visao geral, faturas por mes, compras da fatura e pagamento.
import {
  BASE, state, api, h, ic, raw, $, $$, onChange, money, moneyHtml, monthLabel, shortDate, dueLabel, dayLabel, toast, toastError, emptyState,
  skeletonRows, loadSpace, emit, openSheet, openMenu, confirmDialog, canEdit, accById, busy, centsToInput, parseMoney,
} from '../core.js';
import { openTxForm, txRow } from './txform.js';
import { openAccountForm } from './accounts.js';
import { ccStyle } from '../color.js';

const STATUS = {
  open: ['Aberta', 'info'], future: ['Próxima', ''], closed: ['Fechada', 'warn'], overdue: ['Vencida', 'neg'], paid: ['Paga', 'pos'],
};
const statusBadge = (s) => h`<span class="badge ${STATUS[s]?.[1] || ''}">${STATUS[s]?.[0] || s}</span>`;
const remainingOf = (inv) => Math.max(0, (inv?.total || 0) - (inv?.paid || 0));

function invoiceLine(inv) {
  if (!inv) return 'Sem fatura em aberto';
  if (inv.status === 'open') return `Fecha em ${shortDate(inv.closes_on)} · vence ${shortDate(inv.due_on)}`;
  if (inv.status === 'paid') return 'Fatura paga';
  return `${inv.status === 'overdue' ? 'Venceu' : 'Vence'} ${shortDate(inv.due_on)}`;
}

function cardVisual(c, { link = true } = {}) {
  const inv = c.invoice;
  const pct = c.credit_limit ? Math.min(100, Math.round((c.used / c.credit_limit) * 100)) : 0;
  const body = h`<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;position:relative;z-index:1">
      <span class="cc-name">${c.name}</span>${inv ? h`<span class="badge cc-badge">${STATUS[inv.status]?.[0] || ''}</span>` : ''}</div>
    <div style="position:relative;z-index:1"><div style="font-size:12.5px;opacity:.8">${inv ? `Fatura de ${monthLabel(inv.month)}` : 'Fatura atual'}</div><div class="cc-amount money num">${money(remainingOf(inv) || inv?.total || 0)}</div></div>
    <div style="position:relative;z-index:1">
      ${c.credit_limit ? h`<div class="bar" style="margin-bottom:8px"><i style="width:${pct}%"></i></div>` : ''}
      <div class="cc-meta"><span>${invoiceLine(inv)}</span>${c.credit_limit ? h`<span class="money num">Livre ${money(c.available)}</span>` : ''}</div>
    </div>`;
  return link
    ? h`<a class="cc-visual" href="${BASE}/app/cartoes/${c.id}" data-link style="${ccStyle(c.color)};text-decoration:none">${body}</a>`
    : h`<div class="cc-visual" style="${ccStyle(c.color)}">${body}</div>`;
}

/** Pagar fatura (total ou parcial). Usado pelo painel, agenda e tela do cartão. */
export async function openPayInvoice(accountId, month, { onPaid } = {}) {
  if (!canEdit()) { toast('Você só pode visualizar este espaço.'); return; }
  const card = accById(accountId);
  if (!card) return;
  let inv = null;
  try { inv = (await api('cardInvoices', undefined, { account_id: accountId })).invoices.find((i) => i.month === month); } catch (err) { toastError(err); return; }
  const remaining = remainingOf(inv);
  const sources = state.accounts.filter((a) => a.kind !== 'credit_card' && !a.archived);
  if (!sources.length) { toast('Cadastre a conta de onde sai o pagamento.', { action: { label: 'Cadastrar', fn: () => window.fxNavigate('contas?nova=1') } }); return; }
  const from = sources.find((a) => a.id === card.pay_account_id) || sources.find((a) => a.id === state.space?.main_account_id) || sources[0];
  const s = openSheet({
    title: `Pagar fatura de ${monthLabel(month)}`,
    body: h`<div class="stack">
      <div class="callout"><span>${ic('credit-card')}</span><span><b>${card.name}</b><br>Total ${money(inv?.total || 0)}${inv?.paid ? ` · já pago ${money(inv.paid)}` : ''}${inv ? ` · vence ${shortDate(inv.due_on)}` : ''}</span></div>
      <label class="amount-input"><span class="cur">R$</span><input data-amount inputmode="decimal" autocomplete="off" aria-label="Valor" value="${centsToInput(remaining || inv?.total || 0)}"></label>
      <div class="chips" style="justify-content:center">${remaining ? h`<button type="button" class="chip" data-fill="${remaining}">Total restante</button>` : ''}</div>
      <div class="grid-2">
        <div class="field"><label for="pay-from">Pagar com</label><select class="select" id="pay-from" data-from>${sources.map((a) => h`<option value="${a.id}" ${a.id === from.id ? 'selected' : ''}>${a.name} · ${money(a.balance)}</option>`)}</select></div>
        <div class="field"><label for="pay-date">Data</label><input class="input" id="pay-date" type="date" data-date value="${state.today}"></div>
      </div>
      <p class="hint faint" style="margin:0">O pagamento vira uma transferência da conta para o cartão: o saldo da conta cai e a fatura fica quitada, sem contar a despesa duas vezes.</p>
    </div>`,
    foot: h`<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>Pagar</button>`,
  });
  const amount = s.el.querySelector('[data-amount]');
  amount.addEventListener('input', () => {
    const digits = amount.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 12);
    amount.value = digits ? centsToInput(parseInt(digits, 10)) : '';
  });
  s.el.querySelector('[data-fill]')?.addEventListener('click', (e) => { amount.value = centsToInput(+e.currentTarget.dataset.fill); amount.dispatchEvent(new Event('input', { bubbles: true })); });
  s.el.querySelector('[data-ok]').onclick = (e) => busy(e.currentTarget, async () => {
    const cents = parseMoney(amount.value);
    if (!cents) { toast('Informe o valor.', { error: true }); return; }
    try {
      await api('payInvoice', { account_id: accountId, from_account_id: +s.el.querySelector('[data-from]').value, month, amount: cents, date: s.el.querySelector('[data-date]').value || state.today });
      s.close();
      await loadSpace();
      emit('data');
      toast(cents >= remaining ? 'Fatura paga' : 'Pagamento parcial registrado');
      onPaid?.();
    } catch (err) { toastError(err); }
  });
}

export async function render(page, { params, navigate }) {
  if (params.id) return renderDetail(page, +params.id, navigate);
  const off = onChange((what) => { if (what === 'space' || what === 'data') paint(); });
  function paint() {
    const cards = state.accounts.filter((a) => a.kind === 'credit_card' && !a.archived);
    const openTotal = cards.reduce((s, c) => s + remainingOf(c.invoice), 0);
    const limit = cards.reduce((s, c) => s + (c.credit_limit || 0), 0);
    const used = cards.reduce((s, c) => s + (c.credit_limit ? c.used : 0), 0);
    page.innerHTML = String(h`<div class="page-head"><div><h2>Cartões</h2><p>${cards.length ? `Faturas a pagar: ${money(openTotal)}${limit ? ` · ${Math.round((used / limit) * 100)}% do limite usado` : ''}` : 'Compras, parcelas e faturas em um só lugar.'}</p></div>
      <div class="actions">${canEdit() ? h`<button class="btn btn-primary" data-new>${ic('plus', 'i-sm')}Novo cartão</button>` : ''}</div></div>
      ${cards.length ? h`<div class="cards-grid">${cards.map((c) => cardVisual(c))}</div>
        <div class="callout" style="margin-top:18px"><span>${ic('info')}</span><span>Lance as compras no cartão e pague a fatura com <b>Pagar fatura</b>. As parcelas vão sozinhas para as faturas seguintes.</span></div>`
        : h`<div class="card">${emptyState({ icon: 'credit-card', title: 'Nenhum cartão ainda', text: 'Cadastre o cartão com o dia de fechamento e de vencimento. O Fluxo91 monta as faturas e avisa antes de vencer.', action: canEdit() ? h`<button class="btn btn-primary" data-new>${ic('plus', 'i-sm')}Adicionar cartão</button>` : '' })}</div>`}`);
    $$('[data-new]', page).forEach((b) => { b.onclick = () => openAccountForm(null, { kind: 'credit_card', onSaved: (id) => navigate(`cartoes/${id}`) }); });
  }
  paint();
  return () => off();
}

async function renderDetail(page, id, navigate) {
  const card0 = accById(id);
  if (!card0) { navigate('cartoes', { replace: true }); return; }
  if (card0.kind !== 'credit_card') { navigate(`contas/${id}`, { replace: true }); return; }
  let invoices = [];
  let selected = null;
  const off = onChange((what) => { if (what === 'data') load(); });

  page.innerHTML = String(h`<div class="page-head"><div style="display:flex;gap:12px;align-items:center"><a class="icon-btn" href="${BASE}/app/cartoes" data-link aria-label="Voltar">${ic('chevron-left')}</a><div><h2 data-name></h2><p data-sub></p></div></div>
      <div class="actions">${canEdit() ? h`<button class="btn" data-more aria-label="Mais ações">${ic('ellipsis')}</button><button class="btn btn-primary" data-add>${ic('plus', 'i-sm')}Compra</button>` : ''}</div></div>
    <div class="dash">
      <div class="span-4" data-visual></div>
      <div class="span-8 card card-pad" data-summary style="display:flex;flex-direction:column;gap:14px"></div>
      <div class="span-12"><div class="inv-tabs" data-tabs role="tablist" aria-label="Faturas"></div></div>
      <div class="span-12 card"><div class="list" data-list style="padding:4px 0 8px">${skeletonRows(5)}</div></div>
    </div>`);

  function paintSummary() {
    const card = accById(id);
    const inv = selected;
    const rem = remainingOf(inv);
    $('[data-summary]', page).innerHTML = String(h`<div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap">
        <div><div class="kpi-label">Fatura de ${monthLabel(inv.month)} ${statusBadge(inv.status)}</div><div class="kpi">${moneyHtml(inv.total)}</div>
          <div class="faint" style="font-size:13.5px;margin-top:2px">Fecha ${shortDate(inv.closes_on)} · vence ${shortDate(inv.due_on)}${inv.status === 'closed' || inv.status === 'overdue' ? ` · ${dueLabel(inv.due_on)}` : ''}</div></div>
        ${canEdit() && rem > 0 && inv.status !== 'future' ? h`<button class="btn ${inv.status === 'open' ? '' : 'btn-primary'}" data-pay>${ic('check', 'i-sm')}${inv.status === 'open' ? 'Adiantar pagamento' : 'Pagar fatura'}</button>` : ''}
      </div>
      <div class="kpis-3">
        <div><div class="kpi-label">Compras</div><div class="kpi kpi-sm">${inv.count}</div></div>
        <div><div class="kpi-label">Pago</div><div class="kpi kpi-sm pos">${moneyHtml(inv.paid)}</div></div>
        <div><div class="kpi-label">Falta pagar</div><div class="kpi kpi-sm">${moneyHtml(rem)}</div></div>
      </div>
      ${card.credit_limit ? h`<div><div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:6px"><span class="muted">Limite usado</span><span class="money num">${money(card.used)} de ${money(card.credit_limit)}</span></div>
        <div class="bar"><i style="width:${Math.min(100, Math.round((card.used / card.credit_limit) * 100))}%;background:${card.used > card.credit_limit * 0.85 ? 'var(--neg)' : 'var(--text)'}"></i></div></div>` : ''}`);
    $('[data-pay]', page)?.addEventListener('click', () => openPayInvoice(id, inv.month));
  }

  function paintTabs() {
    $('[data-tabs]', page).innerHTML = String(h`${invoices.map((inv) => h`<button class="inv-tab" role="tab" data-month="${inv.month}" aria-pressed="${inv.month === selected.month}">
      <b>${monthLabel(inv.month, true)}</b><small class="money num">${money(inv.total)}</small> <small>· ${STATUS[inv.status]?.[0]}</small></button>`)}`);
    $('[data-tabs] [aria-pressed="true"]', page)?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  async function loadList() {
    const list = $('[data-list]', page);
    list.innerHTML = String(skeletonRows(4));
    try {
      const r = await api('transactions', undefined, { account_id: id, invoice: selected.month, limit: 1000 });
      if (!r.transactions.length) {
        list.innerHTML = String(emptyState({ icon: 'receipt', title: 'Nenhuma compra nesta fatura', text: selected.status === 'open' || selected.status === 'future' ? 'As compras lançadas neste cartão aparecem aqui.' : '' }));
        return;
      }
      const groups = new Map();
      for (const t of r.transactions) { if (!groups.has(t.date)) groups.set(t.date, []); groups.get(t.date).push(t); }
      list.innerHTML = String(h`${[...groups.entries()].map(([date, txs]) => h`<div class="day-head"><span>${dayLabel(date)}</span></div>${txs.map((t) => txRow(t))}`)}`);
      list.onclick = (e) => { const row = e.target.closest('[data-tx]'); const tx = row && r.transactions.find((t) => t.id === +row.dataset.tx); if (tx) openTxForm({ tx }); };
    } catch (err) { toastError(err); }
  }

  async function load() {
    const card = accById(id);
    if (!card) { navigate('cartoes', { replace: true }); return; }
    $('[data-name]', page).textContent = card.name;
    $('[data-sub]', page).textContent = `Fecha dia ${card.closing_day} · vence dia ${card.due_day}${card.pay_account_id && accById(card.pay_account_id) ? ` · paga com ${accById(card.pay_account_id).name}` : ''}`;
    $('[data-visual]', page).innerHTML = String(cardVisual(card, { link: false }));
    try {
      invoices = (await api('cardInvoices', undefined, { account_id: id })).invoices.slice().reverse();
    } catch (err) { toastError(err); return; }
    const keep = selected && invoices.find((i) => i.month === selected.month);
    selected = keep || invoices.find((i) => i.month === card.invoice?.month) || invoices.find((i) => i.status === 'open') || invoices[invoices.length - 1];
    if (!selected) return;
    paintTabs();
    paintSummary();
    loadList();
  }

  $('[data-tabs]', page).addEventListener('click', (e) => {
    const b = e.target.closest('[data-month]');
    if (!b) return;
    selected = invoices.find((i) => i.month === b.dataset.month);
    paintTabs(); paintSummary(); loadList();
  });
  $('[data-add]', page)?.addEventListener('click', () => openTxForm({ accountId: id }));
  $('[data-more]', page)?.addEventListener('click', (e) => {
    const card = accById(id);
    openMenu(e.currentTarget, [
      { label: 'Editar cartão', icon: 'pencil', onClick: () => openAccountForm(card) },
      { label: 'Lançar estorno/crédito', icon: 'undo-2', onClick: () => openTxForm({ kind: 'income', accountId: id }) },
      { label: 'Importar fatura', icon: 'file-up', onClick: () => navigate(`importar?conta=${id}`) },
      'sep',
      { label: card.archived ? 'Desarquivar' : 'Arquivar', icon: 'inbox', onClick: async () => { await api('archiveAccount', { id, archived: !card.archived }); await loadSpace(); emit('data'); toast(card.archived ? 'Cartão reativado' : 'Cartão arquivado'); } },
      { label: 'Excluir cartão', icon: 'trash-2', danger: true, onClick: async () => {
        if (!(await confirmDialog({ title: `Excluir ${card.name}?`, text: 'O cartão, as compras e os pagamentos de fatura dele serão apagados.', confirm: 'Excluir tudo', danger: true }))) return;
        try { await api('deleteAccountFin', { id }); await loadSpace(); emit('data'); toast('Cartão excluído'); navigate('cartoes', { replace: true }); } catch (err) { toastError(err); }
      } },
    ]);
  });
  load();
  return () => off();
}

