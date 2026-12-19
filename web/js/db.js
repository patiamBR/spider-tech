// Firebase: autenticação e acesso ao Firestore, com cache em memória por coleção.
import { initializeApp, deleteApp } from '/vendor/firebase/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, createUserWithEmailAndPassword,
  sendPasswordResetEmail, updatePassword, reauthenticateWithCredential, EmailAuthProvider,
} from '/vendor/firebase/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, onSnapshot,
  query, where, getDocsFromCache, Timestamp,
  addDoc, setDoc, updateDoc, deleteDoc, getDoc, runTransaction, serverTimestamp, writeBatch, increment,
} from '/vendor/firebase/firebase-firestore.js';

import { firebaseConfig } from './config.js';
export { firebaseConfig };

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
let fs;
try {
  fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
} catch {
  fs = initializeFirestore(app, {});
}
export const db = fs;
export { serverTimestamp, increment, doc, collection };

// ---------- Autenticação ----------
export const onAuth = (cb) => onAuthStateChanged(auth, cb);
export const login = (email, senha) => signInWithEmailAndPassword(auth, email, senha);
export const logout = () => signOut(auth);
export const resetSenha = (email) => sendPasswordResetEmail(auth, email);
export async function trocarSenha(atual, nova) {
  const u = auth.currentUser;
  await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, atual));
  await updatePassword(u, nova);
}
// Cria login de outro usuário sem derrubar a sessão atual (instância secundária).
export async function criarLogin(email, senha) {
  const sec = initializeApp(firebaseConfig, 'sec-' + Date.now());
  try {
    const cred = await createUserWithEmailAndPassword(getAuth(sec), email, senha);
    return cred.user.uid;
  } finally {
    await deleteApp(sec);
  }
}

// ---------- Cache reativo por coleção ----------
const caches = {};
const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
// Junta os avisos de 40 ms e entrega um por coleção (antes só a última coleção era avisada,
// e telas que esperavam outra ficavam em "Carregando…" ao recarregar a página)
let notifyTimer;
const pendentes = new Set();
const notify = (name) => {
  pendentes.add(name);
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => {
    const nomes = [...pendentes]; pendentes.clear();
    for (const n of nomes) listeners.forEach((fn) => fn(n));
  }, 40);
};

export const COLS = ['clientes', 'produtos', 'servicos', 'os', 'vendas', 'financeiro', 'kanban', 'kanbanColunas', 'usuarios', 'config', 'contasClientes', 'respostas', 'agendamentos', 'pedidosAgenda'];

// Coleções grandes: lidas por "diferença". O aparelho guarda tudo no cache local (IndexedDB) e,
// ao abrir, pede ao servidor só os documentos com atualizadoEm >= o mais recente que já tem.
// Exclusões viram uma "lápide" em excluidos/{col__id}, também lida por diferença.
// Isso reduz as leituras (o plano gratuito permite 50 mil por dia).
export const DELTA = ['clientes', 'produtos', 'servicos', 'os', 'vendas', 'financeiro', 'kanban', 'agendamentos'];
const ms = (t) => (t?.toMillis ? t.toMillis() : 0);

// Contagem aproximada de leituras vindas do servidor (para o aviso de uso no painel)
export const uso = { leituras: 0 };
const contar = (snap) => { if (!snap.metadata.fromCache) uso.leituras += Math.max(1, snap.docChanges().length); };

function aplicar(name, docs, remover = []) {
  const c = caches[name];
  for (const d of docs) c.map.set(d.id, d);
  for (const id of remover) c.map.delete(id);
  c.list = [...c.map.values()];
  c.ready = true;
  notify(name);
}

async function chave(name) {
  // Maior atualizadoEm confirmado pelo servidor que este aparelho já tem guardado
  try {
    const snap = await getDocsFromCache(collection(db, name));
    let max = 0;
    const docs = [];
    snap.forEach((d) => { const x = d.data({ serverTimestamps: 'estimate' }); docs.push({ id: d.id, ...x }); if (!d.metadata.hasPendingWrites) max = Math.max(max, ms(x.atualizadoEm)); });
    return { docs, max };
  } catch { return { docs: [], max: 0 }; }
}

export async function startSync(onError) {
  for (const name of [...COLS, 'excluidos']) caches[name] = { ready: false, list: [], map: new Map() };
  const erro = (name) => (err) => onError?.(name, err);
  for (const name of COLS) {
    if (DELTA.includes(name)) continue;
    onSnapshot(collection(db, name), (snap) => {
      contar(snap);
      caches[name].map = new Map();
      aplicar(name, snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })));
    }, erro(name));
  }
  // Lê do aparelho todas as coleções ao mesmo tempo (antes era uma por vez, e no celular somava segundos)
  const [lapides, ...locais] = await Promise.all([chave('excluidos'), ...DELTA.map((n) => chave(n))]);
  const mortos = new Map(lapides.docs.map((l) => [l.id, ms(l.em)]));
  const vivo = (name, d) => { const t = mortos.get(`${name}__${d.id}`); return !t || ms(d.atualizadoEm) > t; };
  for (const [i, name] of DELTA.entries()) {
    const { docs, max } = locais[i];
    if (docs.length) aplicar(name, docs.filter((d) => vivo(name, d)));
    // max 0 = aparelho sem cache: lê a coleção inteira uma vez (documentos sem atualizadoEm também)
    const q = max ? query(collection(db, name), where('atualizadoEm', '>=', Timestamp.fromMillis(max))) : collection(db, name);
    onSnapshot(q, (snap) => {
      contar(snap);
      const novos = [], fora = [];
      for (const ch of snap.docChanges()) {
        const d = { id: ch.doc.id, ...ch.doc.data({ serverTimestamps: 'estimate' }) };
        if (ch.type === 'removed') { if (!max) fora.push(d.id); } else if (vivo(name, d)) novos.push(d); else fora.push(d.id);
      }
      aplicar(name, novos, fora);
    }, erro(name));
  }
  const qL = lapides.docs.length ? query(collection(db, 'excluidos'), where('em', '>=', Timestamp.fromMillis(Math.max(...lapides.docs.map((l) => ms(l.em)))))) : collection(db, 'excluidos');
  onSnapshot(qL, (snap) => {
    contar(snap);
    for (const ch of snap.docChanges()) {
      if (ch.type === 'removed') continue;
      const l = ch.doc.data({ serverTimestamps: 'estimate' });
      mortos.set(ch.doc.id, ms(l.em) || Date.now());
      const d = caches[l.col]?.map.get(l.doc);
      if (d && !vivo(l.col, d)) aplicar(l.col, [], [l.doc]);
    }
  }, erro('excluidos'));
}
export const all = (name) => caches[name]?.list || [];
export const get = (name, id) => caches[name]?.map.get(String(id));
export const ready = (name) => !!caches[name]?.ready;
export const cacheCompleto = () => Object.fromEntries(Object.entries(caches).map(([k, c]) => [k, c.list]));

const lapide = (b, name, id) => { if (DELTA.includes(name)) b.set(doc(db, 'excluidos', `${name}__${id}`), { col: name, doc: String(id), em: serverTimestamp() }); };
export const add = (name, data) => addDoc(collection(db, name), { ...data, criadoEm: serverTimestamp(), atualizadoEm: serverTimestamp() });
export const put = (name, id, data) => setDoc(doc(db, name, String(id)), { ...data, atualizadoEm: serverTimestamp() }, { merge: true });
export const upd = (name, id, data) => updateDoc(doc(db, name, String(id)), { ...data, atualizadoEm: serverTimestamp() });
export const del = (name, id) => { const b = writeBatch(db); b.delete(doc(db, name, String(id))); lapide(b, name, id); return b.commit(); };
export const read = async (name, id) => { const s = await getDoc(doc(db, name, String(id))); return s.exists() ? { id: s.id, ...s.data() } : null; };
// Lote de gravações: carimba atualizadoEm e deixa lápide nas exclusões (necessário para a leitura por diferença)
export function batch() {
  const b = writeBatch(db);
  const w = {
    set(ref, data, opt) { b.set(ref, { ...data, atualizadoEm: serverTimestamp() }, opt); return w; },
    update(ref, data) { b.update(ref, { ...data, atualizadoEm: serverTimestamp() }); return w; },
    delete(ref) { b.delete(ref); lapide(b, ref.parent.id, ref.id); return w; },
    commit: () => b.commit(),
  };
  return w;
}
export const tx = (fn) => runTransaction(db, fn);

// Carimba atualizadoEm nos documentos antigos (importados antes da leitura por diferença). Roda uma vez.
export async function migrarCarimbos() {
  let n = 0;
  for (const name of DELTA) {
    const sem = all(name).filter((d) => !d.atualizadoEm);
    for (let i = 0; i < sem.length; i += 400) {
      const b = writeBatch(db);
      for (const d of sem.slice(i, i + 400)) b.update(doc(db, name, d.id), { atualizadoEm: serverTimestamp() });
      await b.commit(); n += Math.min(400, sem.length - i);
    }
  }
  return n;
}

// Próximo número sequencial (OS, venda, cliente) com transação.
export async function nextNumber(key) {
  const ref = doc(db, 'config', 'contadores');
  return runTransaction(db, async (t) => {
    const s = await t.get(ref);
    const n = ((s.exists() && s.data()[key]) || 0) + 1;
    t.set(ref, { [key]: n }, { merge: true });
    return n;
  });
}

// ---------- Fotos da OS ----------
// Cada foto é um documento em osFotos/{id} (imagem JPEG em base64, comprimida no aparelho).
// A OS guarda só a lista [{id, etapa}]; a página do cliente lê as fotos pelo id (sem listar).
const fotoCache = new Map();
export async function lerFoto(id) {
  if (fotoCache.has(id)) return fotoCache.get(id);
  const s = await getDoc(doc(db, 'osFotos', id));
  const url = s.exists() ? s.data().img : null;
  if (url) fotoCache.set(id, url);
  return url;
}
export async function salvarFoto(osId, etapa, img, por) {
  const ref = doc(collection(db, 'osFotos'));
  await setDoc(ref, { osId, etapa, img, por, criadoEm: serverTimestamp() });
  fotoCache.set(ref.id, img);
  return ref.id;
}
export const apagarFoto = (id) => { fotoCache.delete(id); return deleteDoc(doc(db, 'osFotos', id)); };
