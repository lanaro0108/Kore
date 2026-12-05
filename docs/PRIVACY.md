# Privacidade — minuta técnica para validação

Este documento descreve o que o código da Fase 1 faz; não é parecer jurídico nem certificação de conformidade com a LGPD. O responsável da empresa e a assessoria jurídica devem validar finalidades, bases legais, retenção, contato do controlador e texto definitivo antes de abrir a loja.

## Dados e finalidades observados

| Dados | Onde | Finalidade técnica | Acesso |
|---|---|---|---|
| Nome, SKU, categoria, marca, códigos, descrição, preço e compatibilidade de produtos | D1 | Administrar e publicar catálogo | Admin autorizado; campos comerciais selecionados são públicos quando publicados |
| Estoque próprio e histórico de fornecedor/preço de compra | D1 | Operar o painel e calcular disponibilidade cautelosa | Admin; contagem de fornecedor e custo não saem na API pública |
| Imagem raster do produto | R2 privado (produção) ou `.local` (dev) | Exibir produto publicado | Worker serve somente imagem vinculada a produto publicado; admin pode enviar/remover |
| Dados de fornecedor, cliente de vendas antigas, vendas e rascunhos fiscais | D1 | Preservar a gestão já existente | Admin Access; NF-e existente pode conter dados pessoais e fiscais |
| Endereço IP e dados técnicos de requisição | Infraestrutura Cloudflare | Entrega, segurança e logs da infraestrutura | Conforme configurações e prazos da conta Cloudflare |
| Texto de orçamento enviado por WhatsApp | Aplicativo/plataforma WhatsApp depois da decisão do visitante de enviar | Solicitar orçamento de um produto | KORE e Meta, sujeitos aos termos e configurações desses serviços |

O site não cria conta de consumidor, não solicita CPF/endereço para navegar, não mantém carrinho persistente e não recebe cartão ou pagamento nesta fase. A URL do WhatsApp inclui somente nome do produto, SKU e quantidade. A empresa deve validar se quer receber esse texto e qual número comercial usar.

## Retenção e solicitações

Não existe ainda política automática de retenção/exclusão para dados fiscais e de vendas, exportação de dados ou fluxo de solicitação LGPD no painel. Não apague registros fiscais/financeiros sem validação contábil/legal. A empresa deve definir canal de titular, prazo interno de resposta, retenção e exceções antes da publicação.

## Validação pendente

- Identificar formalmente controlador, contato de privacidade e canal de solicitações.
- Validar texto jurídico, finalidade/base legal e compartilhamentos com Cloudflare, Meta/WhatsApp e Focus NFe.
- Definir retenção de logs, documentos fiscais e cadastros operacionais sem contrariar obrigações legais.
- Validar a política pública em `/politica-de-privacidade`. O texto atual é uma minuta que avisa sobre esses pontos pendentes.
