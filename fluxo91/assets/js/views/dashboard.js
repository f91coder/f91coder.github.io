// Painel: saldo, mes, graficos, vencimentos, cartoes e ultimos lancamentos.
import {
  BASE, state, api, h, ic, raw, $, onChange, money, moneyHtml, monthLabel, addMonths, catById, accById, dueLabel, tint, toast,
  toastError, emptyState, loadSpace, emit, initials, KIND_ACCOUNT, ACCOUNT_ICON,
} from '../core.js';
import { donut, bars, area, attachTips, attachLine } from '../charts.js';
import { openTxForm, txRow } from './txform.js';

export async function render(page) {
  let month = state.month;
  const off = onChange((what) => { if (what === 'data') load(); });

  page.innerHTML = String(h`<div class="page-head">
      <div><h2>Olá, ${state.me.user.name.split(' ')[0]}</h2><p>${state.space.name}${state.space.role === 'viewer' ? ' · somente leitura' : ''}</p></div>
      <div class="actions"><div class="month-nav" data-month-nav><button data-prev aria-label="Mês anterior">${ic('chevron-left', 'i-sm')}</button><button class="label" data-cur></button><button data-next aria-label="Próximo mês">${ic('chevron-right', 'i-sm')}</button></div></div>
    </div>
    <div class="dash" data-dash>${raw(`<div class="card span-12" style="height:126px"><div class="skeleton" style="height:100%;border-radius:16px"></div></div>`)}</div>`);
  const setMonthLabel = () => { $('[data-cur]', page).textContent = monthLabel(month); };
  setMonthLabel();
  $('[data-prev]', page).onclick = () => { month = state.month = addMonths(month, -1); setMonthLabel(); load(); };
  $('[data-next]', page).onclick = () => { month = state.month = addMonths(month, 1); setMonthLabel(); load(); };
  $('[data-cur]', page).onclick = () => { month = state.month = state.today.slice(0, 7); setMonthLabel(); load(); };

  async function load() {
    let d;
    try { d = await api('dashboard', undefined, { month }); } catch (err) { toastError(err); return; }
    const dash = $('[data-dash]', page);
    if (!dash) return;
    const accounts = d.accounts.filter((a) => !a.archived);
    if (!accounts.length) { dash.innerHTML = String(onboarding()); return; }

    const cash = accounts.filter((a) => a.kind !== 'credit_card' && a.in_total);
    const main = accounts.find((a) => a.id === state.space.main_account_id && a.kind !== 'credit_card');
    const total = cash.reduce((s, a) => s + a.balance, 0);
    const lastDay = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
    const byDay = Object.fromEntries(d.daily.map((x) => [x.date, x]));
    let running = d.start_balance;
    const points = [];
    for (let day = 1; day <= lastDay; day++) {
      const key = `${month}-${String(day).padStart(2, '0')}`;
      const x = byDay[key];
      if (x) running += x.income - x.expense + x.transfer;
      points.push({ label: String(day), value: running, tip: `${day}/${month.slice(5)} · ${money(running)}` });
    }
    const projected = running;
    const todayIndex = state.today.startsWith(month) ? +state.today.slice(8) - 1 : -1;
    const prev = d.months.find((m) => m.month === addMonths(month, -1));
    const result = d.totals.income - d.totals.expense;
    const expDelta = prev && prev.expense ? Math.round(((d.totals.expense - prev.expense) / prev.expense) * 100) : null;

    const cats = d.categories.map((c) => ({ ...c, cat: catById(c.category_id) }));
    const top = cats.slice(0, 6);
    const rest = cats.slice(6).reduce((s, c) => s + c.total, 0);
    const segs = top.map((c) => ({ value: c.total, color: c.cat?.color || '#9A9B93', label: c.cat?.name || 'Sem categoria', id: c.category_id }));
    if (rest > 0) segs.push({ value: rest, color: '#B9BAB2', label: 'Outras', id: 'rest' });
    const spent = d.totals.expense;
    segs.forEach((s) => { s.tip = `${s.label} · ${money(s.value)} (${spent ? Math.round((s.value / spent) * 100) : 0}%)`; });

    const cards = accounts.filter((a) => a.kind === 'credit_card');
    let monthsBars = Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5)).map((m) => {
      const x = d.months.find((y) => y.month === m) || { income: 0, expense: 0 };
      return { label: monthLabel(m, true).split(' ')[0], income: x.income, expense: x.expense, current: m === month, tip: `${monthLabel(m)} · entradas ${money(x.income)} · saídas ${money(x.expense)}` };
    });
    // Meses vazios no comeco (conta nova) so ocupam espaco: mostra a partir do primeiro com movimento (minimo 3).
    while (monthsBars.length > 3 && !monthsBars[0].income && !monthsBars[0].expense) monthsBars = monthsBars.slice(1);

    // Saldo por conta: barra segmentada nas cores das contas (so saldos positivos) + legenda com links.
    const mixAccounts = cash.filter((a) => a.balance !== 0).sort((a, b) => b.balance - a.balance);
    const positive = mixAccounts.filter((a) => a.balance > 0).reduce((s, a) => s + a.balance, 0);
    const mix = mixAccounts.length > 1 ? h`<div class="acct-mix">
        <div class="mix-bar">${mixAccounts.filter((a) => a.balance > 0).map((a) => h`<i class="uc" style="--c:${a.color};flex:${a.balance / positive}" title="${a.name} · ${money(a.balance)}"></i>`)}</div>
        <div class="mix-legend">${mixAccounts.map((a) => h`<a href="${BASE}/app/contas/${a.id}" data-link><i class="cdot" style="--c:${a.color}"></i>${a.name}<b class="money num ${a.balance < 0 ? 'neg' : ''}">${money(a.balance)}</b></a>`)}</div>
      </div>` : '';

    dash.innerHTML = String(h`
      <section class="card span-12 hero-balance">
        <div class="total"><div class="kpi-label">${ic('wallet', 'i-sm')}Saldo em contas</div><div class="kpi">${moneyHtml(total)}</div>
          <div class="faint" style="font-size:13px;margin-top:4px">Previsto para ${new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate()}/${month.slice(5)}: ${moneyHtml(projected)}</div>
          ${main ? h`<a class="main-line uc" style="--c:${main.color}" href="${BASE}/app/contas/${main.id}" data-link title="Conta principal">${ic('star', 'i-xs')}<span class="ellipsis">${main.name}</span><b class="money num ${main.balance < 0 ? 'neg' : ''}">${money(main.balance)}</b></a>` : ''}</div>
        <div class="stat"><div class="kpi-label">Receitas</div><div class="kpi kpi-sm pos">${moneyHtml(d.totals.income)}</div>
          ${d.totals.income_pending ? h`<small class="faint">${moneyHtml(d.totals.income_pending)} a receber</small>` : raw('<small class="faint">no mês</small>')}</div>
        <div class="stat"><div class="kpi-label">Despesas</div><div class="kpi kpi-sm">${moneyHtml(d.totals.expense)}</div>
          ${expDelta !== null ? h`<span class="delta ${expDelta > 0 ? 'down' : 'up'}">${ic(expDelta > 0 ? 'arrow-up' : 'arrow-down', 'i-sm')}${Math.abs(expDelta)}% vs ${monthLabel(addMonths(month, -1), true).split(' ')[0]}</span>` : raw('<small class="faint">no mês</small>')}</div>
        <div class="stat"><div class="kpi-label">Resultado</div><div class="kpi kpi-sm ${result < 0 ? 'neg' : ''}">${moneyHtml(result, { signed: true })}</div>
          ${d.totals.expense_pending ? h`<small class="faint">${moneyHtml(d.totals.expense_pending)} ainda a pagar</small>` : raw('<small class="faint">receitas − despesas</small>')}</div>
        ${mix}
      </section>

      <section class="card span-7"><div class="card-head"><h3>Saldo ao longo do mês</h3><span class="faint" style="font-size:12.5px">inclui o que está previsto</span></div>
        <div class="chart-host" data-area>${area(points, { todayIndex })}</div></section>

      <section class="card span-5"><div class="card-head"><h3>Gastos por categoria</h3><a class="link" href="${BASE}/app/lancamentos?kind=expense" data-link>Ver todos ${ic('chevron-right', 'i-sm')}</a></div>
        ${spent ? h`<div class="donut-wrap"><div class="donut-center chart-host" data-donut style="padding:0">${donut(segs)}<div class="center"><span><b class="money num">${money(spent)}</b><br><small>no mês</small></span></div></div>
          <div class="legend">${segs.map((s) => h`<a class="legend-row" href="${BASE}/app/lancamentos?month=${month}${s.id && s.id !== 'rest' ? `&category=${s.id}` : s.id === null ? '&category=none' : ''}" data-link style="text-decoration:none;color:inherit"><i style="background:${s.color}"></i><span class="name">${s.label}</span><span class="val money num">${money(s.value)}</span></a>`)}</div></div>`
          : emptyState({ icon: 'shopping-bag', title: 'Nenhum gasto neste mês', text: 'Quando houver despesas, a divisão por categoria aparece aqui.' })}
      </section>

      <section class="card span-7"><div class="card-head"><h3>Próximos vencimentos</h3><a class="link" href="${BASE}/app/agenda" data-link>Agenda ${ic('chevron-right', 'i-sm')}</a></div>
        <div class="list" style="padding:6px 0 8px" data-upcoming>${d.upcoming.length ? d.upcoming.map(upcomingRow) : emptyState({ icon: 'calendar-clock', title: 'Nada vencendo nos próximos dias', text: 'Contas fixas e faturas de cartão aparecem aqui antes de vencer.' })}</div>
      </section>

      <section class="card span-5"><div class="card-head"><h3>${cards.length ? 'Cartões' : 'Contas'}</h3><a class="link" href="${BASE}/app/${cards.length ? 'cartoes' : 'contas'}" data-link>Ver ${ic('chevron-right', 'i-sm')}</a></div>
        <div class="list" style="padding:6px 0 8px">${(cards.length ? cards : cash).slice(0, 5).map((a) => a.kind === 'credit_card' ? cardRow(a) : accountRow(a))}</div>
      </section>

      <section class="card span-7"><div class="card-head"><h3>Últimos lançamentos</h3><a class="link" href="${BASE}/app/lancamentos" data-link>Ver todos ${ic('chevron-right', 'i-sm')}</a></div>
        <div class="list" style="padding:6px 0 8px" data-recent>${d.recent.length ? d.recent.map((t) => txRow(t, { showDate: true })) : emptyState({ icon: 'list-ordered', title: 'Sem lançamentos ainda', text: 'Adicione o primeiro ou importe um extrato.' })}</div>
      </section>

      <section class="card span-5 card-fill"><div class="card-head"><h3>Entradas e saídas</h3><a class="link" href="${BASE}/app/analises" data-link>Análises ${ic('chevron-right', 'i-sm')}</a></div>
        <div class="chart-host grow" data-bars style="padding-top:16px">${bars(monthsBars, { fill: true })}</div>
        <div class="chart-legend"><span><i style="background:var(--pos)"></i>Entradas</span><span><i style="background:var(--text)"></i>Saídas</span></div>
      </section>`);
    ['[data-bars]', '[data-donut]'].forEach((s) => { const host = $(s, dash); if (host) attachTips(host); });
    const areaHost = $('[data-area]', dash);
    if (areaHost) attachLine(areaHost);
    dash.onclick = async (e) => {
      const row = e.target.closest('[data-tx]');
      const pay = e.target.closest('[data-pay]');
      const inv = e.target.closest('[data-invoice]');
      if (pay) {
        e.stopPropagation();
        try {
          await api('bulkTransactions', { op: 'status', status: 'paid', ids: [+pay.dataset.pay] });
          await loadSpace(); emit('data');
          toast('Marcado como pago', { action: { label: 'Desfazer', fn: async () => { await api('bulkTransactions', { op: 'status', status: 'pending', ids: [+pay.dataset.pay] }); await loadSpace(); emit('data'); } } });
        } catch (err) { toastError(err); }
        return;
      }
      if (inv) { e.stopPropagation(); const m = await import('./cards.js'); m.openPayInvoice(+inv.dataset.invoice, inv.dataset.month); return; }
      if (row) {
        const all = [...d.recent, ...d.upcoming.filter((u) => u.type === 'tx').map((u) => u.transaction)];
        const tx = all.find((t) => t.id === +row.dataset.tx);
        if (tx) openTxForm({ tx });
      }
    };
  }

  function upcomingRow(item) {
    if (item.type === 'invoice') {
      const inv = item.invoice;
      const acc = accById(inv.account_id);
      return h`<div class="list-row"><span class="tile tinted" style="--c:${acc?.color || 'var(--text)'}">${ic('credit-card')}</span>
        <span class="body"><span class="title">Fatura ${inv.card_name}</span><span class="sub ${item.overdue ? 'neg' : ''}">${dueLabel(inv.due_on)}</span></span>
        <span class="amount"><span class="money num">${money(inv.remaining)}</span></span>
        ${state.space.role !== 'viewer' ? h`<button class="btn btn-sm" data-invoice="${inv.account_id}" data-month="${inv.month}">Pagar</button>` : ''}</div>`;
    }
    const t = item.transaction;
    const cat = catById(t.category_id);
    return h`<div class="list-row" style="cursor:pointer" data-tx="${t.id}"><span class="tile tinted" style="--c:${cat?.color || 'var(--text-2)'}">${ic(cat?.icon || 'calendar-clock')}</span>
      <span class="body"><span class="title">${t.description}</span><span class="sub ${item.overdue ? 'neg' : ''}">${dueLabel(t.date)}${t.kind === 'income' ? ' · a receber' : ''}</span></span>
      <span class="amount ${t.kind === 'income' ? 'pos' : ''}"><span class="money num">${money(t.amount)}</span></span>
      ${state.space.role !== 'viewer' ? h`<button class="btn btn-sm" data-pay="${t.id}">${t.kind === 'income' ? 'Recebi' : 'Paguei'}</button>` : ''}</div>`;
  }

  function cardRow(a) {
    const inv = a.invoice;
    const pct = a.credit_limit ? Math.min(100, Math.round((a.used / a.credit_limit) * 100)) : 0;
    const statusText = !inv ? 'Sem fatura' : inv.status === 'open' ? `Aberta · fecha ${inv.closes_on.slice(8)}/${inv.closes_on.slice(5, 7)}` : inv.status === 'overdue' ? 'Vencida' : `Fechada · ${dueLabel(inv.due_on)}`;
    return h`<a class="list-row" href="${BASE}/app/cartoes/${a.id}" data-link><span class="tile tinted" style="--c:${a.color}">${ic('credit-card')}</span>
      <span class="body"><span class="title">${a.name}</span><span class="sub ${inv?.status === 'overdue' ? 'neg' : ''}">${statusText}</span>
      ${a.credit_limit ? h`<span class="bar" style="margin-top:6px;max-width:220px"><i style="width:${pct}%;background:${pct > 85 ? 'var(--neg)' : 'var(--text)'}"></i></span>` : ''}</span>
      <span class="amount"><span class="money num">${money(inv ? Math.max(0, inv.total - inv.paid) : 0)}</span>${a.credit_limit ? h`<small>${pct}% do limite</small>` : ''}</span></a>`;
  }

  function accountRow(a) {
    return h`<a class="list-row" href="${BASE}/app/contas/${a.id}" data-link><span class="tile tinted" style="--c:${a.color}">${ic(ACCOUNT_ICON[a.kind] || 'wallet')}</span>
      <span class="body"><span class="title">${a.name}</span><span class="sub">${KIND_ACCOUNT[a.kind]}</span></span>
      <span class="amount ${a.balance < 0 ? 'neg' : ''}"><span class="money num">${money(a.balance)}</span></span></a>`;
  }

  function onboarding() {
    const step = (n, title, text, action) => h`<div class="card card-pad" style="display:flex;gap:14px;align-items:flex-start">
      <span class="tile" style="background:var(--accent);color:var(--accent-ink);font-weight:700">${n}</span>
      <div style="flex:1"><b>${title}</b><p class="muted" style="margin:4px 0 12px;font-size:14px">${text}</p>${action}</div></div>`;
    return h`<section class="span-12 stack" style="gap:12px">
      <div class="card card-pad" style="background:var(--text);color:var(--bg);border-color:transparent">
        <div style="font-size:22px;font-weight:650;letter-spacing:-.03em">Vamos organizar suas finanças</div>
        <p style="margin:6px 0 0;opacity:.75">Três passos e o Fluxo91 começa a trabalhar por você.</p></div>
      ${step(1, 'Cadastre suas contas e cartões', 'Conta corrente, poupança, carteira e cartões de crédito com dia de fechamento e vencimento.', h`<a class="btn btn-primary btn-sm" href="${BASE}/app/contas?nova=1" data-link>${ic('plus', 'i-sm')}Adicionar conta</a>`)}
      ${step(2, 'Traga seus lançamentos', 'Importe o extrato em PDF, OFX ou CSV e revise antes de salvar, ou lance na mão.', h`<a class="btn btn-sm" href="${BASE}/app/importar" data-link>${ic('file-up', 'i-sm')}Importar extrato</a>`)}
      ${step(3, 'Ative os lembretes', 'Receba aviso por e-mail ou Telegram antes de cada vencimento.', h`<a class="btn btn-sm" href="${BASE}/app/ajustes" data-link>${ic('bell', 'i-sm')}Configurar avisos</a>`)}
    </section>`;
  }

  load();
  return () => off();
}
