// Firebase: autenticação e acesso ao Firestore, com cache em memória por coleção.
import { initializeApp, deleteApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, createUserWithEmailAndPassword,
  sendPasswordResetEmail, updatePassword, reauthenticateWithCredential, EmailAuthProvider,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, onSnapshot,
  addDoc, setDoc, updateDoc, deleteDoc, getDoc, runTransaction, serverTimestamp, writeBatch, increment,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

export const firebaseConfig = {
  apiKey: 'AIzaSyCptCA14IQN9p8cJ9uUc5rOLyMARkJWRpo',
  authDomain: 'spidertech-sistema.firebaseapp.com',
  projectId: 'spidertech-sistema',
  storageBucket: 'spidertech-sistema.firebasestorage.app',
  messagingSenderId: '907106510750',
  appId: '1:907106510750:web:20f0f617e12b288a91d88f',
};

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
let notifyTimer;
const notify = (name) => {
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => listeners.forEach((fn) => fn(name)), 40);
};

export const COLS = ['clientes', 'produtos', 'servicos', 'os', 'vendas', 'financeiro', 'kanban', 'kanbanColunas', 'usuarios', 'config'];

export function startSync(onError) {
  for (const name of COLS) {
    caches[name] = { ready: false, list: [], map: new Map() };
    onSnapshot(
      collection(db, name),
      (snap) => {
        const c = caches[name];
        c.list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        c.map = new Map(c.list.map((x) => [x.id, x]));
        c.ready = true;
        notify(name);
      },
      (err) => onError?.(name, err),
    );
  }
}
export const all = (name) => caches[name]?.list || [];
export const get = (name, id) => caches[name]?.map.get(String(id));
export const ready = (name) => !!caches[name]?.ready;

export const add = (name, data) => addDoc(collection(db, name), { ...data, criadoEm: serverTimestamp(), atualizadoEm: serverTimestamp() });
export const put = (name, id, data) => setDoc(doc(db, name, String(id)), { ...data, atualizadoEm: serverTimestamp() }, { merge: true });
export const upd = (name, id, data) => updateDoc(doc(db, name, String(id)), { ...data, atualizadoEm: serverTimestamp() });
export const del = (name, id) => deleteDoc(doc(db, name, String(id)));
export const read = async (name, id) => { const s = await getDoc(doc(db, name, String(id))); return s.exists() ? { id: s.id, ...s.data() } : null; };
export const batch = () => writeBatch(db);
export const tx = (fn) => runTransaction(db, fn);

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
