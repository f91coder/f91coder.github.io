// Formulario de lancamento (criar/editar) em sheet: despesa, receita ou transferencia.
import {
  state, api, h, ic, raw, $, $$, openSheet, toast, toastError, busy, confirmDialog, loadSpace, emit, accById, catById,
  centsToInput, parseMoney, addDays, addMonths, monthLabel, shortDate, activeAccounts, tint, canEdit, ACCOUNT_ICON, fitAmount, mainAccount,
} from '../core.js';

let suggestionsCache = null;
async function suggestions() {
  if (!suggestionsCache) {
    try { suggestionsCache = (await api('suggestions')).items; } catch { suggestionsCache = []; }
  }
  return suggestionsCache;
}
export const invalidateSuggestions = () => { suggestionsCache = null; };

const KIND_LABEL = { expense: 'Despesa', income: 'Receita', transfer: 'Transferência' };

function invoiceFor(account, date) {
  if (!account || account.kind !== 'credit_card' || !account.closing_day) return null;
  const month = date.slice(0, 7);
  const closing = `${month}-${String(Math.min(account.closing_day, new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate())).padStart(2, '0')}`;
  return date >= closing ? addMonths(month, 1) : month;
}

export function openTxForm({ tx = null, kind = 'expense', accountId = null, date = null, onSaved } = {}) {
  if (!canEdit()) { toast('Você só pode visualizar este espaço.'); return; }
  const accounts = activeAccounts();
  if (!accounts.length) {
    toast('Cadastre uma conta primeiro.', { action: { label: 'Cadastrar', fn: () => window.fxNavigate('contas?nova=1') } });
    return;
  }
  const editing = !!tx;
  const f = {
    kind: tx?.kind || kind,
    amount: tx?.amount || 0,
    description: tx?.description || '',
    date: tx?.date || date || state.today,
    account_id: tx?.account_id || accountId || (accounts.find((a) => a.id === mainAccount()?.id) || accounts.find((a) => a.kind !== 'credit_card') || accounts[0]).id,
    to_account_id: tx?.to_account_id || null,
    category_id: tx?.category_id ?? null,
    status: tx?.status || 'paid',
    notes: tx?.notes || '',
    installments: 1,
    repeat: 'none',
    invoice_month: tx?.invoice_month || null,
  };
  if (f.kind === 'transfer' && !f.to_account_id) f.to_account_id = accounts.find((a) => a.id !== f.account_id)?.id || null;
  let invoiceTouched = !!tx;

  const accountOptions = (selected, exclude = null) => h`${accounts.filter((a) => a.id !== exclude).map((a) => h`<option value="${a.id}" ${a.id === selected ? 'selected' : ''}>${a.name}${a.kind === 'credit_card' && !/cart[aã]o/i.test(a.name) ? ' (cartão)' : ''}</option>`)}`;

  const sheet = openSheet({
    title: editing ? 'Editar lançamento' : 'Novo lançamento',
    label: 'Lançamento',
    body: h`<div class="stack" data-form>
      <div class="segmented full" role="group" aria-label="Tipo">${['expense', 'income', 'transfer'].map((k) => h`<button type="button" data-kind="${k}" aria-pressed="${f.kind === k}">${KIND_LABEL[k]}</button>`)}</div>
      <label class="amount-input"><span class="cur">R$</span><input data-amount inputmode="decimal" autocomplete="off" aria-label="Valor" value="${f.amount ? centsToInput(f.amount) : ''}" placeholder="0,00"></label>
      <div class="field"><label for="tx-desc">Descrição</label><input class="input" id="tx-desc" data-desc list="tx-sugg" maxlength="200" autocomplete="off" value="${f.description}" placeholder="Ex.: Mercado, Salário, Aluguel"><datalist id="tx-sugg"></datalist></div>
      <div class="grid-2">
        <div class="field"><label data-acc-label for="tx-acc">Conta</label><select class="select" id="tx-acc" data-acc>${accountOptions(f.account_id)}</select></div>
        <div class="field" data-to-wrap><label for="tx-to">Para a conta</label><select class="select" id="tx-to" data-to></select></div>
        <div class="field" data-date-wrap><label for="tx-date">Data</label><input class="input" id="tx-date" type="date" data-date value="${f.date}"></div>
      </div>
      <div class="chips" data-quick-dates>
        <button type="button" class="chip" data-day="0">Hoje</button><button type="button" class="chip" data-day="-1">Ontem</button><button type="button" class="chip" data-day="1">Amanhã</button>
      </div>
      <div data-card-extra></div>
      <div class="field" data-cat-wrap><span class="label">Categoria</span><div class="cat-grid" data-cats></div></div>
      <div style="display:flex;align-items:center;gap:12px;justify-content:space-between">
        <span><b data-status-label style="font-weight:550"></b><br><small class="faint" data-status-hint></small></span>
        <label class="switch"><input type="checkbox" data-status ${f.status === 'paid' ? 'checked' : ''}><span></span></label>
      </div>
      ${editing ? '' : h`<div class="field"><label for="tx-repeat">Repetir</label><select class="select" id="tx-repeat" data-repeat><option value="none">Não repetir</option><option value="monthly">Todo mês</option><option value="weekly">Toda semana</option><option value="yearly">Todo ano</option></select><span class="hint" data-repeat-hint></span></div>`}
      <div class="field"><label for="tx-notes">Observações</label><textarea class="textarea" id="tx-notes" data-notes maxlength="1000" rows="2" placeholder="Opcional">${f.notes}</textarea></div>
    </div>`,
    foot: h`${editing ? h`<button class="btn btn-ghost" data-delete style="color:var(--neg)">${ic('trash-2', 'i-sm')}Excluir</button>` : ''}<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-save>${editing ? 'Salvar' : 'Adicionar'}</button>`,
  });
  const el = sheet.el;
  const q = (s) => $(s, el);

  function renderCategories() {
    const cats = state.categories.filter((c) => c.kind === f.kind && (!c.archived || c.id === f.category_id));
    q('[data-cats]').innerHTML = String(h`${cats.map((c) => h`<button type="button" class="cat-opt" data-cat="${c.id}" aria-pressed="${c.id === f.category_id}"><span class="tile tinted" style="--c:${c.color}">${ic(c.icon)}</span><span>${c.name}</span></button>`)}`);
  }
  function renderCardExtra() {
    const acc = accById(f.account_id);
    const box = q('[data-card-extra]');
    if (f.kind === 'transfer' || !acc || acc.kind !== 'credit_card') { box.innerHTML = ''; return; }
    const auto = invoiceFor(acc, f.date);
    if (!invoiceTouched || !f.invoice_month) f.invoice_month = auto;
    const months = [-1, 0, 1, 2].map((n) => addMonths(auto, n));
    box.innerHTML = String(h`<div class="grid-2">
      ${editing ? '' : h`<div class="field"><label for="tx-inst">Parcelas</label><select class="select" id="tx-inst" data-inst>${Array.from({ length: 24 }, (_, i) => h`<option value="${i + 1}" ${f.installments === i + 1 ? 'selected' : ''}>${i === 0 ? 'À vista' : `${i + 1}x`}</option>`)}</select></div>`}
      <div class="field"><label for="tx-inv">Fatura</label><select class="select" id="tx-inv" data-inv>${months.map((m) => h`<option value="${m}" ${m === f.invoice_month ? 'selected' : ''}>${monthLabel(m)}</option>`)}</select></div>
    </div>${!editing && f.installments > 1 && f.amount ? h`<p class="hint faint" style="margin:6px 0 0">${f.installments}x de ${(f.amount / f.installments / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}, a partir da fatura de ${monthLabel(f.invoice_month)}.</p>` : ''}`);
    q('[data-inst]')?.addEventListener('change', (e) => { f.installments = +e.target.value; renderCardExtra(); });
    q('[data-inv]').addEventListener('change', (e) => { f.invoice_month = e.target.value; invoiceTouched = true; });
  }
  function sync() {
    $$('[data-kind]', el).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === f.kind)));
    const transfer = f.kind === 'transfer';
    q('[data-to-wrap]').hidden = !transfer;
    q('[data-cat-wrap]').hidden = transfer;
    q('[data-acc-label]').textContent = transfer ? 'Da conta' : f.kind === 'income' ? 'Entra na conta' : 'Sai da conta';
    if (transfer) {
      if (!f.to_account_id || f.to_account_id === f.account_id) f.to_account_id = accounts.find((a) => a.id !== f.account_id)?.id || null;
      q('[data-to]').innerHTML = String(accountOptions(f.to_account_id, f.account_id));
    }
    const pending = !q('[data-status]').checked;
    q('[data-status-label]').textContent = f.kind === 'income' ? (pending ? 'Ainda vou receber' : 'Já recebi') : pending ? 'Ainda vou pagar' : 'Já foi pago';
    q('[data-status-hint]').textContent = pending ? 'Fica na agenda e gera lembrete; não entra no saldo atual.' : 'Entra no saldo da conta.';
    renderCategories();
    renderCardExtra();
  }

  // Valor: digita numeros e vira centavos (1234 -> 12,34)
  const amountInput = q('[data-amount]');
  amountInput.addEventListener('input', () => {
    const digits = amountInput.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 12);
    f.amount = digits ? parseInt(digits, 10) : 0;
    amountInput.value = f.amount ? centsToInput(f.amount) : '';
    if (f.installments > 1) renderCardExtra();
  });
  if (!editing) setTimeout(() => amountInput.focus({ preventScroll: true }), 60);

  el.addEventListener('click', (e) => {
    const k = e.target.closest('[data-kind]');
    if (k) { f.kind = k.dataset.kind; if (catById(f.category_id)?.kind !== f.kind) f.category_id = null; sync(); return; }
    const c = e.target.closest('[data-cat]');
    if (c) { const id = +c.dataset.cat; f.category_id = f.category_id === id ? null : id; renderCategories(); return; }
    const d = e.target.closest('[data-day]');
    if (d) { f.date = addDays(state.today, +d.dataset.day); q('[data-date]').value = f.date; renderCardExtra(); }
  });
  q('[data-acc]').addEventListener('change', (e) => { f.account_id = +e.target.value; invoiceTouched = false; sync(); });
  q('[data-to]').addEventListener('change', (e) => { f.to_account_id = +e.target.value; });
  q('[data-date]').addEventListener('change', (e) => { f.date = e.target.value || state.today; invoiceTouched = false; renderCardExtra(); });
  q('[data-status]').addEventListener('change', sync);
  q('[data-repeat]')?.addEventListener('change', (e) => {
    f.repeat = e.target.value;
    q('[data-repeat-hint]').textContent = f.repeat === 'none' ? '' : 'Vira uma conta fixa: as próximas aparecem na agenda como “a pagar”, com lembrete.';
  });

  // Sugestoes pela descricao (ultima categoria/conta usadas para o mesmo texto)
  suggestions().then((items) => {
    q('#tx-sugg').innerHTML = String(h`${items.slice(0, 200).map((s) => h`<option value="${s.description}">`)}`);
    q('[data-desc]').addEventListener('change', (e) => {
      const s = items.find((x) => x.description.toLowerCase() === e.target.value.trim().toLowerCase());
      if (!s || editing) return;
      if (s.kind !== f.kind && s.kind !== 'transfer') f.kind = s.kind;
      if (s.category_id && f.category_id === null) f.category_id = s.category_id;
      if (accById(s.account_id) && !accById(s.account_id).archived) { f.account_id = s.account_id; q('[data-acc]').value = String(s.account_id); }
      if (!f.amount && s.amount) { f.amount = s.amount; amountInput.value = centsToInput(s.amount); fitAmount(amountInput); }
      sync();
    });
  });

  async function save(button) {
    const payload = {
      id: tx?.id, kind: f.kind, amount: f.amount, date: q('[data-date]').value || state.today, description: q('[data-desc]').value.trim(),
      notes: q('[data-notes]').value.trim(), account_id: f.account_id, to_account_id: f.kind === 'transfer' ? f.to_account_id : null,
      category_id: f.kind === 'transfer' ? null : f.category_id, status: q('[data-status]').checked ? 'paid' : 'pending',
      installments: f.installments, repeat: f.repeat, invoice_month: accById(f.account_id)?.kind === 'credit_card' ? f.invoice_month : null,
    };
    if (!payload.amount) { toast('Informe o valor.', { error: true }); amountInput.focus(); return; }
    await busy(button, async () => {
      try {
        const r = await api('saveTransaction', payload);
        sheet.close();
        invalidateSuggestions();
        await loadSpace();
        emit('data');
        toast(editing ? 'Lançamento atualizado' : r.ids.length > 1 ? `${r.ids.length} parcelas lançadas` : 'Lançamento adicionado');
        onSaved?.(r);
      } catch (err) { toastError(err); }
    });
  }
  q('[data-save]').onclick = (e) => save(e.currentTarget);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); save(q('[data-save]')); } });

  q('[data-delete]')?.addEventListener('click', async () => {
    let scope = 'one';
    if (tx.inst_group || tx.recurring_id) {
      const choice = await new Promise((resolve) => {
        const s = openSheet({
          title: 'Excluir lançamento',
          body: h`<p class="muted" style="margin:0 0 14px">${tx.inst_group ? 'Esta compra é parcelada.' : 'Este lançamento é de uma conta fixa.'} O que você quer excluir?</p>
            <div class="stack"><button class="btn btn-block" data-s="one">Só este</button><button class="btn btn-block btn-danger" data-s="${tx.inst_group ? 'group' : 'future'}">${tx.inst_group ? 'Todas as parcelas' : 'Este e os próximos (encerra a conta fixa)'}</button></div>`,
          onClose: () => resolve(null),
        });
        s.el.addEventListener('click', (e) => { const b = e.target.closest('[data-s]'); if (b) { const v = b.dataset.s; s.close(); resolve(v); } });
      });
      if (!choice) return;
      scope = choice;
    } else if (!(await confirmDialog({ title: 'Excluir lançamento?', text: 'Você pode desfazer logo em seguida.', confirm: 'Excluir', danger: true }))) {
      return;
    }
    try {
      const r = await api('deleteTransaction', { id: tx.id, scope });
      sheet.close();
      await loadSpace();
      emit('data');
      toast(r.ids.length > 1 ? `${r.ids.length} lançamentos excluídos` : 'Lançamento excluído', {
        action: { label: 'Desfazer', fn: async () => { await api('restoreTransactions', { ids: r.ids }); await loadSpace(); emit('data'); toast('Restaurado'); } },
      });
    } catch (err) { toastError(err); }
  });

  sync();
  return sheet;
}

/** Linha de lancamento usada nas listas. */
export function txRow(t, { showDate = false, selectable = false, selected = false } = {}) {
  const cat = catById(t.category_id);
  const acc = accById(t.account_id);
  const to = accById(t.to_account_id);
  const transfer = t.kind === 'transfer';
  const color = transfer ? 'var(--text-2)' : cat?.color || 'var(--text-3)';
  const iconName = transfer ? 'arrow-left-right' : cat?.icon || (t.kind === 'income' ? 'arrow-down-left' : 'circle-dashed');
  // A conta aparece com a cor dela (bolinha), para diferenciar contas de relance.
  const accTag = (a) => h`<span class="acc ellipsis">${a ? h`<i class="cdot" style="--c:${a.color}"></i>${a.name}` : '?'}</span>`;
  const sub = [
    transfer ? h`<span class="acc-pair">${accTag(acc)}<span class="arrow">→</span>${accTag(to)}</span>` : h`<span class="cat ellipsis">${cat?.name || 'Sem categoria'}</span>`,
    transfer || !acc ? null : accTag(acc),
    t.inst_total ? h`<span class="nx">${t.inst_no}/${t.inst_total}</span>` : null,
  ].filter(Boolean);
  const amountClass = t.kind === 'income' ? 'pos' : '';
  const sign = t.kind === 'income' ? 1 : t.kind === 'expense' ? -1 : 0;
  // A data (quando pedida) vai embaixo do valor, para a categoria e a conta caberem inteiras no celular.
  const note = [showDate ? shortDate(t.date) : null, t.status === 'pending' ? (t.kind === 'income' ? 'a receber' : 'a pagar') : null].filter(Boolean).join(' · ');
  return h`<button class="list-row" data-tx="${t.id}">
    ${selectable ? h`<span class="check ${selected ? 'on' : ''}">${selected ? ic('check', 'i-sm') : ''}</span>` : ''}
    <span class="tile tinted" style="--c:${color}">${ic(iconName)}</span>
    <span class="body"><span class="title">${t.description}</span><span class="sub">${sub.map((s, i) => h`${i ? raw('<i class="sep"></i>') : ''}${s}`)}</span></span>
    <span class="amount ${amountClass}"><span class="money num">${(sign > 0 ? '+' : sign < 0 ? '−' : '') + (t.amount / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ')}</span>${note ? h`<small>${note}</small>` : ''}</span>
  </button>`;
}
