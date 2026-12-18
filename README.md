# Patrick Fernando Tecnologia — Sistema de gestão

Sistema para assistência técnica: ordens de serviço, clientes, produtos e estoque, serviços, PDV, vendas, financeiro, WhatsApp (conversas em tempo real), relatórios e configurações.

**No ar:** https://patrickfernando.web.app

## Estrutura

| Pasta | O que é |
| --- | --- |
| `web/` | Aplicativo que está no ar (HTML + CSS + JavaScript, sem etapa de build). |
| `web/js/db.js` | Conexão com o Firebase (login e banco Firestore) e cache em tempo real. |
| `web/js/views/` | Uma tela por arquivo: painel, OS, clientes, PDV, vendas, financeiro etc. |
| `firestore.rules` | Regras de segurança: só usuários cadastrados e ativos acessam os dados. |
| `scripts/importar.mjs` | Importação dos clientes do banco antigo (SQLite) para o Firestore. |
| `legacy/` | Versão antiga em Python/Flask + SQLite (roda só no computador). Banco já limpo: só clientes, configuração da empresa e usuário. |

## Firebase

- Projeto: `spidertech-sistema` · site de hospedagem: `spidertech`
- Login por e-mail e senha (Firebase Authentication)
- Banco: Cloud Firestore (`southamerica-east1`, São Paulo)

Coleções: `clientes`, `produtos`, `servicos`, `os`, `vendas`, `financeiro`, `kanban`, `kanbanColunas`, `usuarios`, `config` (`empresa` e `contadores`).

## Publicar

```bash
firebase deploy --only hosting            # só o site
firebase deploy --only firestore:rules    # regras do banco
```

## Usuários

Novos acessos são criados em **Configurações → Usuários → Novo** (só administradores). Uma conta criada fora do sistema não vê nada até ganhar um perfil em `usuarios`.

## O que ficou de fora da versão online

- **WhatsApp**: o número fica conectado no Morgana (loja "Patrick Fernando", id 6, Baileys). A tela `/whatsapp` (`web/js/views/whatsapp.js` + `web/js/whats.js`) troca o login do Firebase por uma sessão do Morgana em `POST https://api.morganapro.com.br/api/integracao/sessao` (o Morgana confere o token e se o usuário está ativo em `usuarios`) e usa a API e o tempo real do Morgana. Links `wa.me` do sistema abrem a conversa aqui; dentro de janelas (Pix, orçamento) enviam direto. Ctrl+clique abre o WhatsApp do aparelho.
- **Sincronização com Google Contatos**: dependia do servidor Flask.

Os dois continuam no código em `legacy/`.
