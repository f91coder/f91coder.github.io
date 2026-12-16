// CSV de extrato: detecta separador, colunas (data, descricao, valor ou entrada/saida) e formatos brasileiros.
// Casos conhecidos: CSV da conta Nubank (Data,Valor,Identificador,Descricao), CSV do cartao Nubank
// (date,title,amount: compras positivas) e o CSV exportado pelo proprio Fluxo91.

const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

export function splitCsv(text) {
  const firstLine = text.split(/\r?\n/).find((l) => l.trim() !== '') || '';
  const counts = { ';': 0, ',': 0, '\t': 0 };
  for (const ch of firstLine) if (ch in counts) counts[ch]++;
  const sep = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows.map((r) => r.map((c) => c.trim()));
}

export function parseAmount(value) {
  let v = String(value ?? '').replace(/R\$|\s/gi, '').trim();
  if (!v) return null;
  let neg = false;
  if (/^\(.*\)$/.test(v)) { neg = true; v = v.slice(1, -1); }
  if (/^-/.test(v)) { neg = !neg; v = v.slice(1); } else if (/^\+/.test(v)) v = v.slice(1);
  if (/-$/.test(v)) { neg = !neg; v = v.slice(0, -1); }
  const lastComma = v.lastIndexOf(',');
  const lastDot = v.lastIndexOf('.');
  if (lastComma > lastDot) v = v.replace(/\./g, '').replace(',', '.');
  else v = v.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(v)) return null;
  const cents = Math.round(parseFloat(v) * 100);
  return neg ? -cents : cents;
}

export function parseDate(value) {
  const v = String(value ?? '').trim();
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return '';
}

const HEADERS = {
  date: ['data', 'date', 'dt', 'data lancamento', 'data do lancamento', 'data movimento', 'data da transacao', 'data mov'],
  description: ['descricao', 'description', 'historico', 'lancamento', 'title', 'memo', 'estabelecimento', 'detalhe', 'detalhes', 'nome'],
  amount: ['valor', 'amount', 'value', 'valor r', 'quantia', 'valor rs'],
  credit: ['entrada', 'entradas', 'credito', 'creditos', 'valor credito'],
  debit: ['saida', 'saidas', 'debito', 'debitos', 'valor debito'],
  kind: ['tipo'],
};

function findColumn(header, names) {
  const h = header.map(norm);
  for (const name of names) {
    const i = h.indexOf(name);
    if (i >= 0) return i;
  }
  for (const name of names) {
    const i = h.findIndex((c) => c.startsWith(name + ' ') || c === name);
    if (i >= 0) return i;
  }
  return -1;
}

export function parseCsv(text) {
  const table = splitCsv(text.replace(/^﻿/, ''));
  if (table.length < 2) return { ok: false, rows: [], meta: {}, error: 'empty' };
  const headerIndex = table.findIndex((r) => findColumn(r, HEADERS.date) >= 0 && (findColumn(r, HEADERS.amount) >= 0 || findColumn(r, HEADERS.credit) >= 0));
  if (headerIndex < 0) return { ok: false, rows: [], meta: {}, error: 'columns' };
  const header = table[headerIndex];
  const c = Object.fromEntries(Object.entries(HEADERS).map(([k, names]) => [k, findColumn(header, names)]));
  const h = header.map(norm).join(',');
  const nubankCard = h === 'date,title,amount';
  const rows = [];
  for (const r of table.slice(headerIndex + 1)) {
    const date = parseDate(r[c.date]);
    if (!date) continue;
    let amount = null;
    if (c.amount >= 0) amount = parseAmount(r[c.amount]);
    if ((amount === null || amount === 0) && (c.credit >= 0 || c.debit >= 0)) {
      const cr = c.credit >= 0 ? parseAmount(r[c.credit]) : null;
      const db = c.debit >= 0 ? parseAmount(r[c.debit]) : null;
      amount = cr ? Math.abs(cr) : db ? -Math.abs(db) : null;
    }
    if (!amount) continue;
    if (nubankCard) amount = -amount; // no CSV do cartao Nubank, compra e positiva
    if (c.kind >= 0 && /despesa/i.test(r[c.kind] || '') && amount > 0) amount = -amount;
    const description = (c.description >= 0 ? r[c.description] : '') || 'Lançamento';
    rows.push({ date, type: '', description: description.replace(/\s+/g, ' ').slice(0, 200), detail: '', amount });
  }
  return { ok: rows.length > 0, rows, meta: { statement_type: nubankCard ? 'credit_card' : 'checking' } };
}

/** Le bytes de texto como UTF-8 e, se houver caractere invalido, como Windows-1252 (comum em bancos). */
export function decodeText(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}
