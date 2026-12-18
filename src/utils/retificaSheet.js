import { situacaoDesconto } from './desconto';

// Importação da planilha "Financeiro Retifica 2026" (Google Sheets, base de um
// formulário). Só serve para o setor Retífica — todos os registros importados
// entram com setor 'Retifica'.
//
// A leitura é feita via gviz JSONP (script tag), que funciona com qualquer
// planilha compartilhada como "qualquer pessoa com o link pode ver", sem
// depender de CORS nem de proxy.

export const RETIFICA_SHEET_ID = '1exlHnDH7AGF7OEr11SOSbSeWbzQBWWpZiziAGAnGAK0';

// Nome das abas na planilha
export const RETIFICA_ABAS = {
  servicos: 'Serviços',
  compras: 'Compras',
};

// Carrega uma aba via gviz JSONP e devolve { cols, rows } já "achatados"
// (cada célula vira o texto formatado, ou o valor bruto quando não há formato).
export const carregarAbaRetifica = (aba) =>
  new Promise((resolve, reject) => {
    const sheetName = RETIFICA_ABAS[aba] || aba;
    const cb = `__retificaCb_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const script = document.createElement('script');
    const cleanup = () => {
      delete window[cb];
      script.remove();
    };

    window[cb] = (resp) => {
      cleanup();
      try {
        if (!resp || !resp.table) return reject(new Error('Resposta inválida da planilha.'));
        const cols = (resp.table.cols || []).map((c) => (c.label || '').trim());
        const rows = (resp.table.rows || []).map((r) =>
          (r.c || []).map((cell) => {
            if (!cell) return '';
            if (cell.f != null) return String(cell.f);
            if (cell.v == null) return '';
            return String(cell.v);
          })
        );
        resolve({ cols, rows });
      } catch (err) {
        reject(err);
      }
    };

    script.onerror = () => {
      cleanup();
      reject(new Error('Não foi possível acessar a planilha. Confirme que o compartilhamento está como "qualquer pessoa com o link".'));
    };

    const url =
      `https://docs.google.com/spreadsheets/d/${RETIFICA_SHEET_ID}/gviz/tq` +
      `?sheet=${encodeURIComponent(sheetName)}&headers=1&tqx=responseHandler:${cb}`;
    script.src = url;
    document.body.appendChild(script);

    setTimeout(() => {
      if (window[cb]) {
        cleanup();
        reject(new Error('Tempo esgotado ao carregar a planilha.'));
      }
    }, 30000);
  });

// "R$ 1.234,56" / " R$ - " / "1,00" -> número
const paraNumero = (v) => {
  if (v == null) return 0;
  const s = String(v).replace(/[^0-9,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
};

// "16/03/2026" -> "2026-03-16"
const paraDataISO = (v) => {
  const m = String(v || '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  const iso = String(v || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  return '';
};

const limpar = (v) => String(v || '').trim().replace(/\s+/g, ' ');
const norm = (v) => limpar(v).toLowerCase();

const ehPrazo = (v) => norm(v).includes('prazo');

// Chave estável por linha da planilha, usada para não reimportar o que já foi
// carregado no sistema.
export const chaveServico = (o) =>
  [paraDataISO(o.data), norm(o.os), norm(o.cliente), norm(o.descricao), Number(o.valorTotal || 0).toFixed(2)].join('|');

export const chaveCompra = (o) =>
  [paraDataISO(o.data), norm(o.fornecedor), norm(o.descricao), norm(o.numOS), Number(o.valorProduto || 0).toFixed(2)].join('|');

// ── Mapeamento de colunas pelo nome do cabeçalho ──
// As colunas são achadas pelo nome (sem acento, maiúsculas/minúsculas tanto faz),
// então dá para mover, inserir ou apagar colunas na planilha sem quebrar a
// importação. A posição antiga só é usada quando o cabeçalho não é reconhecido
// e aquela coluna não foi tomada por outro campo.
const semAcento = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
const normCab = (v) => semAcento(v).toLowerCase().replace(/\s+/g, ' ').trim();

const RE_OS = /^(n[°ºo.]*\s*(da\s*)?)?o\.?s\.?$/;
const RE_EMPRESA = /empresa|titular|cnpj/;

// campo: [padrões do cabeçalho, posição antiga]
const CAMPOS_SERVICOS = {
  data: [[/^data\b/], 0],
  mes: [[/^mes$/], 1],
  lancamento: [[/lancamento|^setor$/], 2],
  forma: [[/forma|pagamento|prazo|vista/], 3],
  cliente: [[/cliente/], 5],
  descricao: [[/descri/], 6],
  qtd: [[/^qtd|quant/], 7],
  os: [[RE_OS], 8],
  valorUnit: [[/^valor( unit\w*\.?)?$/, /unitario/], 9],
  total: [[/^total$/], 10],
  produtivo: [[/produtivo/], 11],
  desconto: [[/desconto/], 13],
  material: [[/material/], 14],
  tipo: [[/^servico$/, /^tipo/], 15],
  empresa: [[RE_EMPRESA], -1],
};

const CAMPOS_COMPRAS = {
  data: [[/^data\b/], 0],
  mes: [[/^mes$/], 1],
  lancamento: [[/lancamento|^setor$/], 2],
  forma: [[/forma|pagamento/], 3],
  solicitante: [[/solicit/], 4],
  descricao: [[/descri/], 5],
  numOS: [[RE_OS], 6],
  valorOS: [[/valor da o\.?s/], 7],
  valorProduto: [[/valor do produto|^valor$/], 8],
  fornecedor: [[/fornec/], 9],
  numPedido: [[/pedido/], 10],
  categoria: [[/categoria/], 11],
  desconto: [[/desconto/], -1],
  empresa: [[RE_EMPRESA], -1],
};

const mapearColunas = (cols, campos) => {
  const labels = (cols || []).map(normCab);
  const idx = {};
  const usadas = new Set();
  for (const [campo, [padroes]] of Object.entries(campos)) {
    const i = labels.findIndex((l, k) => l && !usadas.has(k) && padroes.some((re) => re.test(l)));
    if (i >= 0) { idx[campo] = i; usadas.add(i); }
  }
  for (const [campo, [, pos]] of Object.entries(campos)) {
    if (idx[campo] != null) continue;
    // Posição antiga só se a coluna existe, não foi tomada e não tem um
    // cabeçalho que claramente é de outra coisa.
    if (pos >= 0 && pos < Math.max(labels.length, 1) && !usadas.has(pos)) {
      const l = labels[pos] || '';
      const ehDeOutro = l && Object.entries(campos).some(([c, [ps]]) => c !== campo && ps.some((re) => re.test(l)));
      if (!ehDeOutro) { idx[campo] = pos; usadas.add(pos); }
    }
  }
  return idx;
};

const celula = (r, idx, campo) => (idx[campo] == null ? '' : r[idx[campo]]);

// "LF", "CLF", "Carvalho", "LF Carvalho" -> 'LF Carvalho'; "Pernambucana" -> 'Pernambucana'
export const normalizarTitular = (v) => {
  const s = normCab(v);
  if (!s) return '';
  if (s.includes('pernamb')) return 'Pernambucana';
  if (s.includes('carvalho') || /\bc?lf\b/.test(s)) return 'LF Carvalho';
  return limpar(v);
};

// Aba Serviços. Recebe as linhas e os rótulos das colunas (de carregarAbaRetifica).
export const parseServicosRetifica = (rows, cols) => {
  const ix = mapearColunas(cols, CAMPOS_SERVICOS);
  if (ix.data == null || ix.cliente == null) {
    throw new Error('Não achei as colunas de Data e Cliente na aba Serviços. Confira os cabeçalhos da planilha.');
  }
  const c = (r, campo) => celula(r, ix, campo);
  const out = [];
  for (const r of rows) {
    if (ix.lancamento != null && !/retif/i.test(c(r, 'lancamento') || '')) continue;
    const dataISO = paraDataISO(c(r, 'data'));
    const cliente = limpar(c(r, 'cliente'));
    if (!dataISO || !cliente) continue;

    const qtd = Math.max(1, Math.round(paraNumero(c(r, 'qtd'))) || 1);
    const valorUnit = paraNumero(c(r, 'valorUnit'));
    const total = paraNumero(c(r, 'total')) || valorUnit * qtd;
    const prazo = ehPrazo(c(r, 'forma'));

    const item = {
      data: dataISO,
      mes: limpar(c(r, 'mes')),
      setor: 'Retifica',
      pagamento: prazo ? 'À prazo' : 'À vista',
      cliente,
      descricao: limpar(c(r, 'descricao')),
      qtd,
      os: limpar(c(r, 'os')),
      valorUnitario: valorUnit || (total / qtd) || 0,
      valorTotal: total,
      produtivo: limpar(c(r, 'produtivo')),
      valorProdutivo: 0,
      desconto: paraNumero(c(r, 'desconto')),
      material: paraNumero(c(r, 'material')),
      tipoServico: limpar(c(r, 'tipo')) || 'Retifica',
      titularNota: normalizarTitular(c(r, 'empresa')),
      numParcelas: prazo ? 1 : 0,
      vendaValidada: false,
      notaFiscal: '',
      dataNotaFiscal: '',
    };
    item.sheetKey = chaveServico(item);
    // A chave acima usa o total da planilha (para não mudar o que já foi
    // importado); o valor gravado no sistema é o líquido, com o desconto abatido.
    const sit = situacaoDesconto(item);
    if (sit.status === 'aplicar') item.valorTotal = sit.para;
    out.push(item);
  }
  return out;
};

// Aba Compras. Recebe as linhas e os rótulos das colunas (de carregarAbaRetifica).
export const parseComprasRetifica = (rows, cols) => {
  const ix = mapearColunas(cols, CAMPOS_COMPRAS);
  if (ix.data == null || ix.valorProduto == null) {
    throw new Error('Não achei as colunas de Data e Valor do Produto na aba Compras. Confira os cabeçalhos da planilha.');
  }
  const c = (r, campo) => celula(r, ix, campo);
  const out = [];
  for (const r of rows) {
    if (ix.lancamento != null && !/retif/i.test(c(r, 'lancamento') || '')) continue;
    const dataISO = paraDataISO(c(r, 'data'));
    const valorBruto = paraNumero(c(r, 'valorProduto'));
    if (!dataISO || (!valorBruto && !limpar(c(r, 'descricao')))) continue;
    // Desconto da compra é abatido do valor do produto (como nos Serviços)
    const descontoCompra = Math.min(Math.max(paraNumero(c(r, 'desconto')), 0), valorBruto);
    const valorProduto = +(valorBruto - descontoCompra).toFixed(2);

    const prazo = ehPrazo(c(r, 'forma'));
    const item = {
      data: dataISO,
      mes: limpar(c(r, 'mes')),
      setor: 'Retifica',
      setores: ['Retifica'],
      formaCompra: prazo ? 'À prazo' : 'À vista',
      solicitante: limpar(c(r, 'solicitante')),
      descricao: limpar(c(r, 'descricao')) || 'Compra Importada',
      numOS: limpar(c(r, 'numOS')),
      valorOS: paraNumero(c(r, 'valorOS')),
      valorProduto,
      valorBruto,
      descontoCompra,
      fornecedor: limpar(c(r, 'fornecedor')),
      numPedido: limpar(c(r, 'numPedido')),
      categoria: limpar(c(r, 'categoria')) || 'Almoxarifado',
      titularNota: normalizarTitular(c(r, 'empresa')),
      numParcelas: prazo ? 1 : 0,
    };
    item.sheetKey = chaveCompra(item);
    out.push(item);
  }
  return out;
};
