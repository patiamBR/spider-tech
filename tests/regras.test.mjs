// Testes das regras do Firestore (rodar com: npm test, de dentro do emulador — ver tests/rodar.sh)
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, serverTimestamp } from 'firebase/firestore';

const DONO = 'SXkRjzRIEifgtlohoUN0T8zWUGB2';
const BACKUP = 'hulKOPxhfaOMwIJ1KCzobxiN7Ys2';
let env;

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-patrickfernando', firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') } });
});
after(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'usuarios', 'tec'), { nome: 'Técnico', ativo: true, admin: false });
    await setDoc(doc(db, 'usuarios', 'adm'), { nome: 'Admin', ativo: true, admin: true });
    await setDoc(doc(db, 'usuarios', 'inativo'), { nome: 'Saiu', ativo: false });
    await setDoc(doc(db, 'clientes', '1'), { nome: 'Maria', telefone: '67999999999' });
    await setDoc(doc(db, 'portal', 'abcdefghjk'), { cliente: 'Maria', os: [] });
    await setDoc(doc(db, 'config', 'empresa'), { nome_fantasia: 'X' });
  });
});

const como = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();

test('visitante não lê clientes nem lista o portal', async () => {
  await assertFails(getDoc(doc(como(), 'clientes', '1')));
  await assertFails(getDocs(collection(como(), 'portal')));
  await assertSucceeds(getDoc(doc(como(), 'portal', 'abcdefghjk')));
});

test('equipe ativa lê e grava; inativo não', async () => {
  await assertSucceeds(getDoc(doc(como('tec'), 'clientes', '1')));
  await assertSucceeds(setDoc(doc(como('tec'), 'os', 'a'), { numero: 1 }));
  await assertSucceeds(setDoc(doc(como('tec'), 'excluidos', 'os__a'), { col: 'os', doc: 'a', em: serverTimestamp() }));
  await assertFails(getDoc(doc(como('inativo'), 'clientes', '1')));
});

test('técnico não altera empresa nem se torna admin; pode somar uso', async () => {
  await assertFails(setDoc(doc(como('tec'), 'config', 'empresa'), { nome_fantasia: 'Y' }));
  await assertSucceeds(setDoc(doc(como('tec'), 'config', 'uso'), { d20261216: 10 }, { merge: true }));
  await assertFails(updateDoc(doc(como('tec'), 'usuarios', 'tec'), { admin: true }));
  await assertSucceeds(setDoc(doc(como('adm'), 'config', 'empresa'), { nome_fantasia: 'Y' }));
});

test('backup só lê', async () => {
  await assertSucceeds(getDocs(collection(como(BACKUP), 'clientes')));
  await assertSucceeds(getDocs(collection(como(BACKUP), 'osFotos')));
  await assertSucceeds(getDoc(doc(como(BACKUP), 'config', 'empresa')));
  await assertFails(setDoc(doc(como(BACKUP), 'clientes', '2'), { nome: 'x' }));
  await assertFails(deleteDoc(doc(como(BACKUP), 'clientes', '1')));
});

test('cliente responde ao orçamento uma única vez, só com link válido', async () => {
  const v = como();
  const ok = { token: 'abcdefghjk', os: 7, acao: 'aprovar', em: serverTimestamp() };
  await assertSucceeds(setDoc(doc(v, 'respostas', 'abcdefghjk_7'), ok));
  await assertFails(setDoc(doc(v, 'respostas', 'abcdefghjk_7'), { ...ok, acao: 'recusar' })); // não troca a resposta
  await assertFails(setDoc(doc(v, 'respostas', 'zzzzzzzzzz_7'), { ...ok, token: 'zzzzzzzzzz' })); // link inexistente
  await assertFails(setDoc(doc(v, 'respostas', 'abcdefghjk_8'), { ...ok, os: 9 })); // id não bate
  await assertFails(setDoc(doc(v, 'respostas', 'abcdefghjk_9'), { ...ok, os: 9, acao: 'cancelar' }));
  await assertFails(getDocs(collection(v, 'respostas')));
  await assertSucceeds(updateDoc(doc(como('tec'), 'respostas', 'abcdefghjk_7'), { aplicada: true }));
});

test('conta de cliente só se liga a link existente e não vira equipe', async () => {
  const c = como('cli');
  await assertFails(setDoc(doc(c, 'contasClientes', 'cli'), { nome: 'M', token: 'naoexiste1' }));
  await assertSucceeds(setDoc(doc(c, 'contasClientes', 'cli'), { nome: 'M', token: 'abcdefghjk', vinculado: true }));
  await assertFails(setDoc(doc(c, 'usuarios', 'cli'), { nome: 'M', ativo: true }));
  await assertFails(getDoc(doc(c, 'clientes', '1')));
});

test('dono cria o próprio perfil no primeiro acesso', async () => {
  await assertSucceeds(setDoc(doc(como(DONO), 'usuarios', DONO), { nome: 'Dono', ativo: true, admin: true }));
});

test('fotos: equipe cria até ~1 MB; visitante lê pelo id mas não lista nem cria', async () => {
  await assertSucceeds(setDoc(doc(como('tec'), 'osFotos', 'f1'), { img: 'data:x', osId: 'a' }));
  await assertFails(setDoc(doc(como('tec'), 'osFotos', 'f2'), { img: 'x'.repeat(1_000_001) }));
  await assertSucceeds(getDoc(doc(como(), 'osFotos', 'f1')));
  await assertFails(getDocs(collection(como(), 'osFotos')));
  await assertFails(setDoc(doc(como(), 'osFotos', 'f3'), { img: 'x' }));
});

test('agenda: equipe grava agendamentos; visitante não lê', async () => {
  await assertSucceeds(setDoc(doc(como('tec'), 'agendamentos', 'a1'), { clienteNome: 'Ana', data: '2027-01-04', hora: '09:00', status: 'Agendado' }));
  await assertFails(getDoc(doc(como(), 'agendamentos', 'a1')));
  await assertFails(setDoc(doc(como(), 'agendamentos', 'a2'), { data: '2027-01-04' }));
});

test('agenda pública: visitante lê pelo id, não lista nem grava; equipe grava', async () => {
  await assertSucceeds(setDoc(doc(como('tec'), 'agendaPublica', 'geral'), { ocup: {} }));
  await assertSucceeds(getDoc(doc(como(), 'agendaPublica', 'geral')));
  await assertFails(getDocs(collection(como(), 'agendaPublica')));
  await assertFails(setDoc(doc(como(), 'agendaPublica', 'geral'), { ocup: {} }));
});

test('pedido de horário: só com link válido e campos certos; visitante não lê', async () => {
  const v = como();
  const ok = { token: 'abcdefghjk', data: '2027-01-04', hora: '09:00', tipo: 'Retirar equipamento', equipamento: 'Notebook', obs: '', nome: 'Ana', em: serverTimestamp() };
  await assertSucceeds(setDoc(doc(v, 'pedidosAgenda', 'p1'), ok));
  await assertFails(setDoc(doc(v, 'pedidosAgenda', 'p2'), { ...ok, token: 'zzzzzzzzzz' }));
  await assertFails(setDoc(doc(v, 'pedidosAgenda', 'p3'), { ...ok, data: 'amanhã' }));
  await assertFails(setDoc(doc(v, 'pedidosAgenda', 'p4'), { ...ok, hora: '9h' }));
  await assertFails(setDoc(doc(v, 'pedidosAgenda', 'p5'), { ...ok, status: 'Confirmado' }));
  await assertFails(setDoc(doc(v, 'pedidosAgenda', 'p6'), { ...ok, obs: 'x'.repeat(501) }));
  await assertFails(getDoc(doc(v, 'pedidosAgenda', 'p1')));
  await assertFails(getDocs(collection(v, 'pedidosAgenda')));
  await assertSucceeds(getDocs(collection(como('tec'), 'pedidosAgenda')));
  await assertSucceeds(deleteDoc(doc(como('tec'), 'pedidosAgenda', 'p1')));
});
