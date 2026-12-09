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
- Checkout com revisão de subtotal e frete, bloqueio de frete manual, cobrança simulada, deduplicação de pedido e liberação da reserva no cancelamento.
- Validação das expressões Cron comercial e rejeição de campos fora de faixa.
- Painel, RBAC/isolamento de workspace, catálogo, publicação, compatibilidade, imagens, importação idempotente, NF-e simulada, hostnames, proteção contra header Access forjado e SEO.

## Compra em navegador

```sh
npx playwright install chromium
npm run check:browser
```

O Playwright usa um servidor local na porta 4174 e cria e remove um SQLite temporário. A suíte cadastra somente os produtos usados nos testes. Para usar um Chromium já instalado, defina `KORE_CHROMIUM_EXECUTABLE` com o caminho do executável.

- Desktop: catálogo e aplicação, carrinho antes do login, cadastro, CEP e retirada gratuita, revisão após mudança de preço, reserva de estoque, Pix simulado, webhook repetido e consulta do pedido na conta.
- Celular emulado: pedido de fornecedor sem cobrança e cancelamento na conta.
- Layout: página inicial, conta e carrinho a 320, 390, 768, 1440 e 1920 px, com verificação do atalho para o conteúdo pelo teclado.

O [checklist de produção](PRODUCTION_CHECKLIST.md) ainda exige Cloudflare de homologação, provedores externos, concorrência de estoque no D1, restauração e avaliação completa de acessibilidade.

## Integrações

As chamadas de pagamento, e-mail, logística e fiscal não usam credenciais reais nos testes. O Asaas/Mercado Pago/Focus NFe/Melhor Envio e DNS de e-mail precisam de homologação nas respectivas contas. `KORE_ENV=test` suprime envio de e-mail externo e o código dos testes substitui `fetch` por respostas simuladas.
