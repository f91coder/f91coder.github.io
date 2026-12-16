// Extrato da conta Nubank (PDF): leitura exata, sem IA.
// Layout: data na margem (02 NOV 2026), grupos "Total de entradas"/"Total de saidas" definem o sinal,
// linhas com tipo + descricao + valor, descricoes quebradas em varias linhas (inclusive entre paginas).
// Confere a soma com o resumo do proprio extrato (entradas, saidas e saldo final).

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

export function parseNubank(pdf) {
  const W = pdf.pages[0].width;
  const col = (x) => (x < 0.17 * W ? 'date' : x < 0.40 * W ? 'type' : 'desc');
  const meta = { bank: 'Nubank', holder: '', account: '', period_start: '', period_end: '', opening: null, closing: null, total_in: null, total_out: null };
  const rows = [];
  let inBody = false;
  let ended = false;
  let date = null;
  let sign = null;
  let current = null;

  const flush = () => {
    if (!current) return;
    const full = joinParts(current.parts);
    const { name, detail } = splitCounterparty(full);
    rows.push({ date: current.date, type: current.type, description: name || current.type, detail, amount: current.amount });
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
      if (/^Total de entradas/i.test(typeText)) { flush(); sign = 1; continue; }
      if (/^Total de sa[ií]das/i.test(typeText)) { flush(); sign = -1; continue; }

      if (typeText && amount !== null && date && sign !== null) {
        flush();
        current = { date, type: typeText, parts: descText ? [descText] : [], descX, amount: sign * Math.abs(amount) };
      } else if (!typeText && amount === null && descText && current && current.descX !== null && Math.abs(descX - current.descX) <= 20) {
        // Continuacao da descricao (pode vir no topo da pagina seguinte), alinhada com a coluna da descricao.
        current.parts.push(descText);
      }
    }
  }
  flush();

  const sumIn = rows.filter((r) => r.amount > 0).reduce((s, r) => s + r.amount, 0);
  const sumOut = rows.filter((r) => r.amount < 0).reduce((s, r) => s - r.amount, 0);
  const checks = {
    total_in: meta.total_in === null ? null : meta.total_in === sumIn,
    total_out: meta.total_out === null ? null : meta.total_out === sumOut,
    balance: meta.opening === null || meta.closing === null ? null : meta.opening + sumIn - sumOut === meta.closing,
  };
  const verified = checks.total_in !== false && checks.total_out !== false && checks.balance !== false && (checks.total_in || checks.total_out);
  return { ok: rows.length > 0, verified, rows, meta, checks, sums: { in: sumIn, out: sumOut } };
}
