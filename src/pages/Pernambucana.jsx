import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import TopNav from '../components/TopNav';
import ProgressModal from '../components/ProgressModal';
import InfoHint from '../components/InfoHint';
import { calcTotalLiquido, situacaoDesconto } from '../utils/desconto';
import { carregarAbaRetifica, parseServicosRetifica, parseComprasRetifica } from '../utils/retificaSheet';
import {
  sincronizarPendentes, ouvirPendentes, contarPendentes, salvarItemPendente,
  rejeitarPendentes, restaurarPendentes, removerPendentes,
} from '../utils/retificaPendentes';
import { IconPrinter, IconEdit, IconTrash, IconPlus, IconSearch, IconExcel, IconCheck } from '../components/Icons';
import { Bar, Pie } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Title,
  Tooltip,
  Legend
} from 'chart.js';
import ChartDataLabels from 'chartjs-plugin-datalabels';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  ChartDataLabels
);

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const DEPARTMENTS = ['Mecanica', 'Peças', 'Retifica', 'Torneadora', 'Caldeiraria', 'Prolabore'];
const DEPT_LABELS = {
  Mecanica: 'Mecânica',
  Peças: 'Peças',
  Retifica: 'Retífica',
  Torneadora: 'Torneadora',
  Caldeiraria: 'Caldeiraria',
  Prolabore: 'Pró-labore'
};

// Categorias de despesa (boletos). O hint explica o que entra em cada uma.
const CATEGORIAS_BOLETO = [
  { v: 'Alimentação', hint: '' },
  { v: 'Energia', hint: '' },
  { v: 'Comissão', hint: 'Pagamento de comissões externas' },
  { v: 'Custos Judiciais', hint: 'Pagamento de ações judiciais' },
  { v: 'Manutenção de Equipamento', hint: 'Maquinário da empresa' },
  { v: 'EPI', hint: 'EPI – Funcionários' },
  { v: 'Equipamentos Novos', hint: 'Aquisição de novos equipamentos/eletrônicos' },
  { v: 'Especialistas', hint: 'Contabilidade, clínica, advogado, téc. em segurança/meio ambiente, sistema noturno' },
  { v: 'Ferramentaria', hint: 'Novas aquisições para ferramentaria' },
  { v: 'Frete', hint: 'Frete de peças e serviços' },
  { v: 'Imposto Governo', hint: 'Impostos estaduais, municipais e federais' },
  { v: 'Insumo Administrativo', hint: 'Material administrativo' },
  { v: 'IPVA', hint: '' },
  { v: 'Leo', hint: '' },
  { v: 'Manutenção Veículos', hint: 'Manutenção dos carros e motos da loja' },
  { v: 'Material de Limpeza', hint: '' },
  { v: 'Peças – OS', hint: 'Compra de peças para atender OS' },
  { v: 'Serviços Extras', hint: '' },
  { v: 'Despesas Fixas', hint: 'Telefone, internet, noturno, uniforme, água' },
  { v: 'Outros', hint: 'Sem categoria específica' },
];
const CATEGORIA_BOLETO_HINTS = Object.fromEntries(CATEGORIAS_BOLETO.map(c => [c.v, c.hint]));

// Date format parser (YYYY-MM-DD, DD/MM/YYYY, DD.MM.YYYY, etc.)
function parseYearMonth(dateStr) {
  if (!dateStr) return { year: '', month: 0, day: 0 };
  const s = String(dateStr).trim();
  
  let m = s.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})/);
  if (m) {
    return { year: m[1], month: parseInt(m[2], 10), day: parseInt(m[3], 10) };
  }
  
  m = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})/);
  if (m) {
    const p1 = parseInt(m[1], 10);
    const p2 = parseInt(m[2], 10);
    const year = m[3];
    if (p1 > 12) {
      return { year, month: p2, day: p1 };
    } else if (p2 > 12) {
      return { year, month: p1, day: p2 };
    } else {
      return { year, month: p2, day: p1 };
    }
  }
  return { year: '', month: 0, day: 0 };
}

// Normalized split parser for boletos
function parseBoletoSectors(setorStr) {
  if (!setorStr) return ['Mecanica', 'Peças', 'Retifica', 'Torneadora', 'Caldeiraria'];
  const s = String(setorStr).trim().toLowerCase();
  
  if (s === 'todos' || s === '5x') {
    return ['Mecanica', 'Peças', 'Retifica', 'Torneadora', 'Caldeiraria'];
  }
  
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
}

function helperEqualSplit(setoresList, totalVal) {
  if (!setoresList || setoresList.length === 0) return {};
  const n = setoresList.length;
  const numTotal = parseFloat(totalVal) || 0;
  if (n === 1) return { [setoresList[0]]: numTotal };
  const base = Math.floor((numTotal / n) * 100) / 100;
  const res = {};
  let currentSum = 0;
  setoresList.forEach((s, idx) => {
    if (idx === n - 1) {
      res[s] = Math.round((numTotal - currentSum) * 100) / 100;
    } else {
      res[s] = base;
      currentSum += base;
    }
  });
  return res;
}

// Normalized split parser for compras
function parseCompraSectors(setorStr) {
  if (!setorStr) return ['Mecanica', 'Peças', 'Retifica', 'Torneadora', 'Caldeiraria'];
  const s = String(setorStr).trim().toLowerCase();
  
  if (s === 'todos' || s === '5x') {
    return ['Mecanica', 'Peças', 'Retifica', 'Torneadora', 'Caldeiraria'];
  }
  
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
}

// Texto usado pela busca: só os campos que aparecem para o usuário. Campos
// técnicos (ids, chaves da planilha, datas de criação/edição, e-mail de quem
// criou) ficam de fora, senão a busca por um número de OS/NF casa com pedaços
// de ids aleatórios e traz linhas que não têm nada a ver.
const CAMPOS_FORA_DA_BUSCA = new Set(['id', 'sheetKey', 'sheetOcorrencia', 'criadoEm', 'atualizadoEm', 'criadoPor', 'mesNum']);
const textoBusca = (item) => Object.entries(item)
  .filter(([k, v]) => !CAMPOS_FORA_DA_BUSCA.has(k) && !/Id$/.test(k) && v != null && typeof v !== 'object')
  .map(([, v]) => String(v))
  .join(' ')
  .toLowerCase();

const Pernambucana = ({ onBackToGateway }) => {
  const { currentUser } = useAuth();
  const {
    allServicos: rawServicos, allCompras: rawCompras, allBoletos: rawBoletos, allRecebiveis: rawRecebiveis, loading,
    addServico, updateServico, deleteServico, abaterDescontosEmLote,
    addCompra, updateCompra, deleteCompra,
    addBoleto, updateBoleto, deleteBoleto,
    toggleRecebivel, updateRecebivel, deleteRecebivel, deleteRecebiveisEmLote, marcarRecebiveisEmLote, atualizarTitularRecebiveisEmLote, baixarRecebiveisVencidosAteMes7, normalizeSector, enableRawQueries
  } = useData();

  useEffect(() => {
    if (enableRawQueries) {
      enableRawQueries();
    }
  }, [enableRawQueries]);

  // Filter out any AltoGeral / external data from Pernambucana context
  const allServicos = useMemo(() => rawServicos.filter(s => normalizeSector(s.setor).toLowerCase() !== 'altogeral'), [rawServicos, normalizeSector]);
  const allCompras = useMemo(() => rawCompras.filter(c => {
    const secs = c.setores && c.setores.length > 0 ? c.setores : parseCompraSectors(c.setor);
    return secs.some(s => normalizeSector(s).toLowerCase() !== 'altogeral');
  }).map(c => ({
    ...c,
    setores: c.setores && c.setores.length > 0 ? c.setores : parseCompraSectors(c.setor)
  })), [rawCompras, normalizeSector]);
  const allBoletos = useMemo(() => rawBoletos.filter(b => {
    const secs = b.setores && b.setores.length > 0 ? b.setores : parseBoletoSectors(b.setor);
    return secs.some(s => normalizeSector(s).toLowerCase() !== 'altogeral');
  }).map(b => ({
    ...b,
    setores: b.setores && b.setores.length > 0 ? b.setores : parseBoletoSectors(b.setor)
  })), [rawBoletos, normalizeSector]);
  const allRecebiveis = useMemo(() => rawRecebiveis.filter(r => normalizeSector(r.setor).toLowerCase() !== 'altogeral'), [rawRecebiveis, normalizeSector]);

  // Theme
  const [whiteTheme, setWhiteTheme] = useState(() =>
    localStorage.getItem('pernambucana.financeDashboard.theme.v1') === 'white'
  );
  useEffect(() => {
    document.body.classList.toggle('theme-white', whiteTheme);
    localStorage.setItem('pernambucana.financeDashboard.theme.v1', whiteTheme ? 'white' : 'black');
  }, [whiteTheme]);

  // Today's date string
  const hoje = new Date().toISOString().split('T')[0];

  // Date formatter
  const formatDateBR = (dateStr) => {
    if (!dateStr) return '-';
    if (dateStr.includes('/')) return dateStr;
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return dateStr;
  };

  const getMonthName = (dateStr) => {
    if (!dateStr) return '-';
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      const monthIndex = parseInt(parts[1], 10) - 1;
      return MONTHS[monthIndex]?.toLowerCase() || '-';
    }
    return '-';
  };

  // Active Tab
  const [activeTab, setActiveTab] = useState(() => {
    return currentUser?.isAdmin ? 'dashboard' : 'servicos';
  });

  // Filters
  const [monthFilter, setMonthFilter] = useState('all');
  const [yearFilter, setYearFilter] = useState(String(new Date().getFullYear()));
  const [dayFilter, setDayFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState('all'); // Sector filter for the dashboard and lists
  const [titularFilter, setTitularFilter] = useState('all');
  const [tipoServicoFilter, setTipoServicoFilter] = useState('all');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 12;

  // Bulk selection states
  const [selectedServicos, setSelectedServicos] = useState([]);
  const [selectedCompras, setSelectedCompras] = useState([]);
  const [selectedBoletos, setSelectedBoletos] = useState([]);
  const [selectedRecebiveis, setSelectedRecebiveis] = useState([]);
  const [validadoFilter, setValidadoFilter] = useState('all'); // all | validados | pendentes (serviços a prazo)

  // Reset selections on tab/filter changes to avoid deleting wrong/hidden items
  useEffect(() => {
    setSelectedServicos([]);
    setSelectedCompras([]);
    setSelectedBoletos([]);
    setSelectedRecebiveis([]);
  }, [activeTab, monthFilter, yearFilter, dayFilter, searchQuery, statusFilter, deptFilter, tipoServicoFilter]);

  useEffect(() => { setValidadoFilter('all'); setTipoServicoFilter('all'); }, [activeTab]);


  // Toast
  const [toastMessage, setToastMessage] = useState('');
  const triggerToast = (msg) => { setToastMessage(msg); setTimeout(() => setToastMessage(''), 2600); };

  // Submission & Progress modal states
  const isSubmittingRef = useRef(false);
  const [isSavingServico, setIsSavingServico] = useState(false);
  const [isSavingCompra, setIsSavingCompra] = useState(false);
  const [isSavingBoleto, setIsSavingBoleto] = useState(false);
  const [isSavingRecebivel, setIsSavingRecebivel] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isSavingGrid, setIsSavingGrid] = useState(false);
  const [progressModal, setProgressModal] = useState({ open: false, title: '', current: 0, total: 0, message: '', subMessage: '' });

  // Modals state
  const [servicoModal, setServicoModal] = useState(false);
  const [servicoEditId, setServicoEditId] = useState(null);
  const [servicoForm, setServicoForm] = useState({
    data: '', pagamento: 'À vista', cliente: '', descricao: '',
    os: '', valorTotal: 0, valorUnitario: 0, valorServicos: 0, valorPecas: 0,
    material: 0, produtivo: '', valorProdutivo: 0, desconto: 0,
    tipoServico: 'Serviços', setor: 'Mecanica', numParcelas: 0,
    vendaValidada: false, notaFiscal: '', dataNotaFiscal: '', titularNota: ''
  });

  const [compraModal, setCompraModal] = useState(false);
  const [compraEditId, setCompraEditId] = useState(null);
  const [compraForm, setCompraForm] = useState({
    data: '', formaCompra: 'À vista', solicitante: '', descricao: '',
    numOS: '', valorOS: 0, valorProduto: 0, fornecedor: '',
    numPedido: '', categoria: 'Almoxarifado', setor: 'Mecanica', numParcelas: 0,
    setores: []
  });

  const [boletoModal, setBoletoModal] = useState(false);
  const [boletoEditId, setBoletoEditId] = useState(null);
  const [boletoForm, setBoletoForm] = useState({
    dataVencimento: '', fornecedor: '', descricao: '', valorBoleto: 0,
    setor: 'Todos', status: 'Pago', dataPagamento: '', setores: [], titularNota: '', categoria: '', valoresSetores: {}, setoresEditados: [],
    qtdBoletos: 1, datasVencimento: []
  });
  const [categoriaFilter, setCategoriaFilter] = useState('all');
  const [formaCompraFilter, setFormaCompraFilter] = useState('all'); // all | vista | prazo

  const [recebivelModal, setRecebivelModal] = useState(false);
  const [recebivelEditId, setRecebivelEditId] = useState(null);
  const [recebivelForm, setRecebivelForm] = useState({
    os: '', setor: 'Mecanica', titularNota: '', cliente: '', descricao: '',
    parcela: 1, totalParcelas: 1, valorParcela: 0, dataVencimento: '',
    status: 'Pendente', dataRecebimento: ''
  });

  // Excel paste import modal
  const [importModal, setImportModal] = useState(false);
  const [importType, setImportType] = useState('servicos');
  const [importText, setImportText] = useState('');
  const [importPreview, setImportPreview] = useState(null);
  const [parsedImportItems, setParsedImportItems] = useState([]);

  // Pendentes da planilha da Retífica (Google Sheets do formulário): o que é
  // puxado fica numa fila salva no Firestore até um admin aprovar ou rejeitar.
  const [retificaModal, setRetificaModal] = useState(false);
  const [retificaAba, setRetificaAba] = useState('servicos');
  const [retificaStatus, setRetificaStatus] = useState('pendente');
  const [retificaLoading, setRetificaLoading] = useState(false);
  const [retificaMsg, setRetificaMsg] = useState(null);
  const [retificaFila, setRetificaFila] = useState([]);
  const [retificaSel, setRetificaSel] = useState(() => new Set());
  const [retificaDrafts, setRetificaDrafts] = useState({});
  const [retificaPage, setRetificaPage] = useState(1);
  const [retificaMarcarValidada, setRetificaMarcarValidada] = useState(false);
  const [retificaContagem, setRetificaContagem] = useState(null);
  const RETIFICA_PAGE_SIZE = 50;

  // Duplicate check modal state
  const [duplicateModal, setDuplicateModal] = useState(false);
  const [descontoModal, setDescontoModal] = useState(false);
  const [aplicandoDescontos, setAplicandoDescontos] = useState(false);
  const [descontoDesde, setDescontoDesde] = useState('');
  const [duplicateTab, setDuplicateTab] = useState('servicos');
  const [selectedDuplicates, setSelectedDuplicates] = useState([]);

  // Spreadsheet view mode (Excel style direct grid edit)
  const [gridEditMode, setGridEditMode] = useState(false);
  const [gridChanges, setGridChanges] = useState({});

  // Reset filters and page on tab switcher click
  useEffect(() => {
    setCurrentPage(1);
    setGridEditMode(false);
    setGridChanges({});
    setDayFilter('all');
  }, [activeTab]);

  useEffect(() => {
    setCurrentPage(1);
  }, [monthFilter, yearFilter, dayFilter, searchQuery, statusFilter, deptFilter]);

  // Sync sector for non-admin on mount/login
  useEffect(() => {
    if (currentUser && !currentUser.isAdmin) {
      const allowed = currentUser.allowedSectors || [];
      if (allowed.length > 0 && !allowed.includes(deptFilter)) {
        setDeptFilter(allowed[0]);
      }
    }
  }, [currentUser, deptFilter]);

  // Format currency
  const fmtMoney = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

  // Get duplicate groups for each tab
  const getDuplicateGroups = useMemo(() => {
    const getServicosDuplicates = () => {
      const groups = {};
      allServicos.forEach(s => {
        const clienteNorm = String(s.cliente || '').trim().toLowerCase();
        const valorNorm = parseFloat(s.valorTotal) || 0;
        const refNorm = String(s.os ? s.os : (s.descricao || '')).trim().toLowerCase();
        const key = `${s.data || ''}|${clienteNorm}|${valorNorm}|${refNorm}`;
        if (!groups[key]) groups[key] = [];
        groups[key].push(s);
      });
      return Object.values(groups).filter(g => g.length > 1);
    };

    const getComprasDuplicates = () => {
      const groups = {};
      allCompras.forEach(c => {
        const fornecedorNorm = String(c.fornecedor || '').trim().toLowerCase();
        const valorNorm = parseFloat(c.valorProduto) || 0;
        const descNorm = String(c.descricao || '').trim().toLowerCase();
        const key = `${c.data || ''}|${fornecedorNorm}|${valorNorm}|${descNorm}`;
        if (!groups[key]) groups[key] = [];
        groups[key].push(c);
      });
      return Object.values(groups).filter(g => g.length > 1);
    };

    const getBoletosDuplicates = () => {
      const groups = {};
      allBoletos.forEach(b => {
        const fornecedorNorm = String(b.fornecedor || '').trim().toLowerCase();
        const valorNorm = parseFloat(b.valorBoleto) || 0;
        const descNorm = String(b.descricao || '').trim().toLowerCase();
        const key = `${b.dataVencimento || ''}|${fornecedorNorm}|${valorNorm}|${descNorm}`;
        if (!groups[key]) groups[key] = [];
        groups[key].push(b);
      });
      return Object.values(groups).filter(g => g.length > 1);
    };

    return {
      servicos: getServicosDuplicates(),
      compras: getComprasDuplicates(),
      boletos: getBoletosDuplicates()
    };
  }, [allServicos, allCompras, allBoletos]);

  // Pre-select duplicates when modal opens or active sub-tab switches
  useEffect(() => {
    if (!duplicateModal) {
      setSelectedDuplicates([]);
      return;
    }
    const groups = getDuplicateGroups[duplicateTab] || [];
    const toSelect = [];
    groups.forEach(group => {
      const sortedGroup = [...group].sort((a, b) => {
        const dateA = a.criadoEm ? new Date(a.criadoEm) : new Date(0);
        const dateB = b.criadoEm ? new Date(b.criadoEm) : new Date(0);
        return dateA - dateB;
      });
      for (let i = 1; i < sortedGroup.length; i++) {
        toSelect.push(sortedGroup[i].id);
      }
    });
    setSelectedDuplicates(toSelect);
  }, [duplicateTab, duplicateModal]);

  const handleDeleteSelectedDuplicates = async () => {
    if (selectedDuplicates.length === 0) return;
    if (!window.confirm(`Tem certeza que deseja excluir os ${selectedDuplicates.length} registros duplicados selecionados? Esta ação é irreversível.`)) return;

    try {
      if (duplicateTab === 'servicos') {
        await Promise.all(selectedDuplicates.map(id => deleteServico(id)));
      } else if (duplicateTab === 'compras') {
        await Promise.all(selectedDuplicates.map(id => deleteCompra(id)));
      } else if (duplicateTab === 'boletos') {
        await Promise.all(selectedDuplicates.map(id => deleteBoleto(id)));
      }
      triggerToast(`${selectedDuplicates.length} registros excluídos com sucesso.`);
      setSelectedDuplicates([]);
    } catch (error) {
      console.error("Erro ao excluir duplicados:", error);
      alert("Ocorreu um erro ao excluir alguns registros. Por favor, tente novamente.");
    }
  };

  // Generate dynamic years dropdown options
  const yearsList = useMemo(() => {
    const years = new Set();
    allServicos.forEach(s => { const { year } = parseYearMonth(s.data); if (year) years.add(year); });
    allCompras.forEach(c => { const { year } = parseYearMonth(c.data); if (year) years.add(year); });
    allBoletos.forEach(b => { const { year } = parseYearMonth(b.dataVencimento); if (year) years.add(year); });
    allRecebiveis.forEach(r => { const { year } = parseYearMonth(r.dataVencimento); if (year) years.add(year); });
    years.add(String(new Date().getFullYear()));
    years.add(String(new Date().getFullYear() - 1));
    return Array.from(years).filter(Boolean).sort((a, b) => b - a);
  }, [allServicos, allCompras, allBoletos, allRecebiveis]);

  // ── DASHBOARD CALCULATIONS ──
  const dashboardStats = useMemo(() => {
    const filterByMonthYear = (item, dateField) => {
      const dateStr = item[dateField];
      if (!dateStr) return false;
      const { year: y, month: m } = parseYearMonth(dateStr);
      
      const matchMonth = monthFilter === 'all' || String(m) === monthFilter;
      const matchYear = yearFilter === 'all' || String(y) === yearFilter;
      return matchMonth && matchYear;
    };

    // Filter root items by month and year
    const sFiltered = allServicos.filter(s => filterByMonthYear(s, 'data'));
    const cFiltered = allCompras.filter(c => filterByMonthYear(c, 'data'));
    const bFiltered = allBoletos.filter(b => filterByMonthYear(b, 'dataVencimento'));
    const rFiltered = allRecebiveis.filter(r => {
      const field = r.status === 'Recebido' ? 'dataRecebimento' : 'dataVencimento';
      return filterByMonthYear(r, field);
    });

    // 1. SERVICES REVENUE
    const totalServicos = sFiltered
      .filter(s => deptFilter === 'all' || normalizeSector(s.setor) === deptFilter)
      .reduce((sum, s) => sum + (parseFloat(s.valorTotal) || 0), 0);

    // 2. ENTRADAS À VISTA
    const totalServicoVista = sFiltered
      .filter(s => deptFilter === 'all' || normalizeSector(s.setor) === deptFilter)
      .filter(s => !String(s.pagamento || '').toLowerCase().includes('prazo'))
      .reduce((sum, s) => sum + (parseFloat(s.valorTotal) || 0), 0);

    // 3. ENTRADAS A PRAZO (RECEBIDOS)
    const recebiveisRecebidosList = rFiltered
      .filter(r => deptFilter === 'all' || normalizeSector(r.setor) === deptFilter)
      .filter(r => r.status === 'Recebido');
    const totalRecebido = recebiveisRecebidosList.reduce((sum, r) => sum + (parseFloat(r.valorParcela) || 0), 0);

    // 4. RECEBÍVEIS PENDENTES
    const recebiveisPendentesList = rFiltered
      .filter(r => deptFilter === 'all' || normalizeSector(r.setor) === deptFilter)
      .filter(r => r.status === 'Pendente');
    const totalPendente = recebiveisPendentesList.reduce((sum, r) => sum + (parseFloat(r.valorParcela) || 0), 0);

    // 5. RECEBÍVEIS VENCIDOS
    const hojeStr = new Date().toISOString().split('T')[0];
    const recebiveisVencidosList = recebiveisPendentesList.filter(r => r.dataVencimento < hojeStr);
    const totalVencido = recebiveisVencidosList.reduce((sum, r) => sum + (parseFloat(r.valorParcela) || 0), 0);

    // 6. COMPRAS (internal detail, doesn't reduce cash flow - SPLIT PROPORTIONAL TO FILTERED SECTOR)
    let totalCompras = 0;
    const splitComprasList = [];
    cFiltered.forEach(c => {
      const secs = c.setores && c.setores.length > 0 ? c.setores : parseCompraSectors(c.setor);
      const valSplit = (parseFloat(c.valorProduto) || 0) / secs.length;
      if (deptFilter === 'all') {
        totalCompras += parseFloat(c.valorProduto) || 0;
        splitComprasList.push({ ...c, valorSplit: parseFloat(c.valorProduto) || 0 });
      } else if (secs.includes(deptFilter)) {
        totalCompras += valSplit;
        splitComprasList.push({ ...c, valorSplit: valSplit });
      }
    });

    // 6.1 COMPRAS À VISTA / PIX / CARTÃO (Outflows - SPLIT PROPORTIONAL TO FILTERED SECTOR)
    let totalComprasVista = 0;
    cFiltered
      .filter(c => !String(c.formaCompra || '').toLowerCase().includes('prazo'))
      .forEach(c => {
        const secs = c.setores && c.setores.length > 0 ? c.setores : parseCompraSectors(c.setor);
        const valSplit = (parseFloat(c.valorProduto) || 0) / secs.length;
        if (deptFilter === 'all') {
          totalComprasVista += parseFloat(c.valorProduto) || 0;
        } else if (secs.includes(deptFilter)) {
          totalComprasVista += valSplit;
        }
      });

    // 7. SAÍDAS (BOLETOS A PAGAR - SPLIT PROPORTIONAL TO FILTERED SECTOR)
    let totalBoletos = 0;
    const splitBoletosList = [];
    
    bFiltered.forEach(b => {
      // Resolve multi-sectors
      const secs = b.setores && b.setores.length > 0 ? b.setores : parseBoletoSectors(b.setor);
      const valSplit = (b.valoresSetores && deptFilter !== 'all' && b.valoresSetores[deptFilter] !== undefined)
        ? (parseFloat(b.valoresSetores[deptFilter]) || 0)
        : ((parseFloat(b.valorBoleto) || 0) / (secs.length || 1));
      
      if (deptFilter === 'all') {
        // Exclude Prolabore portion from general dashboard total
        let valToCount = parseFloat(b.valorBoleto) || 0;
        if (secs.includes('Prolabore')) {
          if (b.valoresSetores && b.valoresSetores['Prolabore'] !== undefined) {
            valToCount -= (parseFloat(b.valoresSetores['Prolabore']) || 0);
          } else {
            valToCount -= (valToCount / (secs.length || 1));
          }
        }
        valToCount = Math.max(0, valToCount);
        totalBoletos += valToCount;
        splitBoletosList.push({ ...b, valorSplit: parseFloat(b.valorBoleto) || 0 });
      } else if (secs.includes(deptFilter)) {
        totalBoletos += valSplit;
        splitBoletosList.push({ ...b, valorSplit: valSplit });
      }
    });

    const entradas = totalServicoVista + totalRecebido;
    const saidas = totalBoletos + totalComprasVista;
    const saldo = entradas - saidas;

    return {
      totalServicos,
      totalServicoVista,
      totalRecebido,
      totalPendente,
      totalVencido,
      totalBoletos,
      totalCompras,
      totalComprasVista,
      entradas,
      saidas,
      saldo,
      recebiveisVencidos: recebiveisVencidosList.length,
      recebiveisPendentes: recebiveisPendentesList.length,
      recebiveisRecebidos: recebiveisRecebidosList.length,
      sFiltered,
      cFiltered,
      bFiltered,
      rFiltered,
      splitBoletosList,
      splitComprasList
    };
  }, [allServicos, allCompras, allBoletos, allRecebiveis, monthFilter, yearFilter, deptFilter]);

  // ── GRID FILTERING FOR PAGES ──
  const filterList = (list, extraFilter) => {
    return list.filter(item => {
      // Perms sector lock check
      const sec = normalizeSector(item.setor);
      if (currentUser && !currentUser.isAdmin && currentUser.allowedSectors && !currentUser.allowedSectors.includes(sec)) {
        // For items with multiple sectors, check if any allowed sector is in the list
        if (item.setores) {
          const allowedMatch = item.setores.some(s => currentUser.allowedSectors.includes(s));
          if (!allowedMatch) return false;
        } else {
          return false;
        }
      }

      // Department dropdown filter
      if (deptFilter !== 'all') {
        if (item.setores) {
          if (!item.setores.includes(deptFilter)) return false;
        } else if (sec !== deptFilter) {
          return false;
        }
      }

      const dateStr = item.data || item.dataVencimento;
      const { year: yNum, month: mNum, day: dNum } = parseYearMonth(dateStr);
      
      const matchMonth = monthFilter === 'all' || String(mNum) === monthFilter;
      const matchYear = yearFilter === 'all' || String(yNum) === yearFilter;
      const matchDay = dayFilter === 'all' || String(dNum) === dayFilter;
      const q = searchQuery.toLowerCase().trim();
      const matchSearch = !q || textoBusca(item).includes(q);
      const extra = extraFilter ? extraFilter(item) : true;
      return matchMonth && matchYear && matchDay && matchSearch && extra;
    }).sort((a, b) => {
      // Relatórios em ordem de data crescente
      const da = a.data || a.dataVencimento || '';
      const db = b.data || b.dataVencimento || '';
      return da.localeCompare(db);
    });
  };

  const servicoTitularMap = useMemo(() => {
    const map = new Map();
    allServicos.forEach(s => {
      if (s.id) map.set(s.id, s.titularNota || '');
    });
    return map;
  }, [allServicos]);

  const matchesTitularFilter = (titularVal) => {
    if (titularFilter === 'all') return true;
    if (titularFilter === '__sem__') return !titularVal;
    if (titularFilter === 'LF Carvalho') return titularVal === 'LF Carvalho' || titularVal === 'LF';
    return titularVal === titularFilter;
  };

  const tiposServicoList = useMemo(() => {
    const mapa = new Map();
    allServicos.forEach(s => {
      if (deptFilter !== 'all' && normalizeSector(s.setor) !== deptFilter) return;
      const val = String(s.tipoServico || '').trim();
      if (!val) return;
      const key = val.toLowerCase();
      if (!mapa.has(key)) mapa.set(key, val);
    });
    return [...mapa.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [allServicos, deptFilter, normalizeSector]);

  const filteredServicos = useMemo(() => filterList(allServicos, (s) => {
    if (!matchesTitularFilter(s.titularNota)) return false;
    if (tipoServicoFilter !== 'all') {
      const tipoAtual = String(s.tipoServico || '').trim();
      if (tipoServicoFilter === '__sem__') {
        if (tipoAtual) return false;
      } else if (tipoAtual.toLowerCase() !== tipoServicoFilter.toLowerCase()) {
        return false;
      }
    }
    const ehPrazo = String(s.pagamento || '').toLowerCase().includes('prazo');
    if (formaCompraFilter !== 'all') {
      if (formaCompraFilter === 'prazo' && !ehPrazo) return false;
      if (formaCompraFilter === 'vista' && ehPrazo) return false;
    }
    if (validadoFilter === 'all') return true;
    if (!ehPrazo) return false; // filtro de validação só faz sentido em venda a prazo
    return validadoFilter === 'validados' ? !!s.vendaValidada : !s.vendaValidada;
  }), [allServicos, monthFilter, yearFilter, dayFilter, searchQuery, deptFilter, currentUser, validadoFilter, formaCompraFilter, titularFilter, tipoServicoFilter]);
  const filteredCompras = useMemo(() => filterList(allCompras, (item) => {
    if (formaCompraFilter === 'all') return true;
    const ehPrazo = String(item.formaCompra || '').toLowerCase().includes('prazo');
    return formaCompraFilter === 'prazo' ? ehPrazo : !ehPrazo;
  }), [allCompras, monthFilter, yearFilter, dayFilter, searchQuery, deptFilter, currentUser, formaCompraFilter]);
  const filteredBoletos = useMemo(() => filterList(allBoletos, (item) => {
    if (!matchesTitularFilter(item.titularNota)) return false;
    if (categoriaFilter !== 'all' && item.categoria !== categoriaFilter) return false;
    return true;
  }), [allBoletos, monthFilter, yearFilter, dayFilter, searchQuery, deptFilter, currentUser, titularFilter, categoriaFilter]);
  
  const filteredRecebiveis = useMemo(() => filterList(allRecebiveis, (item) => {
    const titular = item.titularNota || servicoTitularMap.get(item.servicoId) || '';
    if (!matchesTitularFilter(titular)) return false;
    if (statusFilter === 'all') return true;
    const isVencido = item.status === 'Pendente' && item.dataVencimento < hoje;
    if (statusFilter === 'Pendente') {
      return item.status === 'Pendente' && !isVencido;
    }
    if (statusFilter === 'Vencido') {
      return isVencido;
    }
    return item.status === statusFilter;
  }), [allRecebiveis, monthFilter, yearFilter, dayFilter, searchQuery, statusFilter, deptFilter, hoje, currentUser, titularFilter, servicoTitularMap]);

  // ── PAGINATION HELPER ──
  const paginate = (list) => {
    // Mantém a paginação mesmo na Edição Rápida — sem isso a tabela carregava
    // tudo de uma vez e ficava pesada/impossível de usar em bases grandes. As
    // alterações (gridChanges) ficam guardadas por id, então trocar de página
    // no meio da edição não perde nada — a barra de Salvar continua contando
    // todas as linhas alteradas, mesmo as de outras páginas.
    const totalPages = Math.ceil(list.length / itemsPerPage) || 1;
    const page = Math.min(currentPage, totalPages);
    const start = (page - 1) * itemsPerPage;
    const paginated = list.slice(start, start + itemsPerPage);
    return { paginated, totalPages, page, total: list.length };
  };

  // ── FORM CRUD ACTIONS ──
  const openAddServico = () => {
    setServicoEditId(null);
    setServicoForm({
      data: hoje, pagamento: 'À vista', cliente: '', descricao: '',
      os: '', valorTotal: 0, valorUnitario: 0, valorServicos: 0, valorPecas: 0,
      material: 0, produtivo: '', valorProdutivo: 0, desconto: 0,
      tipoServico: 'Serviços', setor: deptFilter !== 'all' ? deptFilter : 'Mecanica', numParcelas: 0,
      vendaValidada: false, notaFiscal: '', dataNotaFiscal: '', titularNota: ''
    });
    setServicoModal(true);
  };

  const openEditServico = (item) => {
    setServicoEditId(item.id);
    setServicoForm({
      data: item.data || '', pagamento: item.pagamento || 'À vista',
      cliente: item.cliente || '', descricao: item.descricao || '',
      os: item.os || '', valorTotal: item.valorTotal || 0,
      valorUnitario: item.valorUnitario || 0, valorServicos: item.valorServicos || 0,
      valorPecas: item.valorPecas || 0, material: item.material || 0,
      produtivo: item.produtivo || '', valorProdutivo: item.valorProdutivo || 0,
      desconto: item.desconto || 0, tipoServico: item.tipoServico || 'Serviços',
      setor: item.setor || 'Mecanica', numParcelas: item.numParcelas || 0,
      vendaValidada: !!item.vendaValidada, notaFiscal: item.notaFiscal || '', dataNotaFiscal: item.dataNotaFiscal || '',
      titularNota: item.titularNota || ''
    });
    setServicoModal(true);
  };

  const handleServicoSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingRef.current) return;
    const ehPrazo = String(servicoForm.pagamento).toLowerCase().includes('prazo');
    if (ehPrazo && (parseInt(servicoForm.numParcelas) || 0) < 1) {
      alert('Informe o número de parcelas (mínimo 1) para venda a prazo.');
      return;
    }
    isSubmittingRef.current = true;
    setIsSavingServico(true);
    setProgressModal({
      open: true,
      title: servicoEditId ? 'Atualizando Serviço' : 'Gravando Novo Serviço',
      current: 0,
      total: 0,
      message: 'Salvando no banco de dados...',
      subMessage: 'Por favor, aguarde a confirmação para evitar duplicidade.'
    });
    try {
      if (servicoEditId) {
        const res = await updateServico(servicoEditId, servicoForm);
        triggerToast(res?.aviso || 'Serviço atualizado.');
      } else {
        await addServico(servicoForm);
        triggerToast('Serviço adicionado.');
      }
      setServicoModal(false);
    } catch (err) {
      alert(err.message);
    } finally {
      setIsSavingServico(false);
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
    }
  };

  const openAddCompra = () => {
    setCompraEditId(null);
    setCompraForm({
      data: hoje, formaCompra: 'À vista', solicitante: '', descricao: '',
      numOS: '', valorOS: 0, valorProduto: 0, fornecedor: '',
      numPedido: '', categoria: 'Almoxarifado', setor: deptFilter !== 'all' ? deptFilter : 'Mecanica', numParcelas: 0,
      setores: deptFilter !== 'all' ? [deptFilter] : ['Mecanica', 'Peças', 'Retifica', 'Torneadora', 'Caldeiraria']
    });
    setCompraModal(true);
  };

  const openEditCompra = (item) => {
    setCompraEditId(item.id);
    setCompraForm({
      data: item.data || '', formaCompra: item.formaCompra || 'À vista',
      solicitante: item.solicitante || '', descricao: item.descricao || '',
      numOS: item.numOS || '', valorOS: item.valorOS || 0,
      valorProduto: item.valorProduto || 0, fornecedor: item.fornecedor || '',
      numPedido: item.numPedido || '', categoria: item.categoria || 'Almoxarifado',
      setor: item.setor || 'Mecanica', numParcelas: item.numParcelas || 0,
      setores: item.setores || parseCompraSectors(item.setor)
    });
    setCompraModal(true);
  };

  const handleCompraSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSavingCompra(true);
    setProgressModal({
      open: true,
      title: compraEditId ? 'Atualizando Compra' : 'Gravando Nova Compra',
      current: 0,
      total: 0,
      message: 'Salvando no banco de dados...',
      subMessage: 'Por favor, aguarde a confirmação para evitar duplicidade.'
    });
    try {
      let sectorLabel = 'Todos';
      if (compraForm.setores.length === 1) {
        sectorLabel = compraForm.setores[0];
      } else if (compraForm.setores.length < 5) {
        sectorLabel = compraForm.setores.map(s => {
          if (s === 'Mecanica') return 'M';
          if (s === 'Retifica') return 'R';
          if (s === 'Peças') return 'P';
          if (s === 'Torneadora') return 'T';
          if (s === 'Caldeiraria') return 'C';
          return s.charAt(0).toUpperCase();
        }).join(',');
      }
      const dataPayload = { 
        ...compraForm, 
        setor: sectorLabel 
      };

      if (compraEditId) {
        await updateCompra(compraEditId, dataPayload);
        triggerToast('Compra atualizada.');
      } else {
        await addCompra(dataPayload);
        triggerToast('Compra adicionada.');
      }
      setCompraModal(false);
    } catch (err) {
      alert(err.message);
    } finally {
      setIsSavingCompra(false);
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
    }
  };

  const handleBoletoSectorValueChange = (editedSector, rawVal) => {
    const totalVal = boletoForm.valorBoleto || 0;
    const setoresList = boletoForm.setores || [];
    const prevEdited = boletoForm.setoresEditados || [];
    
    const newEdited = prevEdited.includes(editedSector) 
      ? prevEdited 
      : [...prevEdited, editedSector];
    
    const uneditedSectors = setoresList.filter(s => !newEdited.includes(s));
    
    const numVal = rawVal === '' ? '' : Math.max(0, parseFloat(rawVal) || 0);
    const newMap = { ...(boletoForm.valoresSetores || {}), [editedSector]: numVal };
    
    const sumEdited = newEdited.reduce((acc, s) => {
      const v = newMap[s];
      return acc + (v === '' || isNaN(v) ? 0 : (parseFloat(v) || 0));
    }, 0);
    
    if (uneditedSectors.length > 0) {
      const rem = Math.max(0, totalVal - sumEdited);
      const nUnedited = uneditedSectors.length;
      const baseOther = Math.floor((rem / nUnedited) * 100) / 100;
      let sumOther = 0;
      uneditedSectors.forEach((s, idx) => {
        if (idx === nUnedited - 1) {
          newMap[s] = Math.round((rem - sumOther) * 100) / 100;
        } else {
          newMap[s] = baseOther;
          sumOther += baseOther;
        }
      });
    }
    
    setBoletoForm(prev => ({ 
      ...prev, 
      valoresSetores: newMap,
      setoresEditados: newEdited
    }));
  };

  const handleResetBoletoRateio = () => {
    setBoletoForm(prev => ({
      ...prev,
      valoresSetores: helperEqualSplit(prev.setores, prev.valorBoleto),
      setoresEditados: []
    }));
  };

  const openAddBoleto = () => {
    setBoletoEditId(null);
    const initialSetores = ['Mecanica', 'Peças', 'Retifica', 'Torneadora', 'Caldeiraria'];
    const eqSplit = helperEqualSplit(initialSetores, 0);
    setBoletoForm({
      dataVencimento: hoje, fornecedor: '', descricao: '', valorBoleto: 0,
      setor: deptFilter !== 'all' ? deptFilter : 'Todos', status: 'Pago', dataPagamento: hoje,
      setores: deptFilter !== 'all' ? [deptFilter] : initialSetores,
      titularNota: '',
      categoria: '',
      valoresSetores: eqSplit,
      setoresEditados: [],
      qtdBoletos: 1,
      datasVencimento: [hoje]
    });
    setBoletoModal(true);
  };

  const openEditBoleto = (item) => {
    setBoletoEditId(item.id);
    const itemSetores = item.setores || parseBoletoSectors(item.setor);
    setBoletoForm({
      dataVencimento: item.dataVencimento || '',
      fornecedor: item.fornecedor || '',
      descricao: item.descricao || '',
      valorBoleto: item.valorBoleto || 0,
      setor: item.setor || 'Todos',
      status: item.status || 'Pago',
      dataPagamento: item.dataPagamento || '',
      setores: itemSetores,
      titularNota: item.titularNota || '',
      categoria: item.categoria || '',
      valoresSetores: item.valoresSetores || helperEqualSplit(itemSetores, item.valorBoleto || 0),
      setoresEditados: [],
      qtdBoletos: 1,
      datasVencimento: [item.dataVencimento || hoje]
    });
    setBoletoModal(true);
  };

  const openEditRecebivel = (item) => {
    setRecebivelEditId(item.id);
    setRecebivelForm({
      os: item.os || '',
      setor: item.setor || 'Mecanica',
      titularNota: item.titularNota || servicoTitularMap.get(item.servicoId) || '',
      cliente: item.cliente || '',
      descricao: item.descricao || '',
      parcela: item.parcela || 1,
      totalParcelas: item.totalParcelas || 1,
      valorParcela: item.valorParcela || 0,
      dataVencimento: item.dataVencimento || '',
      status: item.status || 'Pendente',
      dataRecebimento: item.dataRecebimento || ''
    });
    setRecebivelModal(true);
  };

  const handleRecebivelSubmit = async (e) => {
    e.preventDefault();
    if (!recebivelEditId || isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSavingRecebivel(true);
    setProgressModal({
      open: true,
      title: 'Atualizando Recebível',
      current: 0,
      total: 0,
      message: 'Salvando alterações da parcela...',
      subMessage: 'Aguarde um momento.'
    });
    try {
      await updateRecebivel(recebivelEditId, recebivelForm);
      triggerToast('Recebível atualizado com sucesso.');
      setRecebivelModal(false);
    } catch (err) {
      alert(err.message || 'Erro ao atualizar recebível.');
    } finally {
      setIsSavingRecebivel(false);
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
    }
  };

  const handleBoletoSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSavingBoleto(true);
    setProgressModal({
      open: true,
      title: boletoEditId ? 'Atualizando Boleto' : 'Gravando Boletos',
      current: 0,
      total: 0,
      message: 'Salvando no banco de dados...',
      subMessage: 'Por favor, aguarde a confirmação para evitar duplicidade.'
    });
    try {
      let sectorLabel = 'Todos';
      if (boletoForm.setores.length === 1) {
        sectorLabel = DEPT_LABELS[boletoForm.setores[0]] || boletoForm.setores[0];
      } else if (boletoForm.setores.length < 6) {
        sectorLabel = boletoForm.setores.map(s => {
          if (s === 'Mecanica') return 'M';
          if (s === 'Retifica') return 'R';
          if (s === 'Peças') return 'P';
          if (s === 'Torneadora') return 'T';
          if (s === 'Caldeiraria') return 'C';
          if (s === 'Prolabore') return 'PRO';
          return s.charAt(0).toUpperCase();
        }).join(',');
      }

      if (boletoEditId) {
        const dataPayload = { 
          ...boletoForm, 
          setor: sectorLabel,
          status: 'Pago',
          dataPagamento: boletoForm.dataVencimento,
          valoresSetores: boletoForm.valoresSetores || helperEqualSplit(boletoForm.setores, boletoForm.valorBoleto)
        };
        delete dataPayload.qtdBoletos;
        delete dataPayload.datasVencimento;
        await updateBoleto(boletoEditId, dataPayload);
        triggerToast('Boleto atualizado.');
      } else {
        const count = Math.max(1, parseInt(boletoForm.qtdBoletos) || 1);
        const dates = boletoForm.datasVencimento || [];
        for (let i = 0; i < count; i++) {
          const venc = dates[i] || boletoForm.dataVencimento || hoje;
          const dataPayload = {
            ...boletoForm,
            dataVencimento: venc,
            dataPagamento: venc,
            setor: sectorLabel,
            status: 'Pago',
            valoresSetores: boletoForm.valoresSetores || helperEqualSplit(boletoForm.setores, boletoForm.valorBoleto)
          };
          delete dataPayload.qtdBoletos;
          delete dataPayload.datasVencimento;
          await addBoleto(dataPayload);
        }
        triggerToast(`${count} ${count > 1 ? 'boletos adicionados' : 'boleto adicionado'}.`);
      }
      setBoletoModal(false);
    } catch (err) {
      alert(err.message);
    } finally {
      setIsSavingBoleto(false);
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
    }
  };

  // ── SPREADSHEET IN-LINE DIRECT GRID SAVING ──
  const handleGridCellChange = (id, field, value) => {
    setGridChanges(prev => ({
      ...prev,
      [id]: {
        ...(prev[id] || {}),
        [field]: value
      }
    }));
  };

  // Serviços antigos com desconto cujo total ainda está bruto (qtd × unitário).
  const descontosPendentes = useMemo(() => {
    const todos = [];
    let manuais = 0;
    for (const s of rawServicos) {
      const sit = situacaoDesconto(s);
      if (sit.status === 'aplicar') todos.push({ s, de: sit.de, para: sit.para });
      else if (sit.status === 'manual') manuais++;
    }
    todos.sort((a, b) => String(b.s.data || '').localeCompare(String(a.s.data || '')));
    return { todos, manuais };
  }, [rawServicos]);

  const descontosSelecionados = useMemo(() => {
    const aplicar = descontoDesde
      ? descontosPendentes.todos.filter(x => String(x.s.data || '') >= descontoDesde)
      : descontosPendentes.todos;
    let bruto = 0, liquido = 0, suspeitos = 0, daPlanilha = 0;
    const porAno = {};
    for (const { s, de, para } of aplicar) {
      bruto += de; liquido += para;
      const d = parseFloat(s.desconto) || 0;
      // Desconto igual ao material ou à comissão costuma ser coluna trocada na importação.
      if (Math.abs(d - (parseFloat(s.material) || 0)) < 0.01 || Math.abs(d - (parseFloat(s.valorProdutivo) || 0)) < 0.01) suspeitos++;
      if (s.sheetKey) daPlanilha++;
      const ano = String(s.data || '').slice(0, 4) || 'sem data';
      porAno[ano] = (porAno[ano] || 0) + 1;
    }
    return { aplicar, bruto, liquido, suspeitos, daPlanilha, porAno };
  }, [descontosPendentes, descontoDesde]);

  const aplicarDescontosAntigos = async () => {
    const lista = descontosSelecionados.aplicar;
    if (lista.length === 0 || isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setAplicandoDescontos(true);
    try {
      setProgressModal({ open: true, title: 'Abatendo descontos', current: 0, total: lista.length, message: 'Gravando em lote...', subMessage: 'Leva poucos segundos.' });
      await abaterDescontosEmLote(lista.map(({ s, de, para }) => ({ id: s.id, de, para })), (feito, total) => {
        setProgressModal(prev => ({ ...prev, current: feito, total, message: `Gravando ${feito} de ${total}...` }));
      });
      setDescontoModal(false);
      triggerToast(`${lista.length} serviço(s) recalculados com o desconto.`);
    } catch (err) {
      alert(`Erro ao gravar: ${err.message}. Os lotes já gravados ficaram salvos; abra de novo para continuar.`);
    } finally {
      setAplicandoDescontos(false);
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
    }
  };

  const saveGridChanges = async () => {
    const list = Object.entries(gridChanges);
    if (list.length === 0 || isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSavingGrid(true);
    setProgressModal({
      open: true,
      title: 'Salvando Edição de Planilha',
      current: 0,
      total: list.length,
      message: 'Iniciando atualização de registros...',
      subMessage: 'Por favor, aguarde a gravação no banco para evitar inconsistências.'
    });
    const avisos = [];
    try {
      for (let i = 0; i < list.length; i++) {
        const [id, changes] = list[i];
        setProgressModal({
          open: true,
          title: 'Salvando Edição de Planilha',
          current: i + 1,
          total: list.length,
          message: `Atualizando item ${i + 1} de ${list.length}...`,
          subMessage: 'Por favor, aguarde a gravação no banco para evitar inconsistências.'
        });
        
        if ('valorTotal' in changes) changes.valorTotal = parseFloat(changes.valorTotal) || 0;
        if ('valorUnitario' in changes) changes.valorUnitario = parseFloat(changes.valorUnitario) || 0;
        if ('desconto' in changes) changes.desconto = parseFloat(changes.desconto) || 0;
        if ('valorOS' in changes) changes.valorOS = parseFloat(changes.valorOS) || 0;
        if ('valorProduto' in changes) changes.valorProduto = parseFloat(changes.valorProduto) || 0;
        if ('valorBoleto' in changes) changes.valorBoleto = parseFloat(changes.valorBoleto) || 0;
        if ('valorParcela' in changes) changes.valorParcela = parseFloat(changes.valorParcela) || 0;
        if ('parcela' in changes) changes.parcela = parseInt(changes.parcela, 10) || 1;
        if ('totalParcelas' in changes) changes.totalParcelas = parseInt(changes.totalParcelas, 10) || 1;
        if ('numParcelas' in changes) changes.numParcelas = parseInt(changes.numParcelas, 10) || 0;

        if (activeTab === 'servicos' && ('pagamento' in changes || 'numParcelas' in changes)) {
          const original = rawServicos.find(s => s.id === id) || {};
          const pagamentoFinal = 'pagamento' in changes ? changes.pagamento : original.pagamento;
          const ehPrazo = String(pagamentoFinal || '').toLowerCase().includes('prazo');
          if (ehPrazo) {
            const n = 'numParcelas' in changes ? changes.numParcelas : (parseInt(original.numParcelas, 10) || 0);
            if (n < 1) changes.numParcelas = 1;
          } else {
            changes.numParcelas = 0;
          }
        }

        if ('setor' in changes) {
          if (activeTab === 'boletos') {
            changes.setores = parseBoletoSectors(changes.setor);
          } else if (activeTab === 'compras') {
            changes.setores = parseCompraSectors(changes.setor);
          }
        }

        if (activeTab === 'servicos') {
          const res = await updateServico(id, changes);
          if (res?.aviso) avisos.push(res.aviso);
        }
        else if (activeTab === 'compras') await updateCompra(id, changes);
        else if (activeTab === 'boletos') await updateBoleto(id, changes);
        else if (activeTab === 'recebiveis') await updateRecebivel(id, changes);
      }
      triggerToast(avisos.length > 0 ? avisos[0] : 'Alterações salvas com sucesso.');
      setGridEditMode(false);
      setGridChanges({});
    } catch (err) {
      alert('Erro: ' + err.message);
    } finally {
      setIsSavingGrid(false);
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
    }
  };

  // Bulk deletes
  const handleDeleteSelectedServicos = async () => {
    if (!window.confirm(`Excluir ${selectedServicos.length} serviços selecionados?`)) return;
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    const total = selectedServicos.length;
    setProgressModal({
      open: true,
      title: 'Excluindo Serviços',
      current: 0,
      total,
      message: 'Removendo registros selecionados...',
      subMessage: 'Aguarde a exclusão permanente no banco de dados.'
    });
    try {
      for (let i = 0; i < total; i++) {
        const id = selectedServicos[i];
        setProgressModal({
          open: true,
          title: 'Excluindo Serviços',
          current: i + 1,
          total,
          message: `Excluindo registro ${i + 1} de ${total}...`,
          subMessage: 'Aguarde a exclusão permanente no banco de dados.'
        });
        await deleteServico(id);
      }
      setSelectedServicos([]);
      triggerToast('Registros excluídos com sucesso.');
    } catch (err) {
      alert('Erro ao excluir: ' + err.message);
    } finally {
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
    }
  };

  const handleDeleteRecebivel = async (item) => {
    if (!window.confirm(`Excluir a parcela ${item.parcela}/${item.totalParcelas} da OS ${item.os || '-'}?`)) return;
    try {
      await deleteRecebivel(item.id);
      setSelectedRecebiveis(prev => prev.filter(x => x !== item.id));
      triggerToast('Recebível excluído.');
    } catch (err) {
      alert('Erro ao excluir: ' + err.message);
    }
  };

  const handleDeleteSelectedRecebiveis = async () => {
    if (selectedRecebiveis.length === 0) return;
    if (!window.confirm(`Excluir ${selectedRecebiveis.length} recebível(is) selecionado(s)? Esta ação não pode ser desfeita.`)) return;
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setProgressModal({
      open: true,
      title: 'Excluindo Recebíveis',
      current: 0,
      total: selectedRecebiveis.length,
      message: 'Removendo parcelas selecionadas...',
      subMessage: 'Aguarde a exclusão permanente no banco de dados.'
    });
    try {
      await deleteRecebiveisEmLote(selectedRecebiveis);
      setSelectedRecebiveis([]);
      triggerToast('Recebíveis excluídos com sucesso.');
    } catch (err) {
      alert('Erro ao excluir: ' + err.message);
    } finally {
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
    }
  };

  const handleMarcarRecebidosSelected = async () => {
    if (selectedRecebiveis.length === 0) return;
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    try {
      await marcarRecebiveisEmLote(selectedRecebiveis, 'Recebido');
      triggerToast(`${selectedRecebiveis.length} recebível(is) marcado(s) como Recebido.`);
      setSelectedRecebiveis([]);
    } catch (err) {
      alert('Erro ao atualizar recebíveis: ' + err.message);
    } finally {
      isSubmittingRef.current = false;
    }
  };

  // Define a Empresa / Titular de vários serviços de uma vez. Usa updateServico
  // para que os recebíveis de cada serviço recebam a mesma empresa.
  const handleDefinirTitularServicosSelected = async (titularNota) => {
    if (selectedServicos.length === 0 || isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    const ids = [...selectedServicos];
    const total = ids.length;
    const titulo = 'Atualizando Empresa';
    setProgressModal({ open: true, title: titulo, current: 0, total, message: `Definindo ${total} serviço(s) como "${titularNota}"...`, subMessage: 'Não feche a página.' });
    let count = 0;
    try {
      for (let i = 0; i < ids.length; i++) {
        setProgressModal({ open: true, title: titulo, current: i + 1, total, message: `Gravando (${i + 1}/${total})...`, subMessage: 'Não feche a página.' });
        await updateServico(ids[i], { titularNota });
        count++;
      }
      triggerToast(`${count} serviço(s) definido(s) como ${titularNota}.`);
      setSelectedServicos([]);
    } catch (err) {
      alert(`Erro ao definir empresa (${count} gravado(s) antes do erro): ` + err.message);
    } finally {
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
    }
  };

  const handleDefinirTitularRecebiveisSelected = async (titularNota) => {
    if (selectedRecebiveis.length === 0) return;
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    const total = selectedRecebiveis.length;
    setProgressModal({
      open: true,
      title: 'Atualizando Titular',
      current: 0,
      total,
      message: `Definindo ${total} recebível(is) como "${titularNota}"...`,
      subMessage: 'Salvando alteração em lote no banco de dados.'
    });
    try {
      await atualizarTitularRecebiveisEmLote(selectedRecebiveis, titularNota);
      triggerToast(`${total} recebível(is) definido(s) como ${titularNota}.`);
      setSelectedRecebiveis([]);
    } catch (err) {
      alert('Erro ao definir titular: ' + err.message);
    } finally {
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
    }
  };

  const handleBaixarVencidosMes7 = async () => {
    if (!window.confirm('Deseja marcar como "Recebido" todas as parcelas pendentes com vencimento até o mês 07 (Julho)?')) return;
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setProgressModal({
      open: true,
      title: 'Baixando Vencidos',
      current: 0,
      total: 1,
      message: 'Atualizando recebíveis até o mês 07...',
      subMessage: 'Marcando parcelas pendentes como Recebidas no banco de dados.'
    });
    try {
      const count = await baixarRecebiveisVencidosAteMes7();
      triggerToast(count > 0 ? `${count} parcela(s) vencida(s) até mês 07 marcada(s) como Recebido.` : 'Nenhuma parcela pendente até o mês 07 encontrada.');
    } catch (err) {
      alert('Erro ao baixar parcelas: ' + err.message);
    } finally {
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
    }
  };

  const handleDeleteSelectedCompras = async () => {
    if (!window.confirm(`Excluir ${selectedCompras.length} compras selecionadas?`)) return;
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    const total = selectedCompras.length;
    setProgressModal({
      open: true,
      title: 'Excluindo Compras',
      current: 0,
      total,
      message: 'Removendo compras selecionadas...',
      subMessage: 'Aguarde a exclusão permanente no banco de dados.'
    });
    try {
      for (let i = 0; i < total; i++) {
        const id = selectedCompras[i];
        setProgressModal({
          open: true,
          title: 'Excluindo Compras',
          current: i + 1,
          total,
          message: `Excluindo compra ${i + 1} de ${total}...`,
          subMessage: 'Aguarde a exclusão permanente no banco de dados.'
        });
        await deleteCompra(id);
      }
      setSelectedCompras([]);
      triggerToast('Registros excluídos com sucesso.');
    } catch (err) {
      alert('Erro ao excluir: ' + err.message);
    } finally {
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
    }
  };

  const handleDeleteSelectedBoletos = async () => {
    if (!window.confirm(`Excluir ${selectedBoletos.length} boletos selecionados?`)) return;
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    const total = selectedBoletos.length;
    setProgressModal({
      open: true,
      title: 'Excluindo Boletos',
      current: 0,
      total,
      message: 'Removendo boletos selecionados...',
      subMessage: 'Aguarde a exclusão permanente no banco de dados.'
    });
    try {
      for (let i = 0; i < total; i++) {
        const id = selectedBoletos[i];
        setProgressModal({
          open: true,
          title: 'Excluindo Boletos',
          current: i + 1,
          total,
          message: `Excluindo boleto ${i + 1} de ${total}...`,
          subMessage: 'Aguarde a exclusão permanente no banco de dados.'
        });
        await deleteBoleto(id);
      }
      setSelectedBoletos([]);
      triggerToast('Registros excluídos com sucesso.');
    } catch (err) {
      alert('Erro ao excluir: ' + err.message);
    } finally {
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
    }
  };

  // ── EXCEL PASTE PARSE LOGIC ──
  const parseExcelNumber = (v) => {
    let s = String(v ?? '').trim();
    if (!s || s === '-') return 0;
    s = s.replace(/R\$/gi, '').replace(/\s/g, '');
    if (s.includes(',') && s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
    const n = parseFloat(s);
    return isNaN(n) ? 0 : n;
  };

  const parseExcelDate = (v) => {
    let s = String(v ?? '').trim();
    if (!s) return '';
    const m = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})/);
    if (m) {
      const p1 = parseInt(m[1], 10);
      const p2 = parseInt(m[2], 10);
      const year = m[3];
      if (p1 > 12) {
        return `${year}-${String(p2).padStart(2, '0')}-${String(p1).padStart(2, '0')}`;
      } else if (p2 > 12) {
        return `${year}-${String(p1).padStart(2, '0')}-${String(p2).padStart(2, '0')}`;
      } else {
        return `${year}-${String(p2).padStart(2, '0')}-${String(p1).padStart(2, '0')}`;
      }
    }
    return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
  };

  const cleanCell = (v) => {
    let s = String(v ?? '').trim();
    return s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s;
  };

  const handleImportParse = (text, type = importType) => {
    setImportText(text);
    if (!text.trim()) { setImportPreview(null); setParsedImportItems([]); return; }

    const lines = text.split(/\r?\n/).map(l => l.split('\t')).filter(cols => cols.length > 1 || (cols.length === 1 && cols[0].trim() !== ''));
    let startIndex = 0;
    
    const norm = (str) => String(str || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    const firstRowHasHeaders = lines[0] && lines[0].some(cell => {
      const c = norm(cell);
      return ['data', 'mes', 'forma', 'cliente', 'material', 'fornecedor', 'valor', 'boleto', 'vencimento', 'lancamento', 'setor', 'os'].includes(c);
    });

    let headerMap = {};
    if (firstRowHasHeaders) {
      lines[0].forEach((cell, idx) => {
        headerMap[norm(cell)] = idx;
      });
      startIndex = 1;
    }

    if (lines.length <= startIndex) {
      setImportPreview(<span style={{ color: 'var(--red)' }}>Nenhum dado válido encontrado.</span>);
      setParsedImportItems([]);
      return;
    }

    const parsedList = [];
    for (let i = startIndex; i < lines.length; i++) {
      const cols = lines[i];
      if (cols.length === 1 && cols[0].trim() === '') continue;

      const getVal = (headerNames, fallbackIndex) => {
        for (const name of headerNames) {
          const normName = norm(name);
          if (headerMap[normName] !== undefined) {
            return cols[headerMap[normName]];
          }
        }
        if (fallbackIndex !== undefined && fallbackIndex < cols.length) {
          return cols[fallbackIndex];
        }
        return '';
      };

      if (type === 'servicos') {
        let dataVal = '';
        let mesVal = '';
        let setorVal = '';
        let pagamentoVal = '';
        let clienteVal = '';
        let descricaoVal = '';
        let osVal = '';
        let qtdVal = 1;
        let unitVal = 0;
        let totalVal = 0;
        let descontoVal = 0;
        let produtivoVal = '';
        let valorProdutivoVal = 0;
        let materialVal = 0;
        let tipoServicoVal = 'Serviços';

        if (firstRowHasHeaders) {
          dataVal = getVal(['data']);
          mesVal = getVal(['mes']);
          setorVal = getVal(['setor', 'lancamento', 'departamento']);
          pagamentoVal = getVal(['pagamento', 'forma de compra', 'forma compra', 'forma']);
          clienteVal = getVal(['cliente', 'nome do cliente', 'nome cliente']);
          descricaoVal = getVal(['descricao', 'descricao do material', 'descricao material', 'material/servico']);
          osVal = getVal(['os', 'nº da os', 'no da os', 'num os', 'nº os', 'no os', 'numero os']);
          qtdVal = parseExcelNumber(getVal(['qtd', 'quantidade'])) || 1;
          unitVal = parseExcelNumber(getVal(['valor unit.', 'valor unitario', 'valor unit']));
          totalVal = parseExcelNumber(getVal(['valor total', 'valor da os', 'valor os', 'total', 'valor']));
          descontoVal = parseExcelNumber(getVal(['desconto']));
          produtivoVal = getVal(['produtivo', 'mecanico']);
          valorProdutivoVal = parseExcelNumber(getVal(['comissao', 'valor produtivo']));
          materialVal = parseExcelNumber(getVal(['material', 'valor material']));
          tipoServicoVal = getVal(['tipo de servico', 'tipo servico', 'servico']);
          if (!tipoServicoVal) {
            tipoServicoVal = setorVal || 'Serviços';
          }
          if (!setorVal && tipoServicoVal) {
            setorVal = tipoServicoVal;
          }
        } else {
          const count = cols.length;
          if (count === 12) {
            dataVal = cols[0];
            mesVal = cols[1];
            setorVal = cols[2];
            pagamentoVal = cols[3];
            clienteVal = cols[4];
            descricaoVal = cols[5];
            osVal = cols[6];
            totalVal = parseExcelNumber(cols[7]);
            unitVal = totalVal;
            materialVal = parseExcelNumber(cols[10]);
            produtivoVal = cols[11];
            tipoServicoVal = cols[2] || 'Torneadora';
          } else if (count === 14) {
            dataVal = cols[0];
            setorVal = cols[1];
            clienteVal = cols[2];
            descricaoVal = cols[3];
            tipoServicoVal = cols[4];
            qtdVal = parseExcelNumber(cols[5]) || 1;
            osVal = cols[6];
            unitVal = parseExcelNumber(cols[7]);
            totalVal = parseExcelNumber(cols[8]);
            descontoVal = parseExcelNumber(cols[9]);
            pagamentoVal = cols[10];
            produtivoVal = cols[11];
            valorProdutivoVal = parseExcelNumber(cols[12]);
            materialVal = parseExcelNumber(cols[13]);
          } else if (count === 15) {
            dataVal = cols[0];
            mesVal = cols[1];
            setorVal = cols[2];
            clienteVal = cols[3];
            descricaoVal = cols[4];
            tipoServicoVal = cols[5];
            qtdVal = parseExcelNumber(cols[6]) || 1;
            osVal = cols[7];
            unitVal = parseExcelNumber(cols[8]);
            totalVal = parseExcelNumber(cols[9]);
            descontoVal = parseExcelNumber(cols[10]);
            pagamentoVal = cols[11];
            produtivoVal = cols[12];
            valorProdutivoVal = parseExcelNumber(cols[13]);
            materialVal = parseExcelNumber(cols[14]);
          } else {
            while (cols.length < 16) cols.push('');
            dataVal = cols[0];
            mesVal = cols[1];
            setorVal = cols[2];
            pagamentoVal = cols[3];
            clienteVal = cols[5];
            descricaoVal = cols[6];
            qtdVal = parseExcelNumber(cols[7]) || 1;
            osVal = cols[8];
            unitVal = parseExcelNumber(cols[9]);
            totalVal = parseExcelNumber(cols[10]);
            produtivoVal = cols[11];
            valorProdutivoVal = parseExcelNumber(cols[12]);
            descontoVal = parseExcelNumber(cols[13]);
            materialVal = parseExcelNumber(cols[14]);
            tipoServicoVal = cols[15];
          }
        }

        const isPrazo = norm(pagamentoVal).includes('prazo');

        const cleanSetor = cleanCell(setorVal);
        const cleanTipo = cleanCell(tipoServicoVal);
        let resolvedSector = normalizeSector(cleanSetor);
        const normTipo = normalizeSector(cleanTipo);

        if (['Torneadora', 'Caldeiraria', 'Retifica', 'Mecanica', 'Peças'].includes(normTipo)) {
          if (!cleanSetor || resolvedSector === 'Retifica' || (resolvedSector === 'Torneadora' && normTipo === 'Caldeiraria')) {
            resolvedSector = normTipo;
          }
        }
        if (!resolvedSector) {
          resolvedSector = (currentUser && currentUser.sector !== 'all' ? currentUser.sector : 'Torneadora');
        }

        parsedList.push({
          data: parseExcelDate(dataVal),
          mes: mesVal || getDateInfo(parseExcelDate(dataVal)).mesName,
          setor: resolvedSector,
          pagamento: isPrazo ? 'À prazo' : 'À vista',
          cliente: cleanCell(clienteVal) || 'Cliente Importado',
          descricao: cleanCell(descricaoVal),
          qtd: qtdVal,
          os: cleanCell(osVal),
          valorUnitario: unitVal || (totalVal / qtdVal) || 0,
          valorTotal: totalVal || (unitVal * qtdVal) || 0,
          produtivo: cleanCell(produtivoVal),
          valorProdutivo: valorProdutivoVal || 0,
          desconto: descontoVal || 0,
          material: materialVal || 0,
          tipoServico: cleanTipo || resolvedSector || 'Serviços',
          numParcelas: isPrazo ? 1 : 0
        });
      } else if (type === 'compras') {
        let dataVal = '';
        let mesVal = '';
        let setorVal = '';
        let formaVal = '';
        let solicitanteVal = '';
        let descricaoVal = '';
        let numOSVal = '';
        let valorOSVal = 0;
        let valorProdutoVal = 0;
        let fornecedorVal = '';
        let numPedidoVal = '';
        let categoriaVal = 'Almoxarifado';

        if (firstRowHasHeaders) {
          dataVal = getVal(['data']);
          mesVal = getVal(['mes']);
          setorVal = getVal(['setor', 'lancamento']);
          formaVal = getVal(['forma', 'forma de compra', 'forma compra', 'pagamento']);
          solicitanteVal = getVal(['solicitante']);
          descricaoVal = getVal(['descricao', 'descricao do material', 'descricao material']);
          numOSVal = getVal(['os', 'nº da os', 'no da os', 'num os', 'nº os', 'no os', 'numero os']);
          valorOSVal = parseExcelNumber(getVal(['valor os', 'valor da os']));
          valorProdutoVal = parseExcelNumber(getVal(['valor produto', 'valor', 'valor peca', 'valor unitario']));
          fornecedorVal = getVal(['fornecedor']);
          numPedidoVal = getVal(['nº pedido', 'no pedido', 'num pedido', 'numero pedido']);
          categoriaVal = getVal(['categoria']) || 'Almoxarifado';
        } else {
          while (cols.length < 12) cols.push('');
          dataVal = cols[0];
          mesVal = cols[1];
          setorVal = cols[2];
          formaVal = cols[3];
          solicitanteVal = cols[4];
          descricaoVal = cols[5];
          numOSVal = cols[6];
          valorOSVal = parseExcelNumber(cols[7]);
          valorProdutoVal = parseExcelNumber(cols[8]);
          fornecedorVal = cols[9];
          numPedidoVal = cols[10];
          categoriaVal = cols[11];
        }

        const isPrazo = norm(formaVal).includes('prazo');
        const secsNormalized = parseCompraSectors(setorVal);

        parsedList.push({
          data: parseExcelDate(dataVal),
          mes: mesVal || getDateInfo(parseExcelDate(dataVal)).mesName,
          setor: setorVal || 'Todos',
          setores: secsNormalized,
          formaCompra: isPrazo ? 'À prazo' : 'À vista',
          solicitante: cleanCell(solicitanteVal),
          descricao: cleanCell(descricaoVal) || 'Compra Importada',
          numOS: cleanCell(numOSVal),
          valorOS: valorOSVal || 0,
          valorProduto: valorProdutoVal || 0,
          fornecedor: cleanCell(fornecedorVal),
          numPedido: cleanCell(numPedidoVal),
          categoria: cleanCell(categoriaVal) || 'Almoxarifado',
          numParcelas: isPrazo ? 1 : 0
        });
      } else if (type === 'boletos') {
        let mesVencVal = '';
        let dataVencVal = '';
        let fornecedorVal = '';
        let valorBoletoVal = 0;
        let setorVal = 'Todos';
        let titularNotaVal = '';
        let categoriaVal = '';

        if (firstRowHasHeaders) {
          mesVencVal = getVal(['mes', 'mes vencimento', 'mesvencimento']);
          dataVencVal = getVal(['data', 'data vencimento', 'datavencimento', 'vencimento']);
          fornecedorVal = getVal(['fornecedor', 'nome fornecedor']);
          valorBoletoVal = parseExcelNumber(getVal(['valor', 'valor boleto', 'valorboleto']));
          setorVal = getVal(['setor', 'setores', 'lancamento']);
          titularNotaVal = getVal(['titular', 'titular nota', 'empresa']);
          categoriaVal = getVal(['categoria', 'categoria da despesa']);
        } else {
          while (cols.length < 7) cols.push('');
          mesVencVal = cols[0];
          dataVencVal = cols[1];
          fornecedorVal = cols[2];
          valorBoletoVal = parseExcelNumber(cols[3]);
          setorVal = cols[4];
          titularNotaVal = cols[5];
          categoriaVal = cols[6];
        }

        const secsNormalized = parseBoletoSectors(setorVal);

        parsedList.push({
          mesVencimento: cleanCell(mesVencVal),
          dataVencimento: parseExcelDate(dataVencVal),
          fornecedor: cleanCell(fornecedorVal),
          valorBoleto: valorBoletoVal || 0,
          setor: setorVal || 'Todos',
          setores: secsNormalized,
          status: 'Pago',
          dataPagamento: parseExcelDate(dataVencVal),
          titularNota: cleanCell(titularNotaVal) || 'LF Carvalho',
          categoria: cleanCell(categoriaVal) || 'Outros'
        });
      }
    }

    setParsedImportItems(parsedList);
    const typeLabel = type === 'servicos' ? 'Serviços' : type === 'compras' ? 'Compras' : 'Boletos';
    setImportPreview(
      <div style={{ color: 'var(--green)', textAlign: 'left' }}>
        <strong>✔ Formato Identificado:</strong> {typeLabel}<br/>
        <strong>📊 Registros Encontrados:</strong> {parsedList.length} linhas de dados.<br/>
        <small style={{ color: 'var(--muted)', marginTop: '4px', display: 'block' }}>Clique no botão abaixo para salvar permanentemente no banco.</small>
      </div>
    );
  };

  const openImportModal = () => {
    const defaultType = ['servicos', 'compras', 'boletos'].includes(activeTab) ? activeTab : 'servicos';
    setImportType(defaultType);
    setImportText('');
    setImportPreview(null);
    setParsedImportItems([]);
    setImportModal(true);
  };

  const confirmImport = async () => {
    if (parsedImportItems.length === 0 || isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsImporting(true);
    const totalItems = parsedImportItems.length;
    setProgressModal({
      open: true,
      title: 'Importando Planilha',
      current: 0,
      total: totalItems,
      message: 'Iniciando gravação no banco...',
      subMessage: 'Gravando lançamentos no banco de dados. Não feche a página para evitar duplicidades.'
    });
    try {
      let count = 0;
      for (let i = 0; i < totalItems; i++) {
        const item = parsedImportItems[i];
        if (currentUser && !currentUser.isAdmin) {
          if (importType !== 'boletos') {
            const itemSec = normalizeSector(item.setor);
            const isAllowed = currentUser.allowedSectors && currentUser.allowedSectors.includes(itemSec);
            if (!isAllowed) {
              item.setor = currentUser.sector;
            } else {
              item.setor = itemSec;
            }
          }
        }

        const desc = item.cliente || item.fornecedor || item.descricao || `Linha ${i + 1}`;
        setProgressModal({
          open: true,
          title: 'Importando Planilha',
          current: i + 1,
          total: totalItems,
          message: `Gravando (${i + 1}/${totalItems}): ${desc}`,
          subMessage: 'Gravando lançamentos no banco de dados. Não feche a página para evitar duplicidades.'
        });

        if (importType === 'servicos') {
          await addServico(item);
        } else if (importType === 'compras') {
          await addCompra(item);
        } else if (importType === 'boletos') {
          await addBoleto(item);
        }
        count++;
      }
      triggerToast(`${count} registros importados com sucesso.`);
      setImportModal(false);
      setImportText('');
      setImportPreview(null);
      setParsedImportItems([]);
    } catch (err) {
      alert('Erro na importação: ' + err.message);
    } finally {
      setIsImporting(false);
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
    }
  };

  // ── PENDENTES DA PLANILHA RETÍFICA ──
  const atualizarContagemRetifica = () => {
    if (!currentUser?.isAdmin) return;
    contarPendentes().then(setRetificaContagem).catch(err => console.error('Erro ao contar pendentes da Retífica:', err));
  };

  useEffect(() => {
    atualizarContagemRetifica();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.isAdmin]);

  // Fila em tempo real enquanto a janela está aberta
  useEffect(() => {
    if (!retificaModal) return undefined;
    const unsub = ouvirPendentes(retificaAba, retificaStatus, (list) => {
      setRetificaFila(list);
      setRetificaSel(prev => {
        const ids = new Set(list.map(p => p.id));
        return new Set([...prev].filter(id => ids.has(id)));
      });
    }, (err) => setRetificaMsg('Erro ao ler a fila de pendentes: ' + err.message));
    return () => unsub();
  }, [retificaModal, retificaAba, retificaStatus]);

  const puxarRetifica = async (aba = retificaAba) => {
    if (loading) {
      setRetificaMsg('Aguarde os dados do sistema terminarem de carregar antes de puxar a planilha.');
      return;
    }
    setRetificaLoading(true);
    setRetificaMsg('Puxando a planilha...');
    try {
      const { cols, rows } = await carregarAbaRetifica(aba);
      const parsed = aba === 'compras' ? parseComprasRetifica(rows, cols) : parseServicosRetifica(rows, cols);
      const base = aba === 'compras' ? allCompras : allServicos;
      const res = await sincronizarPendentes({
        aba,
        parsed,
        base,
        usuario: currentUser?.email,
        // Proteção: muitas linhas novas de uma vez costuma indicar base incompleta
        confirmar: async (n) => n <= 300 || window.confirm(`A planilha tem ${n} linhas que ainda não estão no sistema nem na fila. Colocar todas em pendentes?`),
      });
      if (res.cancelado) {
        setRetificaMsg('Nada foi colocado em pendentes.');
      } else {
        setRetificaMsg(
          res.novos === 0
            ? `Nenhuma linha nova na planilha (${res.total} linhas: ${res.jaNaBase} já no sistema, ${res.jaNaFila} já na fila).`
            : `${res.novos} linha(s) nova(s) da planilha entraram em pendentes.`
        );
      }
      atualizarContagemRetifica();
    } catch (err) {
      setRetificaMsg('Erro: ' + err.message);
    } finally {
      setRetificaLoading(false);
    }
  };

  const abrirRetificaImport = (aba) => {
    const a = aba === 'compras' ? 'compras' : 'servicos';
    setRetificaAba(a);
    setRetificaStatus('pendente');
    setRetificaFila([]);
    setRetificaSel(new Set());
    setRetificaDrafts({});
    setRetificaMsg(null);
    setRetificaPage(1);
    setRetificaMarcarValidada(false);
    setRetificaModal(true);
    puxarRetifica(a);
  };

  const fecharRetifica = () => {
    setRetificaModal(false);
    atualizarContagemRetifica();
  };

  const itemRetifica = (p) => retificaDrafts[p.id] || p.item;

  const editarRetificaItem = (p, patch) => {
    setRetificaDrafts(prev => {
      const atual = prev[p.id] || p.item;
      const novo = { ...atual, ...patch };
      // Compras: mudar o desconto recalcula o valor líquido do produto
      if ('descontoCompra' in patch) {
        const bruto = parseFloat(atual.valorBruto ?? ((parseFloat(atual.valorProduto) || 0) + (parseFloat(atual.descontoCompra) || 0))) || 0;
        novo.valorBruto = bruto;
        novo.valorProduto = +(bruto - (parseFloat(patch.descontoCompra) || 0)).toFixed(2);
      }
      return { ...prev, [p.id]: novo };
    });
  };

  // Grava a edição na fila (ao sair do campo)
  const salvarRetificaItem = async (p, item = retificaDrafts[p.id]) => {
    if (!item) return;
    try {
      await salvarItemPendente(p.id, item, currentUser?.email);
      setRetificaDrafts(prev => {
        if (prev[p.id] !== item) return prev;
        const { [p.id]: _, ...rest } = prev;
        return rest;
      });
    } catch (err) {
      setRetificaMsg('Erro ao salvar edição: ' + err.message);
    }
  };

  const editarESalvarRetifica = (p, patch) => {
    const item = { ...itemRetifica(p), ...patch };
    setRetificaDrafts(prev => ({ ...prev, [p.id]: item }));
    salvarRetificaItem(p, item);
  };

  const toggleRetificaSel = (id) => {
    setRetificaSel(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const selecionadosRetifica = () => retificaFila.filter(p => retificaSel.has(p.id));

  const aprovarRetifica = async () => {
    const sel = selecionadosRetifica();
    if (sel.length === 0 || isSubmittingRef.current) return;
    if (retificaAba === 'servicos') {
      const semTitular = sel.filter(p => !itemRetifica(p).titularNota).length;
      if (semTitular > 0) {
        alert(`${semTitular} serviço(s) selecionado(s) sem Empresa / Titular. Preencha a coluna Empresa antes de aprovar.`);
        return;
      }
    }
    if (!window.confirm(`Aprovar ${sel.length} lançamento(s) da Retífica e gravar na base?`)) return;
    isSubmittingRef.current = true;
    setIsImporting(true);
    const titulo = 'Aprovando pendentes da Retífica';
    setProgressModal({ open: true, title: titulo, current: 0, total: sel.length, message: 'Iniciando...', subMessage: 'Não feche a página.' });
    let count = 0;
    try {
      for (let i = 0; i < sel.length; i++) {
        const p = sel[i];
        const item = { ...itemRetifica(p), setor: 'Retifica' };
        setProgressModal({ open: true, title: titulo, current: i + 1, total: sel.length, message: `Gravando (${i + 1}/${sel.length}): ${item.cliente || item.fornecedor || item.descricao || ''}`, subMessage: 'Não feche a página.' });
        if (p.aba === 'compras') {
          await addCompra(item);
        } else {
          const ehPrazo = String(item.pagamento).toLowerCase().includes('prazo');
          await addServico({ ...item, vendaValidada: ehPrazo ? retificaMarcarValidada : false });
        }
        await removerPendentes([p.id]);
        count++;
      }
      triggerToast(`${count} lançamento(s) da Retífica aprovado(s) e gravado(s).`);
    } catch (err) {
      alert(`Erro na aprovação (${count} gravado(s) antes do erro): ` + err.message);
    } finally {
      setRetificaSel(new Set());
      setIsImporting(false);
      isSubmittingRef.current = false;
      setProgressModal(prev => ({ ...prev, open: false }));
      atualizarContagemRetifica();
    }
  };

  const mudarStatusRetifica = async (acao) => {
    const ids = selecionadosRetifica().map(p => p.id);
    if (ids.length === 0) return;
    const rejeitar = acao === 'rejeitar';
    if (rejeitar && !window.confirm(`Rejeitar ${ids.length} lançamento(s)? Eles não voltam para pendentes na próxima puxada (dá para restaurar em "Rejeitados").`)) return;
    try {
      if (rejeitar) await rejeitarPendentes(ids, currentUser?.email);
      else await restaurarPendentes(ids, currentUser?.email);
      setRetificaSel(new Set());
      triggerToast(`${ids.length} lançamento(s) ${rejeitar ? 'rejeitado(s)' : 'devolvido(s) para pendentes'}.`);
      atualizarContagemRetifica();
    } catch (err) {
      alert('Erro: ' + err.message);
    }
  };

  // ── CHARTS SETUP ──
  const barChartData = useMemo(() => {
    const revenueByDept = { Mecanica: 0, Peças: 0, Retifica: 0, Torneadora: 0, Caldeiraria: 0 };
    const comprasByDept = { Mecanica: 0, Peças: 0, Retifica: 0, Torneadora: 0, Caldeiraria: 0 };

    dashboardStats.sFiltered.forEach(s => {
      const sec = normalizeSector(s.setor);
      if (revenueByDept[sec] !== undefined) revenueByDept[sec] += (parseFloat(s.valorTotal) || 0);
    });

    dashboardStats.cFiltered.forEach(c => {
      const secs = c.setores && c.setores.length > 0 ? c.setores : parseCompraSectors(c.setor);
      const valSplit = (parseFloat(c.valorProduto) || 0) / secs.length;
      secs.forEach(s => {
        const sec = normalizeSector(s);
        if (comprasByDept[sec] !== undefined) comprasByDept[sec] += valSplit;
      });
    });

    const labels = DEPARTMENTS.map(d => DEPT_LABELS[d]);
    return {
      labels,
      datasets: [
        { label: 'Serviços (Receita)', data: DEPARTMENTS.map(d => revenueByDept[d]), backgroundColor: 'rgba(31, 182, 255, 0.85)', borderRadius: 6 },
        { label: 'Compras (Custos Internos)', data: DEPARTMENTS.map(d => comprasByDept[d]), backgroundColor: 'rgba(236, 177, 31, 0.75)', borderRadius: 6 }
      ]
    };
  }, [dashboardStats]);

  const commissionChartData = useMemo(() => {
    const grouped = {};
    dashboardStats.sFiltered.forEach(s => {
      const name = s.produtivo || 'Não informado';
      const val = parseFloat(s.valorProdutivo) || 0;
      if (val > 0) {
        grouped[name] = (grouped[name] || 0) + val;
      }
    });
    const sorted = Object.entries(grouped).sort((a, b) => b[1] - a[1]).slice(0, 8);
    return {
      labels: sorted.map(s => s[0]),
      datasets: [{ label: 'Comissão', data: sorted.map(s => s[1]), backgroundColor: 'rgba(31,182,255,0.7)', borderRadius: 8 }]
    };
  }, [dashboardStats]);

  const serviceTypeChartData = useMemo(() => {
    const grouped = {};
    dashboardStats.sFiltered.forEach(s => {
      let type = s.tipoServico || s.descricao || 'Outros';
      type = type.trim();
      type = type.charAt(0).toUpperCase() + type.slice(1).toLowerCase();
      const val = parseFloat(s.valorTotal) || 0;
      if (val > 0) {
        grouped[type] = (grouped[type] || 0) + val;
      }
    });
    const sorted = Object.entries(grouped).sort((a, b) => b[1] - a[1]).slice(0, 8);
    return {
      labels: sorted.map(x => x[0]),
      datasets: [{ label: 'Faturamento', data: sorted.map(x => x[1]), backgroundColor: 'rgba(31, 182, 255, 0.75)', borderRadius: 8 }]
    };
  }, [dashboardStats]);

  // Filtro de Categoria (despesa) aplicado só aos gráficos de boletos — não
  // altera as demais métricas do dashboard (entradas/saídas/saldo).
  const boletosParaGraficos = useMemo(() => {
    if (categoriaFilter === 'all') return dashboardStats.splitBoletosList;
    return dashboardStats.splitBoletosList.filter(b => (b.categoria || 'Outros') === categoriaFilter);
  }, [dashboardStats, categoriaFilter]);

  const despesasPieData = useMemo(() => {
    const categorized = {};
    boletosParaGraficos.forEach(b => {
      const cat = b.fornecedor || 'Diversos';
      categorized[cat] = (categorized[cat] || 0) + (parseFloat(b.valorSplit) || 0);
    });
    const sorted = Object.entries(categorized).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const sumOthers = Object.entries(categorized).sort((a, b) => b[1] - a[1]).slice(5).reduce((sum, x) => sum + x[1], 0);
    if (sumOthers > 0) {
      sorted.push(['Outros fornecedores', sumOthers]);
    }
    return {
      labels: sorted.map(s => s[0]),
      datasets: [{
        data: sorted.map(s => s[1]),
        backgroundColor: [
          'rgba(31, 182, 255, 0.85)',
          'rgba(236, 177, 31, 0.8)',
          'rgba(244, 63, 94, 0.8)',
          'rgba(14, 165, 233, 0.8)',
          'rgba(168, 85, 247, 0.8)',
          'rgba(156, 163, 175, 0.8)'
        ],
        borderWidth: 0
      }]
    };
  }, [boletosParaGraficos]);

  const despesasCategoriaChartData = useMemo(() => {
    const categorized = {};
    boletosParaGraficos.forEach(b => {
      const cat = b.categoria || 'Outros';
      categorized[cat] = (categorized[cat] || 0) + (parseFloat(b.valorSplit) || 0);
    });
    const sorted = Object.entries(categorized).sort((a, b) => b[1] - a[1]).slice(0, 8);
    return {
      labels: sorted.map(s => s[0]),
      datasets: [{
        data: sorted.map(s => s[1]),
        backgroundColor: [
          'rgba(31, 182, 255, 0.85)',
          'rgba(236, 177, 31, 0.8)',
          'rgba(244, 63, 94, 0.8)',
          'rgba(14, 165, 233, 0.8)',
          'rgba(168, 85, 247, 0.8)',
          'rgba(78, 226, 71, 0.8)',
          'rgba(251, 146, 60, 0.8)',
          'rgba(156, 163, 175, 0.8)'
        ],
        borderWidth: 0
      }]
    };
  }, [boletosParaGraficos]);

  const chartCaixaMensal = useMemo(() => {
    const sForYear = allServicos.filter(s => {
      const y = s.data ? s.data.split('-')[0] : '';
      const sectorMatch = deptFilter === 'all' || normalizeSector(s.setor) === deptFilter;
      return (yearFilter === 'all' || y === yearFilter) && sectorMatch;
    });

    const bForYear = [];
    allBoletos.forEach(b => {
      const y = b.dataVencimento ? b.dataVencimento.split('-')[0] : '';
      if (yearFilter !== 'all' && y !== yearFilter) return;

      const secs = b.setores && b.setores.length > 0 ? b.setores : parseBoletoSectors(b.setor);
      const valSplit = (b.valoresSetores && deptFilter !== 'all' && b.valoresSetores[deptFilter] !== undefined)
        ? (parseFloat(b.valoresSetores[deptFilter]) || 0)
        : ((parseFloat(b.valorBoleto) || 0) / (secs.length || 1));

      if (deptFilter === 'all') {
        bForYear.push({ ...b, valorSplit: parseFloat(b.valorBoleto) || 0 });
      } else if (secs.includes(deptFilter)) {
        bForYear.push({ ...b, valorSplit: valSplit });
      }
    });

    const rForYear = allRecebiveis.filter(r => {
      const dateStr = r.dataRecebimento || r.dataVencimento || '';
      const y = dateStr ? dateStr.split('-')[0] : '';
      const sectorMatch = deptFilter === 'all' || normalizeSector(r.setor) === deptFilter;
      return (yearFilter === 'all' || y === yearFilter) && sectorMatch;
    });

    const cForYear = [];
    allCompras.forEach(c => {
      const y = c.data ? c.data.split('-')[0] : '';
      if (yearFilter !== 'all' && y !== yearFilter) return;
      const isVista = !String(c.formaCompra || '').toLowerCase().includes('prazo');
      if (!isVista) return;

      const secs = c.setores && c.setores.length > 0 ? c.setores : parseCompraSectors(c.setor);
      const valSplit = (parseFloat(c.valorProduto) || 0) / (secs.length || 1);

      if (deptFilter === 'all') {
        cForYear.push({ ...c, valorSplit: parseFloat(c.valorProduto) || 0 });
      } else if (secs.includes(deptFilter)) {
        cForYear.push({ ...c, valorSplit: valSplit });
      }
    });

    const months = Array.from({ length: 12 }, (_, i) => i + 1);

    const dataEntradas = months.map(n => {
      const sv = sForYear.filter(s => {
        const m = s.data ? parseInt(s.data.split('-')[1], 10) : null;
        return m === n && !String(s.pagamento || '').toLowerCase().includes('prazo');
      });
      const recM = rForYear.filter(r => {
        const m = (r.dataRecebimento || r.dataVencimento || '').split('-')[1];
        return r.status === 'Recebido' && parseInt(m, 10) === n;
      });
      return sv.reduce((sum, x) => sum + (parseFloat(x.valorTotal) || 0), 0) + recM.reduce((sum, x) => sum + (parseFloat(x.valorParcela) || 0), 0);
    });

    const dataSaidas = months.map(n => {
      const bm = bForYear.filter(b => {
        const m = b.dataVencimento ? parseInt(b.dataVencimento.split('-')[1], 10) : null;
        return m === n;
      });
      const cm = cForYear.filter(c => {
        const m = c.data ? parseInt(c.data.split('-')[1], 10) : null;
        return m === n;
      });
      return bm.reduce((sum, x) => sum + (parseFloat(x.valorSplit) || 0), 0) + cm.reduce((sum, x) => sum + (parseFloat(x.valorSplit) || 0), 0);
    });

    return {
      labels: months.map(n => MONTHS[n - 1].slice(0, 3)),
      datasets: [
        { label: 'Entradas', data: dataEntradas, backgroundColor: 'rgba(78,226,71,.8)', borderRadius: 8 },
        { label: 'Saídas', data: dataSaidas, backgroundColor: 'rgba(244,63,94,.8)', borderRadius: 8 }
      ]
    };
  }, [allServicos, allBoletos, allRecebiveis, allCompras, yearFilter, deptFilter]);

  const chartFormaPgto = useMemo(() => {
    const sFiltered = dashboardStats.sFiltered;
    const vista = sFiltered.filter(s => !String(s.pagamento || '').toLowerCase().includes('prazo')).reduce((sum, s) => sum + (parseFloat(s.valorTotal) || 0), 0);
    const prazo = sFiltered.filter(s => String(s.pagamento || '').toLowerCase().includes('prazo')).reduce((sum, s) => sum + (parseFloat(s.valorTotal) || 0), 0);
    return {
      labels: ['À Vista', 'À Prazo'],
      datasets: [{ data: [vista, prazo], backgroundColor: ['rgba(78,226,71,.85)', 'rgba(245,158,11,.85)'], borderWidth: 0 }]
    };
  }, [dashboardStats]);

  const chartRecebiveisStatus = useMemo(() => {
    const rFiltered = dashboardStats.rFiltered;
    const pendente = rFiltered.filter(r => r.status === 'Pendente').reduce((sum, r) => sum + (parseFloat(r.valorParcela) || 0), 0);
    const recebido = rFiltered.filter(r => r.status === 'Recebido').reduce((sum, r) => sum + (parseFloat(r.valorParcela) || 0), 0);
    return {
      labels: ['Pendente', 'Recebido'],
      datasets: [{ data: [pendente, recebido], backgroundColor: ['rgba(245,158,11,.85)', 'rgba(78,226,71,.85)'], borderWidth: 0 }]
    };
  }, [dashboardStats]);

  const barOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { position: 'top', labels: { usePointStyle: true, pointStyle: 'circle', color: whiteTheme ? '#102033' : '#ffffff', font: { weight: 'bold' } } },
      datalabels: {
        display: true,
        color: whiteTheme ? '#102033' : '#ffffff',
        font: { family: 'Inter', weight: 'bold', size: 9 },
        formatter: (v) => !v ? '' : v >= 1000 ? `R$ ${(v/1000).toFixed(0)}k` : `R$ ${v.toFixed(0)}`
      },
      tooltip: {
        callbacks: {
          label: (ctx) => `${ctx.dataset.label}: ${fmtMoney.format(ctx.raw)}`
        }
      }
    },
    scales: {
      x: { grid: { color: 'transparent' }, ticks: { color: whiteTheme ? '#526276' : '#b9c6d7' } },
      y: { grid: { color: whiteTheme ? 'rgba(0,0,0,.05)' : 'rgba(255,255,255,.05)' }, ticks: { color: whiteTheme ? '#526276' : '#b9c6d7' } }
    }
  };

  const pieOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { position: 'right', labels: { usePointStyle: true, pointStyle: 'circle', color: whiteTheme ? '#102033' : '#ffffff', font: { size: 11 } } },
      datalabels: {
        formatter: (value, ctx) => {
          const sum = ctx.chart.data.datasets[0].data.reduce((a, b) => a + b, 0);
          return sum ? `${Math.round(value / sum * 100)}%` : '0%';
        },
        color: '#fff',
        font: { weight: 'bold', size: 11 }
      },
      tooltip: {
        callbacks: {
          label: (ctx) => `Valor: ${fmtMoney.format(ctx.raw)}`
        }
      }
    }
  };

  // ── PAGINATION RENDERER ──
  const renderPagination = (p) => {
    return (
      <div className="pagination">
        <span className="pagination-info">
          {p.total} registros • Página {p.page} de {p.totalPages}
        </span>
        <div className="pagination-controls">
          <button 
            className="btn-page" 
            disabled={p.page <= 1} 
            onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
          >
            ← Anterior
          </button>
          <button 
            className="btn-page" 
            disabled={p.page >= p.totalPages} 
            onClick={() => setCurrentPage(prev => Math.min(prev + 1, p.totalPages))}
          >
            Próximo →
          </button>
        </div>
      </div>
    );
  };

  // ── FILTER BAR RENDERING ──
  const renderFilters = (showStatus = false, showValidado = false, showTipoCompra = false) => (
    <div className="ag-filters glass" style={{ padding: '14px 20px', borderRadius: '14px' }}>
      <label>
        Ano
        <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)}>
          <option value="all">Todos</option>
          {yearsList.map(y => <option key={y} value={y}>{y}</option>)}
        </select>
      </label>
      
      <label>
        Mês
        <select value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)}>
          <option value="all">Todos</option>
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
      </label>
      
      <label>
        Dia
        <select value={dayFilter} onChange={(e) => setDayFilter(e.target.value)}>
          <option value="all">Todos</option>
          {Array.from({ length: 31 }, (_, i) => i + 1).map(d => (
            <option key={d} value={d}>{String(d).padStart(2, '0')}</option>
          ))}
        </select>
      </label>

      {/* Sector filter */}
      <label>
        Setor
        <select 
          value={deptFilter} 
          onChange={(e) => setDeptFilter(e.target.value)}
          disabled={currentUser && !currentUser.isAdmin && currentUser.allowedSectors && currentUser.allowedSectors.length <= 1}
        >
          {currentUser?.isAdmin && <option value="all">Todos os Setores</option>}
          {!currentUser?.isAdmin && currentUser?.allowedSectors && currentUser.allowedSectors.length > 1 && <option value="all">Meus Setores</option>}
          {DEPARTMENTS.map(d => {
            if (currentUser && !currentUser.isAdmin && currentUser.allowedSectors && !currentUser.allowedSectors.includes(d)) return null;
            return <option key={d} value={d}>{DEPT_LABELS[d]}</option>;
          })}
        </select>
      </label>

      {showStatus && (
        <label>
          Status
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">Todos</option>
            <option value="Pendente">A Vencer</option>
            <option value="Vencido">Vencidos</option>
            <option value="Recebido">Recebidos</option>
          </select>
        </label>
      )}

      {showValidado && (
        <label>
          Validação (a prazo)
          <select value={validadoFilter} onChange={(e) => setValidadoFilter(e.target.value)}>
            <option value="all">Todos</option>
            <option value="validados">Validados</option>
            <option value="pendentes">Não validados</option>
          </select>
        </label>
      )}

      {activeTab === 'servicos' && (
        <label>
          Tipo de Serviço
          <select value={tipoServicoFilter} onChange={(e) => setTipoServicoFilter(e.target.value)}>
            <option value="all">Todos</option>
            {tiposServicoList.map(t => (
              <option key={t} value={t}>{t}</option>
            ))}
            <option value="__sem__">Sem tipo</option>
          </select>
        </label>
      )}

      {['boletos', 'servicos', 'recebiveis'].includes(activeTab) && (
        <label>
          Empresa
          <select value={titularFilter} onChange={(e) => setTitularFilter(e.target.value)}>
            <option value="all">Todos</option>
            <option value="LF Carvalho">LF Carvalho</option>
            <option value="Pernambucana">Pernambucana</option>
            <option value="__sem__">Sem empresa</option>
            {activeTab === 'boletos' && <option value="Prolabore">Pró-labore</option>}
          </select>
        </label>
      )}

      {['boletos', 'dashboard'].includes(activeTab) && (
        <label>
          Categoria (despesa)
          <select value={categoriaFilter} onChange={(e) => setCategoriaFilter(e.target.value)}>
            <option value="all">Todas</option>
            {CATEGORIAS_BOLETO.map(c => <option key={c.v} value={c.v}>{c.v}</option>)}
          </select>
        </label>
      )}

      {showTipoCompra && (
        <label>
          Tipo de Pagamento
          <select value={formaCompraFilter} onChange={(e) => setFormaCompraFilter(e.target.value)}>
            <option value="all">Todos</option>
            <option value="vista">À vista</option>
            <option value="prazo">À prazo</option>
          </select>
        </label>
      )}

      <label className="search-field">
        Busca
        <input type="search" placeholder="Buscar por OS, cliente, fornecedor..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
      </label>

      <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-end', marginLeft: 'auto', flexWrap: 'wrap' }}>
        {['servicos', 'compras', 'boletos', 'recebiveis'].includes(activeTab) && (
          <button 
            className="btn outline sm" 
            type="button"
            onClick={() => window.print()}
            title={activeTab === 'compras' ? "Imprimir todas as compras filtradas" : activeTab === 'servicos' ? "Imprimir todos os serviços filtrados" : activeTab === 'boletos' ? "Imprimir todos os boletos filtrados" : "Imprimir todos os recebíveis filtrados"}
          >
            <IconPrinter /> Imprimir
          </button>
        )}
        {activeTab === 'servicos' && selectedServicos.length > 0 && (
          <>
            <button
              className="btn outline sm"
              onClick={() => handleDefinirTitularServicosSelected('Pernambucana')}
              title="Definir a empresa dos serviços selecionados como Pernambucana"
            >
              Pernambucana ({selectedServicos.length})
            </button>
            <button
              className="btn outline sm"
              onClick={() => handleDefinirTitularServicosSelected('LF Carvalho')}
              title="Definir a empresa dos serviços selecionados como LF Carvalho"
            >
              LF Carvalho ({selectedServicos.length})
            </button>
            <button className="btn danger sm" onClick={handleDeleteSelectedServicos}>
              <IconTrash /> Excluir ({selectedServicos.length})
            </button>
          </>
        )}
        {activeTab === 'compras' && selectedCompras.length > 0 && (
          <button className="btn danger sm" onClick={handleDeleteSelectedCompras}>
            <IconTrash /> Excluir ({selectedCompras.length})
          </button>
        )}
        {activeTab === 'boletos' && selectedBoletos.length > 0 && (
          <button className="btn danger sm" onClick={handleDeleteSelectedBoletos}>
            <IconTrash /> Excluir ({selectedBoletos.length})
          </button>
        )}
        {activeTab === 'recebiveis' && selectedRecebiveis.length > 0 && (
          <>
            <button className="btn primary sm" onClick={handleMarcarRecebidosSelected}>
              <IconCheck /> Marcar Recebido ({selectedRecebiveis.length})
            </button>
            <button
              className="btn outline sm"
              onClick={() => handleDefinirTitularRecebiveisSelected('Pernambucana')}
              title="Definir os recebíveis selecionados como Pernambucana"
            >
              Pernambucana ({selectedRecebiveis.length})
            </button>
            <button
              className="btn outline sm"
              onClick={() => handleDefinirTitularRecebiveisSelected('LF Carvalho')}
              title="Definir os recebíveis selecionados como LF Carvalho"
            >
              LF Carvalho ({selectedRecebiveis.length})
            </button>
            <button className="btn danger sm" onClick={handleDeleteSelectedRecebiveis}>
              <IconTrash /> Excluir ({selectedRecebiveis.length})
            </button>
          </>
        )}
        {activeTab === 'recebiveis' && (
          <button className="btn outline sm" onClick={handleBaixarVencidosMes7} title="Marcar todas as parcelas pendentes com vencimento até o mês 07 como Recebidas">
            <IconCheck /> Baixar Vencidos (≤ Mês 07)
          </button>
        )}
        {['servicos', 'compras', 'boletos', 'recebiveis'].includes(activeTab) && (
          <button
            className={`btn outline sm ${gridEditMode ? 'active' : ''}`}
            onClick={() => {
              if (gridEditMode && Object.keys(gridChanges).length > 0) {
                if (!window.confirm('Descartar alterações pendentes?')) return;
                setGridChanges({});
              }
              setGridEditMode(!gridEditMode);
            }}
            title="Ativar modo de edição rápida similar ao Excel"
          >
            {gridEditMode ? <><IconCheck /> Sair Edição</> : <><IconEdit /> Edição Rápida</>}
          </button>
        )}
        {['servicos', 'compras', 'boletos', 'recebiveis'].includes(activeTab) && (
          <button className="btn outline sm" onClick={openImportModal} title="Importar dados copiados do Excel">
            <IconExcel /> Importar Excel
          </button>
        )}
        {['servicos', 'compras'].includes(activeTab) && currentUser?.isAdmin && (
          <button className="btn outline sm" onClick={() => abrirRetificaImport(activeTab)} title="Puxar a planilha da Retífica para pendentes e validar">
            📥 Pendentes Retífica{retificaContagem ? ` (${retificaContagem})` : ''}
          </button>
        )}
        {['servicos', 'compras', 'boletos', 'recebiveis'].includes(activeTab) && (
          <button
            className="btn warning sm"
            onClick={() => setDuplicateModal(true)}
            title="Checar dados duplicados nas planilhas"
          >
            <IconSearch /> Checar Duplicados
          </button>
        )}
        {activeTab === 'servicos' && currentUser?.isAdmin && descontosPendentes.todos.length > 0 && (
          <button className="btn warning sm" onClick={() => setDescontoModal(true)} title="Serviços antigos com desconto que ainda não foi abatido do valor total">
            Abater descontos ({descontosPendentes.todos.length})
          </button>
        )}
        {activeTab === 'servicos' && <button className="btn primary sm" onClick={openAddServico}><IconPlus /> Novo</button>}
        {activeTab === 'compras' && <button className="btn primary sm" onClick={openAddCompra}><IconPlus /> Novo</button>}
        {activeTab === 'boletos' && <button className="btn primary sm" onClick={openAddBoleto}><IconPlus /> Novo</button>}
      </div>
    </div>
  );

  if (loading) {
    return (
      <div className="painel-layout" style={{ minHeight: '100vh', background: 'var(--bg)' }}>
        <div style={{ display: 'flex', height: '100vh', justifyContent: 'center', alignItems: 'center', color: 'var(--muted)' }}>
          Carregando dados da Pernambucana...
        </div>
      </div>
    );
  }

  return (
    <div className="painel-layout" style={{ minHeight: '100vh', background: 'var(--bg)', '--green': '#1fb6ff' }}>
      <TopNav 
        currentPage={activeTab} 
        onPageChange={setActiveTab}
        isCadastrosPage={false}
        isPernambucana={true}
        whiteTheme={whiteTheme}
        setWhiteTheme={setWhiteTheme}
        onBackToGateway={onBackToGateway}
      />

      <main className="main main-wide">
        {/* Toast Notification */}
        {toastMessage && <div className="toast">{toastMessage}</div>}

        {/* ═══ DASHBOARD TAB ═══ */}
        {activeTab === 'dashboard' && currentUser?.isAdmin && (
          <div>
            <div className="ag-section-header">
              <div>
                <span className="portal-badge" style={{ background: 'rgba(31, 182, 255, 0.15)', color: '#1fb6ff' }}>Consolidado</span>
                <h1>Painel Financeiro — Pernambucana</h1>
                <p>Fluxo de caixa, rateio de boletos por setor e comissão de produtivos.</p>
              </div>
            </div>

            {renderFilters()}

            {/* KPI Cards */}
            <div className="ag-kpis" style={{ marginTop: '20px' }}>
              <div className="ag-kpi glass accent-blue">
                <div className="kpi-label">Saldo do Caixa</div>
                <span className="kpi-value" style={dashboardStats.saldo < 0 ? { color: 'var(--red)' } : {}}>{fmtMoney.format(dashboardStats.saldo)}</span>
                <span className="kpi-sub">Entradas efetivas - Saídas</span>
                <svg className="kpi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
              </div>
              <div className="ag-kpi glass accent-green">
                <div className="kpi-label">Entradas Efetivas</div>
                <span className="kpi-value">{fmtMoney.format(dashboardStats.entradas)}</span>
                <span className="kpi-sub">À vista + Recebíveis recebidos</span>
                <svg className="kpi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline></svg>
              </div>
              <div className="ag-kpi glass accent-red">
                <div className="kpi-label">Saídas Efetivas</div>
                <span className="kpi-value">{fmtMoney.format(dashboardStats.saidas)}</span>
                <span className="kpi-sub">Boletos + Compras à Vista</span>
                <svg className="kpi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><polyline points="19 12 12 19 5 12"></polyline></svg>
              </div>
            </div>

            <div className="ag-kpis">
              <div className="ag-kpi glass">
                <div className="kpi-label">Total Serviços</div>
                <span className="kpi-value">{fmtMoney.format(dashboardStats.totalServicos)}</span>
                <span className="kpi-sub">{dashboardStats.sFiltered.length} lançamentos</span>
                <svg className="kpi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
              </div>
              <div className="ag-kpi glass accent-yellow">
                <div className="kpi-label">À Vista Recebido</div>
                <span className="kpi-value">{fmtMoney.format(dashboardStats.totalServicoVista)}</span>
                <span className="kpi-sub">Pix + Cartão</span>
                <svg className="kpi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="5" width="20" height="14" rx="2" ry="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>
              </div>
              <div className="ag-kpi glass accent-blue">
                <div className="kpi-label">Recebíveis Pendentes</div>
                <span className="kpi-value">{fmtMoney.format(dashboardStats.totalPendente)}</span>
                <span className="kpi-sub">{dashboardStats.recebiveisPendentes} parcelas</span>
                <svg className="kpi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
              </div>
              <div className="ag-kpi glass accent-green">
                <div className="kpi-label">Recebíveis Recebidos</div>
                <span className="kpi-value">{fmtMoney.format(dashboardStats.totalRecebido)}</span>
                <span className="kpi-sub">{dashboardStats.recebiveisRecebidos} parcelas</span>
                <svg className="kpi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
              </div>
              <div className="ag-kpi glass accent-red">
                <div className="kpi-label">Recebíveis Vencidos</div>
                <span className="kpi-value">{fmtMoney.format(dashboardStats.totalVencido)}</span>
                <span className="kpi-sub">{dashboardStats.recebiveisVencidos} parcelas atrasadas</span>
                <svg className="kpi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
              </div>
              <div className="ag-kpi glass">
                <div className="kpi-label">Total Compras</div>
                <span className="kpi-value">{fmtMoney.format(dashboardStats.totalCompras)}</span>
                <span className="kpi-sub">{dashboardStats.cFiltered.length} registros</span>
                <svg className="kpi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
              </div>
            </div>

            {/* Fluxo Financeiro Geral */}
            <div className="ag-charts-grid" style={{ marginTop: '20px' }}>
              <div className="ag-chart-card glass" style={{ gridColumn: 'span 2' }}>
                <h3>Entradas vs Saídas por Mês</h3>
                <div style={{ height: '260px', position: 'relative' }}>
                  <Bar data={chartCaixaMensal} options={barOptions} />
                </div>
              </div>
              <div className="ag-chart-card glass">
                <h3>Forma de Pagamento</h3>
                <div style={{ height: '260px', position: 'relative' }}>
                  <Pie data={chartFormaPgto} options={pieOptions} />
                </div>
              </div>
              <div className="ag-chart-card glass">
                <h3>Recebíveis por Status</h3>
                <div style={{ height: '260px', position: 'relative' }}>
                  <Pie data={chartRecebiveisStatus} options={pieOptions} />
                </div>
              </div>
            </div>

            {/* Divisor Gráficos Detalhados */}
            <h2 style={{ margin: '30px 0 15px 0', fontSize: '18px', fontWeight: '800', color: 'var(--text)', opacity: 0.9, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Gráficos Detalhados
            </h2>

            <div className="ag-charts-grid">
              <div className="ag-chart-card glass">
                <h3>Receita vs Custos por Setor</h3>
                <div style={{ height: '260px', position: 'relative' }}>
                  <Bar data={barChartData} options={barOptions} />
                </div>
              </div>
              <div className="ag-chart-card glass">
                <h3>Despesas com Boletos (Fornecedores)</h3>
                <div style={{ height: '260px', position: 'relative' }}>
                  <Pie data={despesasPieData} options={pieOptions} />
                </div>
              </div>
              <div className="ag-chart-card glass">
                <h3>Despesas por Categoria</h3>
                <div style={{ height: '260px', position: 'relative' }}>
                  <Pie data={despesasCategoriaChartData} options={pieOptions} />
                </div>
              </div>
              <div className="ag-chart-card glass">
                <h3>Comissão de Produtivos</h3>
                <div style={{ height: '260px', position: 'relative' }}>
                  <Bar data={commissionChartData} options={{ ...barOptions, indexAxis: 'y' }} />
                </div>
              </div>
              <div className="ag-chart-card glass">
                <h3>Faturamento por Tipo de Serviço</h3>
                <div style={{ height: '260px', position: 'relative' }}>
                  <Bar data={serviceTypeChartData} options={{ ...barOptions, indexAxis: 'y' }} />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ═══ SERVIÇOS TAB ═══ */}
        {activeTab === 'servicos' && (() => {
          const p = paginate(filteredServicos);
          return (
            <div>
              <div className="ag-section-header">
                <div>
                  <h1>Serviços Setoriais</h1>
                  <p>Retífica, Peças, Mecânica, Torneadora e Caldeiraria.</p>
                </div>
              </div>
              {renderFilters(false, true, true)}

              {gridEditMode && (
                <div className="grid-save-bar glass">
                  <span>Modo edição de planilha ativo. Modifique os valores abaixo.</span>
                  <button className="btn" disabled={isSavingGrid} onClick={saveGridChanges}>
                    {isSavingGrid ? <><span className="btn-spinner"></span> Salvando...</> : 'Salvar Alterações'}
                  </button>
                </div>
              )}

              {/* Tabela exclusiva para impressão — exibe todos os itens filtrados e o valor total */}
              <div className="print-only-container">
                <div className="print-header">
                  <h2>Pernambucana — Relatório de Serviços</h2>
                  <p>
                    <strong>Filtros Ativos:</strong>{' '}
                    {yearFilter !== 'all' ? `Ano: ${yearFilter}` : 'Todos os Anos'}
                    {monthFilter !== 'all' ? ` | Mês: ${MONTHS[parseInt(monthFilter) - 1]}` : ''}
                    {dayFilter !== 'all' ? ` | Dia: ${dayFilter}` : ''}
                    {deptFilter !== 'all' ? ` | Setor: ${DEPT_LABELS[deptFilter] || deptFilter}` : ''}
                    {tipoServicoFilter !== 'all' ? ` | Tipo: ${tipoServicoFilter === '__sem__' ? 'Sem tipo' : tipoServicoFilter}` : ''}
                    {titularFilter !== 'all' ? ` | Empresa: ${titularFilter === '__sem__' ? 'Sem empresa' : titularFilter}` : ''}
                    {searchQuery ? ` | Busca: "${searchQuery}"` : ''}
                  </p>
                  <p>
                    <strong>Registros:</strong> {filteredServicos.length} |{' '}
                    <strong>Valor Total:</strong> {fmtMoney.format(filteredServicos.reduce((sum, s) => sum + (parseFloat(s.valorTotal) || 0), 0))}
                  </p>
                </div>
                <table className="print-table">
                  <thead>
                    <tr>
                      <th>Data</th>
                      <th>Setor</th>
                      <th>Titular</th>
                      <th>Cliente</th>
                      <th>Descrição</th>
                      <th>Tipo de Serviço</th>
                      <th>OS</th>
                      <th>Valor Total</th>
                      <th>Forma Pgto.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredServicos.map(item => (
                      <tr key={item.id}>
                        <td>{formatDateBR(item.data)}</td>
                        <td>{DEPT_LABELS[item.setor] || item.setor || '-'}</td>
                        <td>{item.titularNota || '-'}</td>
                        <td>{item.cliente || '-'}</td>
                        <td>{item.descricao || '-'}</td>
                        <td>{item.tipoServico || '-'}</td>
                        <td>{item.os || '-'}</td>
                        <td className="text-right">{fmtMoney.format(item.valorTotal)}</td>
                        <td>{item.pagamento || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <section className="details glass" style={{ padding: '20px', borderRadius: '16px', marginTop: '20px' }}>
                <div className="table-wrap" style={{ overflowX: 'auto' }}>
                  <table className="compact-table">
                    <thead>
                      <tr>
                        <th style={{ width: '40px', textAlign: 'center' }}>
                          <input 
                            type="checkbox" 
                            checked={p.paginated.length > 0 && selectedServicos.length === p.paginated.length} 
                            onChange={() => {
                              if (selectedServicos.length === p.paginated.length) {
                                setSelectedServicos([]);
                              } else {
                                setSelectedServicos(p.paginated.map(item => item.id));
                              }
                            }}
                          />
                        </th>
                        <th>Data</th><th>Setor</th><th>Empresa</th><th>Cliente</th><th>Descrição</th>
                        <th>Tipo de Serviço</th><th>Qtd</th><th>OS</th><th>Valor Unit.</th>
                        <th>Valor Total</th><th>Desconto</th><th>Pagamento</th><th>Parcelas</th><th>Produtivo</th>
                        <th>Material</th><th>NF</th><th>Data NF</th><th>Validada</th><th>Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.paginated.map(item => {
                        const hasChanges = !!gridChanges[item.id];
                        const rowData = { ...item, ...(gridChanges[item.id] || {}) };
                        return (
                          <tr key={item.id} className={hasChanges ? 'grid-changed-row' : ''}>
                            <td style={{ textAlign: 'center' }}>
                              <input 
                                type="checkbox" 
                                checked={selectedServicos.includes(item.id)} 
                                onChange={() => {
                                  setSelectedServicos(prev => prev.includes(item.id) ? prev.filter(x => x !== item.id) : [...prev, item.id]);
                                }}
                              />
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="date" value={rowData.data || ''} onChange={e => handleGridCellChange(item.id, 'data', e.target.value)} className="ag-grid-input" />
                              ) : (
                                formatDateBR(item.data)
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <select value={rowData.setor || 'Mecanica'} onChange={e => handleGridCellChange(item.id, 'setor', e.target.value)} className="ag-grid-input">
                                  {DEPARTMENTS.map(d => <option key={d} value={d}>{DEPT_LABELS[d]}</option>)}
                                </select>
                              ) : (
                                DEPT_LABELS[item.setor] || item.setor
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <select value={rowData.titularNota || ''} onChange={e => handleGridCellChange(item.id, 'titularNota', e.target.value)} className="ag-grid-input">
                                  <option value="">-</option>
                                  <option value="LF Carvalho">LF Carvalho</option>
                                  <option value="Pernambucana">Pernambucana</option>
                                </select>
                              ) : (
                                // Troca rápida da empresa sem entrar na Edição Rápida: grava na hora
                                <select
                                  value={item.titularNota || ''}
                                  onChange={async e => {
                                    const titularNota = e.target.value;
                                    try {
                                      await updateServico(item.id, { titularNota });
                                      triggerToast(`Empresa definida como ${titularNota || '-'}.`);
                                    } catch (err) {
                                      alert('Erro ao salvar empresa: ' + err.message);
                                    }
                                  }}
                                  className="ag-grid-input"
                                  style={{ fontWeight: item.titularNota ? '600' : 'normal' }}
                                  title="Empresa / Titular — muda e salva na hora"
                                >
                                  <option value="">-</option>
                                  <option value="LF Carvalho">LF Carvalho</option>
                                  <option value="Pernambucana">Pernambucana</option>
                                  {item.titularNota && !['LF Carvalho', 'Pernambucana'].includes(item.titularNota) && <option value={item.titularNota}>{item.titularNota}</option>}
                                </select>
                              )}
                            </td>
                            <td className={gridEditMode ? '' : 'cell-truncate'} title={!gridEditMode ? (item.cliente || '') : undefined}>
                              {gridEditMode ? (
                                <input type="text" value={rowData.cliente || ''} onChange={e => handleGridCellChange(item.id, 'cliente', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.cliente || '-'
                              )}
                            </td>
                            <td className={gridEditMode ? '' : 'cell-truncate'} title={!gridEditMode ? (item.descricao || '') : undefined}>
                              {gridEditMode ? (
                                <input type="text" value={rowData.descricao || ''} onChange={e => handleGridCellChange(item.id, 'descricao', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.descricao || '-'
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="text" value={rowData.tipoServico || ''} onChange={e => handleGridCellChange(item.id, 'tipoServico', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.tipoServico || '-'
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="number" value={rowData.qtd || 1} onChange={e => {
                                  const newQtd = parseInt(e.target.value) || 1;
                                  const uVal = parseFloat(rowData.valorUnitario) || 0;
                                  handleGridCellChange(item.id, 'qtd', newQtd);
                                  handleGridCellChange(item.id, 'valorTotal', calcTotalLiquido(newQtd, uVal, rowData.desconto));
                                }} className="ag-grid-input" style={{ width: '60px' }} />
                              ) : (
                                item.qtd || 1
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="text" value={rowData.os || ''} onChange={e => handleGridCellChange(item.id, 'os', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.os || '-'
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="number" step="0.01" value={rowData.valorUnitario || 0} onChange={e => {
                                  const newUnit = parseFloat(e.target.value) || 0;
                                  const qVal = parseInt(rowData.qtd) || 1;
                                  handleGridCellChange(item.id, 'valorUnitario', newUnit);
                                  handleGridCellChange(item.id, 'valorTotal', calcTotalLiquido(qVal, newUnit, rowData.desconto));
                                }} className="ag-grid-input" />
                              ) : (
                                fmtMoney.format(item.valorUnitario || 0)
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="number" step="0.01" value={rowData.valorTotal || 0} onChange={e => handleGridCellChange(item.id, 'valorTotal', e.target.value)} className="ag-grid-input" style={{ fontWeight: 'bold' }} />
                              ) : (
                                <strong>{fmtMoney.format(item.valorTotal)}</strong>
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="number" step="0.01" min="0" value={rowData.desconto || 0} onChange={e => {
                                  const newDesc = parseFloat(e.target.value) || 0;
                                  handleGridCellChange(item.id, 'desconto', newDesc);
                                  handleGridCellChange(item.id, 'valorTotal', calcTotalLiquido(rowData.qtd, rowData.valorUnitario, newDesc));
                                }} className="ag-grid-input" />
                              ) : (
                                fmtMoney.format(item.desconto || 0)
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <select value={rowData.pagamento || 'À vista'} onChange={e => handleGridCellChange(item.id, 'pagamento', e.target.value)} className="ag-grid-input">
                                  <option value="À vista">À vista</option>
                                  <option value="Pix">Pix</option>
                                  <option value="Dinheiro">Dinheiro</option>
                                  <option value="Cartão de Crédito">Cartão de Crédito</option>
                                  <option value="Cartão de Débito">Cartão de Débito</option>
                                  <option value="À prazo">À prazo</option>
                                </select>
                              ) : (
                                item.pagamento || 'À vista'
                              )}
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              {String(rowData.pagamento || '').toLowerCase().includes('prazo') ? (
                                gridEditMode ? (
                                  <input type="number" min="1" value={rowData.numParcelas || ''} placeholder="1" onFocus={e => e.target.select()} onChange={e => handleGridCellChange(item.id, 'numParcelas', parseInt(e.target.value, 10) || 0)} className="ag-grid-input" style={{ width: '60px' }} />
                                ) : (
                                  `${parseInt(item.numParcelas, 10) || 1}x`
                                )
                              ) : '1x'}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="text" value={rowData.produtivo || ''} onChange={e => handleGridCellChange(item.id, 'produtivo', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.produtivo || '-'
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="number" step="0.01" value={rowData.material || 0} onChange={e => handleGridCellChange(item.id, 'material', e.target.value)} className="ag-grid-input" />
                              ) : (
                                fmtMoney.format(parseFloat(item.material) || 0)
                              )}
                            </td>
                            <td>
                              {gridEditMode && String(rowData.pagamento || '').toLowerCase().includes('prazo') ? (
                                <input type="text" value={rowData.notaFiscal || ''} onChange={e => handleGridCellChange(item.id, 'notaFiscal', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.notaFiscal || '-'
                              )}
                            </td>
                            <td>
                              {gridEditMode && String(rowData.pagamento || '').toLowerCase().includes('prazo') ? (
                                <input type="date" value={rowData.dataNotaFiscal || ''} onChange={e => {
                                  const d = e.target.value;
                                  handleGridCellChange(item.id, 'dataNotaFiscal', d);
                                  if (d) handleGridCellChange(item.id, 'vendaValidada', true);
                                }} className="ag-grid-input" />
                              ) : (
                                item.dataNotaFiscal ? formatDateBR(item.dataNotaFiscal) : '-'
                              )}
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              {String(rowData.pagamento || '').toLowerCase().includes('prazo') ? (
                                gridEditMode ? (
                                  <input type="checkbox" checked={!!rowData.vendaValidada} onChange={e => handleGridCellChange(item.id, 'vendaValidada', e.target.checked)} />
                                ) : (
                                  item.vendaValidada ? '✅' : '⏳'
                                )
                              ) : '-'}
                            </td>
                            <td>
                              <div className="ag-table-actions">
                                {!gridEditMode && (
                                  <button className="btn icon-only edit" title="Editar Serviço" onClick={() => openEditServico(item)}>
                                    <IconEdit />
                                  </button>
                                )}
                                {hasChanges && <span style={{ color: 'var(--yellow)', fontSize: '11px', fontWeight: 'bold', padding: '4px 6px' }}>Editado</span>}
                                <button className="btn icon-only danger" title="Excluir Serviço" onClick={() => { if (window.confirm('Excluir serviço?')) deleteServico(item.id).then(() => triggerToast('Excluído.')); }}>
                                  <IconTrash />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {p.paginated.length === 0 && (
                        <tr><td colSpan="20" style={{ textAlign: 'center', color: 'var(--muted)', padding: '32px' }}>Nenhum serviço encontrado.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination(p)}
              </section>
            </div>
          );
        })()}

        {/* ═══ COMPRAS TAB ═══ */}
        {activeTab === 'compras' && (() => {
          const p = paginate(filteredCompras);
          // Com um setor filtrado, mostra a fatia daquele setor (rateio), não o
          // valor total da compra — ex: uma compra de R$150 dividida entre 3 setores (M, T, R)
          // mostra R$50 quando filtra por um deles. filteredCompras já garante
          // que o setor filtrado está entre os beneficiados da compra.
          const valorParaSetor = (c) => {
            if (deptFilter === 'all') return parseFloat(c.valorProduto) || 0;
            if (c.valoresSetores && c.valoresSetores[deptFilter] !== undefined) {
              return parseFloat(c.valoresSetores[deptFilter]) || 0;
            }
            const secs = c.setores && c.setores.length > 0 ? c.setores : parseCompraSectors(c.setor);
            return (parseFloat(c.valorProduto) || 0) / (secs.length || 1);
          };
          return (
            <div>
              <div className="ag-section-header">
                <div>
                  <h1>Compras de Peças (Detalhamento)</h1>
                  <p>Peças e materiais comprados para a oficina ou cliente. Compra à vista entra como despesa no caixa; à prazo, não.</p>
                </div>
              </div>
              {renderFilters(false, false, true)}

              {gridEditMode && (
                <div className="grid-save-bar glass">
                  <span>Modo edição de planilha ativo. Modifique os valores abaixo.</span>
                  <button className="btn" disabled={isSavingGrid} onClick={saveGridChanges}>
                    {isSavingGrid ? <><span className="btn-spinner"></span> Salvando...</> : 'Salvar Alterações'}
                  </button>
                </div>
              )}

              {/* Tabela exclusiva para impressão — exibe todos os itens filtrados e o valor total */}
              <div className="print-only-container">
                <div className="print-header">
                  <h2>Pernambucana — Relatório de Compras</h2>
                  <p>
                    <strong>Filtros Ativos:</strong>{' '}
                    {yearFilter !== 'all' ? `Ano: ${yearFilter}` : 'Todos os Anos'}
                    {monthFilter !== 'all' ? ` | Mês: ${MONTHS[parseInt(monthFilter) - 1]}` : ''}
                    {dayFilter !== 'all' ? ` | Dia: ${dayFilter}` : ''}
                    {deptFilter !== 'all' ? ` | Setor: ${DEPT_LABELS[deptFilter] || deptFilter}` : ''}
                    {searchQuery ? ` | Busca: "${searchQuery}"` : ''}
                  </p>
                  <p>
                    <strong>Registros:</strong> {filteredCompras.length} |{' '}
                    <strong>Total {deptFilter !== 'all' ? `(${DEPT_LABELS[deptFilter] || deptFilter})` : 'Geral'}:</strong> {fmtMoney.format(filteredCompras.reduce((sum, c) => sum + valorParaSetor(c), 0))}
                  </p>
                </div>
                <table className="print-table">
                  <thead>
                    <tr>
                      <th>Data</th>
                      <th>Setor</th>
                      <th>Fornecedor</th>
                      <th>Descrição Material</th>
                      <th>Nº OS</th>
                      <th>{deptFilter !== 'all' ? 'Valor (Setor)' : 'Valor Produto'}</th>
                      <th>Solicitante</th>
                      <th>Forma Compra</th>
                      <th>Categoria</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCompras.map(item => (
                      <tr key={item.id}>
                        <td>{formatDateBR(item.data)}</td>
                        <td>{DEPT_LABELS[item.setor] || item.setor || '-'}</td>
                        <td>{item.fornecedor || '-'}</td>
                        <td>{item.descricao || '-'}</td>
                        <td>{item.numOS || '-'}</td>
                        <td className="text-right">{fmtMoney.format(valorParaSetor(item))}</td>
                        <td>{item.solicitante || '-'}</td>
                        <td>{item.formaCompra || '-'}</td>
                        <td>{item.categoria || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <section className="details glass" style={{ padding: '20px', borderRadius: '16px', marginTop: '20px' }}>
                <div className="table-wrap" style={{ overflowX: 'auto' }}>
                  <table className="compact-table">
                    <thead>
                      <tr>
                        <th style={{ width: '40px', textAlign: 'center' }}>
                          <input 
                            type="checkbox" 
                            checked={p.paginated.length > 0 && selectedCompras.length === p.paginated.length} 
                            onChange={() => {
                              if (selectedCompras.length === p.paginated.length) {
                                setSelectedCompras([]);
                              } else {
                                setSelectedCompras(p.paginated.map(item => item.id));
                              }
                            }}
                          />
                        </th>
                        <th>Data</th><th>Setor</th><th>Fornecedor</th><th>Descrição Material</th>
                        <th>Nº OS</th><th>{deptFilter !== 'all' ? 'Valor (Setor)' : 'Valor Produto'}</th><th>Solicitante</th><th>Forma Compra</th>
                        <th>Categoria</th><th>Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.paginated.map(item => {
                        const hasChanges = !!gridChanges[item.id];
                        const rowData = { ...item, ...(gridChanges[item.id] || {}) };
                        return (
                          <tr key={item.id} className={hasChanges ? 'grid-changed-row' : ''}>
                            <td style={{ textAlign: 'center' }}>
                              <input 
                                type="checkbox" 
                                checked={selectedCompras.includes(item.id)} 
                                onChange={() => {
                                  setSelectedCompras(prev => prev.includes(item.id) ? prev.filter(x => x !== item.id) : [...prev, item.id]);
                                }}
                              />
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="date" value={rowData.data || ''} onChange={e => handleGridCellChange(item.id, 'data', e.target.value)} className="ag-grid-input" />
                              ) : (
                                formatDateBR(item.data)
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="text" placeholder="Ex: M,T ou Todos" value={rowData.setor || ''} onChange={e => handleGridCellChange(item.id, 'setor', e.target.value)} className="ag-grid-input" />
                              ) : (
                                DEPT_LABELS[item.setor] || item.setor
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="text" value={rowData.fornecedor || ''} onChange={e => handleGridCellChange(item.id, 'fornecedor', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.fornecedor || '-'
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="text" value={rowData.descricao || ''} onChange={e => handleGridCellChange(item.id, 'descricao', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.descricao || '-'
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="text" value={rowData.numOS || ''} onChange={e => handleGridCellChange(item.id, 'numOS', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.numOS || '-'
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="number" step="0.01" value={rowData.valorProduto || 0} onChange={e => handleGridCellChange(item.id, 'valorProduto', e.target.value)} className="ag-grid-input" style={{ fontWeight: 'bold' }} />
                              ) : (
                                <strong title={deptFilter !== 'all' ? `Total da compra: ${fmtMoney.format(item.valorProduto)}` : undefined}>{fmtMoney.format(valorParaSetor(item))}</strong>
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="text" value={rowData.solicitante || ''} onChange={e => handleGridCellChange(item.id, 'solicitante', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.solicitante || '-'
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <select value={rowData.formaCompra || 'À vista'} onChange={e => handleGridCellChange(item.id, 'formaCompra', e.target.value)} className="ag-grid-input">
                                  <option value="À vista">À vista</option>
                                  <option value="Pix">Pix</option>
                                  <option value="Dinheiro">Dinheiro</option>
                                  <option value="Cartão de Crédito">Cartão de Crédito</option>
                                  <option value="Cartão de Débito">Cartão de Débito</option>
                                  <option value="À prazo">À prazo</option>
                                </select>
                              ) : (
                                item.formaCompra || 'À vista'
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="text" value={rowData.categoria || ''} onChange={e => handleGridCellChange(item.id, 'categoria', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.categoria || '-'
                              )}
                            </td>
                            <td>
                              <div className="ag-table-actions">
                                {!gridEditMode && (
                                  <button className="btn icon-only edit" title="Editar Compra" onClick={() => openEditCompra(item)}>
                                    <IconEdit />
                                  </button>
                                )}
                                {hasChanges && <span style={{ color: 'var(--yellow)', fontSize: '11px', fontWeight: 'bold', padding: '4px 6px' }}>Editado</span>}
                                <button className="btn icon-only danger" title="Excluir Compra" onClick={() => { if (window.confirm('Excluir compra?')) deleteCompra(item.id).then(() => triggerToast('Excluído.')); }}>
                                  <IconTrash />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {p.paginated.length === 0 && (
                        <tr><td colSpan="11" style={{ textAlign: 'center', color: 'var(--muted)', padding: '32px' }}>Nenhuma compra encontrada.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination(p)}
              </section>
            </div>
          );
        })()}

        {/* ═══ BOLETOS TAB ═══ */}
        {activeTab === 'boletos' && (() => {
          const p = paginate(filteredBoletos);
          // Com um setor filtrado, mostra a fatia daquele setor (rateio), não o
          // valor total do boleto — um boleto de R$100 dividido entre 2 setores
          // mostra R$50 quando filtra por um deles. filteredBoletos já garante
          // que o setor filtrado está entre os beneficiados do boleto.
          const valorParaSetor = (b) => {
            if (deptFilter === 'all') return parseFloat(b.valorBoleto) || 0;
            if (b.valoresSetores && b.valoresSetores[deptFilter] !== undefined) {
              return parseFloat(b.valoresSetores[deptFilter]) || 0;
            }
            const secs = b.setores && b.setores.length > 0 ? b.setores : parseBoletoSectors(b.setor);
            return (parseFloat(b.valorBoleto) || 0) / (secs.length || 1);
          };
          return (
            <div>
              <div className="ag-section-header">
                <div>
                  <h1>Boletos a Pagar (Contas Compartilhadas/Setoriais)</h1>
                  <p>Despesas deduzidas do caixa. Lançamentos com múltiplos setores dividem a despesa automaticamente.</p>
                </div>
              </div>
              {renderFilters()}

              {gridEditMode && (
                <div className="grid-save-bar glass">
                  <span>Modo edição de planilha ativo. Modifique os valores abaixo.</span>
                  <button className="btn" disabled={isSavingGrid} onClick={saveGridChanges}>
                    {isSavingGrid ? <><span className="btn-spinner"></span> Salvando...</> : 'Salvar Alterações'}
                  </button>
                </div>
              )}

              {/* Tabela exclusiva para impressão — exibe todos os itens filtrados e o valor total */}
              <div className="print-only-container">
                <div className="print-header">
                  <h2>Pernambucana — Relatório de Boletos a Pagar</h2>
                  <p>
                    <strong>Filtros Ativos:</strong>{' '}
                    {yearFilter !== 'all' ? `Ano: ${yearFilter}` : 'Todos os Anos'}
                    {monthFilter !== 'all' ? ` | Mês: ${MONTHS[parseInt(monthFilter) - 1]}` : ''}
                    {dayFilter !== 'all' ? ` | Dia: ${dayFilter}` : ''}
                    {deptFilter !== 'all' ? ` | Setor: ${DEPT_LABELS[deptFilter] || deptFilter}` : ''}
                    {searchQuery ? ` | Busca: "${searchQuery}"` : ''}
                  </p>
                  <p>
                    <strong>Registros:</strong> {filteredBoletos.length} |{' '}
                    <strong>Total {deptFilter !== 'all' ? `(${DEPT_LABELS[deptFilter] || deptFilter})` : 'a Pagar'}:</strong> {fmtMoney.format(filteredBoletos.reduce((sum, b) => sum + valorParaSetor(b), 0))}
                  </p>
                </div>
                <table className="print-table">
                  <thead>
                    <tr>
                      <th>Vencimento</th>
                      <th>Fornecedor</th>
                      <th>Descrição</th>
                      <th>{deptFilter !== 'all' ? 'Valor (Setor)' : 'Valor Total'}</th>
                      <th>Setor(es)</th>
                      <th>Titular Nota</th>
                      <th>Categoria</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredBoletos.map(item => (
                      <tr key={item.id}>
                        <td>{formatDateBR(item.dataVencimento)}</td>
                        <td>{item.fornecedor || '-'}</td>
                        <td>{item.descricao || '-'}</td>
                        <td className="text-right">{fmtMoney.format(valorParaSetor(item))}</td>
                        <td>{item.setor || 'Todos'}</td>
                        <td>{item.titularNota || '-'}</td>
                        <td>{item.categoria || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <section className="details glass" style={{ padding: '20px', borderRadius: '16px', marginTop: '20px' }}>
                <div className="table-wrap" style={{ overflowX: 'auto' }}>
                  <table className="compact-table">
                    <thead>
                      <tr>
                        <th style={{ width: '40px', textAlign: 'center' }}>
                          <input 
                            type="checkbox" 
                            checked={p.paginated.length > 0 && selectedBoletos.length === p.paginated.length} 
                            onChange={() => {
                              if (selectedBoletos.length === p.paginated.length) {
                                setSelectedBoletos([]);
                              } else {
                                setSelectedBoletos(p.paginated.map(item => item.id));
                              }
                            }}
                          />
                        </th>
                        <th>Vencimento</th><th>Fornecedor</th><th>Descrição</th><th>{deptFilter !== 'all' ? 'Valor (Setor)' : 'Valor Total'}</th>
                        <th>Setor(es)</th><th>Titular Nota</th><th>Categoria</th><th>Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.paginated.map(item => {
                        const hasChanges = !!gridChanges[item.id];
                        const rowData = { ...item, ...(gridChanges[item.id] || {}) };
                        return (
                          <tr key={item.id} className={hasChanges ? 'grid-changed-row' : ''}>
                            <td style={{ textAlign: 'center' }}>
                              <input 
                                type="checkbox" 
                                checked={selectedBoletos.includes(item.id)} 
                                onChange={() => {
                                  setSelectedBoletos(prev => prev.includes(item.id) ? prev.filter(x => x !== item.id) : [...prev, item.id]);
                                }}
                              />
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="date" value={rowData.dataVencimento || ''} onChange={e => handleGridCellChange(item.id, 'dataVencimento', e.target.value)} className="ag-grid-input" />
                              ) : (
                                formatDateBR(item.dataVencimento)
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="text" value={rowData.fornecedor || ''} onChange={e => handleGridCellChange(item.id, 'fornecedor', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.fornecedor || '-'
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="text" value={rowData.descricao || ''} onChange={e => handleGridCellChange(item.id, 'descricao', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.descricao || '-'
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="number" step="0.01" value={rowData.valorBoleto || 0} onChange={e => handleGridCellChange(item.id, 'valorBoleto', e.target.value)} className="ag-grid-input" style={{ fontWeight: 'bold' }} />
                              ) : (
                                <strong title={deptFilter !== 'all' ? `Total do boleto: ${fmtMoney.format(item.valorBoleto)}` : undefined}>{fmtMoney.format(valorParaSetor(item))}</strong>
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="text" placeholder="Ex: M,T ou Todos" value={rowData.setor || ''} onChange={e => handleGridCellChange(item.id, 'setor', e.target.value)} className="ag-grid-input" />
                              ) : (
                                <span className="portal-badge" style={{ background: 'rgba(31, 182, 255, 0.12)', color: '#1fb6ff', fontSize: '10px' }}>
                                  {item.setor || 'Todos'}
                                </span>
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <select value={rowData.titularNota || ''} onChange={e => handleGridCellChange(item.id, 'titularNota', e.target.value)} className="ag-grid-input">
                                  <option value="">Selecione</option>
                                  <option value="LF Carvalho">LF Carvalho</option>
                                  <option value="Pernambucana">Pernambucana</option>
                                  <option value="Prolabore">Pró-labore</option>
                                </select>
                              ) : (
                                <span style={{ fontWeight: '600' }}>{item.titularNota || '-'}</span>
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <select value={rowData.categoria || ''} onChange={e => handleGridCellChange(item.id, 'categoria', e.target.value)} className="ag-grid-input">
                                  <option value="">Selecione</option>
                                  {CATEGORIAS_BOLETO.map(c => <option key={c.v} value={c.v}>{c.v}</option>)}
                                </select>
                              ) : (
                                item.categoria || '-'
                              )}
                            </td>
                            <td>
                              <div className="ag-table-actions">
                                {!gridEditMode && (
                                  <button className="btn icon-only edit" title="Editar Boleto" onClick={() => openEditBoleto(item)}>
                                    <IconEdit />
                                  </button>
                                )}
                                {hasChanges && <span style={{ color: 'var(--yellow)', fontSize: '11px', fontWeight: 'bold', padding: '4px 6px' }}>Editado</span>}
                                <button className="btn icon-only danger" title="Excluir Boleto" onClick={() => { if (window.confirm('Excluir boleto?')) deleteBoleto(item.id).then(() => triggerToast('Excluído.')); }}>
                                  <IconTrash />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {p.paginated.length === 0 && (
                        <tr><td colSpan="8" style={{ textAlign: 'center', color: 'var(--muted)', padding: '32px' }}>Nenhum boleto encontrado.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination(p)}
              </section>
            </div>
          );
        })()}

        {/* ═══ RECEBÍVEIS TAB ═══ */}
        {activeTab === 'recebiveis' && (() => {
          const p = paginate(filteredRecebiveis);
          return (
            <div>
              <div className="ag-section-header">
                <div>
                  <h1>Contas a Receber (Recebíveis)</h1>
                  <p>Parcelas geradas automaticamente de faturamentos "À Prazo". Clique no status para alternar recebimento.</p>
                </div>
              </div>
              {renderFilters(true)}

              {gridEditMode && (
                <div className="grid-save-bar glass">
                  <span>Modo edição de planilha ativo. Modifique os valores abaixo.</span>
                  <button className="btn" disabled={isSavingGrid} onClick={saveGridChanges}>
                    {isSavingGrid ? <><span className="btn-spinner"></span> Salvando...</> : 'Salvar Alterações'}
                  </button>
                </div>
              )}

              {(() => {
                const rFiltered = filteredRecebiveis;
                const pendente = rFiltered.filter(r => r.status === 'Pendente').reduce((sum, r) => sum + (parseFloat(r.valorParcela) || 0), 0);
                const pendenteCount = rFiltered.filter(r => r.status === 'Pendente').length;
                const recebido = rFiltered.filter(r => r.status === 'Recebido').reduce((sum, r) => sum + (parseFloat(r.valorParcela) || 0), 0);
                const recebidoCount = rFiltered.filter(r => r.status === 'Recebido').length;
                const hojeStr = new Date().toISOString().split('T')[0];
                const vencido = rFiltered.filter(r => r.status === 'Pendente' && r.dataVencimento < hojeStr).reduce((sum, r) => sum + (parseFloat(r.valorParcela) || 0), 0);
                const vencidoCount = rFiltered.filter(r => r.status === 'Pendente' && r.dataVencimento < hojeStr).length;

                return (
                  <div className="ag-kpis" style={{ marginTop: '20px' }}>
                    <div className="ag-kpi glass accent-yellow">
                      <div className="kpi-label">Pendentes</div>
                      <span className="kpi-value">{fmtMoney.format(pendente)}</span>
                      <span className="kpi-sub">{pendenteCount} parcelas</span>
                      <svg className="kpi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                    </div>
                    <div className="ag-kpi glass">
                      <div className="kpi-label">Recebidos</div>
                      <span className="kpi-value">{fmtMoney.format(recebido)}</span>
                      <span className="kpi-sub">{recebidoCount} parcelas</span>
                      <svg className="kpi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
                    </div>
                    <div className="ag-kpi glass accent-red">
                      <div className="kpi-label">Vencidos</div>
                      <span className="kpi-value">{fmtMoney.format(vencido)}</span>
                      <span className="kpi-sub">{vencidoCount} parcelas atrasadas</span>
                      <svg className="kpi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
                    </div>
                  </div>
                );
              })()}

              {/* Tabela exclusiva para impressão — exibe todos os itens filtrados e o valor total */}
              <div className="print-only-container">
                <div className="print-header">
                  <h2>Pernambucana — Relatório de Recebíveis</h2>
                  <p>
                    <strong>Filtros Ativos:</strong>{' '}
                    {yearFilter !== 'all' ? `Ano: ${yearFilter}` : 'Todos os Anos'}
                    {monthFilter !== 'all' ? ` | Mês: ${MONTHS[parseInt(monthFilter) - 1]}` : ''}
                    {dayFilter !== 'all' ? ` | Dia: ${dayFilter}` : ''}
                    {deptFilter !== 'all' ? ` | Setor: ${DEPT_LABELS[deptFilter] || deptFilter}` : ''}
                    {tipoServicoFilter !== 'all' ? ` | Tipo: ${tipoServicoFilter === '__sem__' ? 'Sem tipo' : tipoServicoFilter}` : ''}
                    {titularFilter !== 'all' ? ` | Empresa: ${titularFilter === '__sem__' ? 'Sem empresa' : titularFilter}` : ''}
                    {searchQuery ? ` | Busca: "${searchQuery}"` : ''}
                  </p>
                  <p>
                    <strong>Registros:</strong> {filteredRecebiveis.length} |{' '}
                    <strong>Total Recebido:</strong> {fmtMoney.format(filteredRecebiveis.filter(r => r.status === 'Recebido').reduce((sum, r) => sum + (parseFloat(r.valorParcela) || 0), 0))} |{' '}
                    <strong>Total Pendente:</strong> {fmtMoney.format(filteredRecebiveis.filter(r => r.status === 'Pendente').reduce((sum, r) => sum + (parseFloat(r.valorParcela) || 0), 0))} |{' '}
                    <strong>Total Geral:</strong> {fmtMoney.format(filteredRecebiveis.reduce((sum, r) => sum + (parseFloat(r.valorParcela) || 0), 0))}
                  </p>
                </div>
                <table className="print-table">
                  <thead>
                    <tr>
                      <th>OS</th>
                      <th>Setor</th>
                      <th>Titular</th>
                      <th>Cliente</th>
                      <th>Descrição</th>
                      <th>Parcela</th>
                      <th>Valor Parcela</th>
                      <th>Vencimento</th>
                      <th>Status</th>
                      <th>Recebido Em</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRecebiveis.map(item => {
                      const isVencido = item.status === 'Pendente' && item.dataVencimento < hoje;
                      return (
                        <tr key={item.id}>
                          <td>{item.os || '-'}</td>
                          <td>{DEPT_LABELS[item.setor] || item.setor || '-'}</td>
                          <td>{item.titularNota || servicoTitularMap.get(item.servicoId) || '-'}</td>
                          <td>{item.cliente || '-'}</td>
                          <td>{item.descricao || '-'}</td>
                          <td>{item.parcela}/{item.totalParcelas}</td>
                          <td className="text-right">{fmtMoney.format(item.valorParcela)}</td>
                          <td>{formatDateBR(item.dataVencimento)}</td>
                          <td>{isVencido ? 'Vencido' : item.status}</td>
                          <td>{formatDateBR(item.dataRecebimento)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <section className="details glass" style={{ padding: '20px', borderRadius: '16px', marginTop: '20px' }}>
                <div className="table-wrap" style={{ overflowX: 'auto' }}>
                  <table className="compact-table">
                    <thead>
                      <tr>
                        <th style={{ width: '40px', textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={p.paginated.length > 0 && p.paginated.every(item => selectedRecebiveis.includes(item.id))}
                            onChange={() => {
                              const pageIds = p.paginated.map(item => item.id);
                              const allSel = pageIds.every(id => selectedRecebiveis.includes(id));
                              setSelectedRecebiveis(prev => allSel ? prev.filter(id => !pageIds.includes(id)) : [...new Set([...prev, ...pageIds])]);
                            }}
                          />
                        </th>
                        <th>OS</th><th>Setor</th><th>Titular</th><th>Cliente</th><th>Descrição</th>
                        <th>Parcela</th><th>Valor Parcela</th><th>Vencimento</th><th>Status</th><th>Recebido Em</th><th>Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.paginated.map(item => {
                        const hasChanges = !!gridChanges[item.id];
                        const rowData = { ...item, ...(gridChanges[item.id] || {}) };
                        const titularAtual = rowData.titularNota !== undefined ? rowData.titularNota : (item.titularNota || servicoTitularMap.get(item.servicoId) || '');
                        const isVencido = item.status === 'Pendente' && item.dataVencimento < hoje;
                        return (
                          <tr key={item.id} className={hasChanges ? 'grid-changed-row' : ''} style={!hasChanges && isVencido ? { background: 'rgba(244,63,94,.06)' } : {}}>
                            <td style={{ textAlign: 'center' }}>
                              <input
                                type="checkbox"
                                checked={selectedRecebiveis.includes(item.id)}
                                onChange={() => setSelectedRecebiveis(prev => prev.includes(item.id) ? prev.filter(x => x !== item.id) : [...prev, item.id])}
                              />
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="text" value={rowData.os || ''} onChange={e => handleGridCellChange(item.id, 'os', e.target.value)} className="ag-grid-input" style={{ width: '80px' }} />
                              ) : (
                                item.os || '-'
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <select value={rowData.setor || 'Mecanica'} onChange={e => handleGridCellChange(item.id, 'setor', e.target.value)} className="ag-grid-input">
                                  {DEPARTMENTS.map(d => <option key={d} value={d}>{DEPT_LABELS[d]}</option>)}
                                </select>
                              ) : (
                                DEPT_LABELS[item.setor] || item.setor
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <select value={titularAtual} onChange={e => handleGridCellChange(item.id, 'titularNota', e.target.value)} className="ag-grid-input">
                                  <option value="">-</option>
                                  <option value="LF Carvalho">LF Carvalho</option>
                                  <option value="Pernambucana">Pernambucana</option>
                                </select>
                              ) : (
                                <span style={{ fontWeight: titularAtual ? '600' : 'normal' }}>{titularAtual || '-'}</span>
                              )}
                            </td>
                            <td className={gridEditMode ? '' : 'cell-truncate'} title={!gridEditMode ? (item.cliente || '') : undefined}>
                              {gridEditMode ? (
                                <input type="text" value={rowData.cliente || ''} onChange={e => handleGridCellChange(item.id, 'cliente', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.cliente || '-'
                              )}
                            </td>
                            <td className={gridEditMode ? '' : 'cell-truncate'} title={!gridEditMode ? (item.descricao || '') : undefined}>
                              {gridEditMode ? (
                                <input type="text" value={rowData.descricao || ''} onChange={e => handleGridCellChange(item.id, 'descricao', e.target.value)} className="ag-grid-input" />
                              ) : (
                                item.descricao || '-'
                              )}
                            </td>
                            <td><strong>{item.parcela}/{item.totalParcelas}</strong></td>
                            <td>
                              {gridEditMode ? (
                                <input type="number" step="0.01" value={rowData.valorParcela ?? 0} onChange={e => handleGridCellChange(item.id, 'valorParcela', e.target.value)} className="ag-grid-input" style={{ width: '95px', fontWeight: 'bold' }} />
                              ) : (
                                <strong>{fmtMoney.format(item.valorParcela)}</strong>
                              )}
                            </td>
                            <td style={!gridEditMode && isVencido ? { color: 'var(--red)', fontWeight: 800 } : {}}>
                              {gridEditMode ? (
                                <input type="date" value={rowData.dataVencimento || ''} onChange={e => handleGridCellChange(item.id, 'dataVencimento', e.target.value)} className="ag-grid-input" />
                              ) : (
                                formatDateBR(item.dataVencimento)
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <select value={rowData.status || 'Pendente'} onChange={e => handleGridCellChange(item.id, 'status', e.target.value)} className="ag-grid-input">
                                  <option value="Pendente">Pendente</option>
                                  <option value="Recebido">Recebido</option>
                                </select>
                              ) : (
                                <button
                                  className={`status-badge ${isVencido ? 'vencido' : item.status === 'Recebido' ? 'recebido' : 'pendente'}`}
                                  onClick={() => {
                                    const newStatus = item.status === 'Recebido' ? 'Pendente' : 'Recebido';
                                    toggleRecebivel(item.id, newStatus).then(() => triggerToast(`Status da parcela atualizado.`));
                                  }}
                                  title="Clique para alternar status de pagamento"
                                >
                                  {isVencido ? '⚠ Vencido' : item.status === 'Recebido' ? '✓ Recebido' : '◌ Pendente'}
                                </button>
                              )}
                            </td>
                            <td>
                              {gridEditMode ? (
                                <input type="date" value={rowData.dataRecebimento || ''} onChange={e => handleGridCellChange(item.id, 'dataRecebimento', e.target.value)} className="ag-grid-input" />
                              ) : (
                                formatDateBR(item.dataRecebimento)
                              )}
                            </td>
                            <td>
                              <div className="ag-table-actions">
                                {!gridEditMode && (
                                  <button className="btn icon-only edit" title="Editar recebível" onClick={() => openEditRecebivel(item)}>
                                    <IconEdit />
                                  </button>
                                )}
                                <button className="btn icon-only danger" title="Excluir recebível" onClick={() => handleDeleteRecebivel(item)}>
                                  <IconTrash />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {p.paginated.length === 0 && (
                        <tr><td colSpan="11" style={{ textAlign: 'center', color: 'var(--muted)', padding: '32px' }}>Nenhum recebível encontrado.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination(p)}
              </section>
            </div>
          );
        })()}
      </main>

      {/* ═══ MODALS DEFINITIONS ═══ */}

      {/* Serviços Modal */}
      {servicoModal && (
        <div className="modal show">
          <div className="modal-backdrop" onClick={() => setServicoModal(false)}></div>
          <form className="modal-form-card glass" onSubmit={handleServicoSubmit} style={{ zIndex: 10 }}>
            <div className="modal-header">
              <h3>{servicoEditId ? 'Editar Serviço' : 'Novo Serviço Setorial'}</h3>
              <button className="close" type="button" onClick={() => setServicoModal(false)}>×</button>
            </div>
            
            <div className="modal-body">
              <div className="form-grid">
                <div className="form-group">
                  <label>Data</label>
                  <input type="date" required value={servicoForm.data} onChange={e => setServicoForm(prev => ({ ...prev, data: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Setor do Serviço</label>
                  <select value={servicoForm.setor} onChange={e => setServicoForm(prev => ({ ...prev, setor: e.target.value }))}>
                    {DEPARTMENTS.map(d => <option key={d} value={d}>{DEPT_LABELS[d]}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label>Empresa / Titular *</label>
                  <select required value={servicoForm.titularNota} onChange={e => setServicoForm(prev => ({ ...prev, titularNota: e.target.value }))}>
                    <option value="">Selecione...</option>
                    <option value="LF Carvalho">LF Carvalho</option>
                    <option value="Pernambucana">Pernambucana</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Cliente</label>
                  <input type="text" required value={servicoForm.cliente} onChange={e => setServicoForm(prev => ({ ...prev, cliente: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Condição de Pagamento</label>
                  <select value={servicoForm.pagamento} onChange={e => {
                    const novo = e.target.value;
                    const ehPrazo = novo.toLowerCase().includes('prazo');
                    setServicoForm(prev => ({
                      ...prev,
                      pagamento: novo,
                      ...(ehPrazo ? {} : { numParcelas: 0, vendaValidada: false, notaFiscal: '', dataNotaFiscal: '' })
                    }));
                  }}>
                    <option value="À vista">À vista</option>
                    <option value="Pix">Pix</option>
                    <option value="Dinheiro">Dinheiro</option>
                    <option value="Cartão de Crédito">Cartão de Crédito</option>
                    <option value="Cartão de Débito">Cartão de Débito</option>
                    <option value="À prazo">À prazo</option>
                  </select>
                </div>
                {String(servicoForm.pagamento).toLowerCase().includes('prazo') && (
                  <>
                    <div className="form-group">
                      <label>
                        Nº de Parcelas *
                        <InfoHint text="Obrigatório para venda a prazo. Cada parcela vence a cada 30 dias a partir da data de referência (data da nota fiscal ou, na falta dela, a data do serviço)." />
                      </label>
                      <input type="number" min="1" required value={servicoForm.numParcelas === 0 ? '' : servicoForm.numParcelas} onFocus={e => e.target.select()} onChange={e => setServicoForm(prev => ({ ...prev, numParcelas: parseInt(e.target.value) || 0 }))} />
                    </div>
                    <div className="form-group">
                      <label style={{ display: 'flex', alignItems: 'center' }}>
                        <input
                          type="checkbox"
                          checked={servicoForm.vendaValidada}
                          onChange={e => setServicoForm(prev => ({ ...prev, vendaValidada: e.target.checked }))}
                          style={{ width: 'auto', marginRight: '8px' }}
                        />
                        Venda a prazo validada
                        <InfoHint text="Marque quando esta venda a prazo já foi conferida/aprovada. Só depois de validada o sistema gera as parcelas a receber. Preencher a data da nota fiscal já valida automaticamente." />
                      </label>
                    </div>
                    <div className="form-group">
                      <label>
                        Nº da Nota Fiscal
                        <InfoHint text="Preencha quando a nota for emitida. Geralmente fica em branco no lançamento inicial e você edita depois." />
                      </label>
                      <input type="text" value={servicoForm.notaFiscal} onChange={e => setServicoForm(prev => ({ ...prev, notaFiscal: e.target.value }))} />
                    </div>
                    <div className="form-group">
                      <label>
                        Data da Nota Fiscal
                        <InfoHint text="Se preenchida, os vencimentos das parcelas contam a partir desta data (e não da data do serviço) e a venda é validada automaticamente. Alterar essa data regera as parcelas ainda não recebidas." />
                      </label>
                      <input type="date" value={servicoForm.dataNotaFiscal} onChange={e => setServicoForm(prev => ({ ...prev, dataNotaFiscal: e.target.value, vendaValidada: e.target.value ? true : prev.vendaValidada }))} />
                    </div>
                  </>
                )}
                <div className="form-group" style={{ flex: 1.5 }}>
                  <label>Descrição dos Serviços</label>
                  <input type="text" required value={servicoForm.descricao} onChange={e => setServicoForm(prev => ({ ...prev, descricao: e.target.value }))} />
                </div>
                <div className="form-group" style={{ flex: 0.8 }}>
                  <label>
                    Tipo de Serviço
                    <InfoHint text="Descrição livre do tipo (ex.: Torno, Solda). Se digitar o nome de um setor, o lançamento é redirecionado para aquele setor automaticamente." />
                  </label>
                  <input type="text" value={servicoForm.tipoServico} onChange={e => setServicoForm(prev => ({ ...prev, tipoServico: e.target.value }))} />
                </div>
                <div className="form-group" style={{ flex: 0.7 }}>
                  <label>OS</label>
                  <input type="text" value={servicoForm.os} onChange={e => setServicoForm(prev => ({ ...prev, os: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Quantidade</label>
                  <input type="number" value={servicoForm.qtd || 1} onFocus={e => e.target.select()} onChange={e => {
                    const newQtd = parseInt(e.target.value) || 1;
                    const unit = parseFloat(servicoForm.valorUnitario) || 0;
                    setServicoForm(prev => ({ ...prev, qtd: newQtd, valorTotal: calcTotalLiquido(newQtd, unit, prev.desconto) }));
                  }} />
                </div>
                <div className="form-group">
                  <label>Valor Unitário</label>
                  <input type="number" step="0.01" value={servicoForm.valorUnitario === 0 ? '' : servicoForm.valorUnitario} onFocus={e => e.target.select()} onChange={e => {
                    const newUnit = parseFloat(e.target.value) || 0;
                    const qVal = parseInt(servicoForm.qtd) || 1;
                    setServicoForm(prev => ({ ...prev, valorUnitario: newUnit, valorTotal: calcTotalLiquido(qVal, newUnit, prev.desconto) }));
                  }} />
                </div>
                <div className="form-group">
                  <label>
                    Valor Total (Faturamento)
                    <InfoHint text="Valor total da venda, já com o desconto abatido (quantidade × valor unitário − desconto). É a base do rateio das parcelas a receber quando a venda for a prazo (valor total ÷ nº de parcelas)." />
                  </label>
                  <input type="number" step="0.01" required value={servicoForm.valorTotal === 0 ? '' : servicoForm.valorTotal} onFocus={e => e.target.select()} onChange={e => setServicoForm(prev => ({ ...prev, valorTotal: parseFloat(e.target.value) || 0 }))} />
                </div>
                <div className="form-group">
                  <label>
                    Desconto
                    <InfoHint text="Desconto concedido nesta venda, em reais. É subtraído automaticamente do Valor Total (Faturamento)." />
                  </label>
                  <input type="number" step="0.01" min="0" value={servicoForm.desconto === 0 ? '' : servicoForm.desconto} onFocus={e => e.target.select()} onChange={e => {
                    const newDesc = parseFloat(e.target.value) || 0;
                    setServicoForm(prev => ({ ...prev, desconto: newDesc, valorTotal: calcTotalLiquido(prev.qtd, prev.valorUnitario, newDesc) }));
                  }} />
                </div>
                <div className="form-group">
                  <label>Mecânico/Produtivo</label>
                  <input type="text" value={servicoForm.produtivo} onChange={e => setServicoForm(prev => ({ ...prev, produtivo: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>
                    Material Aplicado
                    <InfoHint text="Custo de material usado no serviço, em reais. Não entra no faturamento — é só controle." />
                  </label>
                  <input type="number" step="0.01" value={servicoForm.material === 0 ? '' : servicoForm.material} onFocus={e => e.target.select()} onChange={e => setServicoForm(prev => ({ ...prev, material: parseFloat(e.target.value) || 0 }))} />
                </div>
              </div>
            </div>

            <div className="modal-footer">
              <button className="btn ghost" type="button" disabled={isSavingServico} onClick={() => setServicoModal(false)}>Cancelar</button>
              <button className="btn primary" type="submit" disabled={isSavingServico}>
                {isSavingServico ? <><span className="btn-spinner"></span> Salvando...</> : 'Confirmar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Compras Modal */}
      {compraModal && (
        <div className="modal show">
          <div className="modal-backdrop" onClick={() => !isSavingCompra && setCompraModal(false)}></div>
          <form className="modal-form-card glass" onSubmit={handleCompraSubmit} style={{ zIndex: 10 }}>
            <div className="modal-header">
              <h3>{compraEditId ? 'Editar Compra' : 'Nova Compra de Peças'}</h3>
              <button className="close" type="button" disabled={isSavingCompra} onClick={() => setCompraModal(false)}>×</button>
            </div>
            
            <div className="modal-body">
              <div className="form-grid">
                <div className="form-group">
                  <label>Data</label>
                  <input type="date" required value={compraForm.data} onChange={e => setCompraForm(prev => ({ ...prev, data: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Fornecedor</label>
                  <input type="text" required value={compraForm.fornecedor} onChange={e => setCompraForm(prev => ({ ...prev, fornecedor: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Forma de Compra</label>
                  <select value={compraForm.formaCompra} onChange={e => setCompraForm(prev => ({ ...prev, formaCompra: e.target.value }))}>
                    <option value="À vista">À vista</option>
                    <option value="Pix">Pix</option>
                    <option value="Dinheiro">Dinheiro</option>
                    <option value="Cartão de Crédito">Cartão de Crédito</option>
                    <option value="Cartão de Débito">Cartão de Débito</option>
                    <option value="À prazo">À prazo</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Descrição do Material</label>
                  <input type="text" required value={compraForm.descricao} onChange={e => setCompraForm(prev => ({ ...prev, descricao: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Nº OS</label>
                  <input type="text" value={compraForm.numOS} onChange={e => setCompraForm(prev => ({ ...prev, numOS: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Valor do Produto/Peça</label>
                  <input type="number" step="0.01" required value={compraForm.valorProduto === 0 ? '' : compraForm.valorProduto} onFocus={e => e.target.select()} onChange={e => setCompraForm(prev => ({ ...prev, valorProduto: parseFloat(e.target.value) || 0 }))} />
                </div>
                <div className="form-group">
                  <label>Solicitante</label>
                  <input type="text" value={compraForm.solicitante} onChange={e => setCompraForm(prev => ({ ...prev, solicitante: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Nº Pedido</label>
                  <input type="text" value={compraForm.numPedido} onChange={e => setCompraForm(prev => ({ ...prev, numPedido: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Categoria</label>
                  <input type="text" value={compraForm.categoria} onChange={e => setCompraForm(prev => ({ ...prev, categoria: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Nº de Parcelas (se A Prazo)</label>
                  <input type="number" min="0" value={compraForm.numParcelas === 0 ? '' : compraForm.numParcelas} onFocus={e => e.target.select()} onChange={e => setCompraForm(prev => ({ ...prev, numParcelas: parseInt(e.target.value) || 0 }))} />
                </div>
              </div>

              {/* Checkbox multi-select for sectors rateio */}
              <div style={{ marginTop: '16px' }}>
                <label style={{ fontWeight: 'bold', marginBottom: '8px', display: 'block' }}>Setores Beneficiados (Divisão de Custo / Rateio)</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
                  {DEPARTMENTS.map(d => {
                    const checked = compraForm.setores.includes(d);
                    return (
                      <label key={d} style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px' }}>
                        <input 
                          type="checkbox" 
                          checked={checked} 
                          onChange={() => {
                            const list = checked 
                              ? compraForm.setores.filter(x => x !== d)
                              : [...compraForm.setores, d];
                            setCompraForm(prev => ({ ...prev, setores: list }));
                          }}
                        />
                        {DEPT_LABELS[d]}
                      </label>
                    );
                  })}
                </div>
                <small style={{ color: 'var(--muted)', marginTop: '6px', display: 'block' }}>
                  O custo de {fmtMoney.format(compraForm.valorProduto)} será dividido igualmente em: {fmtMoney.format(compraForm.valorProduto / (compraForm.setores.length || 1))} para cada um dos {compraForm.setores.length} setores selecionados.
                </small>
              </div>
            </div>

            <div className="modal-footer">
              <button className="btn ghost" type="button" disabled={isSavingCompra} onClick={() => setCompraModal(false)}>Cancelar</button>
              <button className="btn primary" type="submit" disabled={isSavingCompra || compraForm.setores.length === 0}>
                {isSavingCompra ? <><span className="btn-spinner"></span> Salvando...</> : 'Confirmar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Boletos Modal */}
      {boletoModal && (
        <div className="modal show">
          <div className="modal-backdrop" onClick={() => !isSavingBoleto && setBoletoModal(false)}></div>
          <form className="modal-form-card glass" onSubmit={handleBoletoSubmit} style={{ zIndex: 10 }}>
            <div className="modal-header">
              <h3>{boletoEditId ? 'Editar Boleto' : 'Novo Boleto (Contas/Despesas)'}</h3>
              <button className="close" type="button" disabled={isSavingBoleto} onClick={() => setBoletoModal(false)}>×</button>
            </div>
            
            <div className="modal-body">
              <div className="form-grid">
                {!boletoEditId && (
                  <div className="form-group">
                    <label>Qtd. Boletos</label>
                    <input 
                      type="number" 
                      min="1" 
                      max="24" 
                      required 
                      value={boletoForm.qtdBoletos || 1} 
                      onChange={e => {
                        const num = Math.max(1, parseInt(e.target.value) || 1);
                        setBoletoForm(prev => {
                          const currentDates = [...(prev.datasVencimento || [])];
                          while (currentDates.length < num) {
                            currentDates.push(prev.dataVencimento || hoje);
                          }
                          return {
                            ...prev,
                            qtdBoletos: num,
                            datasVencimento: currentDates.slice(0, num)
                          };
                        });
                      }} 
                    />
                  </div>
                )}
                {(boletoForm.qtdBoletos || 1) <= 1 ? (
                  <div className="form-group">
                    <label>Vencimento</label>
                    <input 
                      type="date" 
                      required 
                      value={boletoForm.dataVencimento} 
                      onChange={e => {
                        const v = e.target.value;
                        setBoletoForm(prev => ({
                          ...prev,
                          dataVencimento: v,
                          datasVencimento: [v, ...(prev.datasVencimento || []).slice(1)]
                        }));
                      }} 
                    />
                  </div>
                ) : (
                  <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                    <label style={{ fontWeight: '600', marginBottom: '6px', display: 'block' }}>Vencimentos dos {boletoForm.qtdBoletos} Boletos</label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '10px' }}>
                      {Array.from({ length: boletoForm.qtdBoletos }).map((_, idx) => (
                        <div key={idx}>
                          <label style={{ fontSize: '12px', opacity: 0.8, display: 'block', marginBottom: '4px' }}>Vencimento {idx + 1}º Boleto</label>
                          <input 
                            type="date" 
                            required 
                            value={(boletoForm.datasVencimento && boletoForm.datasVencimento[idx]) || ''} 
                            onChange={e => {
                              const val = e.target.value;
                              setBoletoForm(prev => {
                                const arr = [...(prev.datasVencimento || [])];
                                arr[idx] = val;
                                return {
                                  ...prev,
                                  dataVencimento: arr[0] || val,
                                  datasVencimento: arr
                                };
                              });
                            }} 
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div className="form-group">
                  <label>Fornecedor</label>
                  <input type="text" required value={boletoForm.fornecedor} onChange={e => setBoletoForm(prev => ({ ...prev, fornecedor: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Valor Total (Boleto)</label>
                  <input 
                    type="number" 
                    step="0.01" 
                    required 
                    value={boletoForm.valorBoleto === 0 ? '' : boletoForm.valorBoleto} 
                    onFocus={e => e.target.select()} 
                    onChange={e => {
                      const val = parseFloat(e.target.value) || 0;
                      setBoletoForm(prev => {
                        const edited = prev.setoresEditados || [];
                        const unedited = prev.setores.filter(s => !edited.includes(s));
                        let newMap = { ...(prev.valoresSetores || {}) };

                        if (edited.length === 0 || unedited.length === 0) {
                          newMap = helperEqualSplit(prev.setores, val);
                        } else {
                          const sumEdited = edited.reduce((acc, s) => {
                            const v = newMap[s];
                            return acc + (v === '' || isNaN(v) ? 0 : parseFloat(v) || 0);
                          }, 0);
                          const rem = Math.max(0, val - sumEdited);
                          const nUnedited = unedited.length;
                          const baseOther = Math.floor((rem / nUnedited) * 100) / 100;
                          let sumOther = 0;
                          unedited.forEach((s, idx) => {
                            if (idx === nUnedited - 1) {
                              newMap[s] = Math.round((rem - sumOther) * 100) / 100;
                            } else {
                              newMap[s] = baseOther;
                              sumOther += baseOther;
                            }
                          });
                        }
                        return {
                          ...prev,
                          valorBoleto: val,
                          valoresSetores: newMap
                        };
                      });
                    }} 
                  />
                </div>
                <div className="form-group">
                  <label>Descrição da Despesa</label>
                  <input type="text" required value={boletoForm.descricao} onChange={e => setBoletoForm(prev => ({ ...prev, descricao: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Titular Nota</label>
                  <select required value={boletoForm.titularNota} onChange={e => setBoletoForm(prev => ({ ...prev, titularNota: e.target.value }))}>
                    <option value="">Selecione...</option>
                    <option value="LF Carvalho">LF Carvalho</option>
                    <option value="Pernambucana">Pernambucana</option>
                    <option value="Prolabore">Pró-labore</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>
                    Categoria da Despesa
                    <InfoHint text="Classifica a despesa para o gráfico de Despesas por Categoria no dashboard." />
                  </label>
                  <select required value={boletoForm.categoria} onChange={e => setBoletoForm(prev => ({ ...prev, categoria: e.target.value }))}>
                    <option value="">Selecione...</option>
                    {CATEGORIAS_BOLETO.map(c => <option key={c.v} value={c.v}>{c.v}</option>)}
                  </select>
                  {boletoForm.categoria && CATEGORIA_BOLETO_HINTS[boletoForm.categoria] && (
                    <small style={{ color: 'var(--muted)', display: 'block', marginTop: '4px' }}>{CATEGORIA_BOLETO_HINTS[boletoForm.categoria]}</small>
                  )}
                </div>
              </div>

              {/* Checkbox multi-select for sectors rateio */}
              <div style={{ marginTop: '16px' }}>
                <label style={{ fontWeight: 'bold', marginBottom: '8px', display: 'block' }}>Setores Beneficiados (Divisão de Custo / Rateio)</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' }}>
                  {DEPARTMENTS.map(d => {
                    const checked = boletoForm.setores.includes(d);
                    return (
                      <label key={d} style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px' }}>
                        <input 
                          type="checkbox" 
                          checked={checked} 
                          onChange={() => {
                            const list = checked 
                              ? boletoForm.setores.filter(x => x !== d)
                              : [...boletoForm.setores, d];
                            setBoletoForm(prev => ({ 
                              ...prev, 
                              setores: list,
                              valoresSetores: helperEqualSplit(list, prev.valorBoleto),
                              setoresEditados: []
                            }));
                          }}
                        />
                        {DEPT_LABELS[d]}
                      </label>
                    );
                  })}
                </div>
                
                {boletoForm.setores.length > 1 && (
                  <div style={{ marginTop: '14px', background: 'rgba(0, 0, 0, 0.08)', borderRadius: '8px', padding: '12px', border: '1px solid rgba(255, 255, 255, 0.12)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                      <span style={{ fontWeight: 600, fontSize: '13px', color: 'var(--text)' }}>
                        Participação / Valor Individual por Setor:
                      </span>
                      <button 
                        type="button" 
                        onClick={handleResetBoletoRateio}
                        style={{
                          background: 'transparent',
                          border: '1px solid var(--border)',
                          borderRadius: '4px',
                          color: 'var(--primary)',
                          fontSize: '11px',
                          padding: '3px 8px',
                          cursor: 'pointer'
                        }}
                      >
                        ↺ Redividir Igualmente
                      </button>
                    </div>
                    
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '10px' }}>
                      {boletoForm.setores.map(s => (
                        <div key={s} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <label style={{ fontSize: '12px', opacity: 0.85, fontWeight: 500 }}>{DEPT_LABELS[s] || s}</label>
                          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                            <span style={{ position: 'absolute', left: '8px', fontSize: '12px', opacity: 0.5 }}>R$</span>
                            <input
                              type="number"
                              step="0.01"
                              placeholder="0,00"
                              style={{ paddingLeft: '30px', width: '100%', fontSize: '13px' }}
                              value={
                                boletoForm.valoresSetores &&
                                boletoForm.valoresSetores[s] !== undefined &&
                                boletoForm.valoresSetores[s] !== 0 &&
                                boletoForm.valoresSetores[s] !== '0' &&
                                boletoForm.valoresSetores[s] !== ''
                                  ? boletoForm.valoresSetores[s]
                                  : ''
                              }
                              onFocus={e => e.target.select()}
                              onChange={e => handleBoletoSectorValueChange(s, e.target.value)}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    {(() => {
                      const somaValores = Object.values(boletoForm.valoresSetores || {}).reduce((acc, v) => acc + (parseFloat(v) || 0), 0);
                      const dif = Math.abs(somaValores - (boletoForm.valorBoleto || 0));
                      const bate = dif < 0.02;
                      return (
                        <div style={{ marginTop: '10px', fontSize: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ color: bate ? '#10b981' : '#f59e0b', fontWeight: 600 }}>
                            {bate ? '✓ Soma dos setores igual ao total do boleto' : `⚠️ Soma atual: ${fmtMoney.format(somaValores)} (Diferença: ${fmtMoney.format(somaValores - boletoForm.valorBoleto)})`}
                          </span>
                        </div>
                      );
                    })()}
                  </div>
                )}

                <small style={{ color: 'var(--muted)', marginTop: '8px', display: 'block' }}>
                  {boletoForm.setores.length === 1 
                    ? `O custo total de ${fmtMoney.format(boletoForm.valorBoleto)} será atribuído ao setor selecionado.` 
                    : `O custo total de ${fmtMoney.format(boletoForm.valorBoleto)} está distribuído entre os ${boletoForm.setores.length} setores selecionados.`}
                </small>
              </div>
            </div>

            <div className="modal-footer">
              <button className="btn ghost" type="button" disabled={isSavingBoleto} onClick={() => setBoletoModal(false)}>Cancelar</button>
              <button className="btn primary" type="submit" disabled={isSavingBoleto || boletoForm.setores.length === 0}>
                {isSavingBoleto ? <><span className="btn-spinner"></span> Salvando...</> : 'Confirmar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Recebível Modal */}
      {recebivelModal && (
        <div className="modal show">
          <div className="modal-backdrop" onClick={() => setRecebivelModal(false)}></div>
          <form className="modal-form-card glass" onSubmit={handleRecebivelSubmit} style={{ zIndex: 10 }}>
            <div className="modal-header">
              <h3>Editar Recebível</h3>
              <button className="close" type="button" onClick={() => setRecebivelModal(false)}>×</button>
            </div>

            <div className="modal-body">
              <div className="form-grid">
                <div className="form-group">
                  <label>OS</label>
                  <input type="text" value={recebivelForm.os} onChange={e => setRecebivelForm(prev => ({ ...prev, os: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Setor</label>
                  <select value={recebivelForm.setor} onChange={e => setRecebivelForm(prev => ({ ...prev, setor: e.target.value }))}>
                    {DEPARTMENTS.map(d => <option key={d} value={d}>{DEPT_LABELS[d]}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label>Empresa / Titular</label>
                  <select value={recebivelForm.titularNota} onChange={e => setRecebivelForm(prev => ({ ...prev, titularNota: e.target.value }))}>
                    <option value="">Não informado</option>
                    <option value="LF Carvalho">LF Carvalho</option>
                    <option value="Pernambucana">Pernambucana</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Cliente</label>
                  <input type="text" required value={recebivelForm.cliente} onChange={e => setRecebivelForm(prev => ({ ...prev, cliente: e.target.value }))} />
                </div>
                <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                  <label>Descrição</label>
                  <input type="text" value={recebivelForm.descricao} onChange={e => setRecebivelForm(prev => ({ ...prev, descricao: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Parcela</label>
                  <input type="number" min="1" required value={recebivelForm.parcela} onChange={e => setRecebivelForm(prev => ({ ...prev, parcela: parseInt(e.target.value, 10) || 1 }))} />
                </div>
                <div className="form-group">
                  <label>Total de Parcelas</label>
                  <input type="number" min="1" required value={recebivelForm.totalParcelas} onChange={e => setRecebivelForm(prev => ({ ...prev, totalParcelas: parseInt(e.target.value, 10) || 1 }))} />
                </div>
                <div className="form-group">
                  <label>Valor da Parcela</label>
                  <input type="number" step="0.01" required value={recebivelForm.valorParcela === 0 ? '' : recebivelForm.valorParcela} onFocus={e => e.target.select()} onChange={e => setRecebivelForm(prev => ({ ...prev, valorParcela: parseFloat(e.target.value) || 0 }))} />
                </div>
                <div className="form-group">
                  <label>Data de Vencimento</label>
                  <input type="date" required value={recebivelForm.dataVencimento} onChange={e => setRecebivelForm(prev => ({ ...prev, dataVencimento: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label>Status</label>
                  <select value={recebivelForm.status} onChange={e => {
                    const novoStatus = e.target.value;
                    setRecebivelForm(prev => ({
                      ...prev,
                      status: novoStatus,
                      dataRecebimento: novoStatus === 'Recebido' ? (prev.dataRecebimento || hoje) : ''
                    }));
                  }}>
                    <option value="Pendente">Pendente</option>
                    <option value="Recebido">Recebido</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Recebido Em</label>
                  <input type="date" value={recebivelForm.dataRecebimento} disabled={recebivelForm.status !== 'Recebido'} onChange={e => setRecebivelForm(prev => ({ ...prev, dataRecebimento: e.target.value }))} />
                </div>
              </div>
            </div>

            <div className="modal-footer">
              <button className="btn ghost" type="button" disabled={isSavingRecebivel} onClick={() => setRecebivelModal(false)}>Cancelar</button>
              <button className="btn primary" type="submit" disabled={isSavingRecebivel}>
                {isSavingRecebivel ? <><span className="btn-spinner"></span> Salvando...</> : 'Confirmar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Excel Paste Import Modal */}
      {importModal && (
        <div className="modal show">
          <div className="modal-backdrop" onClick={() => !isImporting && setImportModal(false)}></div>
          <div className="modal-form-card glass" style={{ zIndex: 10 }}>
            <div className="modal-header">
              <h3>Importar do Excel (Ctrl+V)</h3>
              <button className="close" type="button" disabled={isImporting} onClick={() => setImportModal(false)}>×</button>
            </div>
            <div className="modal-body">
              <div className="ag-import-type-selector">
                {['servicos', 'compras', 'boletos'].map(t => (
                  <button key={t} className={`ag-import-type-btn ${importType === t ? 'active' : ''}`}
                    disabled={isImporting}
                    onClick={() => { setImportType(t); handleImportParse(importText, t); }}>
                    {t === 'servicos' ? '🔧 Serviços' : t === 'compras' ? '🛒 Compras' : '📄 Boletos'}
                  </button>
                ))}
              </div>
              <textarea
                className="ag-import-area"
                placeholder="Cole aqui os dados copiados do Excel (Ctrl+V)..."
                value={importText}
                disabled={isImporting}
                onChange={(e) => handleImportParse(e.target.value, importType)}
              />
              {importPreview && <div style={{ marginTop: '16px' }}>{importPreview}</div>}
            </div>
            <div className="modal-footer">
              <button className="btn ghost" type="button" disabled={isImporting} onClick={() => setImportModal(false)}>Cancelar</button>
              <button className="btn primary" disabled={isImporting || parsedImportItems.length === 0} onClick={confirmImport}>
                {isImporting ? <><span className="btn-spinner"></span> Importando...</> : `Confirmar Importação (${parsedImportItems.length} registros)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pendentes da planilha da Retífica */}
      {retificaModal && (() => {
        const ehPendentes = retificaStatus === 'pendente';
        const totalPages = Math.max(1, Math.ceil(retificaFila.length / RETIFICA_PAGE_SIZE));
        const page = Math.min(retificaPage, totalPages);
        const start = (page - 1) * RETIFICA_PAGE_SIZE;
        const visiveis = retificaFila.slice(start, start + RETIFICA_PAGE_SIZE);
        const ehCompras = retificaAba === 'compras';
        const nSel = retificaFila.filter(p => retificaSel.has(p.id)).length;
        const todosVisiveisSel = visiveis.length > 0 && visiveis.every(p => retificaSel.has(p.id));
        const osNaBase = new Map();
        const listaBaseOs = ehCompras ? allCompras : allServicos;
        for (const r of listaBaseOs) {
          const k = String(ehCompras ? (r.numOS || '') : (r.os || '')).trim().toLowerCase();
          if (!k) continue;
          if (!osNaBase.has(k)) osNaBase.set(k, []);
          osNaBase.get(k).push(r);
        }
        return (
        <div className="modal show">
          <div className="modal-backdrop" onClick={() => !isImporting && fecharRetifica()}></div>
          <div className="modal-form-card glass" style={{ zIndex: 10, width: 'min(1200px, 96vw)', maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}>
            <div className="modal-header">
              <h3>📥 Pendentes da Retífica — {ehCompras ? 'Compras' : 'Serviços'}</h3>
              <button className="close" type="button" disabled={isImporting} onClick={fecharRetifica}>×</button>
            </div>
            <div className="modal-body" style={{ overflowY: 'auto' }}>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '12px' }}>
                <button className={`btn sm ${ehPendentes ? 'primary' : 'outline'}`} disabled={isImporting} onClick={() => { setRetificaStatus('pendente'); setRetificaSel(new Set()); setRetificaPage(1); }}>Pendentes</button>
                <button className={`btn sm ${!ehPendentes ? 'primary' : 'outline'}`} disabled={isImporting} onClick={() => { setRetificaStatus('rejeitado'); setRetificaSel(new Set()); setRetificaPage(1); }}>Rejeitados</button>
                <button className="btn outline sm" disabled={retificaLoading || isImporting} onClick={() => puxarRetifica()}>
                  {retificaLoading ? 'Puxando...' : '↻ Puxar planilha de novo'}
                </button>
                {!ehCompras && ehPendentes && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px' }}>
                    <input type="checkbox" checked={retificaMarcarValidada} onChange={e => setRetificaMarcarValidada(e.target.checked)} />
                    Ao aprovar, marcar vendas a prazo como validadas (gera recebíveis; parcelas vencidas entram como recebidas)
                  </label>
                )}
              </div>
              {retificaMsg && (
                <div style={{ padding: '10px 14px', borderRadius: '8px', background: 'rgba(31,182,255,0.08)', fontSize: '13px', marginBottom: '12px' }}>{retificaMsg}</div>
              )}

              {retificaFila.length === 0 ? (
                <div style={{ padding: '24px', textAlign: 'center', color: 'var(--muted)', fontSize: '13px' }}>
                  {ehPendentes ? 'Nenhum lançamento pendente.' : 'Nenhum lançamento rejeitado.'}
                </div>
              ) : (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button className="btn outline sm" onClick={() => setRetificaSel(new Set(retificaFila.map(p => p.id)))}>Selecionar todos ({retificaFila.length})</button>
                      <button className="btn outline sm" onClick={() => setRetificaSel(new Set())}>Limpar seleção</button>
                    </div>
                    <span style={{ fontSize: '13px', color: 'var(--muted)' }}>{nSel} de {retificaFila.length} selecionados · edições são salvas ao sair do campo</span>
                  </div>

                  <div className="table-wrap" style={{ overflowX: 'auto', maxHeight: '48vh' }}>
                    <table className="compact-table">
                      <thead>
                        <tr>
                          <th style={{ textAlign: 'center' }}>
                            <input type="checkbox" checked={todosVisiveisSel} onChange={() => setRetificaSel(prev => {
                              const next = new Set(prev);
                              visiveis.forEach(p => { if (todosVisiveisSel) next.delete(p.id); else next.add(p.id); });
                              return next;
                            })} title="Selecionar esta página" />
                          </th>
                          <th>Data</th>
                          <th>Empresa</th>
                          {ehCompras ? <th>Fornecedor</th> : <th>Cliente</th>}
                          <th>Descrição</th>
                          {ehCompras ? <th>Nº OS</th> : <th>OS</th>}
                          {!ehCompras && <th>Qtd</th>}
                          {!ehCompras && <th>Vlr Unit.</th>}
                          {ehCompras ? <th>Valor OS</th> : <th>Vlr Total</th>}
                          {ehCompras ? <th>Vlr Produto (líq.)</th> : <th>Desconto</th>}
                          {ehCompras && <th>Desconto</th>}
                          {ehCompras ? <th>Solicitante</th> : <th>Produtivo</th>}
                          <th>Pagamento</th>
                          {ehCompras ? <th>Categoria</th> : <th>Tipo</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {visiveis.map((p) => {
                          const it = itemRetifica(p);
                          const sel = retificaSel.has(p.id);
                          const ro = !ehPendentes;
                          const osKey = String(ehCompras ? (it.numOS || '') : (it.os || '')).trim().toLowerCase();
                          const osExistentes = osKey ? (osNaBase.get(osKey) || []) : [];
                          const osTooltip = osExistentes.length > 0
                            ? `OS já cadastrada no sistema (${osExistentes.length}x):\n` + osExistentes.slice(0, 4).map(x => `• ${formatDateBR(x.data)} — ${ehCompras ? (x.fornecedor || '-') : (x.cliente || '-')} (${fmtMoney.format(ehCompras ? x.valorProduto : x.valorTotal)})`).join('\n')
                            : '';
                          const numInput = (field, w = 90) => (
                            <input type="number" step="0.01" disabled={ro} value={it[field] ?? 0} onChange={e => editarRetificaItem(p, { [field]: parseFloat(e.target.value) || 0 })} onBlur={() => salvarRetificaItem(p)} className="ag-grid-input" style={{ width: w }} />
                          );
                          const txtInput = (field, w = 130) => (
                            <input type="text" disabled={ro} value={it[field] ?? ''} onChange={e => editarRetificaItem(p, { [field]: e.target.value })} onBlur={() => salvarRetificaItem(p)} className="ag-grid-input" style={{ width: w }} />
                          );
                          return (
                            <tr key={p.id} style={sel ? { background: 'rgba(31,182,255,0.06)' } : {}} title={p.editadoPor ? `Editado por ${p.editadoPor}` : `Puxado em ${String(p.puxadoEm || '').slice(0, 10)}`}>
                              <td style={{ textAlign: 'center' }}>
                                <input type="checkbox" checked={sel} onChange={() => toggleRetificaSel(p.id)} />
                              </td>
                              <td><input type="date" disabled={ro} value={it.data || ''} onChange={e => editarESalvarRetifica(p, { data: e.target.value })} className="ag-grid-input" style={{ width: 130 }} /></td>
                              <td>
                                <select disabled={ro} value={it.titularNota || ''} onChange={e => editarESalvarRetifica(p, { titularNota: e.target.value })} className="ag-grid-input" style={!it.titularNota && !ehCompras ? { borderColor: 'var(--danger, #e5484d)' } : {}}>
                                  <option value="">-</option>
                                  <option value="LF Carvalho">LF Carvalho</option>
                                  <option value="Pernambucana">Pernambucana</option>
                                  {it.titularNota && !['LF Carvalho', 'Pernambucana'].includes(it.titularNota) && <option value={it.titularNota}>{it.titularNota}</option>}
                                </select>
                              </td>
                              <td>{ehCompras ? txtInput('fornecedor', 150) : txtInput('cliente', 150)}</td>
                              <td>{txtInput('descricao', 200)}</td>
                              <td>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                  {ehCompras ? txtInput('numOS', 80) : txtInput('os', 80)}
                                  {osExistentes.length > 0 && (
                                    <span
                                      title={osTooltip}
                                      style={{
                                        fontSize: '10px',
                                        fontWeight: 700,
                                        color: '#f59e0b',
                                        background: 'rgba(245, 158, 11, 0.14)',
                                        padding: '1px 5px',
                                        borderRadius: '4px',
                                        whiteSpace: 'nowrap',
                                        cursor: 'help',
                                        width: 'fit-content'
                                      }}
                                    >
                                      ⚠ OS já existe ({osExistentes.length})
                                    </span>
                                  )}
                                </div>
                              </td>
                              {!ehCompras && <td>{numInput('qtd', 60)}</td>}
                              {!ehCompras && <td>{numInput('valorUnitario')}</td>}
                              <td>{ehCompras ? numInput('valorOS') : numInput('valorTotal')}</td>
                              <td>{ehCompras ? numInput('valorProduto') : numInput('desconto')}</td>
                              {ehCompras && <td>{numInput('descontoCompra')}</td>}
                              <td>{ehCompras ? txtInput('solicitante', 110) : txtInput('produtivo', 110)}</td>
                              <td>
                                <select disabled={ro} value={ehCompras ? (it.formaCompra || 'À vista') : (it.pagamento || 'À vista')} onChange={e => editarESalvarRetifica(p, ehCompras ? { formaCompra: e.target.value } : { pagamento: e.target.value })} className="ag-grid-input">
                                  <option value="À vista">À vista</option>
                                  <option value="À prazo">À prazo</option>
                                </select>
                              </td>
                              <td>{ehCompras ? txtInput('categoria', 110) : txtInput('tipoServico', 110)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {totalPages > 1 && (
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', justifyContent: 'center', marginTop: '10px' }}>
                      <button className="btn outline sm" disabled={page <= 1} onClick={() => setRetificaPage(page - 1)}>Anterior</button>
                      <span style={{ fontSize: '13px' }}>Página {page} de {totalPages}</span>
                      <button className="btn outline sm" disabled={page >= totalPages} onClick={() => setRetificaPage(page + 1)}>Próximo</button>
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="modal-footer">
              <button className="btn ghost" type="button" disabled={isImporting} onClick={fecharRetifica}>Fechar</button>
              {ehPendentes ? (
                <>
                  <button className="btn warning" disabled={isImporting || nSel === 0} onClick={() => mudarStatusRetifica('rejeitar')}>Rejeitar {nSel}</button>
                  <button className="btn primary" disabled={isImporting || nSel === 0} onClick={aprovarRetifica}>
                    {isImporting ? <><span className="btn-spinner"></span> Gravando...</> : `Aprovar ${nSel} e gravar na base`}
                  </button>
                </>
              ) : (
                <button className="btn primary" disabled={isImporting || nSel === 0} onClick={() => mudarStatusRetifica('restaurar')}>Devolver {nSel} para pendentes</button>
              )}
            </div>
          </div>
        </div>
        );
      })()}

      {/* Duplicate Checker Modal */}
      {descontoModal && (
        <div className="modal show">
          <div className="modal-backdrop" onClick={() => !aplicandoDescontos && setDescontoModal(false)}></div>
          <div className="modal-form-card glass" style={{ zIndex: 10, width: 'min(900px, 95vw)', maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
            <div className="modal-header">
              <h3>Abater descontos dos serviços antigos</h3>
              <button className="close" type="button" onClick={() => !aplicandoDescontos && setDescontoModal(false)}>×</button>
            </div>
            <p style={{ margin: '0 0 12px', color: 'var(--muted)' }}>
              Estes serviços têm desconto, mas o Valor Total ainda está bruto (quantidade × valor unitário).
              O total passa a ser o líquido e as parcelas a prazo ainda não recebidas são reajustadas; as já recebidas não mudam.
              {descontosPendentes.manuais > 0 && ` ${descontosPendentes.manuais} serviço(s) com desconto têm um total digitado à mão que não bate com a conta e ficaram de fora.`}
            </p>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
              <div className="form-group" style={{ margin: 0 }}>
                <label>Só serviços a partir de</label>
                <input type="date" value={descontoDesde} onChange={e => setDescontoDesde(e.target.value)} />
              </div>
              <div style={{ fontSize: 14, lineHeight: 1.5 }}>
                <div><strong>{descontosSelecionados.aplicar.length}</strong> serviço(s) · faturamento {fmtMoney.format(descontosSelecionados.bruto)} → <strong>{fmtMoney.format(descontosSelecionados.liquido)}</strong> (−{fmtMoney.format(descontosSelecionados.bruto - descontosSelecionados.liquido)})</div>
                <div>Por ano: {Object.entries(descontosSelecionados.porAno).sort().map(([a, n]) => `${a}: ${n}`).join(' · ') || '-'}</div>
                <div>Vindos da planilha da Retífica: {descontosSelecionados.daPlanilha}</div>
                {descontosSelecionados.suspeitos > 0 && (
                  <div style={{ color: '#dc2626' }}>Atenção: em {descontosSelecionados.suspeitos} deles o desconto é igual ao material ou à comissão — pode ser coluna trocada na importação. Confira antes.</div>
                )}
              </div>
            </div>
            <div style={{ overflow: 'auto', flex: 1 }}>
              <table className="table">
                <thead>
                  <tr><th>Data</th><th>OS</th><th>Cliente</th><th>Qtd × Unit.</th><th>Desconto</th><th>Total atual</th><th>Novo total</th></tr>
                </thead>
                <tbody>
                  {descontosSelecionados.aplicar.slice(0, 300).map(({ s, de, para }) => (
                    <tr key={s.id}>
                      <td>{s.data ? s.data.split('-').reverse().join('/') : '-'}</td>
                      <td>{s.os || '-'}</td>
                      <td>{s.cliente || '-'}</td>
                      <td>{s.qtd || 1} × {fmtMoney.format(s.valorUnitario || 0)}</td>
                      <td>{fmtMoney.format(s.desconto || 0)}</td>
                      <td>{fmtMoney.format(de)}</td>
                      <td><strong>{fmtMoney.format(para)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {descontosSelecionados.aplicar.length > 300 && <p style={{ color: 'var(--muted)' }}>Mostrando os 300 mais recentes de {descontosSelecionados.aplicar.length}.</p>}
            </div>
            <div className="modal-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
              <button className="btn outline" type="button" disabled={aplicandoDescontos} onClick={() => setDescontoModal(false)}>Cancelar</button>
              <button className="btn primary" type="button" disabled={aplicandoDescontos || descontosSelecionados.aplicar.length === 0} onClick={aplicarDescontosAntigos}>
                Recalcular {descontosSelecionados.aplicar.length} serviço(s)
              </button>
            </div>
          </div>
        </div>
      )}

      {duplicateModal && (
        <div className="modal show">
          <div className="modal-backdrop" onClick={() => setDuplicateModal(false)}></div>
          <div className="modal-form-card glass" style={{ zIndex: 10, width: 'min(900px, 95vw)', maxHeight: '85vh' }}>
            <div className="modal-header">
              <h3>🔍 Detector de Dados Duplicados</h3>
              <button className="close" type="button" onClick={() => setDuplicateModal(false)}>×</button>
            </div>
            
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.2)', padding: '12px 16px', borderRadius: '8px', color: '#f87171', fontSize: '13px' }}>
                <strong>Atenção:</strong> A exclusão de registros duplicados é permanente. Ao excluir um serviço, todos os recebíveis associados a ele também serão excluídos automaticamente.
              </div>

              {/* Tab Selector Inside Modal */}
              <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid var(--line)', paddingBottom: '8px' }}>
                {[
                  { key: 'servicos', label: `🔧 Serviços (${getDuplicateGroups.servicos.length} grupos)` },
                  { key: 'compras', label: `🛒 Compras (${getDuplicateGroups.compras.length} grupos)` },
                  { key: 'boletos', label: `📄 Boletos (${getDuplicateGroups.boletos.length} grupos)` }
                ].map(t => (
                  <button
                    key={t.key}
                    type="button"
                    className={`btn sm ${duplicateTab === t.key ? 'primary' : 'outline'}`}
                    onClick={() => {
                      setDuplicateTab(t.key);
                      setSelectedDuplicates([]);
                    }}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* Duplicate List */}
              <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px', paddingRight: '4px' }}>
                {(getDuplicateGroups[duplicateTab] || []).length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--muted)' }}>
                    Nenhum registro duplicado encontrado para esta categoria.
                  </div>
                ) : (
                  (getDuplicateGroups[duplicateTab] || []).map((group, gIdx) => {
                    const first = group[0];
                    let headerText = '';
                    if (duplicateTab === 'servicos') {
                      headerText = `${first.cliente || 'Sem Cliente'} - ${first.data ? first.data.split('-').reverse().join('/') : ''} (${fmtMoney.format(first.valorTotal)})`;
                    } else if (duplicateTab === 'compras') {
                      headerText = `${first.fornecedor || 'Sem Fornecedor'} - ${first.data ? first.data.split('-').reverse().join('/') : ''} (${fmtMoney.format(first.valorProduto)})`;
                    } else {
                      headerText = `${first.fornecedor || 'Sem Fornecedor'} - ${first.dataVencimento ? first.dataVencimento.split('-').reverse().join('/') : ''} (${fmtMoney.format(first.valorBoleto)})`;
                    }

                    const sortedGroup = [...group].sort((a, b) => {
                      const dateA = a.criadoEm ? new Date(a.criadoEm) : new Date(0);
                      const dateB = b.criadoEm ? new Date(b.criadoEm) : new Date(0);
                      return dateA - dateB;
                    });

                    return (
                      <div key={gIdx} className="glass" style={{ border: '1px solid var(--line)', borderRadius: '12px', padding: '12px', background: 'rgba(255,255,255,0.02)' }}>
                        <div style={{ fontSize: '14px', fontWeight: 'bold', borderBottom: '1px solid var(--line)', paddingBottom: '6px', marginBottom: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span>Grupo #{gIdx + 1}: {headerText}</span>
                          <span style={{ fontSize: '12px', fontWeight: 'normal', color: 'var(--muted)' }}>{sortedGroup.length} ocorrências</span>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          {sortedGroup.map((item, itemIdx) => {
                            const isSelected = selectedDuplicates.includes(item.id);
                            const createdDate = item.criadoEm ? new Date(item.criadoEm).toLocaleString('pt-BR') : 'Desconhecida';
                            const createdBy = item.criadoPor || 'Desconhecido';
                            
                            let detail = '';
                            if (duplicateTab === 'servicos') {
                              detail = `OS: ${item.os || 'Sem OS'} | Desc: ${item.descricao || 'Sem descrição'} | Setor: ${DEPT_LABELS[item.setor] || item.setor || 'N/A'}`;
                            } else if (duplicateTab === 'compras') {
                              detail = `OS: ${item.numOS || 'Sem OS'} | Desc: ${item.descricao || 'Sem descrição'} | Setor: ${item.setor || 'N/A'}`;
                            } else {
                              detail = `Desc: ${item.descricao || 'Sem descrição'} | Setor: ${item.setor || 'Todos'}`;
                            }

                            return (
                              <label
                                key={item.id}
                                style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px', borderRadius: '6px', background: isSelected ? 'rgba(239, 68, 68, 0.05)' : 'rgba(255,255,255,0.01)', border: isSelected ? '1px dashed rgba(239, 68, 68, 0.3)' : '1px solid transparent', cursor: 'pointer' }}
                              >
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setSelectedDuplicates(prev => [...prev, item.id]);
                                    } else {
                                      setSelectedDuplicates(prev => prev.filter(id => id !== item.id));
                                    }
                                  }}
                                />
                                <div style={{ flex: 1, fontSize: '13px' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                                    <span style={{ fontWeight: '500' }}>{itemIdx === 0 ? '🟢 Manter' : '🔴 Excluir (Duplicata)'}</span>
                                    <span style={{ color: 'var(--muted)', fontSize: '11px' }}>Criado em {createdDate} por {createdBy}</span>
                                  </div>
                                  <div style={{ color: 'var(--muted)', fontSize: '12px' }}>{detail}</div>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="modal-footer">
              <button className="btn ghost" type="button" onClick={() => setDuplicateModal(false)}>Fechar</button>
              <button 
                className="btn" 
                style={{ backgroundColor: '#ef4444', color: '#fff', border: 'none' }}
                disabled={selectedDuplicates.length === 0} 
                onClick={handleDeleteSelectedDuplicates}
              >
                🗑️ Excluir Selecionados ({selectedDuplicates.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Process & Progress Modal */}
      <ProgressModal
        isOpen={progressModal.open}
        title={progressModal.title}
        current={progressModal.current}
        total={progressModal.total}
        message={progressModal.message}
        subMessage={progressModal.subMessage}
      />
    </div>
  );
};

export default Pernambucana;
