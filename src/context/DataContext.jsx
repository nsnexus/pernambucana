import React, { createContext, useContext, useEffect, useState, useRef } from 'react';
import { collection, onSnapshot, doc, setDoc, deleteDoc, writeBatch } from 'firebase/firestore';
import { db, useAuth } from './AuthContext';

const DataContext = createContext();

export const useData = () => useContext(DataContext);

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const DEPARTMENTS = ['Mecanica', 'Peças', 'Retifica', 'Torneadora', 'Caldeiraria', 'AltoGeral'];
const DEFAULT_DEPT_LABEL = {
  Mecanica: 'Mecânica',
  'Peças': 'Peças',
  Retifica: 'Retífica',
  Torneadora: 'Torneadora',
  Caldeiraria: 'Caldeiraria',
  AltoGeral: 'Alto Geral'
};

function generateUUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

function normalizeSector(sec) {
  const s = String(sec || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (s.includes('retif')) return 'Retifica';
  if (s.includes('mecan') || s === 'm') return 'Mecanica';
  if (s.includes('peca') || s === 'p') return 'Peças';
  if (s.includes('torne') || s === 't') return 'Torneadora';
  if (s.includes('calde') || s === 'c') return 'Caldeiraria';
  if (s.includes('alto') || s.includes('auto') || s === 'ag') return 'AltoGeral';
  return sec || 'AltoGeral';
}

function getDateInfo(dateStr) {
  if (!dateStr || dateStr.length < 7) {
    return { mesNum: 1, mesName: 'Janeiro' };
  }
  const parts = dateStr.split('-');
  const mesNum = parseInt(parts[1], 10);
  const mesName = MONTHS[mesNum - 1] || 'Janeiro';
  return { mesNum, mesName };
}

function addDays(dateStr, days) {
  let parsedDate;
  if (dateStr.includes('/')) {
    const parts = dateStr.split('/');
    parsedDate = new Date(parts[2], parts[1] - 1, parts[0], 12, 0, 0);
  } else if (dateStr.includes('.')) {
    const parts = dateStr.split('.');
    parsedDate = new Date(parts[2], parts[1] - 1, parts[0], 12, 0, 0);
  } else {
    parsedDate = new Date(dateStr + 'T12:00:00');
  }
  if (isNaN(parsedDate.getTime())) {
    parsedDate = new Date();
  }
  parsedDate.setDate(parsedDate.getDate() + days);
  return parsedDate.toISOString().split('T')[0];
}

function calculateConsolidationForPeriod(servList, compList) {
  const payload = {
    resumo: [],
    servicos: [],
    despesas: [],
    folha: [],
    produtivos: [],
    custosFixos: []
  };

  const groups = {};

  servList.forEach(s => {
    const sec = normalizeSector(s.setor);
    const mNum = parseInt(s.mesNum, 10);
    if (!sec || !mNum) return;

    const key = `${sec}|${mNum}`;
    if (!groups[key]) {
      groups[key] = {
        codigo: '',
        mesNum: mNum,
        mes: s.mes || MONTHS[mNum - 1],
        departamento: sec,
        receitaPrazo: 0,
        receitaVista: 0,
        comprasPrazo: 0,
        comprasMes: 0,
        saidasVista: 0,
        folhaPagamento: 0,
        custoFixo: 0,
        imposto: 0,
        alimentacao: 0,
        materialOS: 0
      };
    }

    const isPrazo = String(s.pagamento).toLowerCase().includes('prazo');
    const val = parseFloat(s.valorTotal) || 0;
    if (isPrazo) {
      groups[key].receitaPrazo += val;
    } else {
      groups[key].receitaVista += val;
    }
  });

  compList.forEach(c => {
    const sec = normalizeSector(c.setor);
    const mNum = parseInt(c.mesNum, 10);
    if (!sec || !mNum) return;

    const key = `${sec}|${mNum}`;
    if (!groups[key]) {
      groups[key] = {
        codigo: '',
        mesNum: mNum,
        mes: c.mes || MONTHS[mNum - 1],
        departamento: sec,
        receitaPrazo: 0,
        receitaVista: 0,
        comprasPrazo: 0,
        comprasMes: 0,
        saidasVista: 0,
        folhaPagamento: 0,
        custoFixo: 0,
        imposto: 0,
        alimentacao: 0,
        materialOS: 0
      };
    }

    const cat = String(c.categoria).trim();
    const val = parseFloat(c.valorProduto) || 0;

    if (cat === 'Folha de pagamento') {
      groups[key].folhaPagamento += parseFloat(c.liquido) || val;
    } else if (cat === 'Custo fixo') {
      groups[key].custoFixo += val;
    } else if (cat === 'Alimentação') {
      groups[key].alimentacao += val;
    } else if (cat === 'Material OS') {
      groups[key].materialOS += val;
    } else if (cat === 'Imposto') {
      groups[key].imposto += val;
    } else if (cat === 'Compras do mês') {
      groups[key].comprasMes += val;
    } else if (cat === 'Compras a prazo') {
      groups[key].comprasPrazo += val;
    } else if (cat === 'Saídas à vista') {
      groups[key].saidasVista += val;
    } else {
      const isPrazo = String(c.formaCompra).toLowerCase().includes('prazo');
      if (isPrazo) {
        groups[key].comprasPrazo += val;
      } else {
        groups[key].saidasVista += val;
      }
    }
  });

  Object.keys(groups).forEach(key => {
    const r = groups[key];
    const prefix = (r.departamento.charAt(0) || 'A').toUpperCase();
    r.codigo = `${prefix}${r.mesNum}`;
    r.entradas = r.receitaPrazo + r.receitaVista;
    r.retiradas = r.comprasPrazo + r.saidasVista + r.folhaPagamento + r.custoFixo + r.imposto + r.alimentacao;
    r.resultado = r.entradas - r.retiradas;
    payload.resumo.push(r);
  });

  const serviceGroups = {};
  servList.forEach(s => {
    const sec = normalizeSector(s.setor);
    const mNum = parseInt(s.mesNum, 10);
    const type = s.tipoServico || 'Serviços';
    const cond = s.pagamento || 'À vista';
    if (!sec || !mNum) return;

    const key = `${sec}|${mNum}|${type}|${cond}`;
    if (!serviceGroups[key]) {
      const prefix = (sec.charAt(0) || 'A').toUpperCase();
      serviceGroups[key] = {
        codigo: `${prefix}${mNum}`,
        mesNum: mNum,
        mes: s.mes || MONTHS[mNum - 1],
        departamento: sec,
        servico: type,
        condicao: cond,
        valor: 0
      };
    }
    serviceGroups[key].valor += parseFloat(s.valorTotal) || 0;
  });
  payload.servicos = Object.values(serviceGroups).filter(x => x.valor > 0);

  const despesasGroups = {};
  compList.forEach(c => {
    const sec = normalizeSector(c.setor);
    const mNum = parseInt(c.mesNum, 10);
    if (!sec || !mNum) return;

    let cat = String(c.categoria).trim();
    const val = parseFloat(c.valorProduto) || 0;

    let mappedCat = cat;
    let classe = 'Retirada';
    let entraRes = true;

    if (cat === 'Folha de pagamento') {
      mappedCat = 'Folha de pagamento';
    } else if (cat === 'Custo fixo') {
      mappedCat = 'Custo fixo';
    } else if (cat === 'Alimentação') {
      mappedCat = 'Alimentação';
    } else if (cat === 'Material OS') {
      mappedCat = 'Material OS';
      classe = 'Compra complementar';
      entraRes = false;
    } else if (cat === 'Imposto') {
      mappedCat = 'Imposto';
    } else if (cat === 'Compras do mês') {
      mappedCat = 'Compras do mês';
      classe = 'Compra complementar';
      entraRes = false;
    } else if (cat === 'Compras a prazo') {
      mappedCat = 'Compras a prazo';
    } else if (cat === 'Saídas à vista') {
      mappedCat = 'Saídas à vista';
    } else {
      const isPrazo = String(c.formaCompra).toLowerCase().includes('prazo');
      mappedCat = isPrazo ? 'Compras a prazo' : 'Saídas à vista';
    }

    const key = `${sec}|${mNum}|${mappedCat}`;
    if (!despesasGroups[key]) {
      const prefix = (sec.charAt(0) || 'A').toUpperCase();
      despesasGroups[key] = {
        codigo: `${prefix}${mNum}`,
        mesNum: mNum,
        mes: c.mes || MONTHS[mNum - 1],
        departamento: sec,
        categoria: mappedCat,
        valor: 0,
        classe: classe,
        entraResultado: entraRes
      };
    }
    despesasGroups[key].valor += val;
  });
  payload.despesas = Object.values(despesasGroups).filter(x => x.valor > 0);

  compList.filter(c => c.categoria === 'Folha de pagamento').forEach(c => {
    const sec = normalizeSector(c.setor);
    const mNum = parseInt(c.mesNum, 10);
    const prefix = (sec.charAt(0) || 'A').toUpperCase();

    payload.folha.push({
      codigo: `${prefix}${mNum}`,
      mesNum: mNum,
      mes: c.mes || MONTHS[mNum - 1],
      departamento: sec,
      nome: c.funcionario || c.solicitante || 'Funcionário não identificado',
      bruto: parseFloat(c.bruto) || 0,
      desconto: parseFloat(c.desconto) || 0,
      liquido: parseFloat(c.liquido) || parseFloat(c.valorProduto) || 0
    });
  });

  const productiveGroups = {};
  servList.forEach(s => {
    const sec = normalizeSector(s.setor);
    const mNum = parseInt(s.mesNum, 10);
    const name = String(s.produtivo || '').trim();
    if (!sec || !mNum || !name) return;

    const key = `${sec}|${mNum}|${name}`;
    if (!productiveGroups[key]) {
      const prefix = (sec.charAt(0) || 'A').toUpperCase();
      productiveGroups[key] = {
        codigo: `${prefix}${mNum}`,
        mesNum: mNum,
        mes: s.mes || MONTHS[mNum - 1],
        departamento: sec,
        nome: name,
        prazo: 0,
        vista: 0,
        total: 0
      };
    }

    const isPrazo = String(s.pagamento).toLowerCase().includes('prazo');
    const val = parseFloat(s.valorProdutivo) || parseFloat(s.valorTotal) || 0;

    if (isPrazo) {
      productiveGroups[key].prazo += val;
    } else {
      productiveGroups[key].vista += val;
    }
    productiveGroups[key].total += val;
  });
  payload.produtivos = Object.values(productiveGroups);

  const custosFixosGroups = {};
  compList.filter(c => c.categoria === 'Custo fixo').forEach(c => {
    const sec = normalizeSector(c.setor);
    const mNum = parseInt(c.mesNum, 10);
    if (!sec || !mNum) return;

    const key = `${sec}|${mNum}`;
    if (!custosFixosGroups[key]) {
      const prefix = (sec.charAt(0) || 'A').toUpperCase();
      custosFixosGroups[key] = {
        codigo: `${prefix}${mNum}`,
        mesNum: mNum,
        mes: c.mes || MONTHS[mNum - 1],
        departamento: sec,
        valor: 0
      };
    }
    custosFixosGroups[key].valor += parseFloat(c.valorProduto) || 0;
  });
  payload.custosFixos = Object.values(custosFixosGroups);

  return payload;
}

export const DataProvider = ({ children }) => {
  const { currentUser } = useAuth();
  const [servicos, setServicos] = useState([]);
  const [compras, setCompras] = useState([]);
  const [boletos, setBoletos] = useState([]);
  const [recebiveis, setRecebiveis] = useState([]);
  const [consolidado, setConsolidado] = useState([]);
  const [rawQueriesActive, setRawQueriesActive] = useState(false);
  const [loading, setLoading] = useState(true);

  const enableRawQueries = React.useCallback(() => {
    setRawQueriesActive(true);
  }, []);

  // Espelha o estado atual em refs para que a consolidação use os dados já
  // carregados pelos listeners (zero leitura extra no Firestore).
  const servicosRef = useRef([]);
  const comprasRef = useRef([]);
  useEffect(() => { servicosRef.current = servicos; }, [servicos]);
  useEffect(() => { comprasRef.current = compras; }, [compras]);

  const dirtyConsMonthsRef = useRef(new Set());
  const consFlushTimerRef = useRef(null);

  const flushConsolidation = async () => {
    const months = [...dirtyConsMonthsRef.current];
    dirtyConsMonthsRef.current.clear();
    for (const yearMonth of months) {
      try {
        const monthServs = servicosRef.current.filter(s => (s.data || '').slice(0, 7) === yearMonth);
        const monthComps = comprasRef.current.filter(c => (c.data || '').slice(0, 7) === yearMonth);
        const consolidatedData = calculateConsolidationForPeriod(monthServs, monthComps);
        await setDoc(doc(db, 'p_consolidado_mensal', yearMonth), {
          id: yearMonth,
          ...consolidatedData,
          atualizadoEm: new Date().toISOString()
        });
      } catch (err) {
        console.error("Erro ao atualizar consolidação mensal:", err);
      }
    }
  };

  // Marca o mês como "sujo" e agenda um único recálculo depois da rajada de
  // gravações — evita 1 recálculo (com leituras) por item em operações em lote.
  const triggerConsolidationUpdate = (dateStr) => {
    if (!dateStr || dateStr.length < 7) return;
    dirtyConsMonthsRef.current.add(dateStr.slice(0, 7));
    if (consFlushTimerRef.current) clearTimeout(consFlushTimerRef.current);
    consFlushTimerRef.current = setTimeout(() => {
      consFlushTimerRef.current = null;
      flushConsolidation();
    }, 1500);
  };

  // Garante o flush se o usuário sair no meio da janela do debounce
  useEffect(() => {
    const flushNow = () => { if (dirtyConsMonthsRef.current.size > 0) flushConsolidation(); };
    window.addEventListener('beforeunload', flushNow);
    return () => {
      window.removeEventListener('beforeunload', flushNow);
      flushNow();
    };
  }, []);

  useEffect(() => {
    if (!currentUser) {
      setServicos([]);
      setCompras([]);
      setBoletos([]);
      setRecebiveis([]);
      setConsolidado([]);
      setLoading(true);
      return;
    }

    setLoading(true);

    let unsubConsolidado = () => {};
    let unsubServs = () => {};
    let unsubComps = () => {};
    let unsubBols = () => {};
    let unsubRecs = () => {};

    if (db) {
      unsubConsolidado = onSnapshot(collection(db, 'p_consolidado_mensal'), (snap) => {
        const list = [];
        snap.forEach(d => list.push(d.data()));
        setConsolidado(list);
        if (!rawQueriesActive) {
          setLoading(false);
        }
      }, err => { console.error("Erro consolidado:", err); if (!rawQueriesActive) setLoading(false); });

      if (rawQueriesActive) {
        let loadFlags = { s: false, c: false, b: false, r: false };
        const checkLoaded = () => {
          if (loadFlags.s && loadFlags.c && loadFlags.b && loadFlags.r) setLoading(false);
        };

        unsubServs = onSnapshot(collection(db, 'servicos'), (snap) => {
          const list = [];
          snap.forEach(d => list.push(d.data()));
          list.sort((a, b) => new Date(b.criadoEm || b.data) - new Date(a.criadoEm || a.data));
          setServicos(list);
          loadFlags.s = true;
          checkLoaded();
        }, err => { console.error("Erro servicos:", err); loadFlags.s = true; checkLoaded(); });

        unsubComps = onSnapshot(collection(db, 'compras'), (snap) => {
          const list = [];
          snap.forEach(d => list.push(d.data()));
          list.sort((a, b) => new Date(b.criadoEm || b.data) - new Date(a.criadoEm || a.data));
          setCompras(list);
          loadFlags.c = true;
          checkLoaded();
        }, err => { console.error("Erro compras:", err); loadFlags.c = true; checkLoaded(); });

        unsubBols = onSnapshot(collection(db, 'p_boletos'), (snap) => {
          const list = [];
          snap.forEach(d => list.push(d.data()));
          list.sort((a, b) => new Date(a.dataVencimento) - new Date(b.dataVencimento));
          setBoletos(list);
          loadFlags.b = true;
          checkLoaded();
        }, err => { console.error("Erro boletos:", err); loadFlags.b = true; checkLoaded(); });

        unsubRecs = onSnapshot(collection(db, 'p_recebiveis'), (snap) => {
          const list = [];
          snap.forEach(d => list.push(d.data()));
          list.sort((a, b) => new Date(a.dataVencimento) - new Date(b.dataVencimento));
          setRecebiveis(list);
          loadFlags.r = true;
          checkLoaded();
        }, err => { console.error("Erro recebiveis:", err); loadFlags.r = true; checkLoaded(); });
      }
    } else {
      setLoading(false);
    }

    return () => {
      unsubConsolidado();
      unsubServs();
      unsubComps();
      unsubBols();
      unsubRecs();
    };
  }, [currentUser, rawQueriesActive]);

  // Seeding disabled to run in clean production mode

  // Retroactive migration to generate Pernambucana receivables for existing "a prazo" services
  const migrationRan = React.useRef(false);
  useEffect(() => {
    if (loading || servicos.length === 0 || migrationRan.current) return;
    migrationRan.current = true;

    const fixPending = async () => {
      let migrated = false;
      for (const s of servicos) {
        const pagamento = String(s.pagamento || '').toLowerCase();
        // Serviços antigos (sem o campo vendaValidada) mantêm o comportamento
        // de auto-gerar pela data do serviço. Serviços novos só geram quando a
        // venda for validada — aí a geração acontece no add/update, não aqui.
        const legacy = s.vendaValidada === undefined;
        if (pagamento.includes('prazo') && legacy) {
          const hasRecebivel = recebiveis.some(r => r.servicoId === s.id);
          if (!hasRecebivel) {
            const parcelas = s.numParcelas > 0 ? s.numParcelas : 1;
            const valorParcela = (parseFloat(s.valorTotal) || parseFloat(s.valorOS) || 0) / parcelas;
            const baseDate = s.dataNotaFiscal || s.data;

            if (s.numParcelas === 0 || !s.numParcelas) {
              await setDoc(doc(db, 'servicos', s.id), { numParcelas: parcelas }, { merge: true });
            }

            const hojeStr = new Date().toISOString().split('T')[0];
            for (let i = 1; i <= parcelas; i++) {
              const recId = generateUUID();
              const dataVenc = addDays(baseDate, 30 * i);
              const jaVenceu = dataVenc < hojeStr;
              const recData = {
                id: recId,
                servicoId: s.id,
                os: s.os || '',
                cliente: s.cliente || '',
                descricao: s.descricao || '',
                produtivo: s.produtivo || '',
                titularNota: s.titularNota || '',
                setor: normalizeSector(s.setor),
                parcela: i,
                totalParcelas: parcelas,
                valorParcela: Math.round(valorParcela * 100) / 100,
                valorTotalOS: parseFloat(s.valorTotal) || parseFloat(s.valorOS) || 0,
                dataVencimento: dataVenc,
                mesVencimento: MONTHS[parseInt(dataVenc.split('-')[1], 10) - 1] || '',
                status: jaVenceu ? 'Recebido' : 'Pendente',
                dataRecebimento: jaVenceu ? dataVenc : '',
                criadoEm: new Date().toISOString()
              };
              await setDoc(doc(db, 'p_recebiveis', recId), recData);
            }
            migrated = true;
          }
        }
      }
      if (migrated) {
        console.log("Retroactive Pernambucana receivables generated successfully.");
      }
    };

    fixPending();
  }, [servicos, recebiveis, loading]);

  // Retroactive migration to auto-correct services saved as Torneadora when their tipoServico is Caldeiraria
  const sectorFixRan = React.useRef(false);
  useEffect(() => {
    if (loading || servicos.length === 0 || sectorFixRan.current) return;
    sectorFixRan.current = true;

    const autoCorrectSectors = async () => {
      for (const s of servicos) {
        const normTipo = normalizeSector(s.tipoServico);
        if (['Caldeiraria', 'Torneadora', 'Retifica', 'Mecanica', 'Peças'].includes(normTipo)) {
          const currentNorm = normalizeSector(s.setor);
          if (currentNorm === 'Torneadora' && normTipo === 'Caldeiraria') {
            try {
              await setDoc(doc(db, 'servicos', s.id), { setor: 'Caldeiraria' }, { merge: true });
              const recs = recebiveis.filter(r => r.servicoId === s.id);
              for (const r of recs) {
                await setDoc(doc(db, 'p_recebiveis', r.id), { setor: 'Caldeiraria' }, { merge: true });
              }
            } catch (err) {
              console.warn("Erro ao auto-corrigir setor:", err);
            }
          }
        }
      }
    };
    autoCorrectSectors();
  }, [servicos, recebiveis, loading]);

  // Auto-migration: Baixar recebíveis com datas de vencimento até o mês 7 (Julho/2026) que estão pendentes/vencidos
  const retroRecebidosMes7Ran = React.useRef(false);
  useEffect(() => {
    if (loading || !currentUser || recebiveis.length === 0 || retroRecebidosMes7Ran.current) return;
    retroRecebidosMes7Ran.current = true;

    const autoBaixarMes7 = async () => {
      const hojeStr = new Date().toISOString().split('T')[0];
      const pendentesMes7 = recebiveis.filter(r => {
        if (r.status === 'Recebido') return false;
        const v = r.dataVencimento || '';
        if (!v) return false;
        let y = null, m = null;
        if (v.includes('-')) {
          const parts = v.split('-');
          y = parseInt(parts[0], 10);
          m = parseInt(parts[1], 10);
        } else if (v.includes('/')) {
          const parts = v.split('/');
          if (parts[0].length === 4) {
            y = parseInt(parts[0], 10);
            m = parseInt(parts[1], 10);
          } else {
            y = parseInt(parts[2], 10);
            m = parseInt(parts[1], 10);
          }
        }
        if (!y || !m || isNaN(y) || isNaN(m)) return false;
        return (y < 2026) || (y === 2026 && m <= 7);
      });

      if (pendentesMes7.length > 0) {
        console.log(`[Pernambucana] Atualizando ${pendentesMes7.length} recebíveis até mês 7 para 'Recebido'...`);
        for (const r of pendentesMes7) {
          try {
            await setDoc(doc(db, 'p_recebiveis', r.id), {
              status: 'Recebido',
              dataRecebimento: r.dataRecebimento || r.dataVencimento || hojeStr
            }, { merge: true });
          } catch (err) {
            console.warn(`Erro ao baixar recebível ${r.id}:`, err);
          }
        }
        console.log(`[Pernambucana] Recebíveis até mês 7 atualizados com sucesso.`);
      }
    };

    autoBaixarMes7();
  }, [loading, currentUser, recebiveis]);

  const consolidationMigrationRan = React.useRef(false);
  useEffect(() => {
    if (loading || consolidado.length > 0 || !rawQueriesActive || consolidationMigrationRan.current) return;
    if (servicos.length > 0 || compras.length > 0) {
      consolidationMigrationRan.current = true;
      runConsolidationMigration();
    }
  }, [loading, consolidado, rawQueriesActive, servicos, compras]);

  // Gera as parcelas (p_recebiveis) de um serviço a prazo.
  // baseDate = data usada como referência do 1º vencimento (+30 dias por parcela).
  const gerarRecebiveisServico = async (servicoId, s, parcelas, baseDate, finalSetor) => {
    const valorTotal = parseFloat(s.valorTotal) || parseFloat(s.valorOS) || 0;
    const valorParcela = parcelas > 0 ? valorTotal / parcelas : valorTotal;
    const hojeStr = new Date().toISOString().split('T')[0];
    for (let i = 1; i <= parcelas; i++) {
      const recId = generateUUID();
      const dataVenc = addDays(baseDate, 30 * i);
      // Parcela com vencimento já passado (lançamento retroativo) nasce Recebida,
      // com a data de recebimento = data de vencimento. As futuras ficam Pendentes
      // para o check manual.
      const jaVenceu = dataVenc < hojeStr;
      await setDoc(doc(db, 'p_recebiveis', recId), {
        id: recId,
        servicoId,
        os: s.os || '',
        cliente: s.cliente || '',
        descricao: s.descricao || '',
        produtivo: s.produtivo || '',
        titularNota: s.titularNota || '',
        setor: finalSetor || normalizeSector(s.setor),
        parcela: i,
        totalParcelas: parcelas,
        valorParcela: Math.round(valorParcela * 100) / 100,
        valorTotalOS: valorTotal,
        dataVencimento: dataVenc,
        mesVencimento: MONTHS[parseInt(dataVenc.split('-')[1], 10) - 1] || '',
        status: jaVenceu ? 'Recebido' : 'Pendente',
        dataRecebimento: jaVenceu ? dataVenc : '',
        criadoEm: new Date().toISOString()
      });
    }
  };

  // Regra de recebíveis para serviço a prazo:
  //  - só gera quando a venda foi validada (vendaValidada = true);
  //  - base do vencimento = data da nota fiscal, se houver; senão a data do serviço;
  //  - se os recebíveis já existem e nenhum foi recebido, regera quando a base muda;
  //  - se algum já foi recebido, não mexe.
  const sincronizarRecebiveisServico = async (servicoId, s, finalSetor) => {
    const isPrazo = String(s.pagamento || '').toLowerCase().includes('prazo');
    const existentes = recebiveis.filter(r => r.servicoId === servicoId);

    if (!isPrazo) {
      const pendentes = existentes.filter(r => r.status !== 'Recebido');
      for (const r of pendentes) await deleteDoc(doc(db, 'p_recebiveis', r.id));
      const jaRecebidos = existentes.some(r => r.status === 'Recebido');
      if (jaRecebidos) {
        return { aviso: 'Serviço alterado para À vista. Parcelas pendentes foram removidas, mas há parcelas já recebidas em Recebíveis.' };
      }
      return { aviso: null };
    }

    if (!s.vendaValidada) {
      return { aviso: null };
    }

    const parcelas = parseInt(s.numParcelas) || 1;
    const baseDate = s.dataNotaFiscal || s.data;
    if (!baseDate) return { aviso: null };

    if (existentes.length === 0) {
      await gerarRecebiveisServico(servicoId, s, parcelas, baseDate, finalSetor);
      return { aviso: null };
    }

    // "Recebido" que veio do lançamento retroativo tem dataRecebimento igual à
    // data de vencimento — esse é regerável. Só bloqueia quando há recebimento
    // confirmado manualmente (dataRecebimento diferente do vencimento).
    const algumRecebidoManual = existentes.some(r => r.status === 'Recebido' && r.dataRecebimento && r.dataRecebimento !== r.dataVencimento);
    const primeiro = [...existentes].sort((a, b) => a.parcela - b.parcela)[0];
    const vencEsperado = addDays(baseDate, 30);
    const valorAtual = Math.round((parseFloat(s.valorTotal) || parseFloat(s.valorOS) || 0) * 100) / 100;
    const valorMudou = primeiro.valorTotalOS != null && Math.abs((parseFloat(primeiro.valorTotalOS) || 0) - valorAtual) >= 0.01;
    const precisaRegerar = primeiro.dataVencimento !== vencEsperado || existentes.length !== parcelas || valorMudou;

    if (precisaRegerar) {
      if (algumRecebidoManual) {
        return { aviso: 'A data/parcelas/valor mudaram, mas já há parcelas recebidas — os recebíveis não foram regerados. Ajuste manualmente na aba Recebíveis.' };
      }
      for (const r of existentes) await deleteDoc(doc(db, 'p_recebiveis', r.id));
      await gerarRecebiveisServico(servicoId, s, parcelas, baseDate, finalSetor);
    }
    return { aviso: null };
  };

  // Operations
  const addServico = async (item) => {
    const id = item.id || generateUUID();
    const dateInfo = getDateInfo(item.data);
    
    const pagamento = String(item.pagamento || '').toLowerCase();
    const isPrazo = pagamento.includes('prazo');
    let parsedParcelas = parseInt(item.numParcelas) || 0;
    if (isPrazo && parsedParcelas <= 0) {
      parsedParcelas = 1;
    }

    let sectorCandidate = item.setor;
    const normTipo = normalizeSector(item.tipoServico);
    if (['Torneadora', 'Caldeiraria', 'Retifica', 'Mecanica', 'Peças'].includes(normTipo)) {
      if (!sectorCandidate || (sectorCandidate === 'Torneadora' && normTipo === 'Caldeiraria') || (sectorCandidate === 'Retifica' && normTipo !== 'Retifica')) {
        sectorCandidate = normTipo;
      }
    }
    if (!sectorCandidate) {
      sectorCandidate = (currentUser ? currentUser.sector : 'all');
    }
    const finalSetor = normalizeSector(sectorCandidate);

    const docData = {
      ...item,
      id,
      mes: dateInfo.mesName,
      mesNum: dateInfo.mesNum,
      setor: finalSetor,
      tipoServico: item.tipoServico || finalSetor || 'Serviços',
      valorTotal: parseFloat(item.valorTotal) || 0,
      valorUnitario: parseFloat(item.valorUnitario) || 0,
      numParcelas: parsedParcelas,
      criadoEm: item.criadoEm || new Date().toISOString(),
      atualizadoEm: new Date().toISOString(),
      criadoPor: item.criadoPor || (currentUser ? currentUser.email : '')
    };
    await setDoc(doc(db, 'servicos', id), docData);

    // Recebíveis a prazo só são gerados quando a venda foi validada
    // (vendaValidada). Base do vencimento: data da NF, se houver; senão a data
    // do serviço. Sem validação, o serviço fica sem recebível até ser editado.
    if (isPrazo && docData.vendaValidada && parsedParcelas > 0) {
      const baseDate = docData.dataNotaFiscal || docData.data;
      if (baseDate) await gerarRecebiveisServico(id, docData, parsedParcelas, baseDate, finalSetor);
    }

    await triggerConsolidationUpdate(docData.data);
    return docData;
  };

  const updateServico = async (id, data) => {
    const oldDoc = servicos.find(s => s.id === id);
    const oldDate = oldDoc?.data;

    const dateInfo = data.data ? getDateInfo(data.data) : null;
    const docRef = doc(db, 'servicos', id);
    const updateData = {
      ...data,
      atualizadoEm: new Date().toISOString()
    };
    if (data.setor) {
      updateData.setor = normalizeSector(data.setor);
    }
    if (data.tipoServico) {
      const normTipo = normalizeSector(data.tipoServico);
      if (['Torneadora', 'Caldeiraria', 'Retifica', 'Mecanica', 'Peças'].includes(normTipo)) {
        if (!updateData.setor || (updateData.setor === 'Torneadora' && normTipo === 'Caldeiraria')) {
          updateData.setor = normTipo;
        }
      }
    }
    if (dateInfo) {
      updateData.mes = dateInfo.mesName;
      updateData.mesNum = dateInfo.mesNum;
    }
    if ('valorTotal' in data) {
      updateData.valorTotal = parseFloat(data.valorTotal) || 0;
    }
    if ('valorUnitario' in data) {
      updateData.valorUnitario = parseFloat(data.valorUnitario) || 0;
    }
    await setDoc(docRef, updateData, { merge: true });

    if (updateData.setor || 'titularNota' in data) {
      const associatedRecs = recebiveis.filter(r => r.servicoId === id);
      const recPatch = {};
      if (updateData.setor) recPatch.setor = updateData.setor;
      if ('titularNota' in data) recPatch.titularNota = updateData.titularNota || '';
      for (const r of associatedRecs) {
        await setDoc(doc(db, 'p_recebiveis', r.id), recPatch, { merge: true });
      }
    }

    // Sincroniza os recebíveis a prazo com a regra de validação/NF
    const servicoFull = { ...oldDoc, ...updateData };
    const finalSetor = updateData.setor || normalizeSector(servicoFull.setor);
    const { aviso } = await sincronizarRecebiveisServico(id, servicoFull, finalSetor);

    if (oldDate) await triggerConsolidationUpdate(oldDate);
    if (data.data) await triggerConsolidationUpdate(data.data);
    return { aviso };
  };

  const deleteServico = async (id) => {
    const oldDoc = servicos.find(s => s.id === id);
    const oldDate = oldDoc?.data;

    await deleteDoc(doc(db, 'servicos', id));
    // Delete associated receivables
    const recsToDelete = recebiveis.filter(r => r.servicoId === id);
    const promises = recsToDelete.map(r => deleteDoc(doc(db, 'p_recebiveis', r.id)));
    await Promise.all(promises);

    if (oldDate) await triggerConsolidationUpdate(oldDate);
  };

  const toggleRecebivel = async (id, newStatus) => {
    const docRef = doc(db, 'p_recebiveis', id);
    const dataRecebimento = newStatus === 'Recebido' ? new Date().toISOString().split('T')[0] : '';
    await setDoc(docRef, { status: newStatus, dataRecebimento }, { merge: true });
  };

  const updateRecebivel = async (id, data) => {
    const oldDoc = recebiveis.find(r => r.id === id);
    const docRef = doc(db, 'p_recebiveis', id);
    const updateData = {
      ...data,
      atualizadoEm: new Date().toISOString()
    };
    if (data.setor) {
      updateData.setor = normalizeSector(data.setor);
    }
    if ('valorParcela' in data) {
      updateData.valorParcela = parseFloat(data.valorParcela) || 0;
    }
    if ('parcela' in data) {
      updateData.parcela = parseInt(data.parcela, 10) || 1;
    }
    if ('totalParcelas' in data) {
      updateData.totalParcelas = parseInt(data.totalParcelas, 10) || 1;
    }
    if ('dataVencimento' in data && data.dataVencimento) {
      const mIdx = parseInt(String(data.dataVencimento).split('-')[1], 10) - 1;
      updateData.mesVencimento = MONTHS[mIdx] || '';
    }
    if ('status' in data) {
      if (data.status === 'Pendente') {
        updateData.dataRecebimento = '';
      } else if (data.status === 'Recebido' && !('dataRecebimento' in data)) {
        updateData.dataRecebimento = oldDoc?.dataRecebimento || new Date().toISOString().split('T')[0];
      }
    }
    await setDoc(docRef, updateData, { merge: true });
    return updateData;
  };

  const deleteRecebivel = async (id) => {
    await deleteDoc(doc(db, 'p_recebiveis', id));
  };

  // Abate o desconto de vários serviços de uma vez, com gravação em lote.
  // itens: [{ id, de, para }]. Parcelas a prazo já recebidas não mudam; as
  // pendentes são reajustadas na mesma proporção do novo total.
  const abaterDescontosEmLote = async (itens, onProgress) => {
    const agora = new Date().toISOString();
    const ops = [];
    const meses = new Set();
    for (const { id, de, para } of itens) {
      ops.push([doc(db, 'servicos', id), { valorTotal: para, atualizadoEm: agora }]);
      const s = servicos.find(x => x.id === id);
      if (s?.data) meses.add(s.data);
      const fator = de > 0 ? para / de : 1;
      for (const r of recebiveis) {
        if (r.servicoId !== id) continue;
        const patch = { valorTotalOS: para };
        if (r.status !== 'Recebido') patch.valorParcela = Math.round((parseFloat(r.valorParcela) || 0) * fator * 100) / 100;
        ops.push([doc(db, 'p_recebiveis', r.id), patch]);
      }
    }
    const LOTE = 450;
    for (let i = 0; i < ops.length; i += LOTE) {
      const batch = writeBatch(db);
      for (const [ref, data] of ops.slice(i, i + LOTE)) batch.set(ref, data, { merge: true });
      await batch.commit();
      if (onProgress) onProgress(Math.min(i + LOTE, ops.length), ops.length);
    }
    for (const d of meses) triggerConsolidationUpdate(d);
  };

  const deleteRecebiveisEmLote = async (ids) => {
    await Promise.all((ids || []).map(id => deleteDoc(doc(db, 'p_recebiveis', id))));
  };

  const marcarRecebiveisEmLote = async (ids, status = 'Recebido') => {
    const hojeStr = new Date().toISOString().split('T')[0];
    const promises = (ids || []).map(id => {
      const rec = recebiveis.find(r => r.id === id);
      const dataRecebimento = status === 'Recebido' ? (rec?.dataVencimento || hojeStr) : '';
      return setDoc(doc(db, 'p_recebiveis', id), { status, dataRecebimento }, { merge: true });
    });
    await Promise.all(promises);
  };

  const atualizarTitularRecebiveisEmLote = async (ids, titularNota) => {
    const now = new Date().toISOString();
    const promises = (ids || []).map(id =>
      setDoc(doc(db, 'p_recebiveis', id), { titularNota: titularNota || '', atualizadoEm: now }, { merge: true })
    );
    await Promise.all(promises);
  };

  const baixarRecebiveisVencidosAteMes7 = async () => {
    const hojeStr = new Date().toISOString().split('T')[0];
    const pendentes = recebiveis.filter(r => {
      if (r.status === 'Recebido') return false;
      const v = r.dataVencimento || '';
      if (!v) return false;
      let y = null, m = null;
      if (v.includes('-')) {
        const parts = v.split('-');
        y = parseInt(parts[0], 10);
        m = parseInt(parts[1], 10);
      } else if (v.includes('/')) {
        const parts = v.split('/');
        if (parts[0].length === 4) {
          y = parseInt(parts[0], 10);
          m = parseInt(parts[1], 10);
        } else {
          y = parseInt(parts[2], 10);
          m = parseInt(parts[1], 10);
        }
      }
      if (!y || !m || isNaN(y) || isNaN(m)) return false;
      return (y < 2026) || (y === 2026 && m <= 7);
    });

    for (const r of pendentes) {
      await setDoc(doc(db, 'p_recebiveis', r.id), {
        status: 'Recebido',
        dataRecebimento: r.dataRecebimento || r.dataVencimento || hojeStr
      }, { merge: true });
    }
    return pendentes.length;
  };

  // Boletos CRUD
  const addBoleto = async (item) => {
    const id = item.id || generateUUID();
    const dateInfo = getDateInfo(item.dataVencimento);
    const docData = {
      ...item,
      id,
      mesVencimento: dateInfo.mesName,
      valorBoleto: parseFloat(item.valorBoleto) || 0,
      criadoEm: item.criadoEm || new Date().toISOString(),
      criadoPor: item.criadoPor || (currentUser ? currentUser.email : '')
    };
    await setDoc(doc(db, 'p_boletos', id), docData);
    return docData;
  };

  const updateBoleto = async (id, data) => {
    const docRef = doc(db, 'p_boletos', id);
    const updateData = {
      ...data,
      atualizadoEm: new Date().toISOString()
    };
    if (data.dataVencimento) {
      const dateInfo = getDateInfo(data.dataVencimento);
      updateData.mesVencimento = dateInfo.mesName;
    }
    if ('valorBoleto' in data) {
      updateData.valorBoleto = parseFloat(data.valorBoleto) || 0;
    }
    await setDoc(docRef, updateData, { merge: true });
  };

  const deleteBoleto = async (id) => {
    await deleteDoc(doc(db, 'p_boletos', id));
  };

  const addCompra = async (item) => {
    const id = item.id || generateUUID();
    const dateInfo = getDateInfo(item.data);
    const isFolha = item.categoria === 'Folha de pagamento';
    const bruto = isFolha ? parseFloat(item.bruto) || 0 : 0;
    const desconto = isFolha ? parseFloat(item.desconto) || 0 : 0;
    const liquido = isFolha ? (bruto - desconto) : 0;

    const docData = {
      ...item,
      id,
      mes: dateInfo.mesName,
      mesNum: dateInfo.mesNum,
      setor: normalizeSector(item.setor || (currentUser ? currentUser.sector : 'all')),
      bruto,
      desconto,
      liquido,
      valorProduto: isFolha ? liquido : (parseFloat(item.valorProduto) || 0),
      criadoEm: item.criadoEm || new Date().toISOString(),
      atualizadoEm: new Date().toISOString(),
      criadoPor: item.criadoPor || (currentUser ? currentUser.email : '')
    };
    await setDoc(doc(db, 'compras', id), docData);
    await triggerConsolidationUpdate(docData.data);
    return docData;
  };

  const updateCompra = async (id, data) => {
    const oldDoc = compras.find(c => c.id === id);
    const oldDate = oldDoc?.data;

    const dateInfo = data.data ? getDateInfo(data.data) : null;
    const docRef = doc(db, 'compras', id);
    const updateData = {
      ...data,
      atualizadoEm: new Date().toISOString()
    };
    if (dateInfo) {
      updateData.mes = dateInfo.mesName;
      updateData.mesNum = dateInfo.mesNum;
    }
    await setDoc(docRef, updateData, { merge: true });

    if (oldDate) await triggerConsolidationUpdate(oldDate);
    if (data.data) await triggerConsolidationUpdate(data.data);
  };

  const deleteCompra = async (id) => {
    const oldDoc = compras.find(c => c.id === id);
    const oldDate = oldDoc?.data;

    await deleteDoc(doc(db, 'compras', id));

    if (oldDate) await triggerConsolidationUpdate(oldDate);
  };

  const clearAll = async () => {
    if (window.confirm("Isso excluirá permanentemente todos os lançamentos do banco de dados Firebase. Deseja continuar?")) {
      const promises = [
        ...servicos.map(s => deleteDoc(doc(db, 'servicos', s.id))),
        ...compras.map(c => deleteDoc(doc(db, 'compras', c.id)))
      ];
      await Promise.all(promises);
    }
  };

  const importRawData = async (servicosList, comprasList) => {
    const promises = [];
    if (Array.isArray(servicosList)) {
      servicosList.forEach(item => {
        promises.push(setDoc(doc(db, 'servicos', item.id || generateUUID()), item));
      });
    }
    if (Array.isArray(comprasList)) {
      comprasList.forEach(item => {
        promises.push(setDoc(doc(db, 'compras', item.id || generateUUID()), item));
      });
    }
    await Promise.all(promises);
  };

  const buildFinancePayload = () => {
    const payload = {
      meta: {},
      resumo: [],
      servicos: [],
      despesas: [],
      folha: [],
      produtivos: [],
      custosFixos: []
    };

    // Combine monthly consolidations
    consolidado.forEach(docData => {
      payload.resumo.push(...(docData.resumo || []));
      payload.servicos.push(...(docData.servicos || []));
      payload.despesas.push(...(docData.despesas || []));
      payload.folha.push(...(docData.folha || []));
      payload.produtivos.push(...(docData.produtivos || []));
      payload.custosFixos.push(...(docData.custosFixos || []));
    });

    // Sort summary arrays to keep chronological order
    payload.resumo.sort((a, b) => a.mesNum - b.mesNum);
    payload.servicos.sort((a, b) => a.mesNum - b.mesNum);
    payload.despesas.sort((a, b) => a.mesNum - b.mesNum);
    payload.folha.sort((a, b) => a.mesNum - b.mesNum);
    payload.produtivos.sort((a, b) => a.mesNum - b.mesNum);
    payload.custosFixos.sort((a, b) => a.mesNum - b.mesNum);

    const allDepts = Array.from(new Set(payload.resumo.map(r => r.departamento)));
    const extraDepts = allDepts.filter(d => !DEPARTMENTS.includes(d));
    const sortedMesNums = Array.from(new Set(payload.resumo.map(r => r.mesNum))).sort((a, b) => a - b);

    payload.meta = {
      geradoEm: new Date().toISOString(),
      departamentos: DEPARTMENTS.concat(extraDepts),
      departamentosLabel: DEFAULT_DEPT_LABEL,
      meses: sortedMesNums.map(n => MONTHS[n - 1] || String(n)),
      totalEntradas: payload.resumo.reduce((sum, r) => sum + r.entradas, 0),
      totalRetiradas: payload.resumo.reduce((sum, r) => sum + r.retiradas, 0),
      resultado: payload.resumo.reduce((sum, r) => sum + r.resultado, 0),
      totalVista: payload.resumo.reduce((sum, r) => sum + r.receitaVista, 0),
      totalPrazo: payload.resumo.reduce((sum, r) => sum + r.receitaPrazo, 0)
    };

    return payload;
  };

  const hasData = () => {
    return consolidado.length > 0 || servicos.length > 0;
  };

  const getFilteredServicos = () => {
    if (!currentUser) return [];
    if (currentUser.isAdmin) return servicos;
    return servicos.filter(item => currentUser.allowedSectors && currentUser.allowedSectors.includes(normalizeSector(item.setor)));
  };

  const getFilteredCompras = () => {
    if (!currentUser) return [];
    if (currentUser.isAdmin) return compras;
    return compras.filter(item => currentUser.allowedSectors && currentUser.allowedSectors.includes(normalizeSector(item.setor)));
  };

  const getFilteredBoletos = () => {
    if (!currentUser) return [];
    if (currentUser.isAdmin) return boletos;
    
    const getBoletoNormalizedSectors = (b) => {
      if (b.setores && b.setores.length > 0) return b.setores;
      if (!b.setor) return ['Mecanica', 'Peças', 'Retifica', 'Torneadora', 'Caldeiraria'];
      const s = String(b.setor).toLowerCase().trim();
      if (s === 'todos' || s === '5x') return ['Mecanica', 'Peças', 'Retifica', 'Torneadora', 'Caldeiraria'];
      
      const parts = s.split(/[,;]/).map(x => x.trim()).filter(Boolean);
      const secs = [];
      parts.forEach(p => {
        if (p === 'm' || p.includes('mecan')) secs.push('Mecanica');
        else if (p === 'c' || p.includes('calde')) secs.push('Caldeiraria');
        else if (p === 't' || p.includes('torne')) secs.push('Torneadora');
        else if (p === 'p' || p.includes('pec')) secs.push('Peças');
        else if (p === 'r' || p.includes('retif')) secs.push('Retifica');
      });
      return secs.length > 0 ? secs : ['Mecanica', 'Peças', 'Retifica', 'Torneadora', 'Caldeiraria'];
    };

    return boletos.filter(b => {
      const secs = getBoletoNormalizedSectors(b);
      return secs.some(sec => currentUser.allowedSectors && currentUser.allowedSectors.includes(sec));
    });
  };

  const getFilteredRecebiveis = () => {
    if (!currentUser) return [];
    if (currentUser.isAdmin) return recebiveis;
    return recebiveis.filter(r => currentUser.allowedSectors && currentUser.allowedSectors.includes(normalizeSector(r.setor)));
  };

  const runConsolidationMigration = async () => {
    try {
      console.log("Iniciando migração de consolidação Pernambucana...");
      // Usa os dados já carregados pelos listeners (sem leitura extra)
      const allS = servicosRef.current;
      const allC = comprasRef.current;

      const months = new Set();
      allS.forEach(s => { if (s.data && s.data.length >= 7) months.add(s.data.slice(0, 7)); });
      allC.forEach(c => { if (c.data && c.data.length >= 7) months.add(c.data.slice(0, 7)); });
      
      for (const yearMonth of months) {
        const monthServs = allS.filter(s => s.data && s.data.startsWith(yearMonth));
        const monthComps = allC.filter(c => c.data && c.data.startsWith(yearMonth));
        
        const consolidatedData = calculateConsolidationForPeriod(monthServs, monthComps);
        await setDoc(doc(db, 'p_consolidado_mensal', yearMonth), {
          id: yearMonth,
          ...consolidatedData,
          atualizadoEm: new Date().toISOString()
        });
        console.log(`Pernambucana: Consolidação gerada para ${yearMonth}`);
      }
      console.log("Migração de consolidação Pernambucana concluída com sucesso!");
      return true;
    } catch (err) {
      console.error("Erro na migração Pernambucana:", err);
      return false;
    }
  };

  const value = {
    servicos: getFilteredServicos(),
    compras: getFilteredCompras(),
    boletos: getFilteredBoletos(),
    recebiveis: getFilteredRecebiveis(),
    allServicos: servicos,
    allCompras: compras,
    allBoletos: boletos,
    allRecebiveis: recebiveis,
    consolidado,
    rawQueriesActive,
    enableRawQueries,
    runConsolidationMigration,
    loading,
    hasData,
    addServico,
    updateServico,
    abaterDescontosEmLote,
    deleteServico,
    addCompra,
    updateCompra,
    deleteCompra,
    addBoleto,
    updateBoleto,
    deleteBoleto,
    toggleRecebivel,
    updateRecebivel,
    deleteRecebivel,
    deleteRecebiveisEmLote,
    marcarRecebiveisEmLote,
    atualizarTitularRecebiveisEmLote,
    baixarRecebiveisVencidosAteMes7,
    clearAll,
    importRawData,
    buildFinancePayload,
    DEPARTMENTS,
    DEFAULT_DEPT_LABEL,
    MONTHS,
    normalizeSector
  };

  return (
    <DataContext.Provider value={value}>
      {children}
    </DataContext.Provider>
  );
};
