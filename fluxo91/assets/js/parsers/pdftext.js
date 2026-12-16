// Texto de PDF com posicao (pdf.js): paginas -> linhas -> pedacos {x, end, str, bold}.
// Recebe a biblioteca pdf.js como parametro para funcionar igual no navegador e nos testes em Node.

if (!Promise.withResolvers) {
  // pdf.js 6 usa Promise.withResolvers (iOS < 17.4 e navegadores antigos nao tem).
  Promise.withResolvers = function () {
    let resolve, reject;
    const promise = new Promise((a, b) => { resolve = a; reject = b; });
    return { promise, resolve, reject };
  };
}

export async function readPdf(pdfjs, data, { maxPages = 60, password } = {}) {
  const doc = await pdfjs.getDocument({ data, password, disableFontFace: true, isEvalSupported: false, verbosity: 0 }).promise;
  const pages = [];
  const count = Math.min(doc.numPages, maxPages);
  for (let p = 1; p <= count; p++) {
    const page = await doc.getPage(p);
    const { width, height } = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items = content.items
      .filter((it) => it.str && it.str.trim() !== '')
      .map((it) => {
        const font = (content.styles[it.fontName]?.fontFamily || '') + ' ' + it.fontName;
        return { x: it.transform[4], y: it.transform[5], end: it.transform[4] + it.width, str: it.str.replace(/\s+/g, ' ').trim(), bold: /bold|black|semibold|f3$/i.test(font) };
      });
    pages.push({ number: p, width, height, lines: groupLines(items) });
  }
  return { pages, numPages: doc.numPages, truncated: doc.numPages > count };
}

/** Agrupa pedacos com a mesma altura (tolerancia de 2,5 pt) em linhas, de cima para baixo. */
export function groupLines(items) {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of sorted) {
    const line = lines.find((l) => Math.abs(l.y - it.y) <= 2.5);
    if (line) line.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  for (const l of lines) l.items.sort((a, b) => a.x - b.x);
  return lines.sort((a, b) => b.y - a.y);
}

/** Texto da linha; pedacos distantes viram colunas separadas por " | " (ajuda a IA a ler tabelas). */
export function lineText(line, gap = 18) {
  let out = '';
  let prevEnd = null;
  for (const it of line.items) {
    if (prevEnd !== null) out += it.x - prevEnd > gap ? ' | ' : ' ';
    out += it.str;
    prevEnd = it.end;
  }
  return out;
}

export function pageText(page) {
  return page.lines.map((l) => lineText(l)).join('\n');
}

/** Quantos caracteres uteis o PDF tem (PDF escaneado tem quase nada). */
export function textAmount(pdf) {
  return pdf.pages.reduce((n, p) => n + p.lines.reduce((m, l) => m + l.items.reduce((k, it) => k + it.str.length, 0), 0), 0);
}

/** "1.234,56" / "- 2.588,02" / "+13.467,83" -> centavos (com sinal). null se nao for valor. */
export function parseBRL(text) {
  const t = String(text).replace(/R\$\s?/g, '').replace(/\s+/g, '').trim();
  const m = t.match(/^([+-]?)(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})$/);
  if (!m) return null;
  const cents = parseInt(m[2].replace(/\./g, ''), 10) * 100 + parseInt(m[3], 10);
  return m[1] === '-' ? -cents : cents;
}
