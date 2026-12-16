// Telas de acesso: entrar, criar conta, verificar e-mail, esqueci/redefinir senha e convite.
import { BASE, api, h, ic, raw, $, errorText, toast, busy } from '../core.js';

const FLOW = raw(`<svg class="flow" viewBox="0 0 600 360" fill="none" preserveAspectRatio="none" aria-hidden="true">
  <path d="M0 280 C 120 250, 170 150, 300 170 S 470 90, 600 60" stroke="#C6F432" stroke-width="2.5"/>
  <path d="M0 300 C 140 280, 200 210, 320 215 S 480 160, 600 140" stroke="#3A3C35" stroke-width="2"/>
  <path d="M0 322 C 160 312, 230 262, 340 262 S 500 226, 600 214" stroke="#2A2B26" stroke-width="2"/>
  <circle cx="300" cy="170" r="5" fill="#C6F432"/><circle cx="600" cy="60" r="5" fill="#C6F432"/>
</svg>`);

function layout(content) {
  return h`<div class="auth">
    <aside class="auth-side">
      <a class="brand" href="${BASE}/" style="padding:0"><span class="brand-mark"><span></span></span>fluxo91</a>
      <div style="position:relative;z-index:1">
        <h2>Seu dinheiro, em ordem e no seu ritmo.</h2>
        <p>Contas, cartões e faturas no mesmo lugar. Importe o extrato do banco, revise em segundos e receba lembretes antes de cada vencimento.</p>
      </div>
      ${FLOW}
    </aside>
    <main class="auth-main"><div class="auth-card">${content}</div></main>
  </div>`;
}

const go = (path) => window.fxNavigate(path);

export function renderAuth(path, { onLogin }) {
  const root = document.getElementById('root');
  document.getElementById('boot')?.remove();
  const params = new URLSearchParams(location.search);
  const view = path.startsWith('convite/') ? 'convite' : path;
  document.title = 'Fluxo91';
  const show = (content) => { root.innerHTML = String(layout(content)); };
  const setError = (msg) => { const el = $('[data-error]'); if (el) el.textContent = msg || ''; };
  const submit = (handler) => {
    const form = $('form');
    form.onsubmit = async (e) => {
      e.preventDefault();
      setError('');
      const button = form.querySelector('button[type="submit"]');
      await busy(button, async () => {
        try { await handler(Object.fromEntries(new FormData(form))); } catch (err) {
          if (err.code === 'not_verified') { sessionStorage.setItem('fx_email', err.data.email); go('verificar'); return; }
          setError(errorText(err));
        }
      });
    };
  };

  if (view === 'criar-conta') {
    show(h`<h1>Criar conta</h1><p>Grátis para começar. Leva menos de um minuto.</p>
      <form class="stack" novalidate>
        <div class="field"><label for="f-name">Seu nome</label><input class="input" id="f-name" name="name" autocomplete="name" required autofocus></div>
        <div class="field"><label for="f-email">E-mail</label><input class="input" id="f-email" name="email" type="email" autocomplete="email" inputmode="email" required></div>
        <div class="field"><label for="f-pass">Senha</label><input class="input" id="f-pass" name="password" type="password" autocomplete="new-password" minlength="8" required><span class="hint">Pelo menos 8 caracteres.</span></div>
        <div class="form-error" data-error role="alert"></div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">Criar conta</button>
      </form>
      <p class="switch-line">Já tem conta? <a href="${BASE}/app/entrar" data-link>Entrar</a></p>`);
    submit(async (f) => {
      const r = await api('signup', { name: f.name, email: f.email, password: f.password });
      sessionStorage.setItem('fx_email', r.email);
      go('verificar');
    });
    return;
  }

  if (view === 'verificar') {
    const email = sessionStorage.getItem('fx_email') || '';
    if (!email) { go('entrar'); return; }
    show(h`<h1>Confirme seu e-mail</h1><p>Enviamos um código de 6 dígitos para <b>${email}</b>.</p>
      <form class="stack" novalidate>
        <div class="field"><label for="f-code">Código</label><input class="input code-input" id="f-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required autofocus></div>
        <div class="form-error" data-error role="alert"></div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">Confirmar</button>
      </form>
      <p class="switch-line">Não chegou? Veja o spam ou <button class="link-btn" data-resend>enviar de novo</button></p>`);
    const input = $('#f-code');
    input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 6); if (input.value.length === 6) $('form').requestSubmit(); });
    submit(async (f) => {
      const me = await api('verify', { email, code: f.code });
      sessionStorage.removeItem('fx_email');
      await onLogin(me);
    });
    $('[data-resend]').onclick = async (e) => {
      try { await api('resendCode', { email }); toast('Código reenviado.'); } catch (err) { setError(errorText(err)); }
    };
    return;
  }

  if (view === 'esqueci') {
    show(h`<h1>Esqueceu a senha?</h1><p>Mandamos um link para você criar uma nova.</p>
      <form class="stack" novalidate>
        <div class="field"><label for="f-email">E-mail da conta</label><input class="input" id="f-email" name="email" type="email" autocomplete="email" required autofocus></div>
        <div class="form-error" data-error role="alert"></div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">Enviar link</button>
      </form>
      <p class="switch-line"><a href="${BASE}/app/entrar" data-link>Voltar para o login</a></p>`);
    submit(async (f) => {
      await api('forgot', { email: f.email });
      show(h`<h1>Confira seu e-mail</h1><p>Se existir uma conta com esse e-mail, o link para criar uma nova senha chega em instantes. Ele vale por 1 hora.</p>
        <a class="btn btn-lg btn-block" href="${BASE}/app/entrar" data-link>Voltar para o login</a>`);
    });
    return;
  }

  if (view === 'redefinir') {
    const token = params.get('token') || '';
    show(h`<h1>Nova senha</h1><p>Escolha uma senha com pelo menos 8 caracteres.</p>
      <form class="stack" novalidate>
        <div class="field"><label for="f-pass">Nova senha</label><input class="input" id="f-pass" name="password" type="password" autocomplete="new-password" minlength="8" required autofocus></div>
        <div class="form-error" data-error role="alert"></div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">Salvar e entrar</button>
      </form>`);
    submit(async (f) => { await onLogin(await api('resetPassword', { token, password: f.password })); });
    return;
  }

  if (view === 'convite') {
    const token = path.slice(8);
    sessionStorage.setItem('fx_invite', token);
    show(h`<div data-invite><div class="skeleton" style="height:28px;width:70%;margin-bottom:12px"></div><div class="skeleton" style="height:14px;width:90%"></div></div>`);
    api('inviteInfo', undefined, { token }).then((info) => {
      const role = { editor: 'editar', viewer: 'acompanhar', owner: 'administrar' }[info.role] || 'participar';
      $('[data-invite]').innerHTML = String(h`<span class="badge accent" style="margin-bottom:14px">${ic('users', 'i-sm')} Convite</span>
        <h1>${info.inviter || 'Alguém'} convidou você</h1>
        <p>Para ${role} o espaço <b>${info.space}</b> no Fluxo91. Entre ou crie sua conta com o e-mail <b>${info.email_hint}</b>.</p>
        <div class="stack"><a class="btn btn-primary btn-lg btn-block" href="${BASE}/app/criar-conta" data-link>Criar conta</a>
        <a class="btn btn-lg btn-block" href="${BASE}/app/entrar" data-link>Já tenho conta</a></div>`);
    }).catch(() => {
      sessionStorage.removeItem('fx_invite');
      $('[data-invite]').innerHTML = String(h`<h1>Convite indisponível</h1><p>Ele expirou ou já foi usado. Peça um novo para quem convidou você.</p><a class="btn btn-lg btn-block" href="${BASE}/app/entrar" data-link>Entrar no Fluxo91</a>`);
    });
    return;
  }

  show(h`<h1>Entrar</h1><p>Que bom te ver de novo.</p>
    <form class="stack" novalidate>
      <div class="field"><label for="f-email">E-mail</label><input class="input" id="f-email" name="email" type="email" autocomplete="email" inputmode="email" required autofocus></div>
      <div class="field"><label for="f-pass" style="display:flex;justify-content:space-between">Senha <a href="${BASE}/app/esqueci" data-link class="faint" style="font-weight:500;text-decoration:none">Esqueci a senha</a></label>
        <input class="input" id="f-pass" name="password" type="password" autocomplete="current-password" required></div>
      <div class="form-error" data-error role="alert"></div>
      <button class="btn btn-primary btn-lg btn-block" type="submit">Entrar</button>
    </form>
    <p class="switch-line">Novo por aqui? <a href="${BASE}/app/criar-conta" data-link>Criar conta</a></p>`);
  submit(async (f) => { await onLogin(await api('login', { email: f.email, password: f.password })); });
}
