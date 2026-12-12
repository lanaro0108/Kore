# KORE • Entrega de engenharia de 12/12/2026

Base `154b13c21bc6c071dc7ae2f1763f66c0ae3eac12`. Alterações locais para revisão. Nenhum serviço externo foi homologado. Não liberar produção.

## Como reproduzir

Use Node 22.13+ (testado com 24.24), Python 3 com Playwright e Chromium. Execute na raiz do projeto extraído, de preferência em ambiente virtual.

```sh
npm ci
python -m pip install playwright
python -m playwright install chromium
npm run test:all
npm run diagnose
npm run dev
```

Se o navegador estiver em outro local, defina CHROMIUM_PATH com o caminho do executável. QA_SHOTS indica um diretório existente para as capturas. O teste abre seu próprio servidor em 127.0.0.1 e usa banco temporário, pagamentos simulados e e-mail externo desativado. O servidor de desenvolvimento atribui uma identidade local ao operador. Mantenha-o restrito à máquina local.

A loja abre em http://127.0.0.1:4173/ e o painel em /admin. Selecione “Minha operação” para ver os pedidos da loja. O catálogo de teste só existe durante a execução do E2E.

## Evidências e limites

| Área | Verificação local | Antes de liberar |
|---|---|---|
| Financeiro | 2 organizações com 203 pagamentos e 102 estornos cada. Testados valores, filtros, limite de data, isolamento e páginas. | Conciliar extrato real, taxas e datas de liquidação com financeiro. |
| Pedido | Checkout e repetição idempotente, frete removido, frete alterado e total diferente. Pedido sob consulta sem cobrança, confirmação administrativa e geração de Pix pela conta. | Validar fornecedores reais, pedidos mistos, cancelamentos concorrentes e prazos longos. |
| Estoque | Disputa pela última unidade e reversão do lote em SQLite. Aprovação tardia gera divergência. | Repetir no D1 com múltiplas sessões. Conferir estoque físico antes de resolver qualquer divergência. |
| Pagamento | Pix interno, confirmação administrativa de teste, webhook simulado, estorno parcial, repetição e saldo restante. | Mercado Pago e Asaas em sandbox, cartões habilitados, antifraude, eventos atrasados, chargeback e timeout. |
| Fiscal e logística | Suíte fiscal simulada separada da compra no navegador. Expedição bloqueada antes do pagamento e rastreio consultado na conta. | NF-e de homologação ligada ao pedido, XML/DANFE e cancelamento com a contabilidade. Cotação com pesos e medidas aprovados no Melhor Envio. |
| Notificações | Falha simulada, nova tentativa concorrente e exclusão de tokens. | Validar DNS, entrega, falhas permanentes e monitoramento do agendamento. |
| Infraestrutura | Build comercial com bindings fictícios D1/R2 e Cron de 15 minutos. Demo recompilada sem D1 e Cron. Migration 0009 em banco vazio e populado. | Validar chaves, backfill, políticas Access/MFA, backups, restauração, domínios e Cron remoto. |
| Interface | Chromium em 320, 375, 390, 430, 768, 1366, 1440 e 1920 px. Nove telas, 72 medições de largura sem excesso horizontal no documento. | Repetir com imagens e dados reais, aparelhos físicos, Safari, Firefox e leitor de tela. |

O teste de navegador combina interações visuais com preparação de dados, cadastro, confirmação de pagamento e operações administrativas pela API local. Não representa 72 compras independentes. O teste fiscal usa dados simulados em outro fluxo. As capturas de 390 e 1440 px são de dados fictícios.

## Medição da página inicial

Lighthouse móvel em localhost, com um produto fictício. Uma execução por versão, sem garantia de desempenho real. Após antecipar a imagem principal e ampliar as áreas de toque dos links do rodapé, desempenho passou de 89 para 95 e acessibilidade de 96 para 100. Boas práticas 100. LCP 3,0 s, CLS 0,001 e TBT 20 ms na segunda medição. SEO 69 devido a noindex intencional. O teste de Worker valida sitemap e páginas de produto com origem HTTPS fictícia e indexação habilitada. Repetir no domínio aprovado.

## Regras de operação

- Financeiro usa criação da cobrança, dia civil UTC−3 e datas inclusivas. Bruto soma capturas inclusive as posteriormente estornadas. Líquido subtrai taxas e estornos concluídos. Estorno total desconta o valor integral uma vez. Não equivale a um extrato de liquidações. Os totais refletem as cobranças registradas, inclusive múltiplas capturas que exigem revisão.
- Cada página contém até 50 pagamentos. Busca por pedido, provedor ou ID externo. Nome protegido fica visível ao operador autorizado e fora da busca SQL. CSV exporta a página atual. Abas de histórico são gerais e limitadas a 100 estornos, 100 conciliações e 80 webhooks.
- O checkout agora exige reviewedItems, reviewedTotal e reviewedFreight. Atualize frontend e Worker juntos. A API de estorno exige requestId estável por tentativa. Se o resultado externo ficar incerto, o registro permanece pendente e bloqueia outra tentativa. Conferir no provedor e reconciliar com engenharia antes de prosseguir. Ainda não há resolução automática desses estornos pendentes.
- O agendamento recupera até dez notificações de pedidos por execução com limite de três tentativas e estado comercial compatível. Links de acesso e senha exigem nova solicitação. A entrega final depende do provedor. Mensagens antigas que perderam validade não são reenviadas.
- Boleto, cartão Asaas, compra automática de etiqueta e sincronização contínua com a transportadora ficam fora desta entrega. Não publicar políticas comerciais ou tributárias sem confirmação da empresa.
- Para reverter, restaure a versão conjunta de frontend e Worker em ambiente de teste. A migration 0009 só adiciona índices e pode permanecer durante a reversão. Não restaure banco sobre transações comerciais sem conciliação e autorização.

## Decisão

Apto para revisão e preparação de homologação isolada. Produção bloqueada até concluir os itens externos, testar as falhas restantes e obter autorização da empresa.
