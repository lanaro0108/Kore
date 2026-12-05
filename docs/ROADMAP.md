# Roadmap

Escopo desta entrega: Fase 0 e Fase 1 do MVP. As fases abaixo são planejamento, não funcionalidades ativadas.

| Fase | Complexidade | Dependências | Critério de aceite |
|---|---|---|---|
| 2 — e-commerce transacional | Alta | Decisão comercial de um provedor de pagamento; conta cliente e política de privacidade aprovadas; modelagem de pedidos com vários itens; estoque próprio confiável. | Conta e sessão revogável; carrinho; preço e estoque recalculados no servidor; reserva concorrente; pedido multi-item; Pix/cartão hospedado; webhooks assinados, idempotentes e conciliados; testes de replay e transição de estados. |
| 3 — operação integrada | Alta | Contratos e credenciais Focus NFe/transportadoras; dados tributários aprovados por contabilidade; provedor financeiro escolhido. | NF-e associada a pedido multi-item em homologação; emissão duplicada impedida; acesso autorizado a XML/DANFE; entregas com histórico; conciliação baseada em eventos reais; logs sem dados pessoais sensíveis. |
| 4 — evolução operacional | Média | Dados e uso real das fases anteriores; contratos de fornecedores; política comercial de promoções. | Importação autorizada de aplicações em lote; integração de fornecedor documentada; notificações, cupons ou relatórios avaliados e testados; sem dependência de scraping não autorizado. |

## Pendências imediatas para publicação da Fase 1

1. Configurar D1, hostnames, `KORE_STORE_OWNER`, Access e domínio conforme `DEPLOYMENT.md`.
2. Criar/configurar o bucket R2 privado e confirmar o custo esperado. Sem bucket, o fluxo local funciona, mas upload em produção retorna configuração ausente.
3. Configurar o número comercial E.164 em `KORE_WHATSAPP_PHONE`; validar o texto final de contato e a política de privacidade com a empresa.
4. Cadastrar produtos reais, preços, estoque próprio, imagens e compatibilidades verificadas; confirmar o catálogo com a equipe.
5. Para mais de um administrador, decidir e executar a migração do owner individual para identidade comercial compartilhada.
6. Fazer homologação nos domínios e recursos remotos, validar os dados reais em desktop e celular e aprovar o texto de privacidade e as condições comerciais antes de publicar.

## Automação de estoque de fornecedor

Agora: upload CSV/XLSX e associação de códigos/colunas memorizadas. A cada arquivo confirmado, a disponibilidade pública do mesmo dia se atualiza a partir da última cotação, mantendo separação de estoque próprio. Próximo passo opcional: integração inbound do WhatsApp Business Platform ou URL/API de fornecedor, após confirmar canal autorizado, conta, formato de arquivo, credenciais, custos e tratamento de erros. O catálogo, PDF ou mensagem livre não podem ser tratados como uma fonte estruturada sem esses dados.
