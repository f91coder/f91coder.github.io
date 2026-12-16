// OFX (extrato que quase todo banco exporta): SGML (v1) ou XML (v2).

export function isOfx(text) {
  return /OFXHEADER|<OFX>/i.test(text.slice(0, 2000));
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}>\\s*([^<\\r\\n]*)`, 'i'));
  return m ? m[1].trim() : '';
}

function ofxDate(value) {
  const m = String(value).match(/^(\d{4})(\d{2})(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

function ofxAmount(value) {
  const v = String(value).trim().replace(/\s/g, '');
  if (!v) return null;
  const normalized = v.includes(',') && !v.includes('.') ? v.replace(',', '.') : v.replace(/,/g, '');
  const n = Number(normalized);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

export function parseOfx(text) {
  const blocks = text.split(/<STMTTRN>/i).slice(1).map((b) => b.split(/<\/STMTTRN>/i)[0]);
  const rows = [];
  for (const b of blocks) {
    const amount = ofxAmount(tag(b, 'TRNAMT'));
    const date = ofxDate(tag(b, 'DTPOSTED'));
    if (!amount || !date) continue;
    const memo = tag(b, 'MEMO');
    const name = tag(b, 'NAME');
    const description = (name && memo && !memo.includes(name) ? `${name} ${memo}` : memo || name).replace(/\s+/g, ' ').trim();
    rows.push({ date, type: tag(b, 'TRNTYPE'), description: description || tag(b, 'TRNTYPE') || 'Lançamento', detail: tag(b, 'CHECKNUM') ? `Doc. ${tag(b, 'CHECKNUM')}` : '', amount });
  }
  const ledger = text.match(/<LEDGERBAL>([\s\S]*?)(<\/LEDGERBAL>|<AVAILBAL>|$)/i);
  const isCard = /<CCSTMTRS>|<CCACCTFROM>/i.test(text);
  return {
    ok: rows.length > 0,
    rows,
    meta: {
      bank: tag(text, 'ORG') || (tag(text, 'BANKID') ? `Banco ${tag(text, 'BANKID')}` : ''),
      account: tag(text, 'ACCTID'),
      period_start: ofxDate(tag(text, 'DTSTART')),
      period_end: ofxDate(tag(text, 'DTEND')),
      closing: ledger ? ofxAmount(tag(ledger[1], 'BALAMT')) : null,
      statement_type: isCard ? 'credit_card' : 'checking',
    },
  };
}
