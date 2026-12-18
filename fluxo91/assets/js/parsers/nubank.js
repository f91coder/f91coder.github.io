// Extrato da conta Nubank (PDF): leitura exata, sem IA.
// Layout: data na margem (02 NOV 2026), grupos "Total de entradas"/"Total de saidas" definem o sinal,
// linhas com tipo + descricao + valor; tipo e descricao podem quebrar em varias linhas (inclusive entre paginas).
// Confere a soma com o resumo do proprio extrato (entradas, saidas, rendimento e saldo final) e com o total de cada dia.
// Funciona com os extratos mensais e com os anuais (centenas de paginas), de 2019 ate hoje.

import { lineText, parseBRL } from './pdftext.js';

const MONTHS = { JAN: '01', FEV: '02', MAR: '03', ABR: '04', MAI: '05', JUN: '06', JUL: '07', AGO: '08', SET: '09', OUT: '10', NOV: '11', DEZ: '12' };
const MONTHS_LONG = { JANEIRO: '01', FEVEREIRO: '02', 'MARÇO': '03', MARCO: '03', ABRIL: '04', MAIO: '05', JUNHO: '06', JULHO: '07', AGOSTO: '08', SETEMBRO: '09', OUTUBRO: '10', NOVEMBRO: '11', DEZEMBRO: '12' };

export function isNubankStatement(pdf) {
  const first = pdf.pages[0];
  if (!first) return false;
  const all = pdf.pages.slice(0, 2).flatMap((p) => p.lines.map((l) => lineText(l))).join('\n');
  return /nubank\.com\.br|Nu Pagamentos/i.test(pdf.pages.map((p) => p.lines.map((l) => lineText(l)).join(' ')).join(' '))
    && /VALORES EM R\$/.test(all) && /Movimenta[cç][oõ]es/.test(all);
}

function joinParts(parts) {
  let out = '';
  for (const part of parts) {
    if (!out) { out = part; continue; }
    const glue = (/\d$/.test(out) && /^\//.test(part)) || (/\d-$/.test(out) && /^\d/.test(part)) || /\/$/.test(out) ? '' : ' ';
    out += glue + part;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** "12.345.678 MARIA EXEMPLO - 12.345.678/0001-90 - NU PAGAMENTOS ..." -> nome + detalhe. */
function splitCounterparty(text) {
  if (!text) return { name: '', detail: '' };
  const segments = text.split(' - ');
  const name = segments[0].replace(/^[\d.\/•-]+\s+/, '').trim();
  return { name: name || segments[0], detail: segments.slice(1).join(' - ').trim() };
}

const br = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

/**
 * @param {{pages: Array}} pdf saida de readPdf
 * @param {{trace?: (msg: string) => void}} [opts] trace: recebe as linhas do corpo que nao viraram lancamento (so para testes)
 */
export function parseNubank(pdf, { trace } = {}) {
  const W = pdf.pages[0].width;
  const col = (x) => (x < 0.17 * W ? 'date' : x < 0.40 * W ? 'type' : 'desc');
  const meta = { bank: 'Nubank', holder: '', account: '', period_start: '', period_end: '', opening: null, closing: null, total_in: null, total_out: null, yield: null };
  const rows = [];
  const days = []; // um grupo por "Total de entradas/saidas" de cada dia: { date, sign, total, sum }
  let inBody = false;
  let ended = false;
  let date = null;
  let sign = null;
  let group = null;
  let current = null;
  let skipped = 0;

  const flush = () => {
    if (!current) return;
    const full = joinParts(current.parts);
    const type = joinParts(current.typeParts);
    const { name, detail } = splitCounterparty(full);
    rows.push({ date: current.date, type, description: name || type, detail, amount: current.amount });
    current = null;
  };

  for (const page of pdf.pages) {
    const valores = page.lines.find((l) => /VALORES EM R\$/.test(lineText(l)));
    const footer = page.lines.find((l) => /^(Tem alguma d[uú]vida|O saldo l[ií]quido corresponde)/.test(lineText(l)));
    const top = valores ? valores.y - 3 : page.height;
    const bottom = footer ? footer.y + 3 : 0;

    // Cabecalho: titular, conta e periodo (iguais em todas as paginas; le da primeira).
    if (page.number === 1) {
      for (const l of page.lines) {
        const t = lineText(l);
        const period = t.match(/(\d{2}) DE ([A-ZÇ]+) DE (\d{4}) a (\d{2}) DE ([A-ZÇ]+) DE (\d{4})/);
        if (period) {
          meta.period_start = `${period[3]}-${MONTHS_LONG[period[2]] || '01'}-${period[1]}`;
          meta.period_end = `${period[6]}-${MONTHS_LONG[period[5]] || '12'}-${period[4]}`;
        }
        if (l.y > top && !meta.holder && !/CPF|Ag[eê]ncia|^\d/.test(t)) meta.holder = t;
        if (l.y > top && /^\d{5,}-\d$/.test(t)) meta.account = t;
      }
    }

    for (const line of page.lines) {
      if (ended || line.y >= top || line.y <= bottom) continue;
      const cells = { date: [], type: [], desc: [] };
      let amount = null;
      let descX = null;
      for (const it of line.items) {
        const value = it.x > 0.78 * W ? parseBRL(it.str) : null;
        if (value !== null) amount = value;
        else {
          const c = col(it.x);
          cells[c].push(it.str);
          if (c === 'desc' && descX === null) descX = it.x;
        }
      }
      const dateText = cells.date.join(' ');
      const typeText = cells.type.join(' ');
      const descText = cells.desc.join(' ');

      if (!inBody) {
        // Resumo antes de "Movimentacoes".
        const label = (typeText + ' ' + descText).trim();
        if (amount !== null) {
          if (/^Saldo inicial/i.test(label)) meta.opening = amount;
          else if (/^Rendimento l[ií]quido/i.test(label)) meta.yield = amount;
          else if (/^Total de entradas/i.test(label)) meta.total_in = Math.abs(amount);
          else if (/^Total de sa[ií]das/i.test(label)) meta.total_out = Math.abs(amount);
          else if (/^Saldo final do per[ií]odo/i.test(label)) meta.closing = amount;
        }
        if (/^Movimenta[cç][oõ]es/.test(dateText)) inBody = true;
        continue;
      }

      // Aviso final do extrato: daqui para frente so ha textos institucionais.
      if (/^(O saldo l[ií]quido corresponde|N[aã]o nos responsabilizamos|Nu Financeira S\.A\.)/.test(dateText)) { ended = true; continue; }
      const d = dateText.match(/^(\d{2}) ([A-Z]{3}) (\d{4})$/);
      if (d && MONTHS[d[2]]) date = `${d[3]}-${MONTHS[d[2]]}-${d[1]}`;
      const groupSign = /^Total de entradas/i.test(typeText) ? 1 : /^Total de sa[ií]das/i.test(typeText) ? -1 : 0;
      if (groupSign) {
        flush();
        sign = groupSign;
        group = { date, sign, total: amount === null ? null : Math.abs(amount), sum: 0 };
        days.push(group);
        continue;
      }

      if (typeText && amount !== null && date && sign !== null) {
        flush();
        current = { date, typeParts: [typeText], parts: descText ? [descText] : [], descX, amount: sign * Math.abs(amount) };
        if (group) group.sum += Math.abs(amount);
      } else if (current && amount === null && !d && (typeText || descText)) {
        // Continuacao (pode vir no topo da pagina seguinte): o tipo quebra na coluna do tipo
        // ("Valor adicionado na conta por" / "cartão de crédito") e a descricao, alinhada, na coluna dela.
        let used = false;
        if (typeText) { current.typeParts.push(typeText); used = true; }
        if (descText && current.descX !== null && Math.abs(descX - current.descX) <= 20) { current.parts.push(descText); used = true; }
        if (!used || (descText && !current.parts.includes(descText))) { skipped++; trace?.(`p${page.number}: ${lineText(line)}`); }
      } else if (dateText || typeText || descText) {
        if (!d) { skipped++; trace?.(`p${page.number}: ${lineText(line)}`); }
      }
    }
  }
  flush();

  // Rendimento da conta: o extrato so traz o total do periodo (nao lista dia a dia), mas ele entra no saldo.
  // Vira um lancamento no ultimo dia do periodo, para o saldo no Fluxo91 bater com o do banco.
  const yieldDate = meta.period_end || rows[rows.length - 1]?.date || '';
  if (meta.yield && yieldDate) {
    rows.push({
      date: yieldDate, type: 'Rendimento líquido', description: 'Rendimento da conta',
      detail: `Rendimento líquido de ${br(meta.period_start) || 'início'} a ${br(yieldDate)}, do resumo do extrato`, amount: meta.yield, yield: true,
    });
  }

  const moves = rows.filter((r) => !r.yield);
  const sumIn = moves.filter((r) => r.amount > 0).reduce((s, r) => s + r.amount, 0);
  const sumOut = moves.filter((r) => r.amount < 0).reduce((s, r) => s - r.amount, 0);
  const badDays = days.filter((g) => g.total !== null && g.total !== g.sum).map((g) => ({ date: g.date, sign: g.sign, total: g.total, sum: g.sum }));
  const checks = {
    total_in: meta.total_in === null ? null : meta.total_in === sumIn,
    total_out: meta.total_out === null ? null : meta.total_out === sumOut,
    balance: meta.opening === null || meta.closing === null ? null : meta.opening + (meta.yield || 0) + sumIn - sumOut === meta.closing,
    days: days.length ? badDays.length === 0 : null,
  };
  const verified = checks.total_in !== false && checks.total_out !== false && checks.balance !== false && checks.days !== false && Boolean(checks.total_in || checks.total_out);
  return { ok: moves.length > 0, verified, rows, meta, checks, bad_days: badDays, skipped, sums: { in: sumIn, out: sumOut, yield: meta.yield || 0 } };
}
