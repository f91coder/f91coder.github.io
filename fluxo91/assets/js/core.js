// Fluxo91 — nucleo do front: API, estado, formatacao, HTML seguro e componentes (toast, sheet, menu, confirmacao).
import { icon } from './icons.js';

export const BASE = '/fluxo91';
const API = '/php/fluxo/api.php';

// ── HTML seguro: tudo que e interpolado e escapado, exceto Raw (icones e trechos ja montados) ──
export class Raw { constructor(s) { this.s = String(s); } toString() { return this.s; } }
export const raw = (s) => new Raw(s);
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function part(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(part).join('');
  return esc(v);
}
export function h(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += part(values[i]) + strings[i + 1];
  return new Raw(out);
}
export const ic = (name, cls = '') => raw(icon(name, cls));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ── Estado ──
export const state = {
  me: null, spaceId: null, space: null, accounts: [], categories: [], members: [], today: new Date().toISOString().slice(0, 10),
  month: null, privacy: false, unread: 0,
};
const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const emit = (what) => listeners.forEach((fn) => fn(what));

// ── API ──
export class ApiError extends Error {
  constructor(code, status, data) { super(code); this.code = code; this.status = status; this.data = data; }
}
export async function api(action, body, params = {}) {
  const qs = new URLSearchParams({ action, ...Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')) });
  const opts = { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: {} };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res;
  let data = {};
  // "busy" (503): o servidor recusou a conexao com o banco antes de fazer qualquer coisa, entao repetir e seguro
  // inclusive em POST. Tenta de novo algumas vezes com pausas crescentes antes de mostrar erro.
  for (const wait of [0, 2000, 5000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      res = await fetch(`${API}?${qs}`, opts);
    } catch {
      throw new ApiError('network', 0, {});
    }
    data = {};
    try { data = await res.json(); } catch { data = {}; }
    if (!(res.status === 503 && data.error === 'busy')) break;
  }
  if (!res.ok) {
    const err = new ApiError(data.error || 'server_error', res.status, data);
    if (res.status === 401 && action !== 'login' && action !== 'me') emit('unauthorized');
    throw err;
  }
  return data;
}

const ERRORS = {
  network: 'Sem conexão. Verifique a internet e tente de novo.',
  busy: 'O servidor está sobrecarregado agora. Tente de novo em alguns segundos.',
  invalid_credentials: 'E-mail ou senha incorretos.',
  email_taken: 'Já existe uma conta com este e-mail. Entre ou redefina a senha.',
  invalid_email: 'Digite um e-mail válido.',
  weak_password: 'A senha precisa ter pelo menos 8 caracteres.',
  name_required: 'Preencha o nome.',
  invalid_code: 'Código incorreto. Confira o e-mail e tente de novo.',
  code_expired: 'Esse código expirou. Peça um novo.',
  code_cooldown: 'Aguarde alguns segundos para pedir outro código.',
  mail_failed: 'Não conseguimos enviar o e-mail agora. Tente de novo em instantes.',
  too_many_attempts: 'Muitas tentativas. Espere alguns minutos.',
  invalid_token: 'Este link não vale mais. Peça um novo.',
  invalid_amount: 'Informe um valor válido.',
  invalid_date: 'Informe uma data válida.',
  invalid_account: 'Escolha uma conta.',
  invalid_category: 'Essa categoria não combina com o tipo do lançamento.',
  same_account: 'Escolha contas diferentes para a transferência.',
  forbidden: 'Você não tem permissão para isso neste espaço.',
  last_space: 'Você precisa manter pelo menos um espaço.',
  last_owner: 'O espaço precisa ter pelo menos um dono.',
  already_member: 'Essa pessoa já participa do espaço.',
  invite_invalid: 'Este convite expirou ou já foi usado.',
  invite_email_mismatch: 'Este convite foi enviado para outro e-mail. Entre com a conta desse e-mail.',
  ai_not_configured: 'A leitura por IA ainda não foi ativada.',
  ai_limit: 'Você atingiu o limite mensal de páginas lidas por IA.',
  ai_busy: 'A IA está ocupada agora. Tente de novo em instantes.',
  ai_timeout: 'A leitura demorou demais. Tente de novo.',
  ai_refused: 'A IA não conseguiu ler este arquivo.',
  ai_truncated: 'O extrato é grande demais para um trecho. Tente de novo.',
  pdf_too_large: 'PDF escaneado grande demais para ler por IA (até 8 páginas).',
  no_rows: 'Não encontramos lançamentos neste arquivo.',
  invalid_backup: 'Este arquivo não é um backup do Fluxo91.',
  telegram_not_configured: 'O Telegram ainda não foi configurado pelo administrador.',
  import_closed: 'Esta importação já foi concluída.',
  use_leave: 'Para sair do espaço, use “Sair do espaço”.',
  invalid_member: 'Essa pessoa não participa do espaço.',
  not_found: 'Não encontramos esse item. Ele pode ter sido excluído.',
  invalid_text: 'Não encontramos texto neste arquivo.',
  not_a_card: 'Essa conta não é um cartão de crédito.',
  rate_limited: 'Muitas tentativas seguidas. Espere um pouco e tente de novo.',
  payload_too_large: 'O arquivo é grande demais para enviar.',
  ai_error: 'A leitura por IA falhou. Tente de novo em instantes.',
  ai_bad_output: 'A IA devolveu uma resposta incompleta. Tente de novo.',
  ai_bad_key: 'A chave da API da Anthropic foi recusada. Confira no painel de administração.',
  invalid_key: 'Essa chave não parece uma chave da API da Anthropic (sk-ant-…).',
  telegram_bad_token: 'O Telegram recusou esse token. Copie de novo do @BotFather.',
  telegram_unreachable: 'Não conseguimos falar com o Telegram agora. Tente de novo.',
  telegram_webhook_failed: 'O Telegram não aceitou o endereço do webhook.',
  bad_origin: 'Abra o Fluxo91 pelo endereço oficial e tente de novo.',
  invalid_month: 'Mês inválido.',
  list_not_found: 'Essa lista de compras não existe mais.',
  item_not_found: 'Esse item não existe mais.',
  list_done: 'Esta compra já foi finalizada. Reabra a lista para alterar.',
  invalid_qty: 'Informe uma quantidade válida.',
  too_many_items: 'A lista chegou ao limite de itens.',
};
export const errorText = (err) => ERRORS[err?.code] || 'Algo deu errado. Tente de novo em instantes.';

// ── Espaco atual (contas, categorias, membros) ──
export async function loadSpace() {
  const d = await api('spaceData');
  state.space = d.space; state.accounts = d.accounts; state.categories = d.categories; state.members = d.members; state.today = d.today;
  state.month ??= d.today.slice(0, 7);
  emit('space');
  return d;
}
export const accById = (id) => state.accounts.find((a) => a.id === id);
export const catById = (id) => state.categories.find((c) => c.id === id);
export const memberById = (id) => state.members.find((m) => m.id === id);
export const canEdit = () => state.space && state.space.role !== 'viewer';
export const activeAccounts = () => state.accounts.filter((a) => !a.archived);
/** Conta principal de quem esta usando (opcional; cada pessoa do espaco escolhe a sua). */
export const mainAccount = () => {
  const a = accById(state.space?.main_account_id);
  return a && !a.archived && a.kind !== 'credit_card' ? a : null;
};
/** Conta sugerida nos formularios: a principal; senao a primeira que nao e cartao. */
export const defaultAccountId = () => {
  const list = activeAccounts();
  return (mainAccount() || list.find((a) => a.kind !== 'credit_card') || list[0] || state.accounts[0])?.id ?? null;
};
export async function setMainAccount(id) {
  const r = await api('setMainAccount', { account_id: id || null });
  state.space.main_account_id = r.main_account_id;
  emit('space');
  return r;
}

// ── Formatacao ──
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export function money(cents, { signed = false, abs = false } = {}) {
  const v = abs ? Math.abs(cents) : cents;
  const text = brl.format(Math.abs(v) / 100).replace(/ /g, ' ');
  if (signed) return (v > 0 ? '+' : v < 0 ? '−' : '') + text;
  return (v < 0 ? '−' : '') + text;
}
export const moneyHtml = (cents, opts = {}) => h`<span class="money num">${money(cents, opts)}</span>`;
export function centsToInput(cents) {
  return (Math.abs(cents) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export function parseMoney(text) {
  let v = String(text ?? '').replace(/[^\d,.-]/g, '');
  if (!v) return 0;
  const lastComma = v.lastIndexOf(',');
  const lastDot = v.lastIndexOf('.');
  v = lastComma > lastDot ? v.replace(/\./g, '').replace(',', '.') : v.replace(/,/g, '');
  const n = Math.round(parseFloat(v) * 100);
  return Number.isFinite(n) ? Math.abs(n) : 0;
}
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const parseYmd = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d || 1); };
export const ymd = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export function addDays(ymdStr, n) { const d = parseYmd(ymdStr); d.setDate(d.getDate() + n); return ymd(d); }
export function addMonths(month, n) { const [y, m] = month.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
export const monthLabel = (month, short = false) => { const [y, m] = month.split('-').map(Number); return short ? `${MONTHS_SHORT[m - 1]} ${String(y).slice(2)}` : `${MONTHS[m - 1]} ${y}`; };
export const shortDate = (ymdStr) => { const d = parseYmd(ymdStr); return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`; };
export function dayLabel(ymdStr) {
  if (ymdStr === state.today) return 'Hoje';
  if (ymdStr === addDays(state.today, -1)) return 'Ontem';
  if (ymdStr === addDays(state.today, 1)) return 'Amanhã';
  const d = parseYmd(ymdStr);
  const sameYear = ymdStr.slice(0, 4) === state.today.slice(0, 4);
  return `${WEEKDAYS[d.getDay()].slice(0, 3)}, ${d.getDate()} de ${MONTHS_SHORT[d.getMonth()]}${sameYear ? '' : ' ' + d.getFullYear()}`;
}
export function dueLabel(ymdStr) {
  const days = Math.round((parseYmd(ymdStr) - parseYmd(state.today)) / 86400000);
  if (days === 0) return 'vence hoje';
  if (days === 1) return 'vence amanhã';
  if (days < 0) return days === -1 ? 'venceu ontem' : `venceu há ${-days} dias`;
  return days < 8 ? `vence em ${days} dias` : `vence ${shortDate(ymdStr)}`;
}
export const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
export function tint(color, pct = 14) { return `color-mix(in srgb, ${color} ${pct}%, transparent)`; }
export const KIND_ACCOUNT = { checking: 'Conta corrente', savings: 'Poupança', cash: 'Dinheiro', investment: 'Investimentos', credit_card: 'Cartão de crédito', wallet: 'Carteira digital', other: 'Outra' };
export const ACCOUNT_ICON = { checking: 'landmark', savings: 'piggy-bank', cash: 'banknote', investment: 'trending-up', credit_card: 'credit-card', wallet: 'wallet', other: 'wallet' };

// ── Tema e privacidade ──
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* modo privado */ } },
};
export { store };
export function applyTheme(theme = store.get('fx_theme') || 'system') {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0D0E0C' : '#F6F6F3');
}
export function setTheme(theme) { store.set('fx_theme', theme); applyTheme(theme); }
export function setPrivacy(on) { state.privacy = on; store.set('fx_privacy', on ? '1' : '0'); document.body.classList.toggle('privacy', on); emit('privacy'); }
window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme());

// ── Toast ──
export function toast(message, { action, error = false, timeout = 4200 } = {}) {
  let host = $('.toasts');
  if (!host) { host = document.createElement('div'); host.className = 'toasts'; host.setAttribute('role', 'status'); document.body.append(host); }
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' error' : '');
  el.innerHTML = String(h`<span>${message}</span>${action ? h`<button type="button">${action.label}</button>` : ''}`);
  const close = () => { el.style.transition = 'opacity .2s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 200); };
  if (action) el.querySelector('button').onclick = () => { close(); action.fn(); };
  host.append(el);
  setTimeout(close, timeout);
}
export const toastError = (err) => toast(errorText(err), { error: true });

// ── Sheet (modal no desktop, painel de baixo no celular) ──
const openSheets = [];
/** Valor grande dos formularios: a largura acompanha o texto, entao o "R$" fica colado ao numero e tudo centralizado. */
export function fitAmount(input) {
  const len = (input.value || input.placeholder || '0,00').length;
  input.style.width = `${Math.max(4, len + 0.5)}ch`;
}
document.addEventListener('input', (e) => { if (e.target.matches?.('.amount-input input')) fitAmount(e.target); });

export function openSheet({ title, body, foot, wide = false, onMount, onClose, label }) {
  const root = document.createElement('div');
  root.className = 'overlay';
  root.innerHTML = String(h`<div class="backdrop"></div>
    <div class="sheet${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-label="${label || title || ''}">
      <div class="handle"></div>
      ${title ? h`<div class="sheet-head"><h3>${title}</h3><button class="icon-btn" data-close aria-label="Fechar">${ic('x')}</button></div>` : ''}
      <div class="sheet-body">${body ?? ''}</div>
      ${foot ? h`<div class="sheet-foot">${foot}</div>` : ''}
    </div>`);
  const prevFocus = document.activeElement;
  const close = (result) => {
    if (!root.isConnected) return;
    root.remove();
    openSheets.splice(openSheets.indexOf(api_), 1);
    if (!openSheets.length) document.body.style.overflow = '';
    prevFocus?.focus?.({ preventScroll: true });
    onClose?.(result);
  };
  const api_ = { el: root, close, body: root.querySelector('.sheet-body'), foot: root.querySelector('.sheet-foot') };
  root.querySelector('.backdrop').onclick = () => close();
  root.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  document.body.append(root);
  document.body.style.overflow = 'hidden';
  openSheets.push(api_);
  root.querySelectorAll('.amount-input input').forEach(fitAmount);
  onMount?.(api_);
  const first = root.querySelector('[autofocus], .sheet-body input, .sheet-body select, .sheet-body textarea, .sheet-body button');
  if (first && window.matchMedia('(min-width: 1024px)').matches) first.focus({ preventScroll: true });
  return api_;
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && openSheets.length) { e.preventDefault(); openSheets[openSheets.length - 1].close(); }
});

export function confirmDialog({ title, text, confirm = 'Confirmar', danger = false, cancel = 'Cancelar' }) {
  return new Promise((resolve) => {
    let done = false;
    const s = openSheet({
      title, body: h`<p class="muted" style="margin:4px 0 0">${text}</p>`,
      foot: h`<span class="grow"></span><button class="btn" data-close>${cancel}</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${confirm}</button>`,
      onClose: () => { if (!done) resolve(false); },
    });
    s.el.querySelector('[data-ok]').onclick = () => { done = true; s.close(); resolve(true); };
  });
}

// ── Menu suspenso ──
let openMenuEl = null;
export function openMenu(anchor, items) {
  closeMenu();
  const el = document.createElement('div');
  el.className = 'menu';
  el.setAttribute('role', 'menu');
  el.innerHTML = String(h`${items.map((it, i) => it === 'sep' ? raw('<div class="sep"></div>')
    : it.header ? h`<div class="menu-label">${it.header}</div>`
    : h`<button type="button" role="menuitem" data-i="${i}" class="${it.active ? 'active' : ''}" style="${it.danger ? 'color:var(--neg)' : ''}">${it.icon ? ic(it.icon) : ''}<span class="ellipsis" style="flex:1">${it.label}</span>${it.active ? ic('check', 'i-sm') : ''}</button>`)}`);
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  const left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
  const top = r.bottom + 6 + el.offsetHeight > window.innerHeight ? Math.max(8, r.top - el.offsetHeight - 6) : r.bottom + 6;
  el.style.left = `${left}px`; el.style.top = `${top}px`;
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    closeMenu();
    items[Number(b.dataset.i)].onClick?.();
  });
  openMenuEl = el;
  setTimeout(() => document.addEventListener('pointerdown', outside), 0);
}
function outside(e) { if (openMenuEl && !openMenuEl.contains(e.target)) closeMenu(); }
export function closeMenu() { openMenuEl?.remove(); openMenuEl = null; document.removeEventListener('pointerdown', outside); }
window.addEventListener('resize', closeMenu);

export async function busy(button, fn) {
  if (!button) return fn();
  const html = button.innerHTML;
  button.disabled = true;
  button.innerHTML = '<span class="spinner"></span>';
  try { return await fn(); } finally { button.disabled = false; button.innerHTML = html; }
}

export function skeletonRows(n = 5) {
  return h`${Array.from({ length: n }, () => h`<div class="list-row"><div class="skeleton" style="width:36px;height:36px;border-radius:11px"></div><div class="body"><div class="skeleton" style="height:12px;width:55%;margin-bottom:8px"></div><div class="skeleton" style="height:10px;width:30%"></div></div><div class="skeleton" style="height:12px;width:70px"></div></div>`)}`;
}

export function emptyState({ icon: name = 'inbox', title, text, action }) {
  return h`<div class="empty"><div class="tile">${ic(name, 'i-lg')}</div><h4>${title}</h4>${text ? h`<p>${text}</p>` : ''}${action || ''}</div>`;
}

export function download(url) {
  const a = document.createElement('a');
  a.href = url; a.rel = 'noopener'; document.body.append(a); a.click(); a.remove();
}
