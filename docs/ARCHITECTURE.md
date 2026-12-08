# Arquitetura

## Componentes

- `client/`: interface React 19 para painel, loja, conta, checkout e páginas fiscais.
- `server/worker.mjs`: roteamento dos Workers, loja pública, APIs administrativas e rotina `scheduled`.
- `server/cloudflare.mjs`: valida o JWT do Cloudflare Access para o painel; remove headers internos recebidos no hostname da loja.
- `server/customers.mjs`, `orders.mjs`, `stock.mjs` e `payments.mjs`: contas, carrinho, checkout, pedidos, reservas, pagamentos, webhooks e conciliação.
- `server/invoices.mjs`, `logistics.mjs` e `notifications.mjs`: Focus NFe, frete/rastreamento e comunicações transacionais.
- `server/data-protection.mjs` e `data-migration.mjs`: envelopes AES-GCM autenticados e migração por lotes de campos pessoais.
- `drizzle/`: migrações SQL compartilhadas entre D1 e SQLite local (`sql.js`).
- `scripts/build.mjs`: empacota os Workers e gera `dist/server/wrangler.json`; build comercial e demonstração são separados.

## Dados e isolamento

O banco D1 mantém registros operacionais e usa `owner` nas consultas e constraints para separar workspaces. `KORE_STORE_OWNER` seleciona a operação publicada pela loja; não consolida workspaces existentes. O bucket R2 privado armazena imagens; no desenvolvimento, os arquivos ficam em `.local/`.

Pedidos guardam snapshots de preço, custo e itens. Estoque próprio, reservas e disponibilidade informada por fornecedor têm campos e regras distintos. Operações do painel passam por RBAC no backend e registram auditoria. Os consumidores usam sessão própria em cookie HttpOnly e as rotas filtram recursos por proprietário.

## Proteção de dados

AES-GCM v1 protege nome, CPF e telefone do consumidor, endereços salvos, snapshots identificadores de pedidos, nome de cliente de vendas e rascunhos fiscais. A chave fica em `KORE_DATA_KEYS`, fora do D1; `KORE_DATA_ACTIVE_KEY_ID` seleciona a chave ativa. A aplicação falha de forma segura em produção se não puder abrir dados legados ou autenticar um envelope.

O e-mail de autenticação e o e-mail usado para entrega/notificações continuam em claro em `customers.email` e `orders.customer_email`, pois são usados para login, comunicação e consultas. Destinatários persistidos em `notifications` são mascarados; prévias e mensagens de erro não guardam o conteúdo enviado. Consulte [PRIVACY.md](PRIVACY.md) para o escopo completo e suas limitações.

## Execução agendada

O Worker comercial agenda `*/15 * * * *` por padrão. Ele expira reservas vencidas, consulta pagamentos pendentes/processing ao provedor, limpa sessões e tokens expirados em lotes limitados. O worker de demonstração não recebe Cron nem binding D1 comercial. A ativação real deve ser conferida no painel Cloudflare.

## Desenvolvimento e implantação

`npm run dev` compila o Worker, inicia o SQLite local e injeta identidade somente para a prévia local. Não reproduz Cloudflare Access ou conectividade de serviços. O deploy comercial requer D1, R2 opcional, dois hostnames, política Access, secrets e configurações comerciais conforme [DEPLOYMENT.md](DEPLOYMENT.md).

## Limites conhecidos

- E-mail é enviado de forma síncrona. A linha de notificação é criada e reivindicada antes da chamada para impedir processamento concorrente, com até três tentativas quando o evento é invocado de novo após o backoff. Não há entrega garantida exatamente uma vez nem fila autônoma que preserve conteúdo/token.
- Conectividade e comportamento de contas reais do Mercado Pago, Asaas, Focus NFe, Melhor Envio, Resend e MailChannels ainda dependem de homologação externa.
- Migrações D1 remotas, regras Access, MFA, backups e recuperação de chaves não foram executados nesta entrega.
