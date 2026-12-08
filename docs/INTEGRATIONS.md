# Integrações

“Implementada” indica código presente. Não equivale a credencial válida, contrato comercial, conectividade ou homologação.

| Serviço | Código e comportamento | Situação externa |
|---|---|---|
| Mercado Pago | Pix, checkout hospedado para cartão, consulta autenticada, assinatura HMAC e chave de idempotência na criação. | Aguardando credenciais de teste, validação de contrato/métodos e teste de webhook em sandbox. |
| Asaas | Pix, consulta autenticada, token de webhook e busca por `externalReference` para recuperar cobrança cujo primeiro resultado se perdeu. Cartão está bloqueado até implementar os dados/tokenização exigidos. Base sandbox é `https://api-sandbox.asaas.com`; produção usa `https://api.asaas.com`. | Aguardando chave de sandbox, cadastro de webhook e homologação. |
| Focus NFe | Rascunhos, autorização, consulta, cancelamento e download XML/DANFE para vendas e pedidos. Ações usam referência estável e bloqueio local. | Aguardando cadastro, certificado, dados tributários e homologação com contabilidade. Emissão real não foi testada. |
| Melhor Envio | Cotação com token, origem/CEP e dimensões, peso e preço de seguro cadastrados. Sem dados físicos completos, não consulta tarifa com valores presumidos. | Aguardando conta, token e teste de tarifas/contrato. |
| Resend / MailChannels | Envio síncrono de e-mail transacional em texto simples. A linha é registrada antes da chamada e reivindicada para reduzir duplicidade concorrente. | Aguardando domínio autenticado e credenciais. O provedor externo pode aceitar a mensagem mesmo quando a resposta se perde. |
| Cloudflare R2 | Upload/leitura de imagens por binding privado `PRODUCT_IMAGES`. | Aguardando bucket e permissões na conta destino. |
| WhatsApp | Link `wa.me` com o telefone comercial configurado. O cliente ainda confirma o envio no aplicativo. | Não é integração de mensagens inbound nem automação da plataforma WhatsApp Business. |

## Pagamentos e webhooks

`KORE_PAYMENT_PROVIDER` seleciona `mercadopago`, `asaas` ou sandbox local. Em produção, um provedor comercial sem token configurado não cai silenciosamente para o sandbox. O Mercado Pago verifica a assinatura e busca a cobrança autenticada; o Asaas verifica `asaas-access-token` e consulta o estado remoto. Os dois caminhos validam referência e valor antes de atualizar o pedido. Repetições são deduplicadas e pagamentos fora de ordem não regridem silenciosamente.

O lock local por pedido impede duas criações concorrentes. Mercado Pago recebe chave de idempotência estável. Antes de uma cobrança Asaas, o sistema pesquisa pagamentos pela referência do pedido e recupera uma cobrança encontrada em vez de criar outra. Se a consulta falhar, o sistema bloqueia a criação. Uma resposta externa perdida ainda exige monitoramento e reconciliação; não se afirma garantia de exatamente uma cobrança perante qualquer falha externa.

Métodos oferecidos também dependem da conta e do contrato do provedor. Boleto não está habilitado no checkout. Não armazene número completo de cartão ou CVV; o caminho de cartão aceita token do provedor.

## Logística

Quando Melhor Envio não está configurado, a aplicação pode oferecer frete fixo operacional (`KORE_FLAT_FREIGHT_CENTS`), orçamento manual ou retirada (`KORE_PICKUP_ENABLED`). A opção manual sem preço confirmado não libera o checkout para cobrança. Estimativas do fornecedor não são inventadas: cotações de transportadora não incluem prazo de reposição do fornecedor.

## E-mail e custos

Use apenas um provedor habilitado, configure remetente e autenticação DNS SPF/DKIM/DMARC e envie mensagens de teste para contas controladas. `KORE_ENV=test` suprime a chamada externa. Custos, limites e elegibilidade dependem das contas e planos externos; confirme-os diretamente antes de ativar. Não há contratação automática.

## Referências oficiais consultadas

- [Mercado Pago: notificações opcionais e assinatura](https://www.mercadopago.com.br/developers/en/docs/checkout-api-orders/optional-notifications)
- [Mercado Pago: idempotência](https://www.mercadopago.com.br/developers/pt/docs/wallet-connect-legacy/payment-flow/idempotency/introduction)
- [Asaas: webhooks e autenticação](https://docs.asaas.com/docs/receive-asaas-events-at-your-webhook-endpoint)
- [Asaas: pagamentos por referência externa](https://docs.asaas.com/reference/list-payments)
- [Cloudflare: Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
- [Cloudflare: limites do Workers](https://developers.cloudflare.com/workers/platform/limits/)
