# Checklist de produção e homologação

Estados usados: Implementado e validado; Implementado e testado localmente; Implementado e testado em sandbox; Aguardando credenciais; Aguardando homologação externa; Aguardando decisão comercial; Aguardando validação contábil; Aguardando configuração de infraestrutura; Com defeito; Não implementado.

| Requisito | Estado atual | Evidência | Responsável | Bloqueio | Próxima ação |
|---|---|---|---|---|---|
| Build comercial e Cron | Implementado e testado localmente | `scripts/build.mjs`; `dist/server/wrangler.json` inclui Cron configurável em build comercial. | Engenharia | Worker remoto não configurado | Conferir artefato, publicar homologação e verificar Cron no dashboard. |
| Migrações 0000–0008 | Implementado e testado localmente | `npm run check` aplica esquema SQLite temporário. | Engenharia/DevOps | Nenhuma migração D1 remota executada | Fazer export e aplicar em D1 de homologação. |
| Chave de criptografia e backfill | Implementado e testado localmente | Teste AES-GCM/contexto e migração cliente/endereço; endpoint `/api/privacy/protect-data`. | DevOps | Secret real e D1 alvo ausentes | Provisionar keyring, fazer backup e executar lotes até zero. |
| Acesso administrativo e MFA | Aguardando configuração de infraestrutura | JWT Access validado no adaptador; teste de header interno forjado. | Administrador Cloudflare | Access policy/MFA remotos não conferidos | Restringir hostname admin a grupo aprovado e exigir MFA. |
| D1, R2, DNS e hostnames | Aguardando configuração de infraestrutura | Wrangler gerado localmente; bindings são opcionais até build comercial. | DevOps | Recursos e domínio externos | Criar recursos staging, validar TLS/DNS/Access e backup. |
| Conta e checkout no browser | Não implementado | Testes de API cobrem conta, endereço, privacidade, sessão e carrinho parcial; browser não disponível. | QA/Engenharia | Sem Playwright/browser E2E | Executar compra isolada em navegador e mobile após staging. |
| Estoque simultâneo da última unidade | Implementado e testado localmente | Reserva com atualização condicional/estado D1; não há cenário de duas sessões browser no check. | QA/Engenharia | Concorrência remota não reproduzida | Adicionar teste concorrente de ponta a ponta contra D1 isolado. |
| Mercado Pago | Aguardando credenciais | Código para assinatura, consulta, idempotência e conciliação; mocks em `scripts/check.mjs`. | Financeiro/Engenharia | Credenciais sandbox e contrato | Validar Pix/cartão, webhooks, duplicidade, atraso e estorno em sandbox. |
| Asaas | Aguardando homologação externa | Pix implementado; cartão bloqueado até tokenização; busca por referência e teste mock de recuperação sem POST de cobrança duplicada. | Financeiro/Engenharia | Conta sandbox e webhook real | Testar Pix, falha de resposta, retry, callbacks, overdue e status pago tardio. |
| Pagamentos reais | Aguardando decisão comercial | `KORE_PAYMENT_PROVIDER` seleciona provedor; boleto não está habilitado. | Direção/Financeiro | Método, taxas e contrato ainda não aprovados | Escolher um provedor e métodos permitidos antes de preencher produção. |
| E-mail transacional | Aguardando configuração de infraestrutura | Testes usam mock; sem conteúdo em preview e com claim idempotente. | Engenharia/Marketing | Credencial, domínio SPF/DKIM/DMARC | Configurar remetente e validar deliverability em destinatário controlado. |
| Focus NFe | Aguardando validação contábil | Rascunho e fluxo fiscal existentes; respostas simuladas. | Contabilidade/Financeiro | Tributação, certificado e autorização | Validar dados e emitir somente em homologação fiscal aprovada. |
| Melhor Envio/frete | Aguardando credenciais | Cotação usa dimensões/peso reais; sem eles cai a orçamento manual. | Operação/Engenharia | Token, origem, dimensões e contrato | Validar valores e prazos em sandbox; aprovar frete fixo/retirada. |
| Retenção e privacidade | Aguardando validação contábil | Exportação/anonimização e proteção parcial descritas em `PRIVACY.md`. | Empresa/Privacidade/Jurídico | Bases, prazo fiscal e avisos não aprovados | Aprovar aviso, retenção, solicitações e tratamento de e-mails. |
| Backup e restauração | Aguardando configuração de infraestrutura | Procedimento de export descrito; sem backup/restore remoto executado. | DevOps | Plano e cofre de chaves | Testar restauração de D1, R2 e chave em ambiente separado. |
| Catálogo e conteúdo comercial | Aguardando decisão comercial | Produto e compatibilidade dependem de dados cadastrados; não foram inventados. | Operação/Comercial | Preços, aplicações, fotos, termos e disponibilidade reais | Revisar SKU/OEM/aplicações, estoque, dimensões, fotos e textos. |
| QA de responsividade/acessibilidade | Não implementado | Nenhum resultado browser desta execução. | QA/Design | Ferramenta e plano browser | Verificar 320–1920 px, teclado, contraste e leitores de tela. |

## Critério para sair de NO-GO

Marque evidência e responsável por cada pendência. Não habilite cobrança ou NF-e real até testar em sandbox, validar chave/backfill, confirmar consistência financeira e de estoque, política Access/MFA, backup/restore e aprovações fiscais/comerciais. Ver o estado técnico por ambiente em [RELEASE_REPORT.md](RELEASE_REPORT.md).
