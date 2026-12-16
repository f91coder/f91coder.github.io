// Agenda: vencimentos (previstos, faturas) e contas fixas com lembretes.
import {
  state, api, h, ic, raw, $, $$, onChange, money, moneyHtml, monthLabel, shortDate, dueLabel, addDays, toast, toastError, emptyState,
  skeletonRows, loadSpace, emit, openSheet, confirmDialog, canEdit, accById, catById, busy, centsToInput, tint, activeAccounts,
} from '../core.js';
import { openTxForm } from './txform.js';
import { openPayInvoice } from './cards.js';

const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const parse = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd); };
const ymd = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

export function freqLabel(r) {
  if (r.freq === 'weekly') { const wd = parse(r.start_date).getDay(); return `${wd === 0 || wd === 6 ? 'Todo' : 'Toda'} ${WEEKDAYS[wd]}`; }
  if (r.freq === 'yearly') return `Todo ano em ${r.start_date.slice(8, 10)}/${r.start_date.slice(5, 7)}`;
  return `Todo dia ${r.day}`;
}

/** Proximo vencimento de uma regra a partir de hoje (para editar sem recriar ocorrencias passadas). */
function nextDue(r) {
  const today = parse(state.today);
  let d;
  if (r.freq === 'weekly') {
    const target = parse(r.start_date).getDay();
    d = new Date(today); d.setDate(d.getDate() + ((target - d.getDay() + 7) % 7));
  } else if (r.freq === 'yearly') {
    const [, m, dd] = r.start_date.split('-').map(Number);
    d = new Date(today.getFullYear(), m - 1, dd);
    if (d < today) d = new Date(today.getFullYear() + 1, m - 1, dd);
  } else {
    const clamp = (y, m) => Math.min(r.day, new Date(y, m + 1, 0).getDate());
    d = new Date(today.getFullYear(), today.getMonth(), clamp(today.getFullYear(), today.getMonth()));
    if (d < today) { const n = new Date(today.getFullYear(), today.getMonth() + 1, 1); d = new Date(n.getFullYear(), n.getMonth(), clamp(n.getFullYear(), n.getMonth())); }
  }
  const out = ymd(d);
  return out < r.start_date ? r.start_date : out;
}

const REMIND = [[null, 'Padrão da sua conta'], [0, 'No dia'], [1, '1 dia antes'], [2, '2 dias antes'], [3, '3 dias antes'], [5, '5 dias antes'], [7, '1 semana antes'], [10, '10 dias antes'], [15, '15 dias antes']];

export function openRecurringForm(rule = null, { onSaved } = {}) {
  if (!canEdit()) { toast('Você só pode visualizar este espaço.'); return; }
  const accounts = activeAccounts();
  if (!accounts.length) { toast('Cadastre uma conta primeiro.', { action: { label: 'Cadastrar', fn: () => window.fxNavigate('contas?nova=1') } }); return; }
  const editing = !!rule;
  const f = {
    kind: rule?.kind || 'expense', amount: rule?.amount || 0, description: rule?.description || '',
    account_id: rule?.account_id || (accounts.find((a) => a.kind !== 'credit_card') || accounts[0]).id, to_account_id: rule?.to_account_id || null,
    category_id: rule?.category_id ?? null, freq: rule?.freq || 'monthly', start_date: rule ? nextDue(rule) : state.today, end_date: rule?.end_date || '',
    remind_days: rule ? rule.remind_days : null,
  };
  const defaultRemind = state.me.user.remind_days;
  const accOptions = (sel, exclude) => h`${accounts.filter((a) => a.id !== exclude).map((a) => h`<option value="${a.id}" ${a.id === sel ? 'selected' : ''}>${a.name}${a.kind === 'credit_card' && !/cart[aã]o/i.test(a.name) ? ' (cartão)' : ''}</option>`)}`;
  const s = openSheet({
    title: editing ? 'Editar conta fixa' : 'Nova conta fixa',
    body: h`<div class="stack">
      <div class="segmented full" role="group" aria-label="Tipo">${[['expense', 'Despesa'], ['income', 'Receita'], ['transfer', 'Transferência']].map(([k, l]) => h`<button type="button" data-kind="${k}" aria-pressed="${f.kind === k}">${l}</button>`)}</div>
      <label class="amount-input"><span class="cur">R$</span><input data-amount inputmode="decimal" autocomplete="off" aria-label="Valor" value="${f.amount ? centsToInput(f.amount) : ''}" placeholder="0,00"></label>
      <div class="field"><label for="rc-desc">Descrição</label><input class="input" id="rc-desc" data-desc maxlength="200" value="${f.description}" placeholder="Ex.: Aluguel, Internet, Salário"></div>
      <div class="grid-2">
        <div class="field"><label for="rc-acc" data-acc-label>Conta</label><select class="select" id="rc-acc" data-acc>${accOptions(f.account_id)}</select></div>
        <div class="field" data-to-wrap><label for="rc-to">Para a conta</label><select class="select" id="rc-to" data-to></select></div>
        <div class="field" data-cat-wrap><label for="rc-cat">Categoria</label><select class="select" id="rc-cat" data-cat></select></div>
      </div>
      <div class="grid-2">
        <div class="field"><label for="rc-freq">Repete</label><select class="select" id="rc-freq" data-freq>
          <option value="monthly" ${f.freq === 'monthly' ? 'selected' : ''}>Todo mês</option><option value="weekly" ${f.freq === 'weekly' ? 'selected' : ''}>Toda semana</option><option value="yearly" ${f.freq === 'yearly' ? 'selected' : ''}>Todo ano</option></select></div>
        <div class="field"><label for="rc-start">${editing ? 'Próximo vencimento' : 'Primeiro vencimento'}</label><input class="input" id="rc-start" type="date" data-start value="${f.start_date}"></div>
        <div class="field"><label for="rc-end">Termina em <span class="faint">(opcional)</span></label><input class="input" id="rc-end" type="date" data-end value="${f.end_date}"></div>
        <div class="field"><label for="rc-remind">Lembrete</label><select class="select" id="rc-remind" data-remind>${REMIND.map(([v, l]) => h`<option value="${v ?? ''}" ${v === f.remind_days ? 'selected' : ''}>${v === null ? `${l} (${defaultRemind === 0 ? 'no dia' : `${defaultRemind} dia${defaultRemind > 1 ? 's' : ''} antes`})` : l}</option>`)}</select></div>
      </div>
      <p class="hint faint" style="margin:0" data-hint></p>
    </div>`,
    foot: h`${editing ? h`<button class="btn btn-ghost" data-delete style="color:var(--neg)">${ic('trash-2', 'i-sm')}Excluir</button>` : ''}<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-save>${editing ? 'Salvar' : 'Criar'}</button>`,
  });
  const el = s.el;
  const q = (sel) => $(sel, el);
  const sync = () => {
    $$('[data-kind]', el).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === f.kind)));
    const transfer = f.kind === 'transfer';
    q('[data-to-wrap]').hidden = !transfer;
    q('[data-cat-wrap]').hidden = transfer;
    q('[data-acc-label]').textContent = transfer ? 'Da conta' : f.kind === 'income' ? 'Entra na conta' : 'Sai da conta';
    if (transfer) {
      if (!f.to_account_id || f.to_account_id === f.account_id) f.to_account_id = accounts.find((a) => a.id !== f.account_id)?.id || null;
      q('[data-to]').innerHTML = String(accOptions(f.to_account_id, f.account_id));
    }
    const cats = state.categories.filter((c) => c.kind === f.kind && (!c.archived || c.id === f.category_id));
    if (f.category_id && !cats.some((c) => c.id === f.category_id)) f.category_id = null;
    q('[data-cat]').innerHTML = String(h`<option value="">Sem categoria</option>${cats.map((c) => h`<option value="${c.id}" ${c.id === f.category_id ? 'selected' : ''}>${c.name}</option>`)}`);
    const start = q('[data-start]').value || state.today;
    q('[data-hint]').textContent = start < state.today
      ? 'A data já passou: a ocorrência entra como atrasada para você marcar como paga.'
      : 'As próximas ocorrências aparecem na agenda como “a pagar” e geram lembrete.';
  };
  const amount = q('[data-amount]');
  amount.addEventListener('input', () => {
    const digits = amount.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 12);
    f.amount = digits ? parseInt(digits, 10) : 0;
    amount.value = f.amount ? centsToInput(f.amount) : '';
  });
  if (!editing) setTimeout(() => amount.focus({ preventScroll: true }), 60);
  el.addEventListener('click', (e) => { const k = e.target.closest('[data-kind]'); if (k) { f.kind = k.dataset.kind; sync(); } });
  q('[data-acc]').onchange = (e) => { f.account_id = +e.target.value; sync(); };
  q('[data-to]').onchange = (e) => { f.to_account_id = +e.target.value; };
  q('[data-cat]').onchange = (e) => { f.category_id = e.target.value ? +e.target.value : null; };
  q('[data-start]').onchange = sync;
  q('[data-save]').onclick = (e) => busy(e.currentTarget, async () => {
    if (!f.amount) { toast('Informe o valor.', { error: true }); amount.focus(); return; }
    const remind = q('[data-remind]').value;
    try {
      const r = await api('saveRecurring', {
        id: rule?.id, kind: f.kind, amount: f.amount, description: q('[data-desc]').value.trim(), account_id: f.account_id,
        to_account_id: f.kind === 'transfer' ? f.to_account_id : null, category_id: f.kind === 'transfer' ? null : f.category_id,
        freq: q('[data-freq]').value, start_date: q('[data-start]').value || state.today, end_date: q('[data-end]').value || null,
        remind_days: remind === '' ? null : +remind,
      });
      s.close();
      await loadSpace();
      emit('data');
      toast(editing ? 'Conta fixa atualizada' : 'Conta fixa criada');
      onSaved?.(r);
    } catch (err) { toastError(err); }
  });
  q('[data-delete]')?.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'Excluir conta fixa?', text: 'Os lançamentos já pagos continuam no histórico. Os previstos que ainda não foram pagos serão removidos.', confirm: 'Excluir', danger: true }))) return;
    try { await api('deleteRecurring', { id: rule.id }); s.close(); await loadSpace(); emit('data'); toast('Conta fixa excluída'); } catch (err) { toastError(err); }
  });
  sync();
}

function itemRow(it) {
  if (it.type === 'invoice') {
    const inv = it.invoice;
    const card = accById(inv.account_id);
    const color = card?.color || '#333';
    return h`<div class="list-row" data-open-card="${inv.account_id}" role="button" tabindex="0">
      <span class="tile" style="background:${tint(color, 18)};color:${color}">${ic('credit-card')}</span>
      <span class="body"><span class="title">Fatura ${inv.card_name}</span><span class="sub"><span class="${it.overdue ? 'neg' : ''}">${dueLabel(it.date)}</span><i class="sep"></i><span>${monthLabel(inv.month)}</span>${it.preview ? raw('<i class="sep"></i><span>ainda aberta</span>') : ''}</span></span>
      <span class="amount"><span class="money num">${money(inv.remaining)}</span></span>
      ${canEdit() && !it.preview ? h`<button class="btn btn-sm" data-pay="${inv.account_id}" data-month="${inv.month}">Pagar</button>` : ''}
    </div>`;
  }
  const t = it.transaction;
  const cat = catById(t.category_id);
  const acc = accById(t.account_id);
  const transfer = t.kind === 'transfer';
  const color = transfer ? 'var(--text-2)' : cat?.color || 'var(--text-3)';
  return h`<div class="list-row" data-tx="${t.id}" role="button" tabindex="0">
    <span class="tile" style="background:${transfer ? 'var(--surface-2)' : tint(color, 15)};color:${color}">${ic(transfer ? 'arrow-left-right' : cat?.icon || 'circle-dashed')}</span>
    <span class="body"><span class="title">${t.description}</span><span class="sub"><span class="${it.overdue ? 'neg' : ''}">${dueLabel(it.date)}</span>${acc ? h`<i class="sep"></i><span class="ellipsis">${acc.name}</span>` : ''}${t.recurring_id ? raw('<i class="sep"></i><span>fixa</span>') : ''}</span></span>
    <span class="amount ${t.kind === 'income' ? 'pos' : ''}"><span class="money num">${t.kind === 'income' ? '+' : ''}${money(t.amount)}</span></span>
    ${canEdit() ? h`<button class="btn btn-sm" data-paid="${t.id}">${t.kind === 'income' ? 'Recebi' : 'Paguei'}</button>` : ''}
  </div>`;
}

export async function render(page, { navigate }) {
  let items = [];
  let rules = [];
  const off = onChange((what) => { if (what === 'data' || what === 'space') load(); });
  page.innerHTML = String(h`<div class="page-head"><div><h2>Agenda</h2><p>O que vence, o que entra e as contas que se repetem.</p></div>
      <div class="actions">${canEdit() ? h`<button class="btn btn-primary" data-new-rule>${ic('repeat', 'i-sm')}Nova conta fixa</button>` : ''}</div></div>
    <div class="card hero-balance cols-3" style="margin-bottom:16px" data-sum></div>
    <div class="dash">
      <div class="span-7 card"><div class="card-head"><h3>Vencimentos</h3><span class="faint" style="font-size:13px">próximos 45 dias</span></div><div class="list" data-up style="padding:6px 0 8px">${skeletonRows(5)}</div></div>
      <div class="span-5 card"><div class="card-head"><h3>Contas fixas</h3>${canEdit() ? h`<button class="link" data-new-rule>${ic('plus', 'i-sm')}Nova</button>` : ''}</div><div class="list" data-rules style="padding:6px 0 8px">${skeletonRows(3)}</div></div>
    </div>`);

  function paint() {
    const today = state.today;
    const week = addDays(today, 7);
    const out = (it) => (it.type === 'invoice' ? true : it.transaction.kind !== 'income');
    const amountOf = (it) => (it.type === 'invoice' ? it.invoice.remaining : it.transaction.amount);
    const sum = (list) => list.reduce((s, it) => s + amountOf(it), 0);
    const real = items.filter((it) => !it.preview);
    const overdue = real.filter((it) => it.overdue);
    const soon = real.filter((it) => !it.overdue && it.date <= week);
    const incoming = real.filter((it) => !out(it) && !it.overdue);
    $('[data-sum]', page).innerHTML = String(h`<div><div class="kpi-label">${ic('triangle-alert', 'i-sm')}Atrasado</div><div class="kpi ${overdue.length ? 'neg' : ''}">${moneyHtml(sum(overdue.filter(out)))}</div><small class="faint">${overdue.length ? `${overdue.length} ${overdue.length > 1 ? 'itens' : 'item'}` : 'Nada atrasado'}</small></div>
      <div class="stat"><div class="kpi-label">A pagar em 7 dias</div><div class="kpi kpi-sm">${moneyHtml(sum(soon.filter(out)))}</div><small class="faint">${soon.filter(out).length} vencimento${soon.filter(out).length === 1 ? '' : 's'}</small></div>
      <div class="stat"><div class="kpi-label">A receber</div><div class="kpi kpi-sm pos">${moneyHtml(sum(incoming))}</div><small class="faint">próximos 45 dias</small></div>`);

    const groups = [
      ['Atrasados', items.filter((it) => it.overdue)],
      ['Hoje', items.filter((it) => !it.overdue && it.date === today)],
      ['Próximos 7 dias', items.filter((it) => !it.overdue && it.date > today && it.date <= week)],
      ['Mais adiante', items.filter((it) => !it.overdue && it.date > week)],
    ].filter(([, l]) => l.length);
    const up = $('[data-up]', page);
    up.innerHTML = String(groups.length ? h`${groups.map(([title, list]) => h`<div class="day-head"><span>${title}</span><span class="money num">${money(sum(list.filter(out)))}</span></div>${list.map(itemRow)}`)}`
      : emptyState({ icon: 'calendar-clock', title: 'Nada para os próximos dias', text: 'Lançamentos “a pagar”, contas fixas e faturas fechadas aparecem aqui, com lembrete por e-mail ou Telegram.' }));

    const rl = $('[data-rules]', page);
    rl.innerHTML = String(rules.length ? h`${rules.map((r) => {
      const cat = catById(r.category_id);
      const acc = accById(r.account_id);
      const color = r.kind === 'transfer' ? 'var(--text-2)' : cat?.color || 'var(--text-3)';
      return h`<button class="list-row" data-rule="${r.id}" style="${r.active ? '' : 'opacity:.55'}">
        <span class="tile" style="background:${r.kind === 'transfer' ? 'var(--surface-2)' : tint(color, 15)};color:${color}">${ic(r.kind === 'transfer' ? 'arrow-left-right' : cat?.icon || 'repeat')}</span>
        <span class="body"><span class="title">${r.description}</span><span class="sub"><span>${freqLabel(r)}</span>${acc ? h`<i class="sep"></i><span class="ellipsis">${acc.name}</span>` : ''}${r.active ? '' : raw('<i class="sep"></i><span>encerrada</span>')}</span></span>
        <span class="amount ${r.kind === 'income' ? 'pos' : ''}"><span class="money num">${money(r.amount)}</span><small>${r.remind_days === null ? '' : r.remind_days === 0 ? 'avisa no dia' : `avisa ${r.remind_days}d antes`}</small></span></button>`;
    })}` : emptyState({ icon: 'repeat', title: 'Nenhuma conta fixa', text: 'Aluguel, internet, salário… cadastre uma vez e o Fluxo91 lança todo mês e avisa antes de vencer.' }));
  }

  async function load() {
    try {
      const [up, rec] = await Promise.all([api('upcoming', undefined, { days: 45 }), api('recurring')]);
      items = up.items;
      rules = rec.items;
      // Faturas ainda abertas (previsao), para ver tudo o que vem pela frente.
      const limit = addDays(state.today, 45);
      for (const c of state.accounts) {
        const inv = c.kind === 'credit_card' && !c.archived ? c.invoice : null;
        if (inv && inv.status === 'open' && inv.total - inv.paid > 0 && inv.due_on <= limit && !items.some((it) => it.type === 'invoice' && it.invoice.account_id === c.id && it.invoice.month === inv.month)) {
          items.push({ type: 'invoice', date: inv.due_on, overdue: false, preview: true, invoice: { ...inv, account_id: c.id, remaining: inv.total - inv.paid, card_name: c.name } });
        }
      }
      items.sort((a, b) => a.date.localeCompare(b.date));
      paint();
    } catch (err) { toastError(err); }
  }

  page.addEventListener('click', async (e) => {
    const paid = e.target.closest('[data-paid]');
    if (paid) {
      e.stopPropagation();
      const id = +paid.dataset.paid;
      try {
        await busy(paid, () => api('bulkTransactions', { ids: [id], op: 'status', status: 'paid' }));
        await loadSpace(); emit('data');
        toast('Marcado como pago', { action: { label: 'Desfazer', fn: async () => { await api('bulkTransactions', { ids: [id], op: 'status', status: 'pending' }); await loadSpace(); emit('data'); } } });
      } catch (err) { toastError(err); }
      return;
    }
    const pay = e.target.closest('[data-pay]');
    if (pay) { e.stopPropagation(); openPayInvoice(+pay.dataset.pay, pay.dataset.month); return; }
    if (e.target.closest('[data-new-rule]')) { openRecurringForm(); return; }
    const ruleBtn = e.target.closest('[data-rule]');
    if (ruleBtn) { const r = rules.find((x) => x.id === +ruleBtn.dataset.rule); if (r) openRecurringForm(r); return; }
    const card = e.target.closest('[data-open-card]');
    if (card) { navigate(`cartoes/${card.dataset.openCard}`); return; }
    const row = e.target.closest('[data-tx]');
    if (row) { const it = items.find((x) => x.type === 'tx' && x.transaction.id === +row.dataset.tx); if (it) openTxForm({ tx: it.transaction }); }
  });
  page.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[role="button"]')) e.target.click(); });
  load();
  return () => off();
}
