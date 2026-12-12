# Testes e verificação

## Comandos

```sh
npm ci
npm run build
npm run check
npm run diagnose
npm run dev
```

`npm run check` exige build. Ele usa SQLite temporário, encerra e remove o banco ao terminar. `npm run dev` usa SQLite persistente em `.local/`, imagens locais e uma chave local persistente. Não use dados/segredos de produção nesse ambiente.

## Cobertura automatizada atual

`scripts/check.mjs` testa comportamentos e resultados persistidos, incluindo:

- Hash PBKDF2 atual e formato legado, validação de senha e upgrade progressivo.
- Criptografia AES-GCM, vínculo de integridade ao contexto, leitura falha sem chave e migração de clientes/endereço legado.
- Criação de conta, verificação de e-mail, sessão, atualização de perfil, endereço, exportação, redefinição/reutilização de token e revogação da sessão. O envio de e-mail é interceptado por mock.
- Reivindicação idempotente de notificações e ausência de token em prévia/erro.
- Webhook sandbox assinado, repetição e conteúdo mínimo persistido.
- Recuperação de cobrança Asaas encontrada pela referência sem criar nova cobrança; consulta de status Mercado Pago em conciliação e confirmação tardia após expiração local.
- Métodos de pagamento publicados de acordo com a configuração e bloqueio de cartão no Asaas até que a entrada/tokenização esteja implementada.
- Validação das expressões Cron comercial e rejeição de campos fora de faixa.
- Painel, RBAC/isolamento de workspace, catálogo, publicação, compatibilidade, imagens, importação idempotente, NF-e simulada, hostnames, proteção contra header Access forjado e SEO.

Os testes não demonstram duas compras reais concorrentes da última unidade, compra completa da loja no navegador, conectividade remota, contrato de pagamento, NF-e real, frete real, carga, acessibilidade integral nem recuperação de backup. Esses pontos estão no checklist de produção.

## Verificação HTTP local

Execute `npm run test:commerce` para a suíte de regressão comercial em SQLite e `npm run test:e2e` para a jornada Chromium com Playwright para Python. O comando `npm run test:all` inclui build e as três suítes. Veja [instruções e limites](VALIDACAO_LOCAL.md).

## Integrações

As chamadas de pagamento, e-mail, logística e fiscal não usam credenciais reais nos testes. O Asaas/Mercado Pago/Focus NFe/Melhor Envio e DNS de e-mail precisam de homologação nas respectivas contas. `KORE_ENV=test` suprime envio de e-mail externo e o código dos testes substitui `fetch` por respostas simuladas.
