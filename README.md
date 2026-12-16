# Patrick Fernando Tecnologia — Sistema de gestão

Sistema para assistência técnica: ordens de serviço, clientes, produtos e estoque, serviços, PDV, vendas, financeiro, atendimento (quadro do WhatsApp), relatórios e configurações.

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

- **Conexão direta com o WhatsApp (QR Code / Baileys)**: precisa de um servidor rodando o tempo todo. Online, o atendimento usa o quadro + links `wa.me`, e a OS envia o orçamento pelo WhatsApp com a mensagem pronta.
- **Sincronização com Google Contatos**: dependia do servidor Flask.

Os dois continuam no código em `legacy/`.
