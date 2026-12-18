// Fluxo91 — casco do app e rotas (/fluxo91/app/...).
import {
  BASE, state, api, h, ic, raw, $, $$, loadSpace, onChange, emit, toast, toastError, openSheet, openMenu, confirmDialog,
  applyTheme, setPrivacy, store, initials, errorText, busy, emptyState, shortDate,
} from './core.js';

applyTheme();
if (store.get('fx_privacy') === '1') { state.privacy = true; document.body.classList.add('privacy'); }

const ROUTES = [
  { path: '', view: 'dashboard', title: 'Início' },
  { path: 'lancamentos', view: 'transactions', title: 'Lançamentos' },
  { path: 'analises', view: 'analytics', title: 'Análises' },
  { path: 'mercado', view: 'shopping', title: 'Mercado' },
  { path: 'mercado/:id', view: 'shopping', title: 'Lista de compras' },
  { path: 'contas', view: 'accounts', title: 'Contas' },
  { path: 'contas/:id', view: 'accounts', title: 'Conta' },
  { path: 'cartoes', view: 'cards', title: 'Cartões' },
  { path: 'cartoes/:id', view: 'cards', title: 'Cartão' },
  { path: 'agenda', view: 'agenda', title: 'Agenda' },
  { path: 'importar', view: 'import', title: 'Importar' },
  { path: 'importar/:id', view: 'import', title: 'Revisar importação' },
  { path: 'compartilhar', view: 'sharing', title: 'Compartilhar' },
  { path: 'categorias', view: 'categories', title: 'Categorias' },
  { path: 'ajustes', view: 'settings', title: 'Ajustes' },
  { path: 'admin', view: 'admin', title: 'Administração' },
];
const AUTH_ROUTES = ['entrar', 'criar-conta', 'verificar', 'esqueci', 'redefinir', 'convite/:token'];
const VIEWS = {
  dashboard: () => import('./views/dashboard.js'), transactions: () => import('./views/transactions.js'), accounts: () => import('./views/accounts.js'),
  cards: () => import('./views/cards.js'), agenda: () => import('./views/agenda.js'), import: () => import('./views/import.js'),
  sharing: () => import('./views/sharing.js'), categories: () => import('./views/settings.js'), settings: () => import('./views/settings.js'),
  admin: () => import('./views/admin.js'), analytics: () => import('./views/analytics.js'), shopping: () => import('./views/shopping.js'),
};

function match(path, pattern) {
  const a = path.split('/').filter(Boolean);
  const b = pattern.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < b.length; i++) {
    if (b[i].startsWith(':')) params[b[i].slice(1)] = decodeURIComponent(a[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}
const currentPath = () => location.pathname.replace(new RegExp(`^${BASE}/app/?`), '').replace(/\/$/, '');

export function navigate(path, { replace = false } = {}) {
  const url = `${BASE}/app/${path.replace(/^\//, '')}`;
  if (replace) history.replaceState({}, '', url); else history.pushState({}, '', url);
  render();
}
window.fxNavigate = navigate;
window.fxSwitchSpace = (id) => switchSpace(id);
window.fxNewSpace = () => newSpace();

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank') return;
  e.preventDefault();
  navigate(a.getAttribute('href').replace(new RegExp(`^${BASE}/app/?`), ''));
});
window.addEventListener('popstate', () => render());
document.addEventListener('click', (e) => { if (e.target.closest('[data-reload]')) location.reload(); });

// ── Casco ──
const NAV = [
  { path: '', label: 'Início', icon: 'house' },
  { path: 'lancamentos', label: 'Lançamentos', icon: 'list-ordered' },
  { path: 'analises', label: 'Análises', icon: 'chart-column' },
  { path: 'contas', label: 'Contas', icon: 'wallet' },
  { path: 'cartoes', label: 'Cartões', icon: 'credit-card' },
  { path: 'agenda', label: 'Agenda', icon: 'calendar-clock' },
  { path: 'mercado', label: 'Mercado', icon: 'shopping-cart' },
  { path: 'importar', label: 'Importar extrato', icon: 'file-up' },
];
const NAV2 = [
  { path: 'compartilhar', label: 'Compartilhar', icon: 'users' },
  { path: 'categorias', label: 'Categorias', icon: 'tag' },
  { path: 'ajustes', label: 'Ajustes', icon: 'settings' },
];
const link = (item) => h`<a href="${BASE}/app/${item.path}" data-link data-nav="${item.path}">${ic(item.icon)}<span>${item.label}</span>${item.path === 'agenda' ? raw('<span class="badge count" data-due hidden></span>') : ''}</a>`;

function renderShell() {
  const me = state.me.user;
  const space = state.me.spaces.find((s) => s.id === state.me.space_id) || state.me.spaces[0];
  document.getElementById('root').innerHTML = String(h`
    <div class="app">
      <aside class="sidebar">
        <a class="brand" href="${BASE}/app/" data-link><span class="brand-mark"><span></span></span>fluxo91</a>
        <button class="space-switch" data-space aria-label="Trocar de espaço">
          <span class="avatar">${initials(space.name)}</span>
          <span class="meta"><b class="ellipsis">${space.name}</b><small>${space.members > 1 ? `${space.members} pessoas` : 'Só você'}</small></span>
          ${ic('chevron-down', 'i-sm')}
        </button>
        <nav class="nav">${NAV.map(link)}<div class="nav-label">Espaço</div>${NAV2.map(link)}${me.is_admin ? link({ path: 'admin', label: 'Administração', icon: 'shield' }) : ''}</nav>
        <div class="sidebar-foot">
          <span class="avatar round">${initials(me.name)}</span>
          <span class="meta"><b class="ellipsis">${me.name}</b><small class="ellipsis" style="display:block">${me.email}</small></span>
          <button class="icon-btn" data-user aria-label="Menu da conta">${ic('ellipsis')}</button>
        </div>
      </aside>
      <div class="main">
        <header class="topbar">
          <a class="brand mobile-brand" href="${BASE}/app/" data-link style="padding:0;font-size:17px"><span class="brand-mark"><span></span></span></a>
          <h1 data-title></h1>
          <span class="spacer"></span>
          <button class="icon-btn" data-privacy aria-label="Ocultar valores">${ic(state.privacy ? 'eye-off' : 'eye')}</button>
          <button class="icon-btn" data-bell aria-label="Notificações">${ic('bell')}<span class="dot" data-unread hidden></span></button>
          <button class="btn btn-primary btn-sm hide-mobile" data-new style="margin-left:4px">${ic('plus', 'i-sm')}Novo lançamento</button>
        </header>
        <main class="page" id="page"></main>
      </div>
      <nav class="bottombar" aria-label="Navegação">
        <a href="${BASE}/app/" data-link data-nav="">${ic('house')}Início</a>
        <a href="${BASE}/app/lancamentos" data-link data-nav="lancamentos">${ic('list-ordered')}Lançamentos</a>
        <button class="fab" data-new aria-label="Novo lançamento">${ic('plus')}</button>
        <a href="${BASE}/app/contas" data-link data-nav="contas">${ic('wallet')}Contas</a>
        <button data-more>${ic('ellipsis')}Mais</button>
      </nav>
    </div>`);

  $('[data-space]').onclick = (e) => spaceMenu(e.currentTarget);
  $('[data-user]').onclick = (e) => userMenu(e.currentTarget);
  $('[data-privacy]').onclick = (e) => { setPrivacy(!state.privacy); e.currentTarget.innerHTML = String(ic(state.privacy ? 'eye-off' : 'eye')); };
  $('[data-bell]').onclick = () => openNotifications();
  $$('[data-new]').forEach((b) => { b.onclick = () => import('./views/txform.js').then((m) => m.openTxForm({})); });
  $('[data-more]').onclick = () => moreSheet();
  window.addEventListener('scroll', () => $('.topbar')?.classList.toggle('scrolled', window.scrollY > 4), { passive: true });
  refreshBadges();
}

function spaceMenu(anchor) {
  const items = [{ header: 'Espaços' }, ...state.me.spaces.map((s) => ({
    label: s.name + (s.members > 1 ? ` · ${s.members} pessoas` : ''), icon: s.members > 1 ? 'users' : 'user', active: s.id === state.me.space_id,
    onClick: () => switchSpace(s.id),
  })), 'sep', { label: 'Novo espaço', icon: 'plus', onClick: newSpace }, { label: 'Pessoas e convites', icon: 'user-plus', onClick: () => navigate('compartilhar') }];
  openMenu(anchor, items);
}

export async function switchSpace(id) {
  try {
    state.me = await api('switchSpace', { space_id: id });
    await loadSpace();
    renderShell();
    navigate('', { replace: true });
    toast(`Agora em: ${state.space.name}`);
  } catch (err) { toastError(err); }
}

function newSpace() {
  const s = openSheet({
    title: 'Novo espaço',
    body: h`<div class="stack"><p class="muted" style="margin:0">Um espaço guarda contas, cartões e lançamentos. Use um para você e outro para dividir com quem mora junto, por exemplo.</p>
      <div class="field"><label for="sp-name">Nome</label><input class="input" id="sp-name" maxlength="80" placeholder="Ex.: Casa" autofocus></div></div>`,
    foot: h`<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>Criar espaço</button>`,
  });
  s.el.querySelector('[data-ok]').onclick = (e) => busy(e.currentTarget, async () => {
    try {
      state.me = await api('createSpace', { name: s.el.querySelector('#sp-name').value });
      s.close();
      await loadSpace();
      renderShell();
      navigate('contas', { replace: true });
      toast('Espaço criado. Comece cadastrando as contas.');
    } catch (err) { toastError(err); }
  });
}

function userMenu(anchor) {
  openMenu(anchor, [
    { label: 'Ajustes', icon: 'settings', onClick: () => navigate('ajustes') },
    { label: state.privacy ? 'Mostrar valores' : 'Ocultar valores', icon: state.privacy ? 'eye' : 'eye-off', onClick: () => setPrivacy(!state.privacy) },
    'sep',
    { label: 'Sair', icon: 'log-out', onClick: logout },
  ]);
}

async function logout() {
  try { await api('logout', {}); } catch { /* segue */ }
  state.me = null;
  location.href = `${BASE}/app/entrar`;
}

function moreSheet() {
  const items = [...NAV.filter((n) => !['', 'lancamentos', 'contas'].includes(n.path)), ...NAV2, ...(state.me.user.is_admin ? [{ path: 'admin', label: 'Administração', icon: 'shield' }] : [])];
  const s = openSheet({
    title: 'Mais',
    body: h`<div class="list" style="margin:0 -22px">${items.map((it) => h`<a class="list-row" href="${BASE}/app/${it.path}" data-link data-go><span class="tile" style="background:var(--surface-2)">${ic(it.icon)}</span><span class="body"><span class="title">${it.label}</span></span>${ic('chevron-right', 'i-sm faint')}</a>`)}
      <button class="list-row" data-switch><span class="tile" style="background:var(--surface-2)">${ic('layers')}</span><span class="body"><span class="title">Trocar de espaço</span><span class="sub">${state.space?.name || ''}</span></span>${ic('chevron-right', 'i-sm faint')}</button>
      <button class="list-row" data-logout><span class="tile" style="background:var(--surface-2)">${ic('log-out')}</span><span class="body"><span class="title">Sair</span></span></button></div>`,
  });
  s.el.addEventListener('click', (e) => { if (e.target.closest('[data-go]')) s.close(); });
  s.el.querySelector('[data-switch]').onclick = (e) => { s.close(); spaceMenu($('[data-more]')); };
  s.el.querySelector('[data-logout]').onclick = logout;
}

// ── Notificacoes ──
async function refreshBadges() {
  try {
    const [n, up] = await Promise.all([api('notifications'), api('upcoming', undefined, { days: 7 })]);
    state.unread = n.unread;
    $('[data-unread]')?.toggleAttribute('hidden', !n.unread);
    const due = up.items.filter((i) => i.overdue || i.date <= state.today).length;
    $$('[data-due]').forEach((b) => { b.textContent = due; b.toggleAttribute('hidden', !due); });
  } catch { /* silencioso */ }
}
setInterval(() => { if (state.me) refreshBadges(); }, 5 * 60 * 1000);
onChange((what) => { if (what === 'data') refreshBadges(); });

async function openNotifications() {
  const s = openSheet({ title: 'Notificações', body: h`<div data-list style="margin:0 -22px">${raw('<div style="padding:20px" class="muted">Carregando…</div>')}</div>` });
  try {
    const data = await api('notifications');
    const list = s.el.querySelector('[data-list]');
    list.innerHTML = String(data.items.length ? h`${data.items.map((n) => h`<a class="list-row" href="${BASE}/app/${n.url}" data-link data-go style="${n.read ? '' : 'background:var(--accent-soft)'}">
        <span class="tile" style="background:var(--surface-2)">${ic(n.kind === 'invoice' ? 'credit-card' : 'calendar-clock')}</span>
        <span class="body"><span class="title">${n.title}</span><span class="sub">${n.body}${n.due_date ? h`<i class="sep"></i>${shortDate(n.due_date)}` : ''}</span></span></a>`)}`
      : emptyState({ icon: 'bell', title: 'Tudo em dia', text: 'Os lembretes de vencimento aparecem aqui e também por e-mail ou Telegram.' }));
    list.addEventListener('click', (e) => { if (e.target.closest('[data-go]')) s.close(); });
    if (data.unread) { await api('notificationsRead', {}); refreshBadges(); }
  } catch (err) { toastError(err); }
}

// ── Render ──
let cleanup = null;
let renderToken = 0;

async function render() {
  const path = currentPath();
  const token = ++renderToken;
  const isAuth = AUTH_ROUTES.some((p) => match(path, p));
  if (!state.me) {
    const auth = await import('./views/auth.js');
    if (token !== renderToken) return;
    auth.renderAuth(path.split('?')[0] || 'entrar', { onLogin });
    return;
  }
  if (isAuth && !path.startsWith('convite/')) { navigate('', { replace: true }); return; }
  if (path.startsWith('convite/')) { await acceptInvite(path.slice(8)); return; }
  if (!document.querySelector('.app')) renderShell();

  let route = null;
  let params = {};
  for (const r of ROUTES) { const m = match(path, r.path); if (m) { route = r; params = m; break; } }
  if (!route || (route.view === 'admin' && !state.me.user.is_admin)) { navigate('', { replace: true }); return; }
  $$('[data-nav]').forEach((a) => {
    const p = a.dataset.nav;
    a.classList.toggle('active', p === '' ? path === '' : path === p || path.startsWith(p + '/'));
  });
  $('[data-title]').textContent = route.title;
  document.title = `${route.title} · Fluxo91`;
  if (typeof cleanup === 'function') cleanup();
  cleanup = null;
  // Elemento novo a cada tela: listeners da tela anterior nao vazam.
  const old = $('#page');
  const page = old.cloneNode(false);
  page.classList.add('enter');
  old.replaceWith(page);
  window.scrollTo(0, 0);
  try {
    const mod = await VIEWS[route.view]();
    if (token !== renderToken) return;
    cleanup = await mod.render(page, { params, route, navigate, query: new URLSearchParams(location.search) });
  } catch (err) {
    console.error(err);
    page.innerHTML = String(emptyState({ icon: 'circle-alert', title: 'Não foi possível abrir esta tela', text: errorText(err), action: h`<button class="btn" data-reload>Recarregar</button>` }));
  }
}

async function acceptInvite(token) {
  try {
    state.me = await api('acceptInvite', { token });
    sessionStorage.removeItem('fx_invite');
    await loadSpace();
    document.getElementById('root').innerHTML = '';
    renderShell();
    navigate('', { replace: true });
    toast(`Você entrou no espaço “${state.space.name}”.`);
  } catch (err) {
    sessionStorage.removeItem('fx_invite');
    if (!document.querySelector('.app')) renderShell();
    navigate('', { replace: true });
    toast(errorText(err), { error: true, timeout: 7000 });
  }
}

async function onLogin(me) {
  state.me = me;
  await loadSpace();
  document.getElementById('root').innerHTML = '';
  const invite = sessionStorage.getItem('fx_invite');
  if (invite) { await acceptInvite(invite); return; }
  renderShell();
  const path = currentPath();
  navigate(AUTH_ROUTES.some((p) => match(path.split('?')[0], p)) ? '' : path, { replace: true });
}

onChange((what) => {
  // Perfil/espacos mudaram (renomear, sair, excluir): redesenha o casco e a tela atual.
  if (what === 'me' && state.me && document.querySelector('.app')) { renderShell(); render(); return; }
  if (what === 'unauthorized' && state.me) {
    state.me = null;
    toast('Sua sessão terminou. Entre de novo.');
    history.replaceState({}, '', `${BASE}/app/entrar`);
    document.getElementById('root').innerHTML = '';
    render();
  }
});

// Inicio
(async () => {
  try {
    const me = await api('me');
    if (me.user) { state.me = me; await loadSpace(); }
  } catch (err) {
    document.getElementById('boot')?.remove();
    document.getElementById('root').innerHTML = String(emptyState({ icon: 'circle-alert', title: 'Sem conexão com o servidor', text: errorText(err), action: h`<button class="btn" data-reload>Tentar de novo</button>` }));
    return;
  }
  document.getElementById('boot')?.remove();
  render();
})();

export { render, refreshBadges, emit, confirmDialog };
