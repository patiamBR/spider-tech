// Área do Cliente: cadastro/login do cliente e painel com as OS e compras dele.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, sendPasswordResetEmail, updateProfile,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { getFirestore, doc, onSnapshot, setDoc, updateDoc, getDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { firebaseConfig } from './config.js';
import { esc, toast } from './ui.js';
import { render, carregarFotos, setMain } from './cliente.js';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const main = document.getElementById('cMain');
const params = new URLSearchParams(location.search);
const tokenLink = /^([a-z2-9]{10}|[A-Za-z0-9_-]{20,})$/.test(params.get('t') || '') ? params.get('t') : '';
let pararConta = null, pararPortal = null;
// Dados do cadastro (vindos do link) para já preencher o formulário
let contato = {};
const pContato = tokenLink ? getDoc(doc(db, 'portal', tokenLink)).then((s) => { contato = (s.exists() && s.data().contato) || {}; }).catch(() => {}) : Promise.resolve();

const ERROS = {
  'auth/invalid-credential': 'E-mail ou senha incorretos.', 'auth/wrong-password': 'E-mail ou senha incorretos.', 'auth/user-not-found': 'E-mail ou senha incorretos.',
  'auth/email-already-in-use': 'Este e-mail já tem conta. Use “Entrar”.', 'auth/weak-password': 'A senha precisa ter pelo menos 6 caracteres.',
  'auth/invalid-email': 'E-mail inválido.', 'auth/too-many-requests': 'Muitas tentativas. Aguarde alguns minutos.',
};

async function telaAcesso(aba = tokenLink ? 'criar' : 'entrar') {
  await pContato;
  main.innerHTML = `<section class="p-hero"><h1>${aba === 'criar' ? 'Crie sua conta' : 'Bem-vindo de volta'}</h1>
    <p>Acompanhe seus serviços, orçamentos, fotos, garantias e compras em um só lugar.</p></section>
    <div class="card c-acesso">
      <div class="chips c-abas"><button class="chip ${aba === 'entrar' ? 'on' : ''}" data-aba="entrar">Entrar</button><button class="chip ${aba === 'criar' ? 'on' : ''}" data-aba="criar">Criar conta</button></div>
      ${tokenLink ? `<div class="p-info ok"><i class="fa-solid fa-link"></i><span>${aba === 'criar' ? 'Seus dados já estão preenchidos. É só escolher uma senha.' : 'Sua conta será ligada automaticamente aos seus serviços.'}</span></div>` : ''}
      <form id="cForm" class="form-grid" novalidate>
        ${aba === 'criar' ? `<label class="field full"><span>Nome completo</span><input name="nome" autocomplete="name" required value="${esc(contato.nome || '')}"></label>
        <label class="field full"><span>Celular / WhatsApp</span><input name="telefone" inputmode="tel" autocomplete="tel" placeholder="(67) 99999-9999" required value="${esc(contato.telefone || '')}"></label>` : ''}
        <label class="field full"><span>E-mail</span><input name="email" type="email" autocomplete="username" required value="${esc(contato.email || '')}"></label>
        <label class="field full"><span>Senha${aba === 'criar' ? ' (mín. 6 caracteres)' : ''}</span><input name="senha" type="password" autocomplete="${aba === 'criar' ? 'new-password' : 'current-password'}" required></label>
        <div id="cErro" class="alert full hidden"></div>
        <button class="btn btn-primary btn-block full" type="submit">${aba === 'criar' ? '<i class="fa-solid fa-user-plus"></i> Criar conta' : '<i class="fa-solid fa-arrow-right-to-bracket"></i> Entrar'}</button>
        ${aba === 'entrar' ? '<button type="button" class="link-btn full" id="cEsqueci">Esqueci minha senha</button>' : ''}
      </form>
    </div>`;
  main.querySelector('.c-abas').onclick = (e) => { const b = e.target.closest('[data-aba]'); if (b) telaAcesso(b.dataset.aba); };
  const f = main.querySelector('#cForm');
  setTimeout(() => { const vazio = [...f.querySelectorAll('input')].find((i) => !i.value); (vazio || f.elements.senha)?.focus(); }, 50);
  main.querySelector('#cEsqueci')?.addEventListener('click', async () => {
    const email = f.elements.email.value.trim();
    if (!email) { f.elements.email.focus(); toast('Digite seu e-mail primeiro.', 'info'); return; }
    try { await sendPasswordResetEmail(auth, email); toast('Enviamos um link para redefinir a senha.'); } catch { toast('Não foi possível enviar o e-mail.', 'err'); }
  });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries([...new FormData(f)].map(([k, x]) => [k, String(x).trim()]));
    const err = main.querySelector('#cErro');
    err.classList.add('hidden');
    if (aba === 'criar' && (!v.nome || v.telefone.replace(/\D/g, '').length < 10)) { err.textContent = 'Preencha seu nome e um celular com DDD.'; err.classList.remove('hidden'); return; }
    const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
    try {
      if (aba === 'criar') {
        const cred = await createUserWithEmailAndPassword(auth, v.email, v.senha);
        await updateProfile(cred.user, { displayName: v.nome });
        await setDoc(doc(db, 'contasClientes', cred.user.uid), {
          nome: v.nome, telefone: v.telefone, email: v.email, ...(tokenLink ? { token: tokenLink } : {}), vinculado: !!tokenLink, criadoEm: serverTimestamp(),
        });
      } else {
        await signInWithEmailAndPassword(auth, v.email, v.senha);
      }
    } catch (ex) {
      console.error(ex);
      err.textContent = ERROS[ex.code] || 'Não foi possível concluir. Tente novamente.';
      err.classList.remove('hidden');
    } finally { btn.disabled = false; }
  };
}

function painel(user, conta) {
  document.getElementById('cUser').classList.remove('hidden');
  document.getElementById('cNome').textContent = (conta?.nome || user.displayName || user.email).split(' ')[0];
  pararPortal?.(); pararPortal = null;
  if (!conta?.token) {
    main.innerHTML = `<section class="p-hero"><h1>Olá, ${esc((conta?.nome || '').split(' ')[0])}!</h1><p>Sua conta foi criada.</p></section>
      <div class="card p-empty"><i class="fa-solid fa-hourglass-half"></i><h2>Aguardando vínculo</h2>
      <p>A loja vai ligar sua conta ao seu cadastro. Se você já recebeu um link de acompanhamento pelo WhatsApp, abra-o e toque em “Crie sua conta” para ligar na hora.</p></div>`;
    return;
  }
  main.innerHTML = '<div id="cOS"><div class="p-loading"><div class="spinner"></div></div></div>';
  const alvo = main.querySelector('#cOS');
  setMain(alvo);
  const ler = async (id) => { const d = await getDoc(doc(db, 'osFotos', id)); return d.exists() ? d.data().img : null; };
  pararPortal = onSnapshot(doc(db, 'portal', conta.token), (s) => {
    if (!s.exists()) { alvo.innerHTML = '<div class="card p-empty"><i class="fa-solid fa-link-slash"></i><p>Não encontramos seus serviços. Fale com a loja.</p></div>'; return; }
    const abertos = [...alvo.querySelectorAll('.p-os.open .p-os-tit small')].map((x) => x.textContent);
    render(s.data());
    if (abertos.length) alvo.querySelectorAll('.p-os').forEach((c) => c.classList.toggle('open', abertos.includes(c.querySelector('.p-os-tit small').textContent)));
    carregarFotos(ler);
  }, () => { alvo.innerHTML = '<div class="card p-empty"><p>Não foi possível carregar. Verifique sua internet.</p></div>'; });
}

document.getElementById('cSair').onclick = () => signOut(auth);

onAuthStateChanged(auth, async (user) => {
  pararConta?.(); pararConta = null; pararPortal?.(); pararPortal = null;
  if (!user) { document.getElementById('cUser').classList.add('hidden'); telaAcesso(); return; }
  const ref = doc(db, 'contasClientes', user.uid);
  // Abriu pelo link de acompanhamento já logado: liga a conta a esse link
  if (tokenLink) {
    try {
      const s = await getDoc(ref);
      if (s.exists() && s.data().token !== tokenLink) await updateDoc(ref, { token: tokenLink, vinculado: true });
      if (s.exists()) history.replaceState(null, '', '/minha-conta');
    } catch (e) { console.error(e); }
  }
  pararConta = onSnapshot(ref, (s) => {
    if (!s.exists()) {
      main.innerHTML = `<div class="card p-empty"><i class="fa-solid fa-user-gear"></i><h2>Esta não é uma conta de cliente</h2>
        <p>Você entrou com um acesso da equipe. <a href="/painel">Abrir o sistema</a> ou saia para entrar como cliente.</p></div>`;
      document.getElementById('cUser').classList.remove('hidden');
      document.getElementById('cNome').textContent = user.email;
      return;
    }
    painel(user, s.data());
  }, (e) => { console.error(e); main.innerHTML = '<div class="card p-empty"><p>Não foi possível carregar sua conta.</p></div>'; });
});
