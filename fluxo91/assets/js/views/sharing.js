// Compartilhar: pessoas do espaco, papeis, convites e os espacos da pessoa.
import {
  state, api, h, ic, $, initials, toast, toastError, skeletonRows, loadSpace, emit, openSheet, openMenu, confirmDialog, busy,
} from '../core.js';

export const ROLE = { owner: 'Dono', editor: 'Pode editar', viewer: 'Só visualizar' };
const ROLE_HINT = {
  owner: 'Tudo, inclusive convidar pessoas e excluir o espaço.',
  editor: 'Lança, importa extratos e edita contas e categorias.',
  viewer: 'Vê saldos e lançamentos, sem alterar nada.',
};

export async function render(page) {
  let data = null;
  page.innerHTML = String(h`<div class="page-head"><div><h2>Compartilhar</h2><p>Divida contas e lançamentos com quem mora com você.</p></div></div>
    <div class="dash">
      <div class="span-7" style="display:flex;flex-direction:column;gap:16px">
        <div class="card"><div class="card-head"><h3 data-space-title></h3><span class="faint" style="font-size:13px" data-count></span></div><div class="list" data-members style="padding:6px 0 8px">${skeletonRows(2)}</div></div>
        <div class="card" data-invite-card hidden></div>
      </div>
      <div class="span-5" style="display:flex;flex-direction:column;gap:16px">
        <div class="card"><div class="card-head"><h3>Seus espaços</h3><button class="link" data-new-space>${ic('plus', 'i-sm')}Novo</button></div><div class="list" data-spaces style="padding:6px 0 8px"></div></div>
        <div class="card card-pad"><h3 style="margin:0 0 10px;font-size:14.5px">Como funciona</h3>
          <p class="muted" style="margin:0 0 12px;font-size:14px">Cada espaço tem as próprias contas, cartões e categorias. Um casal pode ter um espaço <b>Casa</b> compartilhado e cada um manter o seu <b>Pessoal</b>.</p>
          <div class="stack" style="gap:10px">${Object.entries(ROLE).map(([k, l]) => h`<div style="display:flex;gap:10px;align-items:flex-start"><span class="badge ${k === 'owner' ? 'accent' : ''}" style="flex:none">${l}</span><small class="muted" style="font-size:13px">${ROLE_HINT[k]}</small></div>`)}</div>
        </div>
        <div class="card" data-space-actions></div>
      </div>
    </div>`);

  function paintSpaces() {
    $('[data-spaces]', page).innerHTML = String(h`${state.me.spaces.map((s) => h`<button class="list-row" data-switch="${s.id}">
      <span class="avatar" style="width:36px;height:36px;border-radius:11px">${initials(s.name)}</span>
      <span class="body"><span class="title">${s.name}</span><span class="sub">${ROLE[s.role]}<i class="sep"></i>${s.members > 1 ? `${s.members} pessoas` : 'só você'}</span></span>
      ${s.id === state.me.space_id ? h`<span class="badge pos">Atual</span>` : ic('chevron-right', 'i-sm faint')}</button>`)}`);
  }

  function paint() {
    const me = state.me.user;
    const owner = data.role === 'owner';
    $('[data-space-title]', page).textContent = `Pessoas em “${state.space.name}”`;
    $('[data-count]', page).textContent = `${data.members.length} ${data.members.length > 1 ? 'pessoas' : 'pessoa'}`;
    $('[data-members]', page).innerHTML = String(h`${data.members.map((m) => h`<div class="list-row">
        <span class="avatar round" style="width:36px;height:36px">${initials(m.name)}</span>
        <span class="body"><span class="title">${m.name}${m.id === me.id ? ' (você)' : ''}</span><span class="sub"><span class="ellipsis">${m.email}</span></span></span>
        ${owner && m.id !== me.id ? h`<button class="btn btn-sm" data-member="${m.id}">${ROLE[m.role]}${ic('chevron-down', 'i-sm')}</button>` : h`<span class="badge ${m.role === 'owner' ? 'accent' : ''}">${ROLE[m.role]}</span>`}
      </div>`)}
      ${data.invites.map((i) => h`<div class="list-row">
        <span class="avatar round" style="width:36px;height:36px;background:var(--surface-2)">${ic('mail', 'i-sm')}</span>
        <span class="body"><span class="title">${i.email}</span><span class="sub">Convite pendente<i class="sep"></i>${ROLE[i.role]}</span></span>
        <button class="btn btn-sm btn-ghost" data-revoke="${i.id}">Cancelar</button></div>`)}
      ${data.members.length === 1 && !data.invites.length ? h`<p class="faint" style="margin:4px 20px 10px;font-size:13.5px">${owner ? 'Só você por aqui. Convide alguém abaixo.' : ''}</p>` : ''}`);

    const inv = $('[data-invite-card]', page);
    inv.hidden = !owner;
    if (owner) {
      inv.innerHTML = String(h`<div class="card-head"><h3>Convidar alguém</h3></div><form class="card-pad stack" data-invite style="padding-top:12px">
        <p class="muted" style="margin:0;font-size:14px">A pessoa recebe um e-mail com o link. Se ainda não usa o Fluxo91, cria a conta com o mesmo e-mail e já entra no espaço.</p>
        <div class="row wrap-mobile"><div class="field" style="flex:2"><label for="inv-email">E-mail</label><input class="input" id="inv-email" type="email" required placeholder="nome@email.com" autocomplete="off"></div>
          <div class="field"><label for="inv-role">Pode</label><select class="select" id="inv-role"><option value="editor">Editar</option><option value="viewer">Só visualizar</option></select></div></div>
        <div><button class="btn btn-primary" type="submit">${ic('send', 'i-sm')}Enviar convite</button></div></form>`);
      $('[data-invite]', page).onsubmit = (e) => {
        e.preventDefault();
        const btn = e.currentTarget.querySelector('[type=submit]');
        busy(btn, async () => {
          try {
            data = await api('invite', { email: $('#inv-email', page).value.trim(), role: $('#inv-role', page).value });
            toast('Convite enviado');
            paint();
          } catch (err) { toastError(err); }
        });
      };
    }

    const acts = $('[data-space-actions]', page);
    const others = data.members.some((m) => m.role === 'owner' && m.id !== me.id);
    acts.innerHTML = String(h`<div class="card-head"><h3>Este espaço</h3></div><div class="list" style="padding:6px 0 8px">
      ${owner ? h`<button class="list-row" data-rename><span class="tile" style="background:var(--surface-2)">${ic('pencil')}</span><span class="body"><span class="title">Renomear</span><span class="sub">${state.space.name}</span></span></button>` : ''}
      ${state.me.spaces.length > 1 && (!owner || others) ? h`<button class="list-row" data-leave><span class="tile" style="background:var(--surface-2)">${ic('log-out')}</span><span class="body"><span class="title">Sair do espaço</span><span class="sub">Você deixa de ver os dados dele</span></span></button>` : ''}
      ${owner && state.me.spaces.length > 1 ? h`<button class="list-row" data-delete-space style="color:var(--neg)"><span class="tile" style="background:var(--neg-soft);color:var(--neg)">${ic('trash-2')}</span><span class="body"><span class="title">Excluir espaço</span><span class="sub">Apaga contas e lançamentos para todos</span></span></button>` : ''}
      ${state.me.spaces.length === 1 && !owner ? h`<p class="faint" style="margin:4px 20px 10px;font-size:13.5px">Este é o seu único espaço.</p>` : ''}
    </div>`);
    paintSpaces();
  }

  async function load() {
    try { data = await api('members'); paint(); } catch (err) { toastError(err); }
  }

  async function afterMe(me, message) {
    state.me = me;
    await loadSpace();
    emit('me');
    if (message) toast(message);
  }

  page.addEventListener('click', async (e) => {
    const sw = e.target.closest('[data-switch]');
    if (sw) { if (+sw.dataset.switch !== state.me.space_id) window.fxSwitchSpace(+sw.dataset.switch); return; }
    if (e.target.closest('[data-new-space]')) { window.fxNewSpace(); return; }
    const mem = e.target.closest('[data-member]');
    if (mem) {
      const uid = +mem.dataset.member;
      const m = data.members.find((x) => x.id === uid);
      openMenu(mem, [
        { header: m.name },
        ...Object.entries(ROLE).map(([k, l]) => ({ label: l, active: m.role === k, onClick: async () => { try { data = await api('changeRole', { user_id: uid, role: k }); paint(); toast('Papel atualizado'); } catch (err) { toastError(err); } } })),
        'sep',
        { label: 'Remover do espaço', icon: 'user', danger: true, onClick: async () => {
          if (!(await confirmDialog({ title: `Remover ${m.name}?`, text: 'A pessoa deixa de ver este espaço. Os lançamentos feitos por ela continuam.', confirm: 'Remover', danger: true }))) return;
          try { data = await api('removeMember', { user_id: uid }); paint(); toast('Pessoa removida'); } catch (err) { toastError(err); }
        } },
      ]);
      return;
    }
    const rv = e.target.closest('[data-revoke]');
    if (rv) { try { data = await api('revokeInvite', { id: +rv.dataset.revoke }); paint(); toast('Convite cancelado'); } catch (err) { toastError(err); } return; }
    if (e.target.closest('[data-rename]')) {
      const s = openSheet({
        title: 'Renomear espaço',
        body: h`<div class="field"><label for="sp-rename">Nome</label><input class="input" id="sp-rename" maxlength="80" value="${state.space.name}" autofocus></div>`,
        foot: h`<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>Salvar</button>`,
      });
      s.el.querySelector('[data-ok]').onclick = (ev) => busy(ev.currentTarget, async () => {
        try { const me = await api('renameSpace', { name: s.el.querySelector('#sp-rename').value }); s.close(); await afterMe(me, 'Espaço renomeado'); } catch (err) { toastError(err); }
      });
      return;
    }
    if (e.target.closest('[data-leave]')) {
      if (!(await confirmDialog({ title: `Sair de “${state.space.name}”?`, text: 'Você deixa de ver as contas e lançamentos deste espaço. Para voltar, alguém precisa convidar de novo.', confirm: 'Sair', danger: true }))) return;
      try { await afterMe(await api('leaveSpace', {}), 'Você saiu do espaço'); } catch (err) { toastError(err); }
      return;
    }
    if (e.target.closest('[data-delete-space]')) {
      if (!(await confirmDialog({ title: `Excluir “${state.space.name}”?`, text: 'Todas as contas, cartões e lançamentos deste espaço serão apagados para todas as pessoas. Não dá para desfazer.', confirm: 'Excluir espaço', danger: true }))) return;
      try { await afterMe(await api('deleteSpace', {}), 'Espaço excluído'); } catch (err) { toastError(err); }
    }
  });
  load();
}

