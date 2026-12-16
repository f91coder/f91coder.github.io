// Ajustes (perfil, lembretes, Telegram, aparencia, senha, dados) e Categorias.
import {
  BASE, state, api, h, ic, $, $$, toast, toastError, emptyState, loadSpace, emit, onChange, openSheet, confirmDialog, canEdit, busy, tint,
  setTheme, setPrivacy, store, download,
} from '../core.js';

export async function render(page, ctx) {
  if (ctx.route.view === 'categories') return renderCategories(page);
  return renderSettings(page, ctx);
}

// ─────────────────────────────────────────────────────────────────────────
// Categorias
// ─────────────────────────────────────────────────────────────────────────

const CAT_ICONS = ['shopping-cart', 'utensils', 'coffee', 'pizza', 'beer', 'house', 'zap', 'wifi', 'smartphone', 'car', 'fuel', 'bus', 'train', 'bike', 'plane',
  'heart-pulse', 'pill', 'stethoscope', 'dumbbell', 'graduation-cap', 'book-open', 'ticket', 'film', 'tv', 'music', 'gamepad-2', 'shopping-bag', 'shirt',
  'scissors', 'gift', 'cake', 'baby', 'paw-print', 'dog', 'cat', 'flower-2', 'tree-pine', 'wrench', 'hammer', 'receipt', 'percent', 'landmark', 'umbrella',
  'briefcase', 'laptop', 'store', 'building-2', 'hand-coins', 'coins', 'banknote', 'piggy-bank', 'trending-up', 'rotate-ccw', 'circle-plus', 'heart',
  'globe', 'camera', 'palette', 'sprout', 'tag', 'circle-ellipsis'];
const CAT_COLORS = ['#E5484D', '#F76B15', '#FFB224', '#46A758', '#12A594', '#0090FF', '#3E63DD', '#8E4EC6', '#D6409F', '#978365', '#6F6E77', '#1A1A1A'];

function openCategoryForm(cat = null, kind = 'expense') {
  const editing = !!cat;
  const f = { name: cat?.name || '', kind: cat?.kind || kind, icon: cat?.icon || 'tag', color: cat?.color || CAT_COLORS[5], archived: !!cat?.archived };
  const s = openSheet({
    title: editing ? 'Editar categoria' : 'Nova categoria',
    body: h`<div class="stack">
      ${editing ? '' : h`<div class="segmented full" role="group" aria-label="Tipo"><button type="button" data-kind="expense" aria-pressed="${f.kind === 'expense'}">Despesa</button><button type="button" data-kind="income" aria-pressed="${f.kind === 'income'}">Receita</button></div>`}
      <div style="display:flex;gap:12px;align-items:flex-end">
        <span class="tile tile-lg" data-preview></span>
        <div class="field" style="flex:1"><label for="cat-name">Nome</label><input class="input" id="cat-name" maxlength="50" value="${f.name}" placeholder="Ex.: Academia" autofocus></div>
      </div>
      <div class="field"><span class="label">Cor</span><div class="swatches">${CAT_COLORS.map((c) => h`<button type="button" data-color="${c}" aria-label="${c}" aria-pressed="${c === f.color}" style="background:${c}"></button>`)}</div></div>
      <div class="field"><span class="label">Ícone</span><div class="icon-grid">${CAT_ICONS.map((i) => h`<button type="button" data-icon="${i}" aria-label="${i}" aria-pressed="${i === f.icon}">${ic(i)}</button>`)}</div></div>
      ${editing ? h`<div style="display:flex;align-items:center;justify-content:space-between;gap:12px"><span><b style="font-weight:550">Esconder dos formulários</b><br><small class="faint">Os lançamentos antigos continuam com ela.</small></span><label class="switch"><input type="checkbox" data-archived ${f.archived ? 'checked' : ''}><span></span></label></div>` : ''}
    </div>`,
    foot: h`${editing ? h`<button class="btn btn-ghost" data-delete style="color:var(--neg)">${ic('trash-2', 'i-sm')}Excluir</button>` : ''}<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-save>${editing ? 'Salvar' : 'Criar'}</button>`,
  });
  const el = s.el;
  const preview = () => { const p = $('[data-preview]', el); p.style.background = tint(f.color, 16); p.style.color = f.color; p.innerHTML = String(ic(f.icon)); };
  preview();
  el.addEventListener('click', (e) => {
    const k = e.target.closest('[data-kind]');
    if (k) { f.kind = k.dataset.kind; $$('[data-kind]', el).forEach((b) => b.setAttribute('aria-pressed', String(b === k))); return; }
    const c = e.target.closest('[data-color]');
    if (c) { f.color = c.dataset.color; $$('[data-color]', el).forEach((b) => b.setAttribute('aria-pressed', String(b === c))); preview(); return; }
    const i = e.target.closest('[data-icon]');
    if (i) { f.icon = i.dataset.icon; $$('[data-icon]', el).forEach((b) => b.setAttribute('aria-pressed', String(b === i))); preview(); }
  });
  $('[data-save]', el).onclick = (e) => busy(e.currentTarget, async () => {
    try {
      await api('saveCategory', { id: cat?.id, name: $('#cat-name', el).value.trim(), kind: f.kind, icon: f.icon, color: f.color, archived: $('[data-archived]', el)?.checked || false });
      s.close();
      await loadSpace(); emit('data');
      toast(editing ? 'Categoria atualizada' : 'Categoria criada');
    } catch (err) { toastError(err); }
  });
  $('[data-delete]', el)?.addEventListener('click', () => {
    const others = state.categories.filter((c) => c.kind === cat.kind && c.id !== cat.id && !c.archived);
    const d = openSheet({
      title: `Excluir “${cat.name}”?`,
      body: h`<div class="stack"><p class="muted" style="margin:0">Os lançamentos desta categoria podem ir para outra, ou ficar sem categoria.</p>
        <div class="field"><label for="cat-move">Mover lançamentos para</label><select class="select" id="cat-move"><option value="">Sem categoria</option>${others.map((c) => h`<option value="${c.id}">${c.name}</option>`)}</select></div></div>`,
      foot: h`<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-danger" data-ok>Excluir</button>`,
    });
    $('[data-ok]', d.el).onclick = (e) => busy(e.currentTarget, async () => {
      try {
        const move = $('#cat-move', d.el).value;
        await api('deleteCategory', { id: cat.id, move_to: move ? +move : null });
        d.close(); s.close();
        await loadSpace(); emit('data');
        toast('Categoria excluída');
      } catch (err) { toastError(err); }
    });
  });
}

function renderCategories(page) {
  let kind = 'expense';
  page.innerHTML = String(h`<div class="page-head"><div><h2>Categorias</h2><p>O Fluxo91 aprende com as suas escolhas e sugere a categoria nas próximas vezes.</p></div>
    <div class="actions">${canEdit() ? h`<button class="btn btn-primary" data-new>${ic('plus', 'i-sm')}Nova categoria</button>` : ''}</div></div>
    <div class="tabs-line" role="tablist"><button data-tab="expense" aria-pressed="true">Despesas</button><button data-tab="income" aria-pressed="false">Receitas</button></div>
    <div class="card"><div class="list" data-list style="padding:6px 0 8px"></div></div>`);
  const paint = () => {
    const cats = state.categories.filter((c) => c.kind === kind);
    const active = cats.filter((c) => !c.archived);
    const hidden = cats.filter((c) => c.archived);
    const row = (c) => h`<button class="list-row" data-cat="${c.id}" ${canEdit() ? '' : 'disabled'} style="${c.archived ? 'opacity:.55' : ''}"><span class="tile" style="background:${tint(c.color, 16)};color:${c.color}">${ic(c.icon)}</span>
      <span class="body"><span class="title">${c.name}</span>${c.archived ? h`<span class="sub">escondida</span>` : ''}</span>${canEdit() ? ic('chevron-right', 'i-sm faint') : ''}</button>`;
    $('[data-list]', page).innerHTML = String(cats.length ? h`${active.map(row)}${hidden.length ? h`<div class="day-head"><span>Escondidas</span></div>${hidden.map(row)}` : ''}`
      : emptyState({ icon: 'tag', title: 'Nenhuma categoria' }));
  };
  page.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) { kind = t.dataset.tab; $$('[data-tab]', page).forEach((b) => b.setAttribute('aria-pressed', String(b === t))); paint(); return; }
    if (e.target.closest('[data-new]')) { openCategoryForm(null, kind); return; }
    const c = e.target.closest('[data-cat]');
    if (c) openCategoryForm(state.categories.find((x) => x.id === +c.dataset.cat));
  });
  const off = onChange((w) => { if (w === 'space' || w === 'data') paint(); });
  paint();
  return () => off();
}

// ─────────────────────────────────────────────────────────────────────────
// Ajustes
// ─────────────────────────────────────────────────────────────────────────

const REMIND_OPTIONS = [[0, 'No dia do vencimento'], [1, '1 dia antes'], [2, '2 dias antes'], [3, '3 dias antes'], [5, '5 dias antes'], [7, '1 semana antes']];

function renderSettings(page) {
  let poll = null;
  const me = () => state.me.user;
  const theme = store.get('fx_theme') || 'system';

  function paint() {
    const u = me();
    const bot = state.me.telegram_bot;
    page.innerHTML = String(h`<div class="page-head"><div><h2>Ajustes</h2><p>Sua conta, lembretes e dados.</p></div></div>
      <div class="dash">
        <div class="span-7" style="display:flex;flex-direction:column;gap:16px">
          <div class="card set-section"><div class="card-head"><div><h3>Perfil</h3></div></div>
            <form class="card-pad stack" data-profile style="padding-top:12px">
              <div class="grid-2"><div class="field"><label for="st-name">Nome</label><input class="input" id="st-name" maxlength="120" value="${u.name}" required></div>
              <div class="field"><label for="st-email">E-mail</label><input class="input" id="st-email" value="${u.email}" disabled></div></div>
              <div><button class="btn" type="submit">Salvar nome</button></div>
            </form></div>

          <div class="card set-section"><div class="card-head"><div><h3>Lembretes de vencimento</h3><p>Contas a pagar, contas fixas e faturas de cartão.</p></div></div>
            <div class="set-row"><span class="txt"><b>Avisar</b><small>Quando mandar o primeiro aviso. No dia e se atrasar, avisamos de novo.</small></span>
              <span class="ctl"><select class="select" data-remind>${REMIND_OPTIONS.map(([v, l]) => h`<option value="${v}" ${v === u.remind_days ? 'selected' : ''}>${l}</option>`)}</select></span></div>
            <div class="set-row"><span class="txt"><b>Por e-mail</b><small>${u.email}</small></span><span class="ctl"><label class="switch"><input type="checkbox" data-notify-email ${u.notify_email ? 'checked' : ''}><span></span></label></span></div>
            <div class="set-row"><span class="txt"><b>Pelo Telegram</b><small>${u.telegram.linked ? `Conectado${u.telegram.username ? ` como @${u.telegram.username}` : ''}` : bot ? 'Receba os avisos no celular, de graça.' : 'Disponível em breve.'}</small></span>
              <span class="ctl">${u.telegram.linked ? h`<label class="switch" title="Avisos pelo Telegram"><input type="checkbox" data-notify-tg ${u.notify_telegram ? 'checked' : ''}><span></span></label><button class="btn btn-sm btn-ghost" data-tg-unlink>Desconectar</button>`
                : h`<button class="btn btn-sm" data-tg-link ${bot ? '' : 'disabled'}>${ic('send', 'i-sm')}Conectar</button>`}</span></div>
            <div class="set-row"><span class="txt"><b>No app</b><small>Sempre ativo: o sino no topo mostra o que está para vencer.</small></span><span class="ctl">${ic('bell', 'faint')}</span></div>
          </div>

          <div class="card set-section"><div class="card-head"><div><h3>Senha</h3></div></div>
            <form class="card-pad stack" data-password style="padding-top:12px">
              <div class="grid-2"><div class="field"><label for="st-cur">Senha atual</label><input class="input" id="st-cur" type="password" autocomplete="current-password" required></div>
              <div class="field"><label for="st-new">Nova senha</label><input class="input" id="st-new" type="password" autocomplete="new-password" minlength="8" required></div></div>
              <div><button class="btn" type="submit">Trocar senha</button></div>
              <small class="faint">Ao trocar, as sessões em outros aparelhos são encerradas.</small>
            </form></div>
        </div>

        <div class="span-5" style="display:flex;flex-direction:column;gap:16px">
          <div class="card set-section"><div class="card-head"><div><h3>Aparência</h3></div></div>
            <div class="set-row"><span class="txt"><b>Tema</b></span><span class="ctl"><div class="segmented" role="group" aria-label="Tema">${[['system', 'Auto'], ['light', 'Claro'], ['dark', 'Escuro']].map(([k, l]) => h`<button type="button" data-theme-opt="${k}" aria-pressed="${theme === k}">${l}</button>`)}</div></span></div>
            <div class="set-row"><span class="txt"><b>Ocultar valores</b><small>Borra os números até você passar o dedo/mouse.</small></span><span class="ctl"><label class="switch"><input type="checkbox" data-privacy ${state.privacy ? 'checked' : ''}><span></span></label></span></div>
          </div>

          <div class="card set-section"><div class="card-head"><div><h3>Seus dados</h3><p>Do espaço “${state.space.name}”.</p></div></div>
            <div class="set-row"><span class="txt"><b>Backup completo</b><small>Contas, categorias, lançamentos e contas fixas (JSON).</small></span><span class="ctl"><button class="btn btn-sm" data-export="json">${ic('download', 'i-sm')}Baixar</button></span></div>
            <div class="set-row"><span class="txt"><b>Planilha</b><small>Lançamentos em CSV, abre no Excel e no Google Planilhas.</small></span><span class="ctl"><button class="btn btn-sm" data-export="csv">${ic('download', 'i-sm')}Baixar</button></span></div>
            <div class="set-row"><span class="txt"><b>Restaurar backup</b><small>Envie o arquivo JSON na tela de importação.</small></span><span class="ctl"><a class="btn btn-sm" href="${BASE}/app/importar" data-link>${ic('upload', 'i-sm')}Importar</a></span></div>
          </div>

          <div class="card set-section"><div class="card-head"><div><h3>Conta</h3></div></div>
            <div class="set-row"><span class="txt"><b>Excluir minha conta</b><small>Espaços só seus são apagados. Nos compartilhados, os dados ficam com o grupo.</small></span><span class="ctl"><button class="btn btn-sm btn-danger" data-delete-account>Excluir</button></span></div>
          </div>
        </div>
      </div>`);
  }

  async function saveProfile(patch, message) {
    try {
      state.me = await api('updateProfile', patch);
      if (message) toast(message);
      return true;
    } catch (err) { toastError(err); return false; }
  }

  function telegramSheet(url, bot) {
    const s = openSheet({
      title: 'Conectar o Telegram',
      body: h`<div class="stack">
        <p class="muted" style="margin:0">Toque no botão, abra a conversa com <b>@${bot}</b> e toque em <b>Começar</b>. Pronto: os lembretes chegam por lá.</p>
        <a class="btn btn-primary btn-lg btn-block" href="${url}" target="_blank" rel="noopener">${ic('send', 'i-sm')}Abrir o Telegram</a>
        <div class="callout"><span class="spinner" style="width:14px;height:14px;margin-top:2px"></span><span data-tg-status>Esperando a confirmação…</span></div>
        <small class="faint">O link vale por 30 minutos. No bot, envie /proximos para ver o que vence e /desconectar para parar.</small></div>`,
      onClose: () => { clearInterval(poll); poll = null; },
    });
    const started = Date.now();
    poll = setInterval(async () => {
      if (Date.now() - started > 10 * 60 * 1000) { clearInterval(poll); return; }
      try {
        const fresh = await api('me');
        if (fresh.user?.telegram?.linked) {
          state.me = fresh;
          s.close();
          toast('Telegram conectado');
          paint();
        }
      } catch { /* tenta de novo */ }
    }, 3000);
  }

  page.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('[type=submit]');
    if (e.target.matches('[data-profile]')) {
      await busy(btn, async () => { if (await saveProfile({ name: $('#st-name', page).value.trim() }, 'Nome atualizado')) emit('me'); });
    } else if (e.target.matches('[data-password]')) {
      await busy(btn, async () => {
        try {
          await api('changePassword', { current: $('#st-cur', page).value, password: $('#st-new', page).value });
          e.target.reset();
          toast('Senha trocada');
        } catch (err) { toastError(err); }
      });
    }
  });
  page.addEventListener('change', async (e) => {
    if (e.target.matches('[data-remind]')) await saveProfile({ remind_days: +e.target.value }, 'Lembretes atualizados');
    else if (e.target.matches('[data-notify-email]')) await saveProfile({ notify_email: e.target.checked }, e.target.checked ? 'Avisos por e-mail ligados' : 'Avisos por e-mail desligados');
    else if (e.target.matches('[data-notify-tg]')) await saveProfile({ notify_telegram: e.target.checked }, e.target.checked ? 'Avisos pelo Telegram ligados' : 'Avisos pelo Telegram desligados');
    else if (e.target.matches('[data-privacy]')) setPrivacy(e.target.checked);
  });
  page.addEventListener('click', async (e) => {
    // data-theme-opt (e não data-theme): o <html> já tem data-theme e casaria com qualquer clique.
    const t = e.target.closest('[data-theme-opt]');
    if (t) { setTheme(t.dataset.themeOpt); $$('[data-theme-opt]', page).forEach((b) => b.setAttribute('aria-pressed', String(b === t))); return; }
    const ex = e.target.closest('[data-export]');
    if (ex) { download(`/php/fluxo/api.php?action=export&format=${ex.dataset.export}`); return; }
    const link = e.target.closest('[data-tg-link]');
    if (link) {
      await busy(link, async () => {
        try { const r = await api('telegramLink', {}); telegramSheet(r.url, r.bot); } catch (err) { toastError(err); }
      });
      return;
    }
    if (e.target.closest('[data-tg-unlink]')) {
      if (!(await confirmDialog({ title: 'Desconectar o Telegram?', text: 'Os lembretes deixam de chegar por lá. Você pode conectar de novo quando quiser.', confirm: 'Desconectar' }))) return;
      try { state.me = await api('telegramUnlink', {}); toast('Telegram desconectado'); paint(); } catch (err) { toastError(err); }
      return;
    }
    if (e.target.closest('[data-delete-account]')) {
      const s = openSheet({
        title: 'Excluir sua conta?',
        body: h`<div class="stack"><p class="muted" style="margin:0">Isso não pode ser desfeito. Baixe um backup antes, se quiser guardar seus dados.</p>
          <div class="field"><label for="del-pass">Confirme com sua senha</label><input class="input" id="del-pass" type="password" autocomplete="current-password"></div></div>`,
        foot: h`<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-danger" data-ok>Excluir definitivamente</button>`,
      });
      $('[data-ok]', s.el).onclick = (ev) => busy(ev.currentTarget, async () => {
        try {
          await api('deleteAccount', { password: $('#del-pass', s.el).value });
          location.href = `${BASE}/`;
        } catch (err) { toastError(err); }
      });
    }
  });
  paint();
  return () => { clearInterval(poll); };
}
