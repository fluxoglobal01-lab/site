import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const DIA = 864e5; const GUARDAR = 10;
export const CIDADES = { 1506807: [-2.43849, -54.6996], 1503606: [-4.2667, -55.9926], 1506195: [-4.10028, -54.9092], 1508050: [-4.57347, -55.9429], 1505031: [-7.14347, -55.3786], 5104104: [-9.96218, -54.9121], 5107909: [-11.8604, -55.5091], 5107925: [-12.5425, -55.7211] };
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const endereco = (d) => `https://data.inpe.br/bdc/data/prec_merge_daily/GPM/DAILY/${d.slice(0, 4)}/${d.slice(5, 7)}/MERGE_CPTEC_${d.replaceAll('-', '')}.grib2`;

export function lerChuva(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sinal16 = (o) => { const x = v.getUint16(o); return x & 0x8000 ? -(x & 0x7fff) : x; }; const sinal32 = (o) => { const x = v.getUint32(o); return x & 0x80000000 ? -(x & 0x7fffffff) : x; };
  const mudou = (o) => { throw new Error(`O INPE mudou o arquivo: ${o}`); };
  if (bytes.length < 200 || v.getUint32(0) !== 0x47524942 || bytes[7] !== 2) mudou('não é GRIB2');
  const s = {}; for (let p = 16; v.getUint32(p) !== 0x37373737; p += v.getUint32(p)) { if (v.getUint32(p) < 5) mudou('seção inválida'); s[bytes[p + 4]] = p; }
  const [ref, grade, prod, emp, mapa, dados] = [1, 3, 4, 5, 6, 7].map((n) => s[n] ?? mudou(`falta a seção ${n}`));
  if (bytes[prod + 9] !== 15 || bytes[prod + 10] !== 5) mudou('a primeira variável não é chuva');
  if (v.getUint16(emp + 9) !== 3 || bytes[emp + 22] !== 0 || bytes[mapa + 5] !== 255 || bytes[grade + 71] !== 0x40) mudou('formato dos valores');
  const total = v.getUint32(emp + 5); const base = v.getFloat32(emp + 11); const dez = 10 ** sinal16(emp + 17); const escala = 2 ** sinal16(emp + 15) / dez;
  const grupos = v.getUint32(emp + 31); const ordem = bytes[emp + 47]; const extra = bytes[emp + 48] * 8;
  let bit = (dados + 5) * 8;
  const ler = (n) => { let x = 0; for (let falta = n; falta > 0;) { const livre = 8 - bit % 8; const usa = Math.min(livre, falta); x = x * 2 ** usa + (bytes[bit >> 3] >> (livre - usa) & (1 << usa) - 1); bit += usa; falta -= usa; } return x; };
  const lista = (n) => { const l = Array.from({ length: grupos }, () => ler(n)); bit = Math.ceil(bit / 8) * 8; return l; };
  const inicio = Array.from({ length: ordem }, () => ler(extra)); const negativo = ler(1); const minimo = ler(extra - 1) * (negativo ? -1 : 1);
  const refs = lista(bytes[emp + 19]); const larguras = lista(bytes[emp + 36]).map((x) => x + bytes[emp + 35]);
  const tamanhos = lista(bytes[emp + 46]).map((x) => x * bytes[emp + 41] + v.getUint32(emp + 37)); tamanhos[grupos - 1] = v.getUint32(emp + 42);
  if (tamanhos.reduce((a, b) => a + b, 0) !== total) mudou('quantidade de pontos');
  const x = new Float64Array(total); let k = 0;
  for (let g = 0; g < grupos; g++) for (let i = 0; i < tamanhos[g]; i++) x[k++] = refs[g] + ler(larguras[g]);
  for (let i = 0; i < total; i++) x[i] = i < ordem ? inicio[i] : x[i] + minimo + (ordem === 2 ? 2 * x[i - 1] - x[i - 2] : x[i - 1]);
  const [ni, nj] = [v.getUint32(grade + 30), v.getUint32(grade + 34)]; const [lat, lon, dx, dy] = [46, 50, 63, 67].map((o) => sinal32(grade + o) / 1e6);
  const fim = iso(Date.UTC(v.getUint16(ref + 12), bytes[ref + 14] - 1, bytes[ref + 15]));
  return { fim, mm: (la, lo) => {
    const i = Math.round((lo + 360 - lon) / dx); const j = Math.round((la - lat) / dy); if (i < 0 || j < 0 || i >= ni || j >= nj) mudou('cidade fora da grade');
    const mm = base / dez + x[j * ni + i] * escala; if (!(mm >= -0.2 && mm < 700)) mudou(`chuva de ${mm} mm`); return Math.max(0, Math.round(mm * 10) / 10);
  } };
}

export async function atualizar(antes, fetch, hoje = Date.now()) {
  const dias = new Map(antes.map((d) => [d.fim, d])); const datas = Array.from({ length: GUARDAR }, (_, i) => iso(hoje - i * DIA)); let erro;
  for (const [i, d] of datas.entries()) {
    if (i > 2 && dias.has(d)) continue;
    try {
      const r = await fetch(endereco(d), { signal: AbortSignal.timeout(6e4) }); if (r.status === 404) continue; if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const c = lerChuva(new Uint8Array(await r.arrayBuffer())); if (c.fim !== d) throw new Error(`arquivo de ${c.fim}`);
      dias.set(d, { fim: d, mm: Object.fromEntries(Object.entries(CIDADES).map(([cod, p]) => [cod, c.mm(...p)])) });
    } catch (e) { erro = e; console.error(`Chuva de ${d}:`, e.cause?.code ?? e.message); }
  }
  const l = datas.map((d) => dias.get(d)).filter(Boolean).reverse(); if (!l.length) throw erro ?? new Error('O INPE não tem chuva recente');
  return l;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arq = process.argv[2]; let antes = []; try { antes = JSON.parse(readFileSync(arq, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  writeFileSync(arq, JSON.stringify(await atualizar(antes, fetch), null, 1) + '\n');
}
