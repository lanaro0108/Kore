# Variáveis e secrets

Use `.env.example` como inventário sem credenciais. Variáveis de build são lidas por `scripts/build.mjs`; runtime variables/secrets são configuradas no Worker. `DB` e `PRODUCT_IMAGES` são bindings, não strings para secrets. Não use `wrangler secret` em variáveis que não sejam secretas. O diagnóstico local apenas informa estado e não imprime valores.

## Build

| Nome | Tipo / necessidade | Onde / comportamento |
|---|---|---|
| `KORE_PUBLIC_DEMO` | Build; defina `0` para comercial. | Sem `0`, o build gera worker demo isolado, sem D1 comercial ou Cron. |
| `KORE_WORKER_NAME` | Build; opcional. | Nome do Worker; default `kore-supplyflow`. |
| `KORE_D1_DATABASE_ID` | Build; obrigatório para D1 correto. | UUID D1 incluído no Wrangler gerado. Ausente, o arquivo contém UUID zero e não deve ser publicado. |
| `KORE_D1_DATABASE_NAME` | Build; opcional. | Nome D1; default `supplyflow`. |
| `KORE_IMAGES_BUCKET` | Build; opcional. | Nome do bucket R2 privado; sem valor não gera binding `PRODUCT_IMAGES`. |
| `KORE_RECONCILIATION_CRON` | Build comercial; opcional. | Cron de cinco campos; default `*/15 * * * *`. O painel Cloudflare confirma ativação real. |

## Runtime geral

| Nome | Tipo / necessidade | Onde / comportamento |
|---|---|---|
| `KORE_ENV` | Runtime; obrigatório com valor correto. | `production` ativa bloqueios de dados legados e impede sandbox financeiro de produção. `test` suprime envio de e-mail externo. |
| `KORE_STORE_OWNER` | Runtime; obrigatório para loja e manutenção. | String JSON, normalmente `["identity","live"]` da operação aprovada. Determina o workspace da loja e do Cron; inválido, a loja falha fechada. |
| `KORE_STORE_ORIGIN` | Runtime; produção HTTPS. | URL canônica sem barra final; links de conta, callback e notificações. |
| `KORE_STORE_HOST` / `KORE_ADMIN_HOST` | Runtime; recomendado. | Hostnames separados, sem protocolo/caminho; restringem roteamento loja/admin. |
| `KORE_STORE_INDEX` | Runtime; só `1` após aprovação. | Habilita sitemap/robots indexável com origem HTTPS configurada. Ausente ou outro valor mantém bloqueio. |
| `KORE_WHATSAPP_PHONE` | Runtime; opcional. | Telefone comercial em formato internacional; sem valor, botão não aparece. |
| `KORE_ACCESS_ISSUER` / `KORE_ACCESS_AUDIENCE` | Runtime; configurar juntos quando contexto Access não fornecer identidade. | Issuer Cloudflare e audience tag; par inválido retorna erro de configuração. MFA e Access policy são configurados no dashboard. |
| `KORE_DATA_ACTIVE_KEY_ID` | Runtime; obrigatório para dados criptografados. | ID não secreto da chave ativa, 1–32 caracteres alfanuméricos/`_`/`-`. Deve existir no keyring. |
| `KORE_DATA_KEYS` | **Secret runtime obrigatório.** | JSON `{ "id": "<base64 de chave AES de 32 bytes>" }`; pode conter chaves antigas durante rotação. Ausente/inválido, escrita/leitura de dados protegidos falha. |

## Pagamentos e webhooks

| Nome | Tipo / necessidade | Onde / comportamento |
|---|---|---|
| `KORE_PAYMENT_PROVIDER` | Runtime: `mercadopago`, `asaas` ou sandbox local. | Seleciona provedor. Sandbox financeiro não é fallback em produção. |
| `MP_ACCESS_TOKEN` | **Secret runtime** quando usa Mercado Pago. | Credencial da conta/ambiente; token `TEST-` indica sandbox no código. |
| `MP_WEBHOOK_SECRET` | **Secret runtime** quando usa Mercado Pago. | Segredo de assinatura HMAC para notificação. Sem ele, webhook é rejeitado. |
| `ASAAS_API_KEY` | **Secret runtime** quando usa Asaas. | Chave de API do ambiente. |
| `ASAAS_ENV` | Runtime. | Exatamente `producao` seleciona produção; qualquer outro valor seleciona endpoint sandbox. |
| `ASAAS_WEBHOOK_TOKEN` | **Secret runtime** quando usa Asaas. | Valor `asaas-access-token` configurado no webhook; sem ele, evento é rejeitado. |
| `KORE_SANDBOX_WEBHOOK_SECRET` | **Secret local/teste.** | HMAC dos webhooks do provedor sandbox local. Nunca configure sandbox como cobrança em produção. |

## E-mail, fiscal e logística

| Nome | Tipo / necessidade | Onde / comportamento |
|---|---|---|
| `KORE_EMAIL_FROM` | Runtime, necessário junto a um provedor. | Remetente do domínio autenticado; sem ele e sem API key, o envio é sandbox/ignorado. |
| `RESEND_API_KEY` | **Secret runtime**, opcional. | Habilita Resend se usado com remetente. |
| `MAILCHANNELS_API_KEY` | **Secret runtime**, opcional. | Habilita MailChannels se usado com remetente. Configure um provedor e autentique DNS. |
| `FOCUS_NFE_CNPJ`, `FOCUS_NFE_IE` | Runtime, necessários para NF-e. | CNPJ e inscrição do emissor; formato é validado no código. |
| `FOCUS_NFE_ENV` | Runtime: `homologacao` ou `producao`. | Seleciona ambiente fiscal configurado. |
| `FOCUS_NFE_TOKEN_HOMOLOGACAO` | **Secret runtime** para homologação. | Token fornecido pela Focus NFe. |
| `FOCUS_NFE_TOKEN_PRODUCAO` | **Secret runtime**, só após aprovação fiscal. | Token de produção. Ausente, emissão real não é configurada. |
| `MELHOR_ENVIO_TOKEN` | **Secret runtime**, opcional. | Token da conta Melhor Envio; sem ele, não há cotação externa. |
| `MELHOR_ENVIO_ENV` | Runtime; default sandbox. | Exatamente `producao` seleciona API de produção; outros valores sandbox. |
| `KORE_ORIGIN_CEP` | Runtime; necessário para cotação Melhor Envio. | CEP de origem com oito dígitos após normalização. |
| `KORE_FLAT_FREIGHT_CENTS` | Runtime opcional. | Inteiro não negativo em centavos; frete fixo operacional. Sem valor, usa orçamento manual/retirada. |
| `KORE_PICKUP_ENABLED` | Runtime opcional. | Retirada fica habilitada se ausente; defina `0` para desativar. |

## Validação

Configure o processo local ou rode `npm run diagnose`. O comando verifica formato/presença local e separa itens desconhecidos/incompletos; ele não consegue ler secrets configurados apenas no dashboard, testar conectividade, validar política MFA, contrato, DNS, webhook, Cron ativo nem homologação. Faça essas confirmações diretamente no serviço responsável.
