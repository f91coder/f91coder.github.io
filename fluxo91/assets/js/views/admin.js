// Administracao (so o dono do produto): chave da IA, modelo, limites, bot do Telegram, rotina de lembretes e numeros.
import { api, h, ic, $, toast, toastError, errorText, busy, skeletonRows, openSheet } from '../core.js';

const MODEL_LABEL = { 'claude-opus-5-5': 'Claude Opus 5.5 (melhor leitura)', 'claude-sonnet-5-5': 'Claude Sonnet 5.5 (equilibrado)', 'claude-haiku-5-5': 'Claude Haiku 5.5 (mais barato)' };
const EFFORT_LABEL = { low: 'Baixo (rápido)', medium: 'Médio', high: 'Alto (mais cuidadoso)' };
const SOURCE_LABEL = { fluxo: 'Chave própria do Fluxo91', quosheets: 'Usando a chave do Quosheets', '': 'Não configurada' };

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca');
const adminError = (err) => (err?.code === 'invalid_token' ? 'Token do bot inválido. Copie do @BotFather (formato 123456789:ABC…).' : errorText(err));

export async function render(page) {
  page.innerHTML = String(h`<div class="page-head"><div><h2>Administração</h2><p>Configurações do Fluxo91 para todos os usuários.</p></div></div><div class="card"><div class="list">${skeletonRows(4)}</div></div>`);
  let data;
  try { data = await api('adminOverview'); } catch (err) { toastError(err); return; }

  function paint() {
    const st = data.stats;
    const cfg = data.settings;
    page.innerHTML = String(h`<div class="page-head"><div><h2>Administração</h2><p>Configurações do Fluxo91 para todos os usuários.</p></div></div>
      <div class="stat-grid" style="margin-bottom:16px">
        ${[['Usuários', st.users, 'users'], ['Espaços', `${st.spaces}${st.shared_spaces ? ` · ${st.shared_spaces} compartilhados` : ''}`, 'layers'], ['Lançamentos', st.transactions.toLocaleString('pt-BR'), 'list-ordered'],
          ['Importações', st.imports, 'file-up'], ['Telegram', `${st.telegram_users} conectados`, 'send'], ['IA no mês', `${st.ai_pages_month} pág. · US$ ${st.ai_cost_month.toFixed(2)}`, 'sparkles']]
          .map(([l, v, i]) => h`<div class="card"><div class="kpi-label">${ic(i, 'i-sm')}${l}</div><div class="kpi kpi-sm" style="margin-top:6px">${v}</div></div>`)}
      </div>
      <div class="dash">
        <div class="span-7" style="display:flex;flex-direction:column;gap:16px">
          <div class="card set-section"><div class="card-head"><div><h3>Leitura de extratos por IA</h3><p>Para PDFs que não são do Nubank (e PDFs escaneados).</p></div></div>
            <div class="set-row"><span class="txt"><b>Chave da API da Anthropic</b><small>${SOURCE_LABEL[cfg.anthropic_source] ?? cfg.anthropic_source}${cfg.anthropic_key ? h` · <span class="code">${cfg.anthropic_key}</span>` : ''}</small></span>
              <span class="ctl">${cfg.anthropic_source === 'fluxo' ? h`<button class="btn btn-sm btn-ghost" data-clear-key>Remover</button>` : ''}<button class="btn btn-sm" data-set-key>${cfg.anthropic_source === 'fluxo' ? 'Trocar' : 'Colar chave'}</button></span></div>
            <div class="set-row"><span class="txt"><b>Modelo</b><small>Se o modelo recusar, o pedido cai automaticamente para outro.</small></span>
              <span class="ctl"><select class="select" data-model>${cfg.ai_models.map((m) => h`<option value="${m}" ${m === cfg.ai_model ? 'selected' : ''}>${MODEL_LABEL[m] || m}</option>`)}</select></span></div>
            <div class="set-row"><span class="txt"><b>Esforço</b><small>Baixo já lê bem extratos; suba se notar erros.</small></span>
              <span class="ctl"><select class="select" data-effort>${Object.entries(EFFORT_LABEL).map(([k, l]) => h`<option value="${k}" ${k === cfg.ai_effort ? 'selected' : ''}>${l}</option>`)}</select></span></div>
            <div class="set-row"><span class="txt"><b>Páginas por usuário/mês</b><small>Limite de páginas lidas por IA (administradores não têm limite).</small></span>
              <span class="ctl"><input class="input num" type="number" min="0" max="100000" style="width:110px;height:38px" data-pages value="${cfg.ai_pages_month}"><button class="btn btn-sm" data-save-pages>Salvar</button></span></div>
          </div>
          <div class="card set-section"><div class="card-head"><div><h3>Bot do Telegram</h3><p>Crie no @BotFather (/newbot) e cole o token aqui. O webhook é configurado sozinho.</p></div></div>
            <div class="set-row"><span class="txt"><b>${cfg.telegram_bot ? `@${cfg.telegram_bot}` : 'Nenhum bot'}</b><small>${cfg.telegram_token ? h`Token <span class="code">${cfg.telegram_token}</span>` : 'Os usuários conectam em Ajustes → Lembretes.'}</small></span>
              <span class="ctl">${cfg.telegram_bot ? h`<button class="btn btn-sm btn-ghost" data-clear-tg>Remover</button>` : ''}<button class="btn btn-sm" data-set-tg>${cfg.telegram_bot ? 'Trocar' : 'Colar token'}</button></span></div>
          </div>
        </div>
        <div class="span-5" style="display:flex;flex-direction:column;gap:16px">
          <div class="card set-section"><div class="card-head"><div><h3>Rotina de lembretes</h3><p>Gera as contas fixas e envia os avisos (7h às 21h30).</p></div></div>
            <div class="set-row"><span class="txt"><b>Última execução</b><small>${fmtDate(data.cron.last_run)}</small></span><span class="ctl"><span class="badge ${data.cron.healthy ? 'pos' : 'warn'}">${data.cron.healthy ? 'Em dia' : 'Atrasada'}</span></span></div>
            <div class="set-row"><span class="txt"><b>Rodar agora</b><small>Útil para testar depois de mudar algo.</small></span><span class="ctl"><button class="btn btn-sm" data-cron>${ic('refresh-cw', 'i-sm')}Rodar</button></span></div>
            <div class="set-row"><span class="txt"><b>Aviso de teste</b><small>Manda um lembrete de teste para você (e-mail e Telegram).</small></span><span class="ctl"><button class="btn btn-sm" data-test>${ic('bell', 'i-sm')}Enviar</button></span></div>
          </div>
        </div>
      </div>`);
  }

  async function save(patch, message) {
    try { data = await api('adminSave', patch); paint(); toast(message); return true; } catch (err) { toast(adminError(err), { error: true }); return false; }
  }

  function askSecret({ title, label, placeholder, hint, field }) {
    const s = openSheet({
      title,
      body: h`<div class="stack"><div class="field"><label for="adm-secret">${label}</label><input class="input" id="adm-secret" autocomplete="off" spellcheck="false" placeholder="${placeholder}" autofocus></div><small class="faint">${hint}</small></div>`,
      foot: h`<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>Salvar</button>`,
    });
    $('[data-ok]', s.el).onclick = (e) => busy(e.currentTarget, async () => {
      if (await save({ [field]: $('#adm-secret', s.el).value.trim() }, 'Salvo')) s.close();
    });
  }

  page.addEventListener('change', (e) => {
    if (e.target.matches('[data-model]')) save({ ai_model: e.target.value }, 'Modelo atualizado');
    else if (e.target.matches('[data-effort]')) save({ ai_effort: e.target.value }, 'Esforço atualizado');
  });
  page.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.matches('[data-set-key]')) askSecret({ title: 'Chave da Anthropic', label: 'Chave (sk-ant-…)', placeholder: 'sk-ant-…', hint: 'Fica guardada criptografada no servidor. Crie em console.anthropic.com → API keys.', field: 'anthropic_key' });
    else if (b.matches('[data-clear-key]')) save({ anthropic_key: '' }, 'Chave removida');
    else if (b.matches('[data-set-tg]')) askSecret({ title: 'Token do bot do Telegram', label: 'Token', placeholder: '123456789:AA…', hint: 'No Telegram, fale com @BotFather, envie /newbot e copie o token que ele devolve.', field: 'telegram_token' });
    else if (b.matches('[data-clear-tg]')) save({ telegram_token: '' }, 'Bot removido');
    else if (b.matches('[data-save-pages]')) save({ ai_pages_month: +$('[data-pages]', page).value || 0 }, 'Limite atualizado');
    else if (b.matches('[data-cron]')) {
      await busy(b, async () => {
        try {
          const r = await api('adminCron', {});
          toast(r.skipped ? 'A rotina acabou de rodar.' : `Rotina ok: ${r.materialized} previstos, ${r.notifications} avisos, ${r.deliveries} envios`, { timeout: 6000 });
          data = await api('adminOverview'); paint();
        } catch (err) { toastError(err); }
      });
    } else if (b.matches('[data-test]')) {
      await busy(b, async () => {
        try {
          const r = await api('adminTest', {});
          toast(`E-mail: ${r.email ? 'enviado' : 'falhou'}${r.telegram === null ? ' · Telegram: não conectado' : ` · Telegram: ${r.telegram ? 'enviado' : 'falhou'}`}`, { error: !r.email, timeout: 6000 });
        } catch (err) { toastError(err); }
      });
    }
  });
  paint();
}
