# Implantação Cloudflare — guia para homologação

Este guia descreve a ordem de trabalho; os comandos de conta abaixo **não foram executados**. Faça a primeira implantação em recursos e dados de homologação. Não aponte hostnames comerciais nem credenciais de produção antes das aprovações.

## 1. Domínio, Cloudflare e Worker

1. Confirme domínio, DNS e certificado TLS da conta Cloudflare.
2. Autentique Wrangler na conta destino: `npx wrangler login`. Wrangler não é dependência fixada neste repositório; use uma versão aprovada pela equipe antes de operar a conta.
3. Crie o D1 de homologação: `npx wrangler d1 create supplyflow-staging`. Guarde o UUID retornado em local protegido.
4. Se houver upload de imagens, crie um bucket privado: `npx wrangler r2 bucket create kore-product-images-staging`. R2 é opcional; sem ele o upload de imagens não fica disponível no Worker remoto.
5. Escolha dois hostnames HTTPS: público para loja e restrito para painel. Aponte ambos ao Worker pelo painel Cloudflare ou configure rotas aprovadas.

## 2. Cloudflare Access e MFA

6. Crie uma aplicação Access somente para o hostname administrativo. Restrinja a política a usuários/grupos da empresa e exija MFA. O hostname da loja deve permanecer público. Confirme que o painel e todas as rotas administrativas passam pelo hostname Access.
7. Se a plataforma não fornecer identidade pelo contexto Worker, configure `KORE_ACCESS_ISSUER` e `KORE_ACCESS_AUDIENCE` com o issuer oficial e audience tag da aplicação. Não configure apenas um dos dois.
8. Não aceite headers internos de identidade em um hostname público. O adaptador `server/cloudflare.mjs` valida a assertion ou o contexto Access.

## 3. Build comercial, D1, R2 e Cron

No PowerShell, defina somente identificadores de build e gere o Worker comercial:

```powershell
$env:KORE_PUBLIC_DEMO = '0'
$env:KORE_D1_DATABASE_ID = 'UUID-DO-D1-STAGING'
$env:KORE_D1_DATABASE_NAME = 'supplyflow-staging'
$env:KORE_WORKER_NAME = 'kore-supplyflow-staging'
$env:KORE_IMAGES_BUCKET = 'kore-product-images-staging'
$env:KORE_RECONCILIATION_CRON = '*/15 * * * *'
npm ci
npm run build
```

Confira `dist/server/wrangler.json`: `main` deve ser `cloudflare.js`, o UUID e nome devem ser do ambiente correto, D1 deve usar `DB`, R2 deve usar `PRODUCT_IMAGES` se habilitado, e `triggers.crons` deve conter a expressão esperada. O build comercial também define `limits.cpu_ms=1000`. Verifique no plano Workers se o limite é compatível.

## 4. Backup e migrações

9. Antes de migrar, exporte o banco remoto e guarde-o fora do Git, com controle de acesso:

```powershell
npx wrangler d1 export supplyflow-staging --remote --output kore-staging-backup.sql --config dist/server/wrangler.json
npx wrangler d1 migrations apply supplyflow-staging --remote --config dist/server/wrangler.json
```

10. Mantenha o backup e faça backup separado dos objetos R2. Configure o procedimento de restauração da conta e teste em um recurso isolado.

## 5. Chave de dados e secrets

11. Gere uma chave de 32 bytes com gerador criptográfico seguro, por exemplo `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Faça isso em ambiente seguro e não cole o resultado em chat, Git ou log de CI. Guarde cópia no cofre de segredos da empresa.
12. Em Worker → **Settings → Variables and Secrets**, crie variável `KORE_DATA_ACTIVE_KEY_ID=key-staging-1` e secret `KORE_DATA_KEYS` com JSON no formato `{"key-staging-1":"<chave-base64-gerada>"}`. O valor de exemplo não é uma chave válida. Configure as mesmas chaves durante toda a migração e faça backup separado.
13. Configure `KORE_ENV=production` apenas no ambiente que realmente deve aplicar proteções de produção. Configure também os secrets do provedor escolhido, webhook, Focus e e-mail quando aplicável. Não reutilize credenciais de produção em homologação.

## 6. Runtime e integrações

14. Configure as variáveis e secrets listados em [ENVIRONMENT.md](ENVIRONMENT.md): `KORE_STORE_OWNER`, `KORE_STORE_ORIGIN`, `KORE_STORE_HOST`, `KORE_ADMIN_HOST`, flags de indexação, contato, provedor e credenciais.
15. Configure Mercado Pago **ou** Asaas, e cadastre webhook para `https://<loja>/api/webhooks/payments/mercadopago` ou `/api/webhooks/payments/asaas`. Use secrets de teste, valide assinatura, referências duplicadas e chamadas autenticadas antes de ativar produção.
16. Configure remetente de e-mail e SPF, DKIM e DMARC no domínio. Use Resend ou MailChannels e faça envio de teste para destinatário controlado.
17. Configure Melhor Envio apenas após verificar conta, token, CEP de origem, peso e dimensões dos produtos. Sem dados dimensionais, a cotação é manual. Defina frete fixo ou retirada somente com aprovação comercial.
18. Configure Focus NFe em homologação com emissor, inscrição estadual, certificado, token e parâmetros tributários aprovados pela contabilidade. Não configure token de produção até aprovação expressa.
19. Configure `KORE_STORE_INDEX=0` durante homologação; deixe a indexação bloqueada.

## 7. Backfill, homologação e aprovação

20. Entre no painel de homologação e execute o endpoint de migração descrito em [DATABASE.md](DATABASE.md) até todos os lotes retornarem zero. Verifique leituras e criptografia com dados de teste. Se perder a chave, pare; não crie outra chave com o mesmo ID.
21. Confirme no Cloudflare que o Cron Trigger está ativo e no horário UTC esperado. Ele deve executar a cada quinze minutos por padrão; não há job financeiro no Worker de demonstração.
22. Execute `npm run check`, `npm run diagnose` e os cenários da [PRODUCTION_CHECKLIST.md](PRODUCTION_CHECKLIST.md). Faça testes browser/end-to-end em ferramenta disponível. Valide alertas e restauração.
23. Cadastre apenas catálogo comercial verificado, preço, estoque próprio, peso/dimensões, aplicações e textos aprovados.
24. Obtenha aprovação escrita da empresa para pagamento, frete, privacidade, conteúdo, operação fiscal e critérios comerciais. A contabilidade aprova os parâmetros fiscais.
25. Prepare a build e D1 de produção em separado, configure chaves/secrets exclusivos, backup, políticas Access/MFA, Cron e hostnames; aplique migrações e faça backfill antes de abrir tráfego. Habilite indexação e métodos reais somente após o aceite e novo checklist.

O deploy, criação de recursos, credenciais e publicação dependem de acesso externo à conta Cloudflare e aos provedores; nada disso foi executado nesta entrega. Comando de deploy, após aprovação e conferência manual do artefato: `npx wrangler deploy --config dist/server/wrangler.json`.

## Desenvolvimento local

`npm run dev` gera o build local, inicia SQLite em `.local/supplyflow.sqlite` e salva imagens/chave local em `.local/`. Não conecta ao D1 ou R2 real. Use `npm run dev -- --state-dir .local/smoke` para um estado isolado.

## Reversão

Worker pode ser revertido para versão anterior pelo painel, após validar compatibilidade com esquema atual. Não remova colunas/tabelas aplicadas. D1 exige restore ou migração corretiva; chave antiga deve permanecer disponível enquanto existirem dados associados. Restaure D1, chaves e objetos R2 em conjunto e teste em isolamento.
