// O arquivo da Conab só tem o ano corrente, por isso juntamos com o que já foi salvo.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const URL_CONAB = 'https://portaldeinformacoes.conab.gov.br/downloads/arquivos/PrecosSemanalRegiaoImediata.txt';
const PRODUTOS = { 4744: 'Soja', 4742: 'Milho' };
const REGIOES = { 150015: 'Santarém (PA)', 510007: 'Sinop (MT)', 510008: 'Sorriso (MT)', 150007: 'Paragominas (PA)', 150012: 'Redenção (PA)', 510001: 'Cuiabá (MT)', 510015: 'Água Boa (MT)', 510016: 'Rondonópolis (MT)', 510017: 'Primavera do Leste (MT)' };
const iso = (d) => d.trim().split('-').reverse().join('-');

export function lerConab(texto) {
  const [cab, ...linhas] = texto.split(/\r?\n/); const col = cab.split(';').map((x) => x.trim());
  const usar = ['id_produto', 'cod_ibge', 'data_inicial_final_semana', 'nivel_comercializacao', 'vlr_unidade_medida', 'unidade_medida', 'vlr_produto_kg'].map((n) => { const i = col.indexOf(n); if (i < 0) throw new Error(`A Conab mudou o arquivo: falta a coluna ${n}`); return i; });
  const lidas = [];
  for (const l of linhas) {
    const c = l.split(';'); const [id, cod, semana, nivel, valor, unidade, kg] = usar.map((i) => (c[i] ?? '').trim());
    if (!PRODUTOS[id] || !REGIOES[cod] || !/PRODUTOR/.test(nivel)) continue;
    const v = Number(valor); const datas = semana.match(/^(\d\d-\d\d-\d{4}) - (\d\d-\d\d-\d{4})$/);
    if (!datas || unidade !== '60 kg' || !(v > 0) || !(Math.abs(v / 60 - Number(kg.replace(',', '.'))) <= 0.0101)) { console.error('Linha ignorada:', l.replace(/ +;/g, ';')); continue; }
    lidas.push({ produto: PRODUTOS[id], regiao: REGIOES[cod], inicio: iso(datas[1]), fim: iso(datas[2]), valor: v });
  }
  return lidas;
}
export function juntar(antes, lidas) {
  return Object.values(PRODUTOS).flatMap((produto) => Object.values(REGIOES).map((regiao) => {
    const e = (x) => x.produto === produto && x.regiao === regiao;
    const s = new Map([...(antes.find(e)?.semanas ?? []), ...lidas.filter(e)].map(({ inicio, fim, valor }) => [inicio, { inicio, fim, valor }]));
    return { produto, regiao, semanas: [...s.values()].sort((a, b) => a.inicio.localeCompare(b.inicio)).slice(-8) };
  }));
}
async function baixar() {
  for (let i = 1; ; i++) {
    try { const r = await fetch(URL_CONAB, { signal: AbortSignal.timeout(12e4) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return new TextDecoder('latin1').decode(await r.arrayBuffer()); } catch (e) { console.error(`Tentativa ${i}:`, e.cause?.code ?? e.message); if (i === 3) throw e; await new Promise((ok) => setTimeout(ok, i * 2e4)); }
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arq = process.argv[2]; let antes = []; try { antes = JSON.parse(readFileSync(arq, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const depois = juntar(antes, lerConab(await baixar())); writeFileSync(arq, JSON.stringify(depois, null, 1) + '\n');
  const velhos = depois.filter((x) => !(Date.parse(x.semanas.at(-1)?.fim) > Date.now() - 15 * 864e5)).map((x) => `${x.produto} em ${x.regiao}`);
  if (velhos.length) console.log('::warning::Sem preço novo há mais de 14 dias:', velhos.join(', '));
}
