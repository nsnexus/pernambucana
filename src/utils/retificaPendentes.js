// Fila de "pendentes" da planilha da Retífica.
//
// O que vem da planilha não vai direto para a base: cada linha nova vira um
// documento em `retifica_pendentes` (Firestore) com status 'pendente'. Um admin
// revisa/edita aos poucos e aprova (grava em servicos/compras e remove da fila)
// ou rejeita (fica na fila como 'rejeitado' para não voltar na próxima puxada).

import {
  collection, doc, getDocs, onSnapshot, query, where, writeBatch, updateDoc, getCountFromServer,
} from 'firebase/firestore';
import { db } from '../context/AuthContext';
import { chaveServico, chaveCompra } from './retificaSheet';

export const PENDENTES_COL = 'retifica_pendentes';

// Hash curto e estável (FNV-1a 32 bits, 2x com seeds diferentes) para virar id
const fnv = (str, seed) => {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
};
const hash = (s) => fnv(s, 0x811c9dc5) + fnv(s, 0x9747b28c);

// Linhas idênticas na planilha geram a mesma sheetKey; a "ocorrência" (0, 1, 2…)
// diferencia cada uma delas.
export const idPendente = (aba, sheetKey, ocorrencia) => `${aba}_${hash(`${sheetKey}#${ocorrencia}`)}`;

// Chaves (sheetKey#ocorrência) do que já está na base. Para itens antigos ou
// lançados manualmente/Excel (sem sheetKey), calcula a chave equivalente a partir
// dos dados do registro para evitar reimportar lançamentos idênticos.
const chavesDaBase = (base, aba) => {
  const legado = new Map();
  const chaves = new Set();
  for (const x of base) {
    const key = x.sheetKey || (aba === 'compras' ? chaveCompra(x) : chaveServico(x));
    if (!key) continue;
    let n = x.sheetOcorrencia;
    if (n == null) {
      n = legado.get(key) || 0;
      legado.set(key, n + 1);
    }
    chaves.add(`${key}#${n}`);
  }
  return chaves;
};

// Compara a planilha já lida (parsed) com a base e com a fila, e grava na fila
// só o que é novo. Devolve um resumo para mostrar ao admin.
// `confirmar(n)` (opcional) é chamado antes de gravar; se devolver false, nada
// é gravado.
export const sincronizarPendentes = async ({ aba, parsed, base, usuario, confirmar }) => {
  const naBase = chavesDaBase(base, aba);

  const snap = await getDocs(query(collection(db, PENDENTES_COL), where('aba', '==', aba)));
  const naFila = new Set();
  snap.forEach((d) => naFila.add(d.id));

  const contagem = new Map();
  const novos = [];
  let jaNaBase = 0;
  let jaNaFila = 0;
  for (const item of parsed) {
    const n = contagem.get(item.sheetKey) || 0;
    contagem.set(item.sheetKey, n + 1);
    const id = idPendente(aba, item.sheetKey, n);
    if (naFila.has(id)) { jaNaFila++; continue; }
    if (naBase.has(`${item.sheetKey}#${n}`)) { jaNaBase++; continue; }
    novos.push({ id, item: { ...item, sheetOcorrencia: n } });
  }

  if (novos.length && confirmar && !(await confirmar(novos.length))) {
    return { novos: 0, jaNaBase, jaNaFila, total: parsed.length, cancelado: true };
  }

  const agora = new Date().toISOString();
  for (let i = 0; i < novos.length; i += 400) {
    const batch = writeBatch(db);
    for (const { id, item } of novos.slice(i, i + 400)) {
      batch.set(doc(db, PENDENTES_COL, id), {
        id,
        aba,
        status: 'pendente',
        sheetKey: item.sheetKey,
        item,
        puxadoEm: agora,
        puxadoPor: usuario || '',
      });
    }
    await batch.commit();
  }

  return { novos: novos.length, jaNaBase, jaNaFila, total: parsed.length };
};

// Escuta a fila de uma aba num status ('pendente' ou 'rejeitado')
export const ouvirPendentes = (aba, status, cb, onErr) =>
  onSnapshot(
    query(collection(db, PENDENTES_COL), where('aba', '==', aba), where('status', '==', status)),
    (snap) => {
      const list = [];
      snap.forEach((d) => list.push(d.data()));
      list.sort((a, b) => {
        const cmp = String(b.item?.data || '').localeCompare(String(a.item?.data || ''));
        if (cmp !== 0) return cmp;
        return String(b.puxadoEm || '').localeCompare(String(a.puxadoEm || ''));
      });
      cb(list);
    },
    onErr
  );

export const contarPendentes = async (aba) => {
  const filtros = [where('status', '==', 'pendente')];
  if (aba) filtros.unshift(where('aba', '==', aba));
  const res = await getCountFromServer(query(collection(db, PENDENTES_COL), ...filtros));
  return res.data().count;
};

export const salvarItemPendente = (id, item, usuario) =>
  updateDoc(doc(db, PENDENTES_COL, id), {
    item,
    editadoEm: new Date().toISOString(),
    editadoPor: usuario || '',
  });

const mudarStatus = async (ids, status, usuario) => {
  const agora = new Date().toISOString();
  for (let i = 0; i < ids.length; i += 400) {
    const batch = writeBatch(db);
    for (const id of ids.slice(i, i + 400)) {
      batch.update(doc(db, PENDENTES_COL, id), { status, revisadoEm: agora, revisadoPor: usuario || '' });
    }
    await batch.commit();
  }
};

export const rejeitarPendentes = (ids, usuario) => mudarStatus(ids, 'rejeitado', usuario);
export const restaurarPendentes = (ids, usuario) => mudarStatus(ids, 'pendente', usuario);

// Remove da fila (depois de gravado na base)
export const removerPendentes = async (ids) => {
  for (let i = 0; i < ids.length; i += 400) {
    const batch = writeBatch(db);
    for (const id of ids.slice(i, i + 400)) batch.delete(doc(db, PENDENTES_COL, id));
    await batch.commit();
  }
};
