# Banco de dados

## Migrações

- `0000_supplyflow.sql`: workspaces, fornecedores, produtos, ofertas, preços e vendas.
- `0001_invoices.sql`: rascunhos e status da NF-e por venda e ambiente.
- `0002_sheet_imports.sql`: histórico idempotente de planilhas e códigos por fornecedor.
- `0003_storefront.sql`: metadados comerciais, publicação, estoque próprio, códigos OEM, motocicletas, aplicações e mapeamento das colunas de importação.
- `0004_store_merchandising.sql`: galeria de fotos adicionais e flag de destaques. Preserva as capas existentes.

`0003` só adiciona colunas/tabelas/índices; produtos antigos recebem defaults e começam despublicados. Não renomeia nem remove campos, vendas, cotações ou documentos fiscais. Aplicar em desenvolvimento local é automático; em D1 remoto exige o comando registrado em `DEPLOYMENT.md` e backup/verificação prévios.

## Modelo usado pela Fase 1

- `products`: continua sendo o cadastro central; preços em centavos; detalhes de loja, slug, imagem, status de publicação e `own_stock` inteiro.
- `product_gallery_images`: chaves de até cinco imagens adicionais por produto, ordenadas por criação. Os bytes ficam no R2 ou disco local. Sem capa, a primeira foto da galeria serve como imagem do catálogo.
- `offers` e `prices`: continuam representando disponibilidade e preço informados por fornecedores. `prices.stock` nunca é convertido em estoque próprio.
- `product_oems`: vários códigos OEM por produto.
- `motorcycles`: marca, modelo e versão deduplicados por owner.
- `product_fitments`: produto, motocicleta, faixa inclusiva de anos e observação. Check constraint limita ano a 1885–2100 e exige início menor ou igual ao fim.
- `supplier_import_mappings`: índices das colunas de código, preço e estoque lembrados por fornecedor.
- `sales` e `invoices`: modelo fiscal/comercial antigo preservado; uma venda ainda contém um produto.

FKs compostas mantêm o isolamento pelo owner. Índices cobrem publicação/categoria, OEM e busca de aplicação. A loja faz contagem e busca paginada. Dados sem aplicação cadastrada são apresentados como compatibilidade a confirmar.

## Atualização diária do fornecedor

O arquivo CSV/XLSX é carregado pelo painel. Na primeira vez, o operador associa colunas e códigos que ainda não foram reconhecidos; o sistema guarda o mapeamento por fornecedor. A importação registra cotações e estoque informado com dia, mantém histórico e aceita repetição idempotente. O catálogo usa apenas o último registro do dia e não mostra sua quantidade. Se uma planilha marcada completa não repetir um item que estava na cotação completa anterior do mesmo dia, esse dado antigo deixa de sustentar a disponibilidade pública.

A entrada ainda depende de alguém carregar/confirmar o arquivo. Mensagem de WhatsApp, PDF/catálogo fechado e download automático não são interpretados nesta entrega. Arquivo sem associação resolvida continua exigindo revisão humana.

## Valores, datas e backup

Valores monetários seguem centavos. Datas de operação são `YYYY-MM-DD`; data comercial é gerada com `America/Sao_Paulo`. As migrações funcionam tanto com SQLite local quanto com D1. Antes de atualização remota, exporte o banco e faça uma cópia dos objetos R2 referenciados e guarde cópia fora do Worker. Configure a recuperação compatível com o plano D1 da conta e teste a restauração em ambiente separado. Não há job de exportação/restauração automatizado neste repositório.

O owner continua dependente da identidade de Access. `KORE_STORE_OWNER` aponta a um owner live atual; ele não cria uma identidade comercial nem consolida contas. Se a operação liberar múltiplos administradores, planeje uma migração transacional e verificada antes de trocar essa estratégia.
