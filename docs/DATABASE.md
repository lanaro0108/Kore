# Banco de dados

## Migrações versionadas

| Migração | Conteúdo |
|---|---|
| `0000_supplyflow.sql` | Workspaces, fornecedores, produtos, ofertas, cotações, vendas e preços. |
| `0001_invoices.sql` | Rascunhos e status fiscal por venda e ambiente. |
| `0002_sheet_imports.sql` | Histórico de importações e mapeamentos de planilha. |
| `0003_storefront.sql` | Loja, estoque próprio, OEM, motocicletas, compatibilidade e publicação. |
| `0004_store_merchandising.sql` | Imagens de galeria e destaques. |
| `0005_workspace_rbac_audit.sql` | Organização, permissões, auditoria e sessões administrativas. |
| `0006_customers_carts_stock.sql` | Consumidores, endereços, carrinho, sessões, tokens e reservas. |
| `0007_orders_payments_logistics_fiscal.sql` | Pedidos, itens, pagamentos, webhooks, conciliações, entregas, NF-e e notificações. |
| `0008_secure_operations.sql` | Locks/idempotência/reconciliação, retenção de notificações, limpeza de dados sensíveis antigos e revogação de links antigos potencialmente expostos. |
| `0009_commercial_reports.sql` | Índices de pagamentos por data, reembolsos e conciliações por pagamento. |

Não edite migrações que já possam ter sido aplicadas. Faça migrações aditivas numeradas e teste em banco isolado antes do D1 remoto. A inicialização local aplica as migrações automaticamente; o D1 remoto exige backup e aplicação explícita.

## Proteção de dados existentes

Depois de configurar `KORE_DATA_ACTIVE_KEY_ID` e `KORE_DATA_KEYS` no Worker, entre no painel administrativo e execute no console do navegador, no hostname protegido:

```js
await fetch('/api/privacy/protect-data?mode=live', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: '{}',
}).then(response => response.json())
```

O endpoint exige a permissão `customers.read`, usa lotes limitados e retorna contagens por tabela. Repita até todas as contagens `processed` serem zero. A rotina migra `customers`, `customer_addresses`, `orders`, `sales`, `invoices` e `order_invoices` para a chave ativa. Não execute a primeira leitura comercial antes da migração: em produção, leituras de dados pessoais legados sem envelope falham com 503.

Proteja a chave fora do D1 e dos backups do banco. Uma exportação D1 isolada não recupera os campos criptografados. Para rotação, mantenha as chaves antigas em `KORE_DATA_KEYS`, troque o ID/chave ativa, repita o endpoint até terminar e só remova uma chave antiga após confirmar que nenhuma coluna ainda usa seu ID. Perder todas as chaves correspondentes torna esses dados irrecuperáveis.

`customers.email` e `orders.customer_email` permanecem em claro para login e comunicação. Planeje controles de acesso e retenção para esses campos também.

## Backup e recuperação

Antes de uma migração remota ou mudança de chave, faça e armazene um backup fora do repositório:

```sh
npx wrangler d1 export supplyflow --remote --output kore-backup.sql --config dist/server/wrangler.json
```

Proteja o arquivo, as chaves de criptografia e os objetos R2 com controles de acesso separados. Para recuperação, use uma cópia isolada do banco e das chaves, aplique o procedimento de restore aprovado para a conta Cloudflare, valide constraints e leituras e só então planeje a troca de tráfego. Este repositório não automatiza exportação, restore, backup de chaves nem cópia de R2.

## Modelo e consistência

Dinheiro usa centavos inteiros. Pedidos preservam itens e preços históricos; compatibilidade vem de `product_fitments`, sem aproximação textual. Estoque informado em `prices` não é estoque próprio. As mutações financeiras e reservas são persistidas no D1 com condições e locks para deduplicação; webhooks e conciliação consultam o provedor antes de confirmar pagamentos.

`npm run check` cria um SQLite temporário e valida a aplicação das migrações e os cenários automatizados. Ainda é necessário validar D1 remoto, backups e recuperação antes de produção.
