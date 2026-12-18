// Mercado: listas de compras com itens, quantidades e precos; carrinho; finalizar com o valor pago no caixa (vira lancamento).
import {
  BASE, state, api, h, ic, raw, $, $$, onChange, money, moneyHtml, monthLabel, addMonths, dayLabel, toast, toastError, emptyState,
  openSheet, openMenu, confirmDialog, canEdit, accById, catById, busy, centsToInput, parseMoney, activeAccounts, mainAccount,
  loadSpace, emit, skeletonRows,
} from '../core.js';
import { openTxForm } from './txform.js';

export const SECTIONS = [
  ['hortifruti', 'Hortifrúti', 'apple'], ['acougue', 'Açougue e peixaria', 'beef'], ['padaria', 'Padaria', 'croissant'],
  ['frios', 'Frios e laticínios', 'milk'], ['mercearia', 'Mercearia', 'shopping-basket'], ['bebidas', 'Bebidas', 'cup-soda'],
  ['congelados', 'Congelados', 'snowflake'], ['limpeza', 'Limpeza', 'spray-can'], ['higiene', 'Higiene e beleza', 'bath'],
  ['bebe', 'Bebê', 'baby'], ['pet', 'Pet', 'paw-print'], ['outros', 'Outros', 'package'],
];
const SECTION = Object.fromEntries(SECTIONS.map(([k, l, i]) => [k, { label: l, icon: i }]));
const UNITS = [['un', 'un'], ['kg', 'kg'], ['L', 'L'], ['pct', 'pct'], ['cx', 'cx'], ['dz', 'dz'], ['fd', 'fardo']];
const unitLabel = (u) => (UNITS.find((x) => x[0] === u) || [u, u])[1];

// Palpite de secao pelo nome (o historico do espaco tem prioridade).
const GUESS = {
  hortifruti: 'banana maca laranja limao tomate cebola alho batata cenoura alface couve brocolis abobrinha pepino pimentao mamao manga uva melancia melao abacaxi morango verdura legume fruta cheiro verde coentro salsinha mandioca aipim inhame chuchu beterraba repolho ovo ovos abacate goiaba kiwi pera ameixa rucula agriao espinafre gengibre',
  acougue: 'carne frango peixe bife alcatra picanha patinho acem costela linguica bacon calabresa salsicha moida file porco lombo pernil coxa sobrecoxa peito tilapia salmao camarao hamburguer fraldinha maminha cupim musculo bisteca',
  padaria: 'pao paes bisnaguinha bolo torrada croissant baguete sonho rosca broa',
  frios: 'leite queijo presunto mussarela mucarela requeijao iogurte manteiga margarina creme nata mortadela salame ricota cream cheese parmesao coalhada',
  mercearia: 'arroz feijao macarrao acucar cafe oleo azeite sal farinha fuba aveia molho extrato milho ervilha atum sardinha biscoito bolacha achocolatado condensado gelatina tempero vinagre maionese ketchup mostarda cereal granola mel geleia pipoca lentilha grao amendoim chocolate',
  bebidas: 'agua refrigerante suco cerveja vinho energetico cha coca guarana refri cha mate',
  congelados: 'sorvete pizza lasanha nuggets congelado congelada polpa acai empanado',
  limpeza: 'detergente sabao amaciante desinfetante sanitaria esponja multiuso alvejante limpador lustra lixo vassoura pano rodo inseticida',
  higiene: 'papel higienico sabonete shampoo xampu condicionador dental creme dental escova desodorante absorvente fio cotonete barbeador lenco hidratante protetor',
  bebe: 'fralda fraldas umedecido papinha mamadeira chupeta',
  pet: 'racao areia petisco sache coleira',
};
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const GUESS_WORDS = Object.entries(GUESS).flatMap(([sec, words]) => words.split(' ').map((w) => [w, sec]));
export function guessSection(name, history = null) {
  const key = norm(name);
  if (history?.has(key)) return history.get(key).section;
  if (/papel higienico|creme dental|pasta de dente/.test(key)) return 'higiene';
  if (/leite condensado|creme de leite/.test(key)) return key.includes('condensado') ? 'mercearia' : 'frios';
  if (/agua sanitaria/.test(key)) return 'limpeza';
  if (/batata frita|pao de queijo/.test(key)) return 'congelados';
  const words = key.split(' ');
  for (const w of words) { const hit = GUESS_WORDS.find(([g]) => g === w || (w.length > 4 && (w === `${g}s` || w === `${g}es`))); if (hit) return hit[1]; }
  return 'outros';
}

const BASIC = [
  ['Arroz', 'mercearia', 1, 'pct'], ['Feijão', 'mercearia', 1, 'pct'], ['Açúcar', 'mercearia', 1, 'pct'], ['Café', 'mercearia', 1, 'pct'],
  ['Óleo', 'mercearia', 1, 'un'], ['Macarrão', 'mercearia', 2, 'pct'], ['Molho de tomate', 'mercearia', 2, 'un'], ['Leite', 'frios', 6, 'L'],
  ['Ovos', 'hortifruti', 1, 'dz'], ['Pão de forma', 'padaria', 1, 'pct'], ['Manteiga', 'frios', 1, 'un'], ['Queijo', 'frios', 0.3, 'kg'],
  ['Banana', 'hortifruti', 1, 'kg'], ['Tomate', 'hortifruti', 1, 'kg'], ['Cebola', 'hortifruti', 1, 'kg'], ['Alho', 'hortifruti', 1, 'un'],
  ['Frango', 'acougue', 1, 'kg'], ['Carne moída', 'acougue', 1, 'kg'], ['Papel higiênico', 'higiene', 1, 'pct'], ['Creme dental', 'higiene', 1, 'un'],
  ['Sabonete', 'higiene', 4, 'un'], ['Detergente', 'limpeza', 2, 'un'], ['Sabão em pó', 'limpeza', 1, 'cx'], ['Água sanitária', 'limpeza', 1, 'un'],
];

const fmtQty = (q) => Number(q).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const parseQty = (s) => { const v = parseFloat(String(s).replace(/\./g, '').replace(',', '.')); return Number.isFinite(v) && v > 0 ? Math.round(v * 1000) / 1000 : null; };
const lineOf = (it) => (it.price === null || it.price === undefined ? 0 : Math.round(it.qty * it.price));
const stepOf = (unit) => (unit === 'kg' || unit === 'L' ? 0.5 : 1);
const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const shortD = (s) => `${+s.slice(8, 10)} ${MONTHS_SHORT[+s.slice(5, 7) - 1]}`;

/** "2 kg arroz", "arroz 2kg", "3x leite", "500 g queijo" → { name, qty, unit }. */
export function parseQuick(text) {
  let t = String(text || '').trim().replace(/\s+/g, ' ');
  let qty = null; let unit = null;
  const unitRe = '(kg|g|l|ml|un|und|unid|pct|pcte|pacote|cx|caixa|dz|duzia|dúzia|fd|fardo)';
  const conv = (q, u) => {
    const x = (u || '').toLowerCase();
    if (x === 'g') return [q / 1000, 'kg'];
    if (x === 'ml') return [q / 1000, 'L'];
    if (x === 'l') return [q, 'L'];
    if (x === 'kg') return [q, 'kg'];
    if (['pct', 'pcte', 'pacote'].includes(x)) return [q, 'pct'];
    if (['cx', 'caixa'].includes(x)) return [q, 'cx'];
    if (['dz', 'duzia', 'dúzia'].includes(x)) return [q, 'dz'];
    if (['fd', 'fardo'].includes(x)) return [q, 'fd'];
    return [q, x ? 'un' : null];
  };
  let m = t.match(new RegExp(`^(\\d+(?:[.,]\\d+)?)\\s*(?:x\\s*)?${unitRe}?\\s+(?:de\\s+)?(.+)$`, 'i'));
  if (m) { [qty, unit] = conv(parseFloat(m[1].replace(',', '.')), m[2]); t = m[3]; } else {
    m = t.match(new RegExp(`^(.+?)\\s+(\\d+(?:[.,]\\d+)?)\\s*${unitRe}$`, 'i'));
    if (m) { [qty, unit] = conv(parseFloat(m[2].replace(',', '.')), m[3]); t = m[1]; }
  }
  const name = t.charAt(0).toUpperCase() + t.slice(1);
  return { name: name.slice(0, 80), qty: qty && qty > 0 ? Math.round(qty * 1000) / 1000 : null, unit };
}

export async function render(page, { params, navigate }) {
  if (params.id) return renderList(page, +params.id, navigate);
  return renderIndex(page, navigate);
}

// ── Listas ──
async function renderIndex(page, navigate) {
  const off = onChange((what) => { if (what === 'data') load(); });
  page.innerHTML = String(h`<div class="page-head"><div><h2>Mercado</h2><p>Monte a lista, marque o que foi para o carrinho e finalize com o valor pago no caixa.</p></div>
      <div class="actions"><a class="btn" href="${BASE}/app/analises?tab=mercado" data-link>${ic('chart-line', 'i-sm')}Preços e gastos</a>
      ${canEdit() ? h`<button class="btn btn-primary" data-new>${ic('list-plus', 'i-sm')}Nova lista</button>` : ''}</div></div>
    <div data-body><div class="card"><div class="list" style="padding:6px 0">${skeletonRows(3)}</div></div></div>`);
  let lists = [];
  $('[data-new]', page)?.addEventListener('click', () => newListSheet(lists, navigate));

  async function load() {
    try { lists = (await api('shopLists')).lists; } catch (err) { toastError(err); return; }
    const bodyEl = $('[data-body]', page);
    if (!bodyEl) return;
    const month = state.today.slice(0, 7);
    const prevMonth = addMonths(month, -1);
    const done = lists.filter((l) => l.status === 'done');
    const open = lists.filter((l) => l.status === 'open');
    const inMonth = (m) => done.filter((l) => l.date?.startsWith(m));
    const mPaid = inMonth(month).reduce((s, l) => s + l.paid, 0);
    const pPaid = inMonth(prevMonth).reduce((s, l) => s + l.paid, 0);
    const mSaved = inMonth(month).reduce((s, l) => s + Math.max(0, (l.items_amount || 0) - l.paid), 0);
    const d = pPaid ? Math.round(((mPaid - pPaid) / pPaid) * 100) : null;
    if (!lists.length) {
      bodyEl.innerHTML = String(h`<div class="card shop-hello">
        <div class="shop-hello-art" aria-hidden="true">${ic('shopping-cart')}</div>
        <h3>Suas compras do mês, sob controle</h3>
        <p>Liste os itens com quantidade e preço, acompanhe o total enquanto enche o carrinho e informe no fim quanto deu no caixa (com os descontos). A compra entra como lançamento na conta que você escolher, e no mês seguinte é só repetir a lista.</p>
        ${canEdit() ? h`<div class="shop-hello-actions"><button class="btn btn-primary" data-start="blank">${ic('list-plus', 'i-sm')}Criar lista vazia</button><button class="btn" data-start="basic">${ic('sparkles', 'i-sm')}Começar com itens básicos</button></div>` : ''}
      </div>`);
      $$('[data-start]', bodyEl).forEach((b) => { b.onclick = () => busy(b, () => createList({ name: `Compras de ${monthLabel(month).split(' ')[0]}`, basic: b.dataset.start === 'basic' }, navigate)); });
      return;
    }
    const byMonth = new Map();
    for (const l of done) { const m = l.date.slice(0, 7); if (!byMonth.has(m)) byMonth.set(m, []); byMonth.get(m).push(l); }
    bodyEl.innerHTML = String(h`
      <div class="card hero-balance cols-3" style="margin-bottom:16px">
        <div><div class="kpi-label">${ic('shopping-cart', 'i-sm')}Mercado em ${monthLabel(month).split(' ')[0]}</div><div class="kpi">${moneyHtml(mPaid)}</div>
          ${d !== null ? h`<span class="delta ${d > 0 ? 'down' : 'up'}">${ic(d > 0 ? 'arrow-up' : 'arrow-down', 'i-xs')}${Math.abs(d)}% vs ${monthLabel(prevMonth, true).split(' ')[0]}</span>` : raw('<small class="faint">compras finalizadas no mês</small>')}</div>
        <div class="stat"><div class="kpi-label">Compras no mês</div><div class="kpi kpi-sm num">${inMonth(month).length}</div><small class="faint">${open.length ? `${open.length} lista${open.length > 1 ? 's' : ''} em andamento` : 'nenhuma em andamento'}</small></div>
        <div class="stat"><div class="kpi-label">Economia no caixa</div><div class="kpi kpi-sm pos">${moneyHtml(mSaved)}</div><small class="faint">descontos sobre a soma</small></div>
      </div>
      ${open.length ? h`<section class="acct-section"><h3>Em andamento</h3><div class="shop-grid">${open.map((l) => {
        const pctCart = l.n_items ? Math.round((l.n_checked / l.n_items) * 100) : 0;
        const over = l.budget && l.sum_list > l.budget;
        return h`<a class="card shop-card" href="${BASE}/app/mercado/${l.id}" data-link>
          <div class="top"><span class="tile tinted" style="--c:#3E8E41">${ic('shopping-cart')}</span><div class="meta"><b class="ellipsis">${l.name}</b><small class="ellipsis">${l.store || 'Sem mercado definido'}</small></div></div>
          <div class="shop-card-sum"><span class="money num">${money(l.sum_list)}</span><small>${l.n_items} ${l.n_items === 1 ? 'item' : 'itens'}${l.n_items - l.n_priced > 0 ? ` · ${l.n_items - l.n_priced} sem preço` : ''}</small></div>
          <div class="foot"><span class="bar"><i style="width:${Math.max(2, pctCart)}%;background:var(--pos)"></i></span><span>${l.n_checked}/${l.n_items} no carrinho</span></div>
          ${l.budget ? h`<div class="foot ${over ? 'neg' : ''}"><span>Orçamento ${money(l.budget)}</span><span>${over ? `passou ${money(l.sum_list - l.budget)}` : `sobram ${money(l.budget - l.sum_list)}`}</span></div>` : ''}
        </a>`;
      })}</div></section>` : ''}
      ${done.length ? h`<section class="acct-section"><h3>Finalizadas</h3><div class="card"><div class="list" style="padding:4px 0 8px">
        ${[...byMonth.entries()].map(([m, ls]) => h`<div class="day-head"><span>${monthLabel(m)}</span><span class="money num">${money(ls.reduce((s, l) => s + l.paid, 0))}</span></div>
          ${ls.map((l) => h`<div class="list-row shop-done-row"><a class="row-link" href="${BASE}/app/mercado/${l.id}" data-link>
            <span class="tile tinted" style="--c:#3E8E41">${ic('receipt')}</span>
            <span class="body"><span class="title">${l.name}</span><span class="sub">${[dayLabel(l.date), l.store, accById(l.account_id)?.name, `${l.n_checked} itens`].filter(Boolean).join(' · ')}</span></span>
            <span class="amount"><span class="money num">${money(l.paid)}</span>${(l.items_amount || 0) > l.paid ? h`<small class="pos">−${money(l.items_amount - l.paid)} no caixa</small>` : ''}</span></a>
            ${canEdit() ? h`<button class="icon-btn" data-repeat="${l.id}" title="Repetir esta lista" aria-label="Repetir esta lista">${ic('repeat', 'i-sm')}</button>` : ''}</div>`)}`)}
      </div></div></section>` : ''}`);
    $$('[data-repeat]', bodyEl).forEach((b) => { b.onclick = () => repeatSheet(lists.find((l) => l.id === +b.dataset.repeat), navigate); });
  }
  load();
  return () => off();
}

async function createList({ name, store = '', budget = null, copyFrom = null, copyMode = 'all', basic = false }, navigate) {
  try {
    const payload = { name, store, budget };
    if (copyFrom) { payload.copy_from = copyFrom; payload.copy_mode = copyMode; }
    if (basic) payload.items = BASIC.map(([n, section, qty, unit]) => ({ name: n, section, qty, unit }));
    const r = await api('shopSaveList', payload);
    navigate(`mercado/${r.id}`);
  } catch (err) { toastError(err); }
}

function nextListName() {
  const m = state.today.slice(0, 7);
  return `Compras de ${monthLabel(m).split(' ')[0]}`;
}

function newListSheet(lists, navigate) {
  const stores = [...new Set(lists.map((l) => l.store).filter(Boolean))];
  const sources = lists.filter((l) => l.n_items > 0);
  const s = openSheet({
    title: 'Nova lista de compras',
    body: h`<div class="stack">
      <div class="field"><label for="sl-name">Nome</label><input class="input" id="sl-name" maxlength="80" value="${nextListName()}"></div>
      <div class="grid-2">
        <div class="field"><label for="sl-store">Mercado</label><input class="input" id="sl-store" maxlength="80" list="sl-stores" placeholder="Opcional"><datalist id="sl-stores">${stores.map((x) => h`<option value="${x}">`)}</datalist></div>
        <div class="field"><label for="sl-budget">Orçamento</label><input class="input num" id="sl-budget" inputmode="decimal" placeholder="Opcional"></div>
      </div>
      <div class="field"><label>Começar com</label><div class="segmented full" data-mode>
        <button data-v="blank" aria-pressed="${!sources.length}">Lista vazia</button>
        ${sources.length ? h`<button data-v="copy" aria-pressed="true">Repetir uma lista</button>` : ''}
        <button data-v="basic" aria-pressed="false">Itens básicos</button></div></div>
      ${sources.length ? h`<div class="stack" data-copy-box>
        <div class="field"><label for="sl-src">Lista</label><select class="select" id="sl-src">${sources.map((l) => h`<option value="${l.id}">${l.name}${l.date ? ` · ${dayLabel(l.date)}` : ' · em andamento'} · ${l.n_items} itens</option>`)}</select></div>
        <label class="check-line"><input type="checkbox" id="sl-bought"> Só os itens que foram comprados</label>
        <p class="hint faint" style="margin:0">Os itens vêm com o último preço como referência e desmarcados. Depois é só tirar ou acrescentar.</p></div>` : ''}
    </div>`,
    foot: h`<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>Criar lista</button>`,
  });
  let mode = sources.length ? 'copy' : 'blank';
  s.el.querySelector('[data-mode]').onclick = (e) => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    mode = b.dataset.v;
    $$('[data-mode] button', s.el).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    const box = s.el.querySelector('[data-copy-box]'); if (box) box.hidden = mode !== 'copy';
  };
  s.el.querySelector('[data-ok]').onclick = (e) => busy(e.currentTarget, async () => {
    const budgetText = s.el.querySelector('#sl-budget').value.trim();
    await createList({
      name: s.el.querySelector('#sl-name').value.trim() || nextListName(), store: s.el.querySelector('#sl-store').value.trim(),
      budget: budgetText ? parseMoney(budgetText) : null, basic: mode === 'basic',
      copyFrom: mode === 'copy' ? +s.el.querySelector('#sl-src').value : null, copyMode: s.el.querySelector('#sl-bought')?.checked ? 'bought' : 'all',
    }, navigate);
    s.close();
  });
}

function repeatSheet(list, navigate) {
  if (!list) return;
  const s = openSheet({
    title: 'Repetir lista',
    body: h`<div class="stack"><p class="muted" style="margin:0">Cria uma lista nova com os itens de “${list.name}”, com o último preço de referência. Depois é só tirar ou acrescentar itens.</p>
      <div class="field"><label for="rp-name">Nome da nova lista</label><input class="input" id="rp-name" maxlength="80" value="${nextListName()}"></div>
      ${list.status === 'done' ? h`<label class="check-line"><input type="checkbox" id="rp-bought" checked> Só os itens que foram comprados</label>` : ''}</div>`,
    foot: h`<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>${ic('repeat', 'i-sm')}Criar lista</button>`,
  });
  s.el.querySelector('[data-ok]').onclick = (e) => busy(e.currentTarget, async () => {
    await createList({ name: s.el.querySelector('#rp-name').value.trim() || nextListName(), store: list.store, budget: list.budget, copyFrom: list.id, copyMode: s.el.querySelector('#rp-bought')?.checked ? 'bought' : 'all' }, navigate);
    s.close();
  });
}

// ── Uma lista ──
async function renderList(page, id, navigate) {
  let data = null;
  let history = new Map();
  let hideChecked = false;
  const pending = new Map();
  let timer = null;
  let running = null;
  let alive = true;

  page.innerHTML = String(h`<div class="page-head"><div style="display:flex;gap:12px;align-items:center;min-width:0"><a class="icon-btn" href="${BASE}/app/mercado" data-link aria-label="Voltar">${ic('chevron-left')}</a>
      <span class="tile tinted tile-lg" style="--c:#3E8E41">${ic('shopping-cart')}</span><div style="min-width:0"><h2 class="ellipsis" data-name>Lista</h2><p data-sub></p></div></div>
      <div class="actions" data-actions></div></div>
    <div data-body><div class="card"><div class="list" style="padding:6px 0">${skeletonRows(6)}</div></div></div>`);
  const bodyEl = $('[data-body]', page);

  // Fila de gravacao: uma requisicao por vez, juntando alteracoes seguidas do mesmo item.
  function queue(itemId, patch, wait = 450) {
    pending.set(itemId, { ...(pending.get(itemId) || {}), ...patch });
    clearTimeout(timer);
    timer = setTimeout(flush, wait);
  }
  async function drain() {
    while (pending.size) {
      const [itemId, patch] = pending.entries().next().value;
      pending.delete(itemId);
      try {
        const r = await api('shopSaveItem', { id: itemId, ...patch });
        const it = data?.items.find((x) => x.id === itemId);
        if (it) { it.last = r.item.last; if (alive) paintBadge(it); }
      } catch (err) {
        toastError(err);
        if (err.code === 'list_done' || err.code === 'item_not_found') { pending.clear(); load(); }
      }
    }
  }
  function flush() {
    if (running) return running;
    if (!pending.size) return Promise.resolve();
    // .finally roda depois da atribuicao: a fila nunca fica presa num "running" ja resolvido.
    running = drain().finally(() => { running = null; });
    return running;
  }
  async function flushNow() { clearTimeout(timer); await flush(); if (pending.size) await flush(); }
  const onVis = () => { if (document.visibilityState === 'hidden') flushNow(); else if (!pending.size && !running) load(true); };
  document.addEventListener('visibilitychange', onVis);

  async function load(quiet = false) {
    try {
      const [d, sug] = await Promise.all([api('shopList', undefined, { id }), history.size ? null : api('shopSuggest').catch(() => ({ items: [] }))]);
      if (!alive) return;
      if (sug) history = new Map(sug.items.map((x) => [x.key, x]));
      // Recarga silenciosa (voltou para a aba): nao atropela um campo que esta sendo digitado.
      if (quiet && data && page.contains(document.activeElement) && document.activeElement.matches('input')) return;
      data = d;
      paint();
    } catch (err) {
      if (err.code === 'list_not_found' || err.code === 'not_found') { navigate('mercado', { replace: true }); return; }
      toastError(err);
    }
  }

  const sumCart = () => data.items.filter((i) => i.checked).reduce((s, i) => s + lineOf(i), 0);
  const sumList = () => data.items.reduce((s, i) => s + lineOf(i), 0);

  function paint() {
    const l = data.list;
    const open = l.status === 'open';
    const editable = open && canEdit();
    $('[data-name]', page).textContent = l.name;
    $('[data-sub]', page).textContent = [l.store || null, open ? 'em andamento' : `finalizada ${dayLabel(l.date).toLowerCase()}`].filter(Boolean).join(' · ');
    $('[data-actions]', page).innerHTML = String(h`${canEdit() ? h`<button class="btn" data-menu aria-label="Mais ações">${ic('ellipsis')}</button>` : ''}
      ${!open && canEdit() ? h`<button class="btn btn-primary" data-repeat>${ic('repeat', 'i-sm')}Repetir lista</button>` : ''}`);
    $('[data-menu]', page)?.addEventListener('click', (e) => listMenu(e.currentTarget));
    $('[data-repeat]', page)?.addEventListener('click', () => repeatSheet({ ...l, n_items: data.items.length }, navigate));

    if (open) paintOpen(editable); else paintDone();
  }

  function itemRow(it, editable) {
    return h`<div class="shop-item ${it.checked ? 'on' : ''}" data-item="${it.id}">
      <button class="shop-check" data-check aria-pressed="${it.checked}" aria-label="${it.checked ? 'Tirar do carrinho' : 'Pôr no carrinho'}" ${editable ? '' : 'disabled'}>${ic('check')}</button>
      <div class="shop-main"><button class="shop-name" data-edit ${editable ? '' : 'disabled'}><span class="ellipsis">${it.name}</span></button>
        <div class="shop-meta" data-badge>${badge(it)}</div></div>
      <div class="shop-controls">
        <div class="shop-qty"><button data-dec aria-label="Menos" ${editable ? '' : 'disabled'}>${ic('minus', 'i-sm')}</button><input data-qty inputmode="decimal" value="${fmtQty(it.qty)}" aria-label="Quantidade" ${editable ? '' : 'disabled'}><button data-inc aria-label="Mais" ${editable ? '' : 'disabled'}>${ic('plus', 'i-sm')}</button></div>
        <select class="shop-unit" data-unit aria-label="Unidade" ${editable ? '' : 'disabled'}>${UNITS.map(([k, lb]) => h`<option value="${k}" ${k === it.unit ? 'selected' : ''}>${lb}</option>`)}</select>
        <label class="shop-price"><span>R$</span><input data-price inputmode="decimal" placeholder="0,00" value="${it.price !== null ? centsToInput(it.price) : ''}" aria-label="Preço por ${unitLabel(it.unit)}" ${editable ? '' : 'disabled'}></label>
      </div>
      <b class="shop-line money num" data-line>${it.price !== null ? money(lineOf(it)) : '—'}</b>
    </div>`;
  }

  function badge(it) {
    const last = it.last;
    if (!last || last.unit !== it.unit) return it.note ? h`<small class="faint ellipsis">${it.note}</small>` : '';
    const when = `${shortD(last.date)}${last.store ? ` · ${last.store}` : ''}`;
    if (it.price === null) return h`<button class="shop-hint" data-use-last title="Usar o último preço">último ${money(last.price)} (${when})</button>`;
    const p = last.price ? Math.round(((it.price - last.price) / last.price) * 100) : 0;
    if (!p) return h`<small class="faint" title="Última compra: ${money(last.price)} em ${when}">mesmo preço da última</small>`;
    return h`<span class="badge ${p > 0 ? 'neg' : 'pos'}" title="Última compra: ${money(last.price)} em ${when}">${p > 0 ? '↑' : '↓'} ${Math.abs(p)}% · era ${money(last.price)}</span>`;
  }
  function paintBadge(it) {
    const row = bodyEl.querySelector(`[data-item="${it.id}"]`);
    if (row) row.querySelector('[data-badge]').innerHTML = String(badge(it));
  }

  function paintSummary() {
    const l = data.list;
    const bar = bodyEl.querySelector('[data-bar]');
    if (!bar) return;
    const cart = sumCart(); const all = sumList();
    const nChecked = data.items.filter((i) => i.checked).length;
    const noPrice = data.items.filter((i) => i.price === null).length;
    const budgetPct = l.budget ? Math.min(100, Math.round((all / l.budget) * 100)) : 0;
    bar.innerHTML = String(h`<div class="shop-sum"><small>No carrinho · ${nChecked} de ${data.items.length}</small><b class="money num">${money(cart)}</b></div>
      <div class="shop-sum muted-sum"><small>Lista inteira${noPrice ? ` · ${noPrice} sem preço` : ''}</small><b class="money num">${money(all)}</b></div>
      ${l.budget ? h`<div class="shop-budget ${all > l.budget ? 'over' : ''}"><small>${all > l.budget ? `Passou ${money(all - l.budget)} do orçamento` : `Orçamento ${money(l.budget)} · sobram ${money(l.budget - all)}`}</small><span class="bar"><i style="width:${Math.max(2, budgetPct)}%"></i></span></div>` : ''}
      ${canEdit() ? h`<button class="btn btn-primary" data-finish ${data.items.length ? '' : 'disabled'}>${ic('circle-check', 'i-sm')}Finalizar compra</button>` : ''}`);
    bar.querySelector('[data-finish]')?.addEventListener('click', finishSheet);
    $$('[data-sec-total]', bodyEl).forEach((el) => {
      const items = data.items.filter((i) => i.section === el.dataset.secTotal);
      el.textContent = `${items.filter((i) => i.checked).length}/${items.length} · ${money(items.reduce((s, i) => s + lineOf(i), 0))}`;
    });
  }

  function paintOpen(editable) {
    const groups = SECTIONS.map(([k]) => [k, data.items.filter((i) => i.section === k)]).filter(([, list]) => list.length);
    const visible = (it) => !(hideChecked && it.checked);
    bodyEl.innerHTML = String(h`
      ${editable ? h`<div class="card shop-add"><div class="shop-add-row">
          <span class="shop-add-icon">${ic('plus')}</span>
          <input class="input" data-add placeholder="Adicionar item… ex.: 2 kg arroz, 6 L leite, detergente" autocomplete="off" aria-label="Adicionar item" maxlength="90">
          <button class="btn btn-primary" data-add-btn>Adicionar</button></div>
        <div class="shop-suggest" data-suggest hidden></div></div>` : ''}
      <div class="shop-toolbar">${data.items.length ? h`<label class="check-line"><input type="checkbox" data-hide ${hideChecked ? 'checked' : ''}> Esconder o que já está no carrinho</label>` : ''}</div>
      ${groups.length ? groups.map(([k, list]) => h`<section class="card shop-section" data-section="${k}">
          <div class="shop-sec-head"><span class="tile" style="background:var(--surface-2)">${ic(SECTION[k].icon)}</span><h3>${SECTION[k].label}</h3><span class="faint num" data-sec-total="${k}"></span></div>
          <div class="shop-items">${list.filter(visible).map((it) => itemRow(it, editable))}</div>
          ${hideChecked && list.every((i) => i.checked) ? h`<p class="faint shop-all-in">${ic('check-check', 'i-sm')}Tudo desta seção já está no carrinho</p>` : ''}
        </section>`)
        : h`<div class="card">${emptyState({ icon: 'shopping-basket', title: 'Lista vazia', text: 'Digite o item acima e tecle Enter. Dá para escrever a quantidade junto: “2 kg arroz”, “6 L leite”.' })}</div>`}
      <div class="review-bar shop-bar" data-bar></div>`);
    paintSummary();
    if (!editable) return;

    // Adicionar
    const input = bodyEl.querySelector('[data-add]');
    const sugBox = bodyEl.querySelector('[data-suggest]');
    let sugIndex = -1;
    const matches = () => {
      const q = norm(input.value);
      const parsed = parseQuick(input.value);
      const key = norm(parsed.name);
      if (key.length < 2) return [];
      const inList = new Set(data.items.map((i) => i.key));
      return [...history.values()].filter((x) => !inList.has(x.key) && (x.key.startsWith(key) || x.key.includes(` ${key}`) || (q.length > 2 && x.key.includes(key)))).slice(0, 6);
    };
    const paintSug = () => {
      const list = matches();
      sugIndex = -1;
      sugBox.hidden = !list.length;
      sugBox.innerHTML = String(h`${list.map((x, i) => h`<button data-sug="${i}"><span class="ellipsis">${x.name}</span><small>${SECTION[x.section]?.label || ''}${x.price !== null ? ` · ${money(x.price)}/${unitLabel(x.price_unit || x.unit)}` : ''}${x.times ? ` · ${x.times}×` : ''}</small></button>`)}`);
      sugBox._list = list;
    };
    input.addEventListener('input', paintSug);
    input.addEventListener('keydown', (e) => {
      const list = sugBox._list || [];
      if (e.key === 'ArrowDown' && list.length) { e.preventDefault(); sugIndex = (sugIndex + 1) % list.length; $$('[data-sug]', sugBox).forEach((b, i) => b.classList.toggle('on', i === sugIndex)); }
      else if (e.key === 'ArrowUp' && list.length) { e.preventDefault(); sugIndex = (sugIndex - 1 + list.length) % list.length; $$('[data-sug]', sugBox).forEach((b, i) => b.classList.toggle('on', i === sugIndex)); }
      else if (e.key === 'Enter') { e.preventDefault(); addItem(sugIndex >= 0 ? list[sugIndex] : null); }
      else if (e.key === 'Escape') { sugBox.hidden = true; }
    });
    sugBox.addEventListener('pointerdown', (e) => { const b = e.target.closest('[data-sug]'); if (b) { e.preventDefault(); addItem(sugBox._list[+b.dataset.sug]); } });
    bodyEl.querySelector('[data-add-btn]').onclick = () => addItem(null);
    let adding = false;
    async function addItem(fromHistory) {
      if (adding) return;
      const parsed = parseQuick(input.value);
      if (!parsed.name.trim() && !fromHistory) { input.focus(); return; }
      const hist = fromHistory || history.get(norm(parsed.name));
      const unit = parsed.unit || hist?.unit || 'un';
      const payload = {
        list_id: id, name: fromHistory ? fromHistory.name : parsed.name, qty: parsed.qty || 1, unit,
        section: hist?.section || guessSection(parsed.name, history),
        price: hist && hist.price !== null && (hist.price_unit || hist.unit) === unit ? hist.price : null,
      };
      adding = true;
      try {
        await flushNow();
        const r = await api('shopSaveItem', payload);
        data.items.push(r.item);
        history.set(r.item.key, { name: r.item.name, key: r.item.key, section: r.item.section, unit: r.item.unit, price: hist?.price ?? null, price_unit: hist?.price_unit, times: hist?.times || 0 });
        input.value = '';
        paintOpen(true);
        const fresh = bodyEl.querySelector('[data-add]');
        fresh.focus();
        bodyEl.querySelector(`[data-item="${r.item.id}"]`)?.classList.add('just-added');
      } catch (err) { toastError(err); } finally { adding = false; }
    }

    bodyEl.querySelector('[data-hide]')?.addEventListener('change', (e) => { hideChecked = e.target.checked; paintOpen(true); });
  }

  // Itens (eventos delegados, ligados uma vez so; o corpo e redesenhado varias vezes).
  function bindItemEvents() {
    const editableNow = () => data && data.list.status === 'open' && canEdit();
    const itemOf = (el) => { if (!editableNow()) return [null, null]; const row = el.closest('[data-item]'); return row ? [row, data.items.find((i) => i.id === +row.dataset.item)] : [null, null]; };
    const refreshRow = (row, it) => {
      row.querySelector('[data-line]').textContent = it.price !== null ? money(lineOf(it)) : '—';
      row.querySelector('[data-badge]').innerHTML = String(badge(it));
      paintSummary();
    };
    bodyEl.addEventListener('click', (e) => {
      const [row, it] = itemOf(e.target);
      if (!it) return;
      if (e.target.closest('[data-check]')) {
        it.checked = !it.checked;
        row.classList.toggle('on', it.checked);
        const b = row.querySelector('[data-check]'); b.setAttribute('aria-pressed', String(it.checked)); b.setAttribute('aria-label', it.checked ? 'Tirar do carrinho' : 'Pôr no carrinho');
        queue(it.id, { checked: it.checked }, 200);
        paintSummary();
        if (hideChecked && it.checked) setTimeout(() => { if (it.checked) { row.remove(); } }, 350);
      } else if (e.target.closest('[data-inc]') || e.target.closest('[data-dec]')) {
        const step = stepOf(it.unit);
        const dir = e.target.closest('[data-inc]') ? 1 : -1;
        let next = Math.round((it.qty + dir * step) * 1000) / 1000;
        if (next <= 0) next = it.unit === 'kg' || it.unit === 'L' ? Math.max(0.1, Math.round((it.qty / 2) * 1000) / 1000) : 1;
        it.qty = next;
        row.querySelector('[data-qty]').value = fmtQty(it.qty);
        queue(it.id, { qty: it.qty });
        refreshRow(row, it);
      } else if (e.target.closest('[data-use-last]')) {
        it.price = it.last.price;
        row.querySelector('[data-price]').value = centsToInput(it.price);
        queue(it.id, { price: it.price }, 100);
        refreshRow(row, it);
      } else if (e.target.closest('[data-edit]')) {
        editItem(it);
      }
    });
    bodyEl.addEventListener('input', (e) => {
      const [row, it] = itemOf(e.target);
      if (!it) return;
      if (e.target.matches('[data-qty]')) { const q = parseQty(e.target.value); if (q) { it.qty = q; queue(it.id, { qty: q }, 700); refreshRow(row, it); } }
      if (e.target.matches('[data-price]')) { const v = e.target.value.trim(); it.price = v ? parseMoney(v) : null; queue(it.id, { price: it.price }, 700); refreshRow(row, it); }
    });
    bodyEl.addEventListener('change', (e) => {
      const [row, it] = itemOf(e.target);
      if (!it) return;
      if (e.target.matches('[data-unit]')) { it.unit = e.target.value; queue(it.id, { unit: it.unit }, 100); refreshRow(row, it); row.querySelector('[data-price]').setAttribute('aria-label', `Preço por ${unitLabel(it.unit)}`); }
      if (e.target.matches('[data-qty]')) { e.target.value = fmtQty(it.qty); }
      if (e.target.matches('[data-price]') && it.price !== null) { e.target.value = centsToInput(it.price); }
    });
    bodyEl.addEventListener('focusin', (e) => { if (e.target.matches('[data-price], [data-qty]')) setTimeout(() => e.target.select?.(), 0); });
  }
  bindItemEvents();

  function editItem(it) {
    const s = openSheet({
      title: 'Editar item',
      body: h`<div class="stack">
        <div class="field"><label for="it-name">Nome</label><input class="input" id="it-name" maxlength="80" value="${it.name}"></div>
        <div class="field"><label for="it-sec">Seção</label><select class="select" id="it-sec">${SECTIONS.map(([k, lb]) => h`<option value="${k}" ${k === it.section ? 'selected' : ''}>${lb}</option>`)}</select></div>
        <div class="field"><label for="it-note">Observação</label><input class="input" id="it-note" maxlength="120" value="${it.note}" placeholder="Ex.: marca preferida, sem lactose"></div>
        ${it.last ? h`<p class="hint faint" style="margin:0">Última compra: ${money(it.last.price)}/${unitLabel(it.last.unit)} em ${shortD(it.last.date)}${it.last.store ? ` · ${it.last.store}` : ''}.</p>` : ''}
      </div>`,
      foot: h`<button class="btn btn-danger" data-del>${ic('trash-2', 'i-sm')}Remover</button><span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>Salvar</button>`,
    });
    s.el.querySelector('[data-ok]').onclick = (e) => busy(e.currentTarget, async () => {
      try {
        await flushNow();
        const r = await api('shopSaveItem', { id: it.id, name: s.el.querySelector('#it-name').value.trim(), section: s.el.querySelector('#it-sec').value, note: s.el.querySelector('#it-note').value.trim() });
        Object.assign(it, r.item);
        s.close(); paintOpen(true);
      } catch (err) { toastError(err); }
    });
    s.el.querySelector('[data-del]').onclick = (e) => busy(e.currentTarget, async () => {
      try {
        pending.delete(it.id);
        await flushNow();
        await api('shopDeleteItem', { id: it.id });
        data.items = data.items.filter((x) => x.id !== it.id);
        s.close(); paintOpen(true);
        toast(`${it.name} removido`);
      } catch (err) { toastError(err); }
    });
  }

  function listMenu(anchor) {
    const l = data.list;
    const open = l.status === 'open';
    const items = [{ label: 'Editar nome, mercado e orçamento', icon: 'pencil', onClick: editList }];
    if (open && data.items.length) {
      const all = data.items.every((i) => i.checked);
      items.push({ label: all ? 'Tirar tudo do carrinho' : 'Marcar tudo no carrinho', icon: 'check-check', onClick: async () => {
        try { await flushNow(); await api('shopCheckAll', { id, checked: !all }); data.items.forEach((i) => { i.checked = !all; }); paint(); } catch (err) { toastError(err); }
      } });
    }
    items.push({ label: 'Repetir lista', icon: 'repeat', onClick: () => repeatSheet({ ...l, n_items: data.items.length }, navigate) });
    if (!open) items.push({ label: 'Reabrir para editar', icon: 'rotate-ccw', onClick: reopen });
    items.push('sep', { label: 'Excluir lista', icon: 'trash-2', danger: true, onClick: removeList });
    openMenu(anchor, items);
  }

  function editList() {
    const l = data.list;
    const s = openSheet({
      title: 'Editar lista',
      body: h`<div class="stack"><div class="field"><label for="el-name">Nome</label><input class="input" id="el-name" maxlength="80" value="${l.name}"></div>
        <div class="grid-2"><div class="field"><label for="el-store">Mercado</label><input class="input" id="el-store" maxlength="80" value="${l.store}" placeholder="Opcional"></div>
        <div class="field"><label for="el-budget">Orçamento</label><input class="input num" id="el-budget" inputmode="decimal" value="${l.budget ? centsToInput(l.budget) : ''}" placeholder="Opcional"></div></div></div>`,
      foot: h`<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>Salvar</button>`,
    });
    s.el.querySelector('[data-ok]').onclick = (e) => busy(e.currentTarget, async () => {
      const b = s.el.querySelector('#el-budget').value.trim();
      try {
        await api('shopSaveList', { id, name: s.el.querySelector('#el-name').value.trim() || l.name, store: s.el.querySelector('#el-store').value.trim(), budget: b ? parseMoney(b) : null });
        s.close(); load();
      } catch (err) { toastError(err); }
    });
  }

  async function reopen() {
    const l = data.list;
    const ok = await confirmDialog({ title: 'Reabrir a lista?', text: `O lançamento de ${money(l.paid || 0)} desta compra vai para a lixeira. Você pode editar os itens e finalizar de novo.`, confirm: 'Reabrir' });
    if (!ok) return;
    try { await api('shopReopen', { id }); await loadSpace(); emit('data'); toast('Lista reaberta'); load(); } catch (err) { toastError(err); }
  }

  async function removeList() {
    const l = data.list;
    let delTx = false;
    if (l.status === 'done' && data.transaction && !data.transaction.deleted) {
      const s = openSheet({
        title: `Excluir “${l.name}”?`,
        body: h`<div class="stack"><p class="muted" style="margin:0">A lista e o histórico de preços dela serão apagados.</p>
          <label class="check-line"><input type="checkbox" id="rm-tx"> Excluir também o lançamento de ${money(data.transaction.amount)}</label></div>`,
        foot: h`<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-danger" data-ok>Excluir</button>`,
      });
      const go = await new Promise((resolve) => { s.el.querySelector('[data-ok]').onclick = () => { delTx = s.el.querySelector('#rm-tx').checked; s.close(); resolve(true); }; s.el.querySelector('[data-close]').addEventListener('click', () => resolve(false)); });
      if (!go) return;
    } else if (!(await confirmDialog({ title: `Excluir “${l.name}”?`, text: 'A lista e os itens dela serão apagados.', confirm: 'Excluir', danger: true }))) return;
    try {
      pending.clear();
      await api('shopDeleteList', { id, delete_transaction: delTx });
      if (delTx) { await loadSpace(); emit('data'); }
      toast('Lista excluída');
      navigate('mercado', { replace: true });
    } catch (err) { toastError(err); }
  }

  async function finishSheet() {
    await flushNow();
    const l = data.list;
    const checked = data.items.filter((i) => i.checked);
    const bought = checked.length ? checked : data.items;
    const sum = bought.reduce((s, i) => s + lineOf(i), 0);
    const noPrice = bought.filter((i) => i.price === null).length;
    const accounts = activeAccounts();
    if (!accounts.length) { toast('Cadastre uma conta primeiro.', { action: { label: 'Cadastrar', fn: () => window.fxNavigate('contas?nova=1') } }); return; }
    const main = mainAccount();
    const defAcc = accById(l.account_id) && !accById(l.account_id).archived ? l.account_id : (main?.id || (accounts.find((a) => a.kind !== 'credit_card') || accounts[0]).id);
    const cats = state.categories.filter((c) => c.kind === 'expense' && !c.archived);
    const mercado = cats.find((c) => ['mercado', 'supermercado'].includes(norm(c.name)));
    const s = openSheet({
      title: 'Finalizar compra',
      body: h`<div class="stack">
        <div class="shop-finish-sum">
          <div><small>${checked.length ? `${checked.length} ${checked.length === 1 ? 'item' : 'itens'} no carrinho` : `Nenhum item marcado: contando os ${data.items.length} da lista`}</small><b class="money num">${money(sum)}</b></div>
          ${noPrice ? h`<span class="badge warn">${noPrice} sem preço</span>` : ''}
        </div>
        <div class="field"><label>Quanto deu no caixa</label>
          <label class="amount-input"><span class="cur">R$</span><input data-paid inputmode="decimal" autocomplete="off" aria-label="Valor pago" value="${sum ? centsToInput(sum) : ''}" placeholder="0,00"></label>
          <div class="shop-discount" data-disc></div></div>
        <div class="field"><label for="fn-acc">Pago com</label><select class="select" id="fn-acc">${accounts.map((a) => h`<option value="${a.id}" ${a.id === defAcc ? 'selected' : ''}>${a.name}${a.kind === 'credit_card' ? ' (cartão)' : ''}${a.id === main?.id ? ' · principal' : ''}</option>`)}</select></div>
        <div class="grid-2">
          <div class="field"><label for="fn-date">Data</label><input class="input" type="date" id="fn-date" value="${state.today}"></div>
          <div class="field"><label for="fn-cat">Categoria</label><select class="select" id="fn-cat"><option value="">Sem categoria</option>${cats.map((c) => h`<option value="${c.id}" ${c.id === (l.category_id || mercado?.id) ? 'selected' : ''}>${c.name}</option>`)}</select></div>
        </div>
        <div class="field"><label for="fn-desc">Descrição do lançamento</label><input class="input" id="fn-desc" maxlength="200" value="${l.store ? `Mercado · ${l.store}` : `Mercado · ${l.name}`}"></div>
        ${checked.length && checked.length < data.items.length ? h`<p class="hint faint" style="margin:0">${data.items.length - checked.length} ${data.items.length - checked.length === 1 ? 'item ficou' : 'itens ficaram'} fora do carrinho e não entram no histórico de preços.</p>` : ''}
      </div>`,
      foot: h`<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>${ic('circle-check', 'i-sm')}Finalizar e lançar</button>`,
    });
    const paidInput = s.el.querySelector('[data-paid]');
    const disc = s.el.querySelector('[data-disc]');
    const okBtn = s.el.querySelector('[data-ok]');
    const sync = () => {
      const v = parseMoney(paidInput.value);
      const diff = sum - v;
      disc.innerHTML = String(!v ? h`<span class="faint">Informe o valor do cupom fiscal.</span>`
        : !sum ? ''
        : diff > 0 ? h`<span class="pos">${ic('percent', 'i-xs')}Desconto de ${money(diff)} (${((diff / sum) * 100).toFixed(1).replace('.', ',')}%) sobre a soma dos itens</span>`
        : diff < 0 ? h`<span class="warn-text">${ic('triangle-alert', 'i-xs')}${money(-diff)} acima da soma dos itens. Confira se faltou marcar algo ou algum preço.</span>`
        : h`<span class="faint">Igual à soma dos itens.</span>`);
      okBtn.innerHTML = String(h`${ic('circle-check', 'i-sm')}${v ? `Finalizar e lançar ${money(v)}` : 'Finalizar e lançar'}`);
    };
    paidInput.addEventListener('input', sync);
    sync();
    okBtn.onclick = (e) => busy(e.currentTarget, async () => {
      const paid = parseMoney(paidInput.value);
      if (!paid) { toast('Informe quanto deu no caixa.', { error: true }); paidInput.focus(); return; }
      try {
        const catVal = s.el.querySelector('#fn-cat').value;
        const accId = +s.el.querySelector('#fn-acc').value;
        const date = s.el.querySelector('#fn-date').value;
        const r = await api('shopFinish', { id, paid, account_id: accId, date, category_id: catVal ? +catVal : null, description: s.el.querySelector('#fn-desc').value.trim() });
        s.close();
        await loadSpace(); emit('data');
        toast(`Compra finalizada: ${money(paid)} lançado em ${accById(accId)?.name || 'conta'}`, { action: { label: 'Ver', fn: () => openTx(r.transaction_id, date) } });
        load();
      } catch (err) { toastError(err); }
    });
  }

  async function openTx(txId, date) {
    try {
      const d = await api('transactions', undefined, { from: date, to: date, limit: 1000 });
      const tx = d.transactions.find((t) => t.id === txId);
      if (tx) openTxForm({ tx }); else toast('Esse lançamento não foi encontrado. Ele pode ter sido excluído.');
    } catch (err) { toastError(err); }
  }

  function paintDone() {
    const l = data.list;
    const boughtItems = data.items.filter((i) => i.checked);
    const skipped = data.items.filter((i) => !i.checked);
    const sum = l.items_amount ?? boughtItems.reduce((s, i) => s + lineOf(i), 0);
    const saved = sum - (l.paid || 0);
    const acc = accById(l.account_id);
    const cat = catById(l.category_id);
    const tx = data.transaction;
    const groups = SECTIONS.map(([k]) => [k, boughtItems.filter((i) => i.section === k)]).filter(([, list]) => list.length);
    const ups = boughtItems.filter((i) => i.last && i.last.unit === i.unit && i.price !== null && i.price > i.last.price).length;
    const downs = boughtItems.filter((i) => i.last && i.last.unit === i.unit && i.price !== null && i.price < i.last.price).length;
    bodyEl.innerHTML = String(h`
      <div class="card hero-balance cols-3" style="margin-bottom:16px">
        <div><div class="kpi-label">${ic('receipt', 'i-sm')}Pago no caixa</div><div class="kpi">${moneyHtml(l.paid || 0)}</div>
          <small class="faint">${[dayLabel(l.date), acc ? acc.name : null, cat ? cat.name : null].filter(Boolean).join(' · ')}</small></div>
        <div class="stat"><div class="kpi-label">Soma dos itens</div><div class="kpi kpi-sm">${moneyHtml(sum)}</div><small class="faint">${boughtItems.length} itens comprados</small></div>
        <div class="stat"><div class="kpi-label">${saved >= 0 ? 'Economia no caixa' : 'Acima da soma'}</div><div class="kpi kpi-sm ${saved > 0 ? 'pos' : saved < 0 ? 'neg' : ''}">${moneyHtml(Math.abs(saved))}</div>
          <small class="faint">${sum && saved ? `${((Math.abs(saved) / sum) * 100).toFixed(1).replace('.', ',')}% ${saved > 0 ? 'de desconto' : 'a mais'}` : 'sem diferença'}</small></div>
      </div>
      ${tx ? (tx.deleted ? h`<div class="callout warn" style="margin-bottom:16px">${ic('triangle-alert')}<span>O lançamento desta compra foi excluído. Reabra a lista e finalize de novo para lançar outra vez.</span></div>`
        : h`<div class="callout" style="margin-bottom:16px">${ic('circle-check')}<span>Lançado como despesa de <b>${money(tx.amount)}</b> em <b>${accById(tx.account_id)?.name || 'conta'}</b>. <button class="link-btn" data-open-tx>Ver lançamento</button></span></div>`) : ''}
      ${ups || downs ? h`<div class="shop-price-note">${ups ? h`<span class="badge neg">↑ ${ups} ${ups === 1 ? 'item ficou mais caro' : 'itens ficaram mais caros'}</span>` : ''}${downs ? h`<span class="badge pos">↓ ${downs} ${downs === 1 ? 'item ficou mais barato' : 'itens ficaram mais baratos'}</span>` : ''}<span class="faint">em relação à compra anterior</span></div>` : ''}
      ${groups.map(([k, list]) => h`<section class="card shop-section">
        <div class="shop-sec-head"><span class="tile" style="background:var(--surface-2)">${ic(SECTION[k].icon)}</span><h3>${SECTION[k].label}</h3><span class="faint num">${money(list.reduce((s, i) => s + lineOf(i), 0))}</span></div>
        <div class="shop-items">${list.map((it) => h`<div class="shop-item done-item"><div class="shop-main"><span class="shop-name"><span class="ellipsis">${it.name}</span></span><div class="shop-meta">${badge(it)}</div></div>
          <span class="faint num shop-qline">${fmtQty(it.qty)} ${unitLabel(it.unit)} × ${it.price !== null ? money(it.price) : '—'}</span><b class="shop-line money num">${it.price !== null ? money(lineOf(it)) : '—'}</b></div>`)}</div></section>`)}
      ${skipped.length ? h`<details class="card" style="margin-top:6px"><summary class="card-pad faint" style="cursor:pointer;padding:14px 20px">Não comprados (${skipped.length})</summary>
        <div class="shop-items" style="padding:0 8px 10px">${skipped.map((it) => h`<div class="shop-item done-item skipped"><div class="shop-main"><span class="shop-name"><span class="ellipsis">${it.name}</span></span></div><span class="faint num shop-qline">${fmtQty(it.qty)} ${unitLabel(it.unit)}</span></div>`)}</div></details>` : ''}`);
    bodyEl.querySelector('[data-open-tx]')?.addEventListener('click', () => openTx(tx.id, tx.date));
  }

  await load();
  return () => { alive = false; document.removeEventListener('visibilitychange', onVis); flushNow(); };
}
