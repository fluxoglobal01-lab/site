import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';
const PAGINA = 'https://www.worldbank.org/en/research/commodity-markets';
const DOLAR = 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.3698/dados/ultimos/12?formato=json';
const METAIS = { Gold: 'Ouro', Silver: 'Prata' };

function abrirZip(b) {
  const arquivos = {}; const fim = b.lastIndexOf('PK\x05\x06', undefined, 'latin1');
  if (fim < 0) throw new Error('O arquivo do Banco Mundial não é uma planilha');
  for (let i = 0, p = b.readUInt32LE(fim + 16); i < b.readUInt16LE(fim + 10); i++) {
    const nome = b.toString('utf8', p + 46, p + 46 + b.readUInt16LE(p + 28)); const o = b.readUInt32LE(p + 42);
    const ini = o + 30 + b.readUInt16LE(o + 26) + b.readUInt16LE(o + 28); const dados = b.subarray(ini, ini + b.readUInt32LE(p + 20));
    const comprimido = b.readUInt16LE(p + 10) === 8;
    arquivos[nome] = () => (comprimido ? inflateRawSync(dados) : dados).toString('utf8');
    p += 46 + b.readUInt16LE(p + 28) + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return (nome) => { if (!arquivos[nome]) throw new Error(`O Banco Mundial mudou o arquivo: falta ${nome}`); return arquivos[nome](); };
}

export function lerBancoMundial(planilha) {
  const abrir = abrirZip(planilha);
  const id = abrir('xl/workbook.xml').match(/<sheet name="Monthly Prices"[^>]*r:id="(\w+)"/)?.[1];
  const rel = abrir('xl/_rels/workbook.xml.rels').match(/<Relationship [^>]*>/g)?.find((r) => r.includes(`Id="${id}"`));
  if (!id || !rel) throw new Error('O Banco Mundial mudou o arquivo: falta a aba Monthly Prices');
  const textos = [...abrir('xl/sharedStrings.xml').matchAll(/<si>(.*?)<\/si>/gs)].map((m) => [...m[1].matchAll(/<t[^>]*>([^<]*)/g)].map((t) => t[1]).join(''));
  const linhas = [...abrir(`xl/${rel.match(/Target="([^"]+)"/)[1]}`).matchAll(/<row .*?<\/row>/gs)].map(([l]) => Object.fromEntries(
    [...l.matchAll(/<c r="([A-Z]+)\d+"([^>]*)><v>([^<]*)/g)].map(([, col, attr, v]) => [col, /t="s"/.test(attr) ? textos[v] : Number(v)])));
  const nomes = linhas.findIndex((l) => Object.values(l).includes('Gold'));
  return Object.entries(METAIS).map(([en, produto]) => {
    const col = Object.keys(linhas[nomes] ?? {}).find((c) => linhas[nomes][c] === en);
    if (!col || linhas[nomes + 1][col] !== '($/troy oz)') throw new Error(`O Banco Mundial mudou o arquivo: confira a coluna ${en}`);
    return { produto, meses: linhas.filter((l) => /^\d{4}M\d\d$/.test(l.A) && l[col] > 0).map((l) => ({ mes: l.A.replace('M', '-'), usd: l[col] })) };
  });
}

export function juntarDolar(metais, dolar) {
  const porMes = new Map(dolar.map((d) => [d.data.slice(3).split('/').reverse().join('-'), Number(d.valor)]));
  return metais.map(({ produto, meses }) => {
    const l = meses.filter((m) => porMes.get(m.mes) > 0).map((m) => ({ ...m, dolar: porMes.get(m.mes) })).slice(-8);
    if (!l.length) throw new Error(`Sem mês em comum entre dólar e ${produto}`);
    return { produto, meses: l };
  });
}

async function baixar(url) {
  for (let i = 1; ; i++) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(6e4) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; } catch (e) { console.error(`Tentativa ${i}, ${url}:`, e.cause?.code ?? e.message); if (i === 3) throw e; await new Promise((ok) => setTimeout(ok, i * 1e4)); }
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arq = process.argv[2];
  const url = (await (await baixar(PAGINA)).text()).match(/https:\/\/thedocs\.worldbank\.org\/[^"'\s]*CMO-Historical-Data-Monthly\.xlsx/)?.[0];
  if (!url) throw new Error('A página do Banco Mundial não tem mais o link da planilha');
  const [planilha, dolar] = await Promise.all([baixar(url).then((r) => r.arrayBuffer()), baixar(DOLAR).then((r) => r.json())]);
  const novo = juntarDolar(lerBancoMundial(Buffer.from(planilha)), dolar);
  let antes = null; try { antes = JSON.parse(readFileSync(arq, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (antes && novo[0].meses.at(-1).mes < antes[0].meses.at(-1).mes) throw new Error('O arquivo baixado é mais antigo que o salvo');
  writeFileSync(arq, JSON.stringify(novo, null, 1) + '\n');
}
