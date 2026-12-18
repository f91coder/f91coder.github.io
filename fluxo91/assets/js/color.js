// Cores de contas, cartoes e categorias: paleta, cor personalizada (seletor do sistema ou codigo) e contraste.
import { state, h, ic, $$ } from './core.js';

export const PALETTE = [
  ['#820AD1', 'Roxo'], ['#4F46E5', 'Anil'], ['#2A4CA6', 'Azul'], ['#0EA5E9', 'Azul-claro'], ['#0891B2', 'Ciano'],
  ['#0F766E', 'Verde-petróleo'], ['#21C25E', 'Verde'], ['#65A30D', 'Verde-oliva'], ['#CA8A04', 'Mostarda'], ['#EC7000', 'Laranja'],
  ['#B45309', 'Caramelo'], ['#CC092F', 'Vermelho'], ['#DB2777', 'Rosa'], ['#C026D3', 'Magenta'], ['#64748B', 'Cinza-azulado'], ['#2B2B2B', 'Grafite'],
];
const IN_PALETTE = new Set(PALETTE.map(([c]) => c));

/** "#abc", "abc", "#AABBCC" ou "aabbcc" -> "#AABBCC"; qualquer outra coisa -> null. */
export function normalizeHex(text) {
  let v = String(text || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(v)) v = v.split('').map((ch) => ch + ch).join('');
  return /^[0-9a-f]{6}$/i.test(v) ? `#${v.toUpperCase()}` : null;
}

/** Luminancia relativa (WCAG) de uma cor #RRGGBB, de 0 (preto) a 1 (branco). */
export function luminance(hex) {
  const c = normalizeHex(hex);
  if (!c) return 0;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Cor do texto sobre um fundo desta cor: escuro para cores claras (amarelo, lima), branco para as demais. */
export const inkFor = (hex) => (luminance(hex) > 0.45 ? '#141510' : '#FFFFFF');

/** Estilo do cartao visual: cor, tinta legivel e um degrade mais suave quando a cor e clara. */
export function ccStyle(color) {
  const c = normalizeHex(color) || '#2B2B2B';
  const light = luminance(c) > 0.45;
  return `--cc:${c};--cc-ink:${light ? '#141510' : '#FFFFFF'};--cc-a:${light ? '100%' : '92%'};--cc-b:${light ? '84%' : '70%'}`;
}

/** Cores personalizadas ja usadas nas contas (e a atual), para reaproveitar com um toque. As categorias
 *  ficam de fora: as padrao tem cores proprias e encheriam a lista de cores que ninguem escolheu. */
function usedColors(current) {
  const seen = new Set();
  const out = [];
  for (const c of [current, ...state.accounts.map((a) => a.color)]) {
    const n = normalizeHex(c);
    if (n && !IN_PALETTE.has(n) && !seen.has(n)) { seen.add(n); out.push(n); }
  }
  return out.slice(0, 6);
}

/** Campo de cor: paleta + cores ja usadas + cor livre (seletor do sistema) + codigo hexadecimal. */
export function colorField(value, { label = 'Cor' } = {}) {
  const cur = normalizeHex(value) || PALETTE[0][0];
  const used = usedColors(cur);
  const sw = (c, name) => h`<button type="button" class="sw" data-color="${c}" style="--sw:${c}" title="${name}" aria-label="${name}" aria-pressed="${c === cur}"></button>`;
  return h`<div class="field color-field" data-color-field>
    <div class="color-head"><span class="label">${label}</span>
      <label class="hex" title="Código da cor"><span class="sw-now" data-color-now style="--sw:${cur}"></span><input data-color-hex value="${cur}" maxlength="7" spellcheck="false" autocomplete="off" autocapitalize="characters" aria-label="Código da cor (ex.: #820AD1)"></label></div>
    <div class="swatches" data-swatches>${PALETTE.map(([c, name]) => sw(c, name))}<span class="sw sw-custom" title="Escolher qualquer cor"><input type="color" data-color-pick value="${cur.toLowerCase()}" aria-label="Escolher qualquer cor">${ic('plus', 'i-sm')}</span>${used.length ? h`<i class="sw-sep" aria-hidden="true"></i>${used.map((c) => sw(c, `Cor ${c}`))}` : ''}</div>
  </div>`;
}

/** Liga um colorField ja inserido em `root`. Retorna { get, set }; onChange recebe "#RRGGBB" a cada mudanca. */
export function bindColorField(root, onChange) {
  const field = root.querySelector('[data-color-field]');
  const hex = field.querySelector('[data-color-hex]');
  const pick = field.querySelector('[data-color-pick]');
  const custom = field.querySelector('.sw-custom');
  let color = normalizeHex(hex.value) || PALETTE[0][0];
  const paint = (c, { typing = false, silent = false } = {}) => {
    color = c;
    let known = false;
    $$('[data-color]', field).forEach((b) => { const on = b.dataset.color === c; known ||= on; b.setAttribute('aria-pressed', String(on)); });
    custom.classList.toggle('on', !known);
    custom.style.setProperty('--sw', c);
    custom.style.color = inkFor(c);
    field.querySelector('[data-color-now]').style.setProperty('--sw', c);
    if (!typing) hex.value = c;
    pick.value = c.toLowerCase();
    if (!silent) onChange?.(c);
  };
  field.querySelector('[data-swatches]').addEventListener('click', (e) => { const b = e.target.closest('[data-color]'); if (b) paint(b.dataset.color); });
  pick.addEventListener('input', () => { const c = normalizeHex(pick.value); if (c) paint(c); });
  hex.addEventListener('input', () => { const c = normalizeHex(hex.value); if (c) paint(c, { typing: true }); });
  hex.addEventListener('blur', () => { hex.value = color; });
  hex.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); hex.blur(); } });
  paint(color, { silent: true });
  return { get: () => color, set: (c) => { const n = normalizeHex(c); if (n) paint(n); } };
}
