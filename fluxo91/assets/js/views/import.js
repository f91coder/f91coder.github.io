// Importar extrato: PDF (Nubank exato; outros bancos por IA), OFX, CSV e backup do Fluxo91. Revisao com duplicados antes de gravar.
import {
  BASE, state, api, h, ic, raw, $, money, shortDate, toast, toastError, errorText, emptyState, skeletonRows, loadSpace, emit,
  openSheet, openMenu, confirmDialog, canEdit, accById, busy, store, KIND_ACCOUNT, ApiError, mainAccount,
} from '../core.js';
import { readPdf, pageText, lineText, textAmount } from '../parsers/pdftext.js';
import { isNubankStatement, parseNubank } from '../parsers/nubank.js';
import { isOfx, parseOfx } from '../parsers/ofx.js';
import { parseCsv, decodeText } from '../parsers/csv.js';

const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/6.5.438';
let pdfjsPromise = null;
function loadPdfJs() {
  pdfjsPromise ??= import(/* @vite-ignore */ `${PDFJS}/pdf.min.mjs`).then((m) => {
    m.GlobalWorkerOptions.workerSrc = `${PDFJS}/pdf.worker.min.mjs`;
    return m;
  }).catch((err) => { pdfjsPromise = null; throw err; });
  return pdfjsPromise;
}

const MAX_FILE = 15 * 1024 * 1024;
const MAX_SCANNED = 5 * 1024 * 1024;
const MAX_PAGES = 500; // extratos anuais do Nubank passam de 100 paginas
const MAX_AI_PAGES = 60;
const MAX_ROWS = 5000; // igual ao limite do servidor (importPrepare)
const PAGE_ROWS = 200; // a revisao mostra as linhas aos poucos (extratos anuais tem mais de mil)
const STATUS_LABEL = { review: ['Em revisão', 'warn'], done: ['Concluída', 'pos'], cancelled: ['Cancelada', ''] };
const MATCH = {
  duplicate: ['Já está no Fluxo91', 'neg'], possible_duplicate: ['Possível duplicado', 'warn'], transfer_match: ['Transferência já lançada', 'info'], new: null,
};

const toBase64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const dm = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const period = (a, b) => (a && b ? `${shortDate(a)} a ${shortDate(b)}${a.slice(0, 4) !== state.today.slice(0, 4) ? ` de ${a.slice(0, 4)}` : ''}` : '');

export async function render(page, ctx) {
  if (!canEdit()) {
    page.innerHTML = String(h`<div class="card">${emptyState({ icon: 'lock', title: 'Só para quem edita', text: 'Peça a quem é dono do espaço para mudar seu papel para “pode editar”.' })}</div>`);
    return;
  }
  if (ctx.params.id) return renderReview(page, +ctx.params.id, ctx.navigate);
  return renderStart(page, ctx);
}

// ─────────────────────────────────────────────────────────────────────────
// Envio do arquivo
// ─────────────────────────────────────────────────────────────────────────

function renderStart(page, { query, navigate }) {
  const accounts = state.accounts.filter((a) => !a.archived);
  const pre = +query.get('conta') || +store.get('fx_import_acc') || mainAccount()?.id || 0;
  const selectedId = accounts.some((a) => a.id === pre) ? pre : accounts.find((a) => a.kind !== 'credit_card')?.id || accounts[0]?.id;

  page.innerHTML = String(h`<div class="page-head"><div><h2>Importar extrato</h2><p>PDF, OFX ou CSV de qualquer banco. Você revisa tudo antes de salvar.</p></div></div>
    <div class="dash">
      <div class="span-7 card card-pad" data-main>
        ${accounts.length ? h`<div class="field" style="margin-bottom:14px"><label for="imp-acc">De qual conta ou cartão é o extrato?</label>
          <select class="select" id="imp-acc" data-acc>${accounts.map((a) => h`<option value="${a.id}" ${a.id === selectedId ? 'selected' : ''}>${a.name} · ${KIND_ACCOUNT[a.kind]}</option>`)}</select></div>
          <label class="drop" data-drop tabindex="0"><input type="file" accept=".pdf,.ofx,.qfx,.csv,.txt,.json,application/pdf,text/csv" data-file hidden>
            <span class="tile" style="display:grid;place-items:center">${ic('file-up', 'i-lg')}</span>
            <h3>Solte o arquivo aqui</h3><p>ou toque para escolher</p>
            <div class="formats"><span class="badge">PDF</span><span class="badge">OFX</span><span class="badge">CSV</span><span class="badge">Backup do Fluxo91</span></div>
          </label>
          <div data-progress hidden></div>`
        : emptyState({ icon: 'wallet', title: 'Cadastre uma conta primeiro', text: 'O extrato entra em uma conta ou cartão. Cadastre e volte aqui.', action: h`<a class="btn btn-primary" href="${BASE}/app/contas?nova=1" data-link>${ic('plus', 'i-sm')}Nova conta</a>` })}
      </div>
      <div class="span-5 card card-pad">
        <h3 style="margin:0 0 12px;font-size:15px">Como funciona</h3>
        <div class="steps">
          ${[['file-up', 'Envie o extrato', 'Do mês ou do ano inteiro. O arquivo é lido no seu navegador.'], ['scan-text', 'O Fluxo91 transcreve', 'Nubank é lido na hora; outros bancos, por IA.'], ['list-checks', 'Você revisa', 'Duplicados e transferências entre suas contas já vêm marcados.'], ['circle-check', 'Pronto', 'Categorias sugeridas e aprendidas para a próxima vez.']].map(([i, t, d]) => h`<div class="step" style="align-items:flex-start"><span class="state">${ic(i, 'i-sm')}</span><span><b style="font-weight:550;color:var(--text)">${t}</b><br><small class="faint">${d}</small></span></div>`)}
        </div>
        <div class="callout" style="margin-top:16px"><span>${ic('info', 'i-sm')}</span><span>Dica: no app do banco, procure por <b>Extrato</b> e exporte em PDF ou OFX. Para cartões, use a fatura em PDF ou CSV.</span></div>
      </div>
      <div class="span-12 card"><div class="card-head"><h3>Importações recentes</h3></div><div class="list" data-history style="padding:6px 0 8px">${skeletonRows(2)}</div></div>
    </div>`);

  const fileInput = $('[data-file]', page);
  const drop = $('[data-drop]', page);
  const accSelect = $('[data-acc]', page);
  if (drop) {
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } });
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => { const f = e.dataTransfer?.files?.[0]; if (f) handleFile(f); });
    fileInput.addEventListener('change', () => { const f = fileInput.files?.[0]; fileInput.value = ''; if (f) handleFile(f); });
    accSelect.addEventListener('change', () => store.set('fx_import_acc', accSelect.value));
  }

  // ── Progresso ──
  const progress = $('[data-progress]', page);
  let steps = [];
  function showSteps(list) {
    steps = list.map((label) => ({ label, state: '' }));
    drop.hidden = true;
    accSelect.disabled = true;
    progress.hidden = false;
    paintSteps();
  }
  function setStep(i, st, label) {
    steps.forEach((s, k) => { if (k < i && s.state !== 'done') s.state = 'done'; });
    steps[i].state = st;
    if (label) steps[i].label = label;
    paintSteps();
  }
  function paintSteps(extra = '') {
    progress.innerHTML = String(h`<div class="steps" style="padding:6px 2px">${steps.map((s) => h`<div class="step ${s.state}"><span class="state">${s.state === 'done' ? ic('check', 'i-sm') : s.state === 'active' ? raw('<span class="spinner" style="width:12px;height:12px"></span>') : ''}</span><span>${s.label}</span></div>`)}</div>${extra}`);
  }
  function resetUpload() {
    drop.hidden = false;
    accSelect.disabled = false;
    progress.hidden = true;
  }
  function failed(message) {
    paintSteps(h`<div class="callout warn" style="margin-top:14px"><span>${ic('triangle-alert', 'i-sm')}</span><span>${message}</span></div><div style="margin-top:12px"><button class="btn" data-retry>${ic('rotate-ccw', 'i-sm')}Escolher outro arquivo</button></div>`);
    $('[data-retry]', progress).onclick = resetUpload;
  }

  async function handleFile(file) {
    const account = accById(+accSelect.value);
    if (!account) return;
    if (file.size > MAX_FILE) { toast('Arquivo grande demais (máximo 15 MB).', { error: true }); return; }
    const name = file.name || 'extrato';
    const ext = (name.split('.').pop() || '').toLowerCase();
    const buf = new Uint8Array(await file.arrayBuffer());
    const isPdf = ext === 'pdf' || (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46);
    try {
      if (ext === 'json') return await restoreBackup(buf);
      let parsed;
      if (isPdf) parsed = await fromPdf(buf, name, account);
      else {
        showSteps(['Lendo o arquivo', 'Procurando duplicados']);
        setStep(0, 'active');
        const text = decodeText(buf);
        if (/^\s*\{/.test(text) && text.includes('fluxo-backup')) return await restoreBackup(buf);
        const result = isOfx(text) ? { ...parseOfx(text), source: 'ofx' } : { ...parseCsv(text), source: 'csv' };
        if (!result.ok) { failed(result.error === 'columns' ? 'Não encontramos as colunas de data e valor neste CSV. Exporte de novo com cabeçalho (Data, Descrição, Valor).' : 'Não encontramos lançamentos neste arquivo.'); return; }
        parsed = result;
      }
      if (!parsed) return;
      if (parsed.rows.length > MAX_ROWS) { failed(`Este arquivo tem ${parsed.rows.length} lançamentos, e o limite é ${MAX_ROWS} por importação. Exporte em períodos menores (por exemplo, um ano por arquivo).`); return; }
      // Fatura de cartao em conta corrente (ou o contrario): confirma antes.
      const type = parsed.meta?.statement_type;
      if ((type === 'credit_card' && account.kind !== 'credit_card') || (type === 'checking' && account.kind === 'credit_card' && parsed.source !== 'csv')) {
        const ok = await confirmDialog({
          title: type === 'credit_card' ? 'Parece uma fatura de cartão' : 'Parece um extrato de conta',
          text: `O arquivo parece ser ${type === 'credit_card' ? 'uma fatura de cartão' : 'o extrato de uma conta'}, mas você escolheu “${account.name}”. Importar mesmo assim?`,
          confirm: 'Importar mesmo assim',
        });
        if (!ok) { resetUpload(); return; }
      }
      setStep(steps.length - 1, 'active');
      const res = await api('importPrepare', {
        account_id: account.id, source: parsed.source, filename: name, bank: parsed.meta?.bank || '', rows: parsed.rows, meta: parsed.meta || {},
      });
      setStep(steps.length - 1, 'done');
      store.set('fx_import_acc', String(account.id));
      navigate(`importar/${res.import.id}`);
    } catch (err) {
      console.error(err);
      failed(err instanceof ApiError ? errorText(err) : 'Não conseguimos ler este arquivo. Se for PDF, confira se ele abre normalmente; se puder, tente o OFX ou CSV do banco.');
    }
  }

  async function fromPdf(bytes, name, account) {
    showSteps(['Abrindo o PDF', 'Transcrevendo lançamentos', 'Procurando duplicados']);
    setStep(0, 'active');
    let pdfjs;
    try { pdfjs = await loadPdfJs(); } catch { failed('Não conseguimos carregar o leitor de PDF. Verifique a conexão e tente de novo.'); return null; }
    let pdf;
    let password;
    for (;;) {
      try {
        pdf = await readPdf(pdfjs, bytes.slice(), { password, maxPages: MAX_PAGES });
        break;
      } catch (err) {
        if (err?.name !== 'PasswordException') throw err;
        password = await askPassword(err.code === 2);
        if (password === null) { resetUpload(); return null; }
      }
    }
    setStep(1, 'active');
    if (pdf.truncated) { failed(`Este PDF tem ${pdf.numPages} páginas, e o limite é ${MAX_PAGES}. Exporte o extrato em períodos menores (por exemplo, um ano por arquivo).`); return null; }
    if (isNubankStatement(pdf)) {
      const r = parseNubank(pdf);
      if (r.ok) {
        const moves = r.rows.filter((x) => !x.yield).length;
        setStep(1, 'done', `${moves} lançamentos encontrados (Nubank${pdf.numPages > 1 ? `, ${pdf.numPages} páginas` : ''})${r.sums.yield ? ' + rendimento' : ''}`);
        return { rows: r.rows.map(({ yield: _y, ...x }) => x), meta: { ...r.meta, statement_type: 'checking' }, source: 'pdf' };
      }
    }
    // Leitura por IA: ate 60 paginas por arquivo (custo e tempo); o Nubank acima e lido inteiro, sem IA.
    if (pdf.numPages > MAX_AI_PAGES) { failed(`Este PDF tem ${pdf.numPages} páginas. A leitura por IA aceita até ${MAX_AI_PAGES} páginas por arquivo: exporte períodos menores, ou use o OFX/CSV do banco.`); return null; }
    // Outros bancos: IA. Com texto, manda o texto em partes; escaneado, manda o PDF (ate 8 paginas).
    const chars = textAmount(pdf);
    if (chars < 60 * pdf.pages.length) {
      if (pdf.numPages > 8 || bytes.length > MAX_SCANNED) { failed('Este PDF parece ser uma imagem escaneada e é grande demais para ler. Envie até 8 páginas, ou use o OFX/CSV do banco.'); return null; }
      setStep(1, 'active', 'Lendo o PDF escaneado com IA…');
      const r = await api('importAi', { account_id: account.id, filename: name, part: 'documento inteiro', pdf: toBase64(bytes), pages: pdf.numPages });
      setStep(1, 'done', `${r.rows.length} lançamentos encontrados`);
      return { rows: r.rows, meta: r.meta, source: 'pdf-ai' };
    }
    const texts = pdf.pages.map(pageText);
    const chunks = [];
    let cur = null;
    texts.forEach((t, i) => {
      if (!cur || cur.pages.length >= 3 || cur.text.length + t.length > 45000) { cur = { pages: [], text: '' }; chunks.push(cur); }
      cur.pages.push(i + 1);
      cur.text += (cur.text ? '\n\n' : '') + `--- Página ${i + 1} ---\n` + t.slice(0, 50000);
    });
    const context = pdf.pages[0].lines.slice(0, 30).map((l) => lineText(l)).join('\n').slice(0, 2000);
    const results = new Array(chunks.length);
    let done = 0;
    const label = () => (chunks.length > 1 ? `Lendo com IA: parte ${Math.min(done + 1, chunks.length)} de ${chunks.length}…` : 'Lendo com IA…');
    setStep(1, 'active', label());
    const run = async (k) => {
      const c = chunks[k];
      const body = {
        account_id: account.id, filename: name, text: c.text, pages: c.pages.length, context: k ? context : '',
        part: `páginas ${c.pages[0]}${c.pages.length > 1 ? `–${c.pages[c.pages.length - 1]}` : ''} de ${pdf.numPages}`,
      };
      for (let attempt = 0; ; attempt++) {
        try { results[k] = await api('importAi', body); break; } catch (err) {
          if (attempt === 0 && ['ai_busy', 'ai_timeout', 'network', 'server_error'].includes(err.code)) continue;
          throw err;
        }
      }
      done++;
      setStep(1, 'active', label());
    };
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(2, chunks.length) }, async () => { while (next < chunks.length) await run(next++); }));
    const rows = results.flatMap((r) => r.rows);
    const metas = results.map((r) => r.meta);
    const first = (k) => metas.find((m) => m[k] !== null && m[k] !== '' && m[k] !== undefined)?.[k] ?? null;
    const meta = {
      bank: first('bank') || '', statement_type: first('statement_type') || 'other', period_start: first('period_start') || '', period_end: [...metas].reverse().find((m) => m.period_end)?.period_end || '',
      opening: metas[0]?.opening ?? null, closing: [...metas].reverse().find((m) => m.closing !== null)?.closing ?? null, total_in: first('total_in'), total_out: first('total_out'),
    };
    if (!rows.length) { failed('A IA não encontrou lançamentos neste PDF.'); return null; }
    setStep(1, 'done', `${rows.length} lançamentos encontrados${meta.bank ? ` (${meta.bank})` : ''}`);
    return { rows, meta, source: 'pdf-ai' };
  }

  function askPassword(wrong) {
    return new Promise((resolve) => {
      let done = false;
      const s = openSheet({
        title: 'PDF protegido por senha',
        body: h`<div class="stack"><p class="muted" style="margin:0">${wrong ? 'Senha incorreta. ' : ''}Muitos bancos usam os números do CPF (às vezes só os primeiros dígitos). A senha não sai do seu aparelho.</p>
          <div class="field"><label for="pdf-pass">Senha do PDF</label><input class="input" id="pdf-pass" type="password" autocomplete="off" autofocus></div></div>`,
        foot: h`<span class="grow"></span><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-ok>Abrir</button>`,
        onClose: () => { if (!done) resolve(null); },
      });
      const input = s.el.querySelector('#pdf-pass');
      setTimeout(() => input.focus(), 60);
      const ok = () => { done = true; const v = input.value; s.close(); resolve(v); };
      s.el.querySelector('[data-ok]').onclick = ok;
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    });
  }

  async function restoreBackup(buf) {
    let backup;
    try { backup = JSON.parse(decodeText(buf)); } catch { toast('Este arquivo não é um backup do Fluxo91.', { error: true }); return; }
    if (backup?.format !== 'fluxo-backup') { toast('Este arquivo não é um backup do Fluxo91.', { error: true }); return; }
    const ok = await confirmDialog({
      title: 'Restaurar backup?',
      text: `Backup de “${backup.space?.name || 'espaço'}” com ${backup.accounts?.length || 0} contas e ${backup.transactions?.length || 0} lançamentos vai entrar em “${state.space.name}”. Contas e categorias com o mesmo nome são reaproveitadas e lançamentos que já existem são ignorados.`,
      confirm: 'Restaurar',
    });
    if (!ok) return;
    try {
      const r = await api('restoreBackup', { backup });
      await loadSpace(); emit('data');
      toast(`${r.created} lançamentos restaurados${r.skipped ? ` · ${r.skipped} já existiam` : ''}`, { timeout: 6000 });
      navigate('lancamentos');
    } catch (err) { toastError(err); }
  }

  // ── Historico ──
  async function loadHistory() {
    const box = $('[data-history]', page);
    try {
      const r = await api('imports');
      if (!r.items.length) { box.innerHTML = String(h`<p class="faint" style="padding:6px 20px 10px;margin:0;font-size:14px">Nenhuma importação ainda.</p>`); return; }
      box.innerHTML = String(h`${r.items.map((it) => {
        const acc = accById(it.account_id);
        const [label, cls] = STATUS_LABEL[it.status] || [it.status, ''];
        return h`<div class="list-row" data-imp="${it.id}" data-status="${it.status}" role="button" tabindex="0">
          <span class="tile" style="background:var(--surface-2)">${ic(it.source === 'ofx' || it.source === 'csv' ? 'file-text' : it.source === 'pdf-ai' ? 'sparkles' : 'file-text')}</span>
          <span class="body"><span class="title">${it.filename || 'Extrato'}</span><span class="sub"><span class="ellipsis">${acc?.name || 'Conta removida'}</span>${it.period_start ? h`<i class="sep"></i><span>${period(it.period_start, it.period_end)}</span>` : ''}</span></span>
          <span class="amount"><span class="badge ${cls}">${label}</span><small>${it.status === 'done' ? `${it.rows_imported} de ${it.rows_total}` : `${it.rows_total} linhas`}</small></span>
          ${it.status === 'done' ? h`<button class="icon-btn" data-imp-menu="${it.id}" aria-label="Mais ações">${ic('ellipsis')}</button>` : ''}
        </div>`;
      })}`);
    } catch (err) { box.innerHTML = ''; toastError(err); }
  }
  page.addEventListener('click', (e) => {
    const menu = e.target.closest('[data-imp-menu]');
    if (menu) {
      e.stopPropagation();
      const id = +menu.dataset.impMenu;
      openMenu(menu, [{ label: 'Desfazer importação', icon: 'undo-2', danger: true, onClick: async () => {
        if (!(await confirmDialog({ title: 'Desfazer importação?', text: 'Os lançamentos criados por ela serão excluídos. Os que você já tinha continuam.', confirm: 'Desfazer', danger: true }))) return;
        try { await api('importCancel', { id, undo: true }); await loadSpace(); emit('data'); toast('Importação desfeita'); loadHistory(); } catch (err) { toastError(err); }
      } }]);
      return;
    }
    const row = e.target.closest('[data-imp]');
    if (row) navigate(`importar/${row.dataset.imp}`);
  });
  loadHistory();
}

// ─────────────────────────────────────────────────────────────────────────
// Revisao
// ─────────────────────────────────────────────────────────────────────────

async function renderReview(page, id, navigate) {
  page.innerHTML = String(h`<div class="card"><div class="list" style="padding:8px 0">${skeletonRows(6)}</div></div>`);
  let data;
  try { data = await api('importGet', undefined, { id }); } catch (err) {
    page.innerHTML = String(h`<div class="card">${emptyState({ icon: 'circle-alert', title: 'Importação não encontrada', text: errorText(err), action: h`<a class="btn" href="${BASE}/app/importar" data-link>Voltar</a>` })}</div>`);
    return;
  }
  const imp = data.import;
  const account = accById(imp.account_id);
  let rows = data.rows;
  let filter = 'all';
  let shown = PAGE_ROWS;
  const pending = new Map();
  let flushTimer = null;
  let flushing = Promise.resolve();

  const head = h`<div class="page-head"><div class="back-title"><a class="icon-btn" href="${BASE}/app/importar" data-link aria-label="Voltar">${ic('chevron-left')}</a>
    <div style="min-width:0"><h2>${imp.status === 'review' ? 'Revisar importação' : 'Importação'}</h2><p class="ellipsis">${imp.filename || 'Extrato'} · ${account?.name || 'conta removida'}${imp.period_start ? ` · ${period(imp.period_start, imp.period_end)}` : ''}</p></div></div></div>`;

  if (imp.status !== 'review') {
    const [label, cls] = STATUS_LABEL[imp.status] || [imp.status, ''];
    page.innerHTML = String(h`${head}<div class="card">${emptyState({
      icon: imp.status === 'done' ? 'circle-check' : 'circle-x', title: imp.status === 'done' ? `${imp.rows_imported} lançamentos importados` : 'Importação cancelada',
      text: imp.status === 'done' ? 'Se algo não ficou certo, você pode desfazer e importar de novo.' : '',
      action: h`<span class="badge ${cls}" style="margin-bottom:14px">${label}</span><div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">${imp.status === 'done' ? h`<button class="btn btn-danger" data-undo>${ic('undo-2', 'i-sm')}Desfazer importação</button>` : ''}<a class="btn" href="${BASE}/app/importar" data-link>Nova importação</a></div>`,
    })}</div>`);
    $('[data-undo]', page)?.addEventListener('click', async (e) => {
      if (!(await confirmDialog({ title: 'Desfazer importação?', text: 'Os lançamentos criados por ela serão excluídos.', confirm: 'Desfazer', danger: true }))) return;
      try { await api('importCancel', { id, undo: true }); await loadSpace(); emit('data'); toast('Importação desfeita'); navigate('importar', { replace: true }); } catch (err) { toastError(err); }
    });
    return;
  }

  const others = state.accounts.filter((a) => a.id !== imp.account_id && !a.archived);
  const counts = () => ({
    all: rows.length,
    new: rows.filter((r) => r.match === 'new').length,
    dup: rows.filter((r) => r.match === 'duplicate' || r.match === 'possible_duplicate' || r.match === 'transfer_match').length,
    transfer: rows.filter((r) => r.kind === 'transfer').length,
    nocat: rows.filter((r) => r.kind !== 'transfer' && !r.category_id && r.include).length,
  });
  const FILTERS = [['all', 'Todos'], ['new', 'Novos'], ['dup', 'Duplicados'], ['transfer', 'Transferências'], ['nocat', 'Sem categoria']];
  const visible = () => rows.filter((r) => filter === 'all' || (filter === 'new' && r.match === 'new') || (filter === 'dup' && r.match !== 'new')
    || (filter === 'transfer' && r.kind === 'transfer') || (filter === 'nocat' && r.kind !== 'transfer' && !r.category_id && r.include));

  // O rendimento da conta vem do resumo do extrato como uma linha a mais (entra nas somas lidas, nao nos totais do extrato).
  const yieldIn = Math.max(imp.yield || 0, 0);
  const yieldOut = Math.max(-(imp.yield || 0), 0);
  const readIn = imp.sum_in - yieldIn;
  const readOut = imp.sum_out - yieldOut;
  const checkIn = imp.total_in !== null ? imp.total_in === readIn : null;
  const checkOut = imp.total_out !== null ? imp.total_out === readOut : null;
  const finalRead = imp.opening !== null ? imp.opening + imp.sum_in - imp.sum_out : null;
  const balanceOk = finalRead !== null && imp.closing !== null ? finalRead === imp.closing : null;
  const verified = checkIn !== false && checkOut !== false && balanceOk !== false && (checkIn || checkOut || balanceOk);
  const mismatch = checkIn === false || checkOut === false || balanceOk === false;
  const dupCount = rows.filter((r) => r.match !== 'new').length;

  page.innerHTML = String(h`${head}
    <div class="stack" style="margin-bottom:14px">
      ${verified ? h`<div class="callout pos"><span>${ic('circle-check', 'i-sm')}</span><span><b>Os valores conferem com o extrato.</b> ${imp.total_in !== null ? `Entradas ${money(readIn)} · saídas ${money(readOut)}${imp.yield ? ` · rendimento ${money(imp.yield)}` : ''}${balanceOk ? ` · saldo final ${money(imp.closing)}` : ''}.` : ''}</span></div>` : ''}
      ${mismatch ? h`<div class="callout warn"><span>${ic('triangle-alert', 'i-sm')}</span><span><b>A soma não bate com o resumo do extrato.</b> ${checkIn === false ? `Entradas: ${money(readIn)} lidas, ${money(imp.total_in)} no extrato. ` : ''}${checkOut === false ? `Saídas: ${money(readOut)} lidas, ${money(imp.total_out)} no extrato. ` : ''}${balanceOk === false && checkIn !== false && checkOut !== false ? `Saldo final: ${money(finalRead)} pela soma, ${money(imp.closing)} no extrato. ` : ''}Confira antes de importar.</span></div>` : ''}
      ${dupCount ? h`<div class="callout"><span>${ic('copy', 'i-sm')}</span><span><b>${dupCount} ${dupCount > 1 ? 'lançamentos já estavam' : 'lançamento já estava'} no Fluxo91</b> e ${dupCount > 1 ? 'ficaram desmarcados' : 'ficou desmarcado'}. Marque se for mesmo outro lançamento.</span></div>` : ''}
    </div>
    <div class="chips" data-filters style="margin-bottom:12px"></div>
    <div class="card" data-list-card><div class="review-head"><label style="display:flex;align-items:center;gap:10px;font-size:13.5px;font-weight:550"><input type="checkbox" data-all style="width:18px;height:18px;accent-color:var(--text)"> Marcar todos da lista</label><span class="faint" style="font-size:13px" data-shown></span></div><div data-rows></div></div>
    <div class="review-bar"><div class="info" data-summary></div><button class="btn" data-discard>Descartar</button><button class="btn btn-primary" data-commit>Importar</button></div>`);

  function optionsFor(r) {
    const out = r.amount < 0;
    const kind = out ? 'expense' : 'income';
    const cats = state.categories.filter((c) => c.kind === kind && !c.archived);
    const value = r.kind === 'transfer' ? `t:${r.to_account_id || ''}` : r.category_id ? `c:${r.category_id}` : '';
    return h`<option value="" ${value === '' ? 'selected' : ''}>Sem categoria</option>
      <optgroup label="${out ? 'Despesa' : 'Receita'}">${cats.map((c) => h`<option value="c:${c.id}" ${value === `c:${c.id}` ? 'selected' : ''}>${c.name}</option>`)}</optgroup>
      ${others.length ? h`<optgroup label="${out ? 'Transferência para' : 'Transferência de'}">${others.map((a) => h`<option value="t:${a.id}" ${value === `t:${a.id}` ? 'selected' : ''}>${out ? '→' : '←'} ${a.name}</option>`)}</optgroup>` : ''}`;
  }

  function rowHtml(r) {
    const tag = MATCH[r.match];
    return h`<div class="review-row ${r.include ? '' : 'off'}" data-row="${r.id}">
      <input type="checkbox" data-inc ${r.include ? 'checked' : ''} aria-label="Incluir">
      <span class="date num">${dm(r.date)}</span>
      <span class="desc"><b title="${r.description}">${r.description}</b>${r.detail ? h`<small title="${r.detail}"><span class="show-mobile">${dm(r.date)} · </span>${r.detail}</small>` : h`<small class="no-detail">${dm(r.date)}</small>`}
        ${tag || r.note ? h`<span class="tags">${tag ? h`<span class="badge ${tag[1]}">${tag[0]}</span>` : ''}${r.note ? h`<span class="badge">${r.note}</span>` : ''}</span>` : ''}</span>
      <select class="select" data-cat aria-label="Categoria">${optionsFor(r)}</select>
      <span class="amt money num ${r.amount > 0 ? 'pos' : ''}">${r.amount > 0 ? '+' : '−'}${money(Math.abs(r.amount))}</span>
    </div>`;
  }

  function paintFilters() {
    const c = counts();
    $('[data-filters]', page).innerHTML = String(h`${FILTERS.filter(([k]) => k === 'all' || c[k]).map(([k, l]) => h`<button type="button" class="chip" data-filter="${k}" aria-pressed="${filter === k}">${l} <span class="faint">${c[k]}</span></button>`)}`);
  }
  const moreButton = (left) => h`<div class="review-more" style="padding:12px;text-align:center"><button type="button" class="btn" data-show-more>${ic('chevron-down', 'i-sm')}Mostrar mais ${Math.min(left, PAGE_ROWS)} <span class="faint">de ${left}</span></button></div>`;
  function paintRows() {
    const list = visible();
    shown = Math.max(PAGE_ROWS, Math.min(shown, list.length));
    $('[data-rows]', page).innerHTML = String(list.length ? h`${list.slice(0, shown).map(rowHtml)}${list.length > shown ? moreButton(list.length - shown) : ''}` : emptyState({ icon: 'inbox', title: 'Nada neste filtro' }));
    $('[data-shown]', page).textContent = `${list.length} ${list.length === 1 ? 'linha' : 'linhas'}`;
    const all = $('[data-all]', page);
    all.checked = list.length > 0 && list.every((r) => r.include);
    all.indeterminate = !all.checked && list.some((r) => r.include);
  }
  function paintSummary() {
    const inc = rows.filter((r) => r.include);
    const sIn = inc.filter((r) => r.amount > 0).reduce((s, r) => s + r.amount, 0);
    const sOut = inc.filter((r) => r.amount < 0).reduce((s, r) => s - r.amount, 0);
    $('[data-summary]', page).innerHTML = String(h`<b>${inc.length} de ${rows.length}</b> serão importados<br><span class="money num pos">+${money(sIn)}</span> · <span class="money num">−${money(sOut)}</span>`);
    const btn = $('[data-commit]', page);
    btn.textContent = inc.length ? `Importar ${inc.length}` : 'Importar';
    btn.disabled = !inc.length;
  }
  const paint = () => { paintFilters(); paintRows(); paintSummary(); };

  function queue(row, change) {
    Object.assign(row, change);
    pending.set(row.id, { ...(pending.get(row.id) || {}), id: row.id, ...change });
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 500);
  }
  function flush() {
    clearTimeout(flushTimer);
    if (!pending.size) return flushing;
    const batch = [...pending.values()];
    pending.clear();
    flushing = flushing.then(() => api('importUpdate', { id, rows: batch })).catch((err) => { toastError(err); });
    return flushing;
  }

  page.addEventListener('change', (e) => {
    const el = e.target.closest('[data-row]');
    if (e.target.matches('[data-all]')) {
      const on = e.target.checked;
      for (const r of visible()) if (r.include !== on) queue(r, { include: on });
      paintRows(); paintSummary(); paintFilters();
      return;
    }
    if (!el) return;
    const r = rows.find((x) => x.id === +el.dataset.row);
    if (e.target.matches('[data-inc]')) {
      queue(r, { include: e.target.checked });
      el.classList.toggle('off', !e.target.checked);
      paintSummary(); paintFilters();
      const all = $('[data-all]', page); const list = visible();
      all.checked = list.every((x) => x.include); all.indeterminate = !all.checked && list.some((x) => x.include);
    } else if (e.target.matches('[data-cat]')) {
      const v = e.target.value;
      const kindBase = r.amount < 0 ? 'expense' : 'income';
      if (v.startsWith('t:')) queue(r, { kind: 'transfer', to_account_id: +v.slice(2), category_id: null, incoming: r.amount > 0 });
      else queue(r, { kind: kindBase, category_id: v ? +v.slice(2) : null, to_account_id: null });
      // Mesmo estabelecimento sem categoria: aplica junto (economiza cliques).
      if (v.startsWith('c:')) {
        const key = r.description.toLowerCase().replace(/\d+/g, '').trim();
        const same = rows.filter((x) => x !== r && x.include && x.kind === kindBase && !x.category_id && x.description.toLowerCase().replace(/\d+/g, '').trim() === key);
        if (same.length) {
          same.forEach((x) => queue(x, { category_id: +v.slice(2) }));
          toast(`Categoria aplicada também a ${same.length} ${same.length > 1 ? 'lançamentos iguais' : 'lançamento igual'}`);
          paintRows();
        }
      }
      paintFilters();
    }
  });
  page.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-filter]');
    if (f) { filter = f.dataset.filter; shown = PAGE_ROWS; paintFilters(); paintRows(); return; }
    const more = e.target.closest('[data-show-more]');
    if (more) {
      const list = visible();
      const next = list.slice(shown, shown + PAGE_ROWS);
      shown += next.length;
      const box = more.closest('.review-more');
      box.insertAdjacentHTML('beforebegin', String(h`${next.map(rowHtml)}`));
      if (list.length > shown) box.outerHTML = String(moreButton(list.length - shown));
      else box.remove();
      return;
    }
    if (e.target.closest('[data-discard]')) {
      if (!(await confirmDialog({ title: 'Descartar importação?', text: 'Nada deste arquivo será gravado.', confirm: 'Descartar', danger: true }))) return;
      try { clearTimeout(flushTimer); pending.clear(); await flushing.catch(() => {}); await api('importCancel', { id }); toast('Importação descartada'); navigate('importar', { replace: true }); } catch (err) { toastError(err); }
      return;
    }
    const commit = e.target.closest('[data-commit]');
    if (commit) {
      await busy(commit, async () => {
        try {
          await flush();
          const r = await api('importCommit', { id });
          await loadSpace();
          emit('data');
          state.month = (imp.period_end || state.today).slice(0, 7);
          toast(`${r.created} ${r.created === 1 ? 'lançamento importado' : 'lançamentos importados'}`, { timeout: 6000 });
          const acc = accById(imp.account_id);
          navigate(acc ? `${acc.kind === 'credit_card' ? 'cartoes' : 'contas'}/${acc.id}` : 'lancamentos', { replace: true });
        } catch (err) { toastError(err); }
      });
      paintSummary();
    }
  });
  paint();
  return () => { flush(); };
}
