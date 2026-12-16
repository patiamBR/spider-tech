// Importa clientes e configuração do banco antigo (SQLite exportado em JSON) para o Firestore.
// Uso: SPIDER_EMAIL=... SPIDER_SENHA=... node scripts/importar.mjs dados.json
// (precisa de `npm i firebase@10` na pasta onde rodar)
import { readFileSync } from 'node:fs';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { getFirestore, doc, setDoc, writeBatch, serverTimestamp, Timestamp } from 'firebase/firestore';

const cfg = { apiKey: 'AIzaSyCptCA14IQN9p8cJ9uUc5rOLyMARkJWRpo', authDomain: 'spidertech-sistema.firebaseapp.com', projectId: 'spidertech-sistema', appId: '1:907106510750:web:20f0f617e12b288a91d88f' };
const dados = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const app = initializeApp(cfg);
const cred = await signInWithEmailAndPassword(getAuth(app), process.env.SPIDER_EMAIL, process.env.SPIDER_SENHA);
const db = getFirestore(app);
const uid = cred.user.uid;
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const u = dados.usuario;
await setDoc(doc(db, 'usuarios', uid), { nome: u.nome, email: cred.user.email, cargo: u.cargo || 'Administrador', telefone: u.telefone || '', ativo: true, admin: true }, { merge: true });
const { id: _i, ...emp } = dados.empresa;
await setDoc(doc(db, 'config', 'empresa'), emp, { merge: true });
await setDoc(doc(db, 'kanbanColunas', 'principal'), { nome: 'Principal', ordem: 0 }, { merge: true });

let maxId = 0;
for (let i = 0; i < dados.clientes.length; i += 400) {
  const b = writeBatch(db);
  for (const c of dados.clientes.slice(i, i + 400)) {
    maxId = Math.max(maxId, c.id);
    const d = { codigo: c.id, nomeBusca: norm(c.nome) };
    for (const k of ['nome', 'tipo', 'documento', 'telefone', 'email', 'cep', 'rua', 'numero', 'bairro', 'cidade', 'uf', 'observacoes']) d[k] = c[k] ?? '';
    const t = c.criado_em ? new Date(c.criado_em.replace(' ', 'T') + 'Z') : null;
    d.criadoEm = t && !isNaN(t) ? Timestamp.fromDate(t) : serverTimestamp();
    b.set(doc(db, 'clientes', String(c.id)), d);
  }
  await b.commit();
  console.log(`clientes: ${Math.min(i + 400, dados.clientes.length)}/${dados.clientes.length}`);
}
await setDoc(doc(db, 'config', 'contadores'), { clientes: maxId }, { merge: true });
console.log('ok, contador de clientes =', maxId);
process.exit(0);
