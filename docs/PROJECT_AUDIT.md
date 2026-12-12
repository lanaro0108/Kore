# Auditoria do projeto

> Registro histórico. Consulte a [validação de 12/12/2026](VALIDACAO_LOCAL.md) para o estado posterior dos testes e das notificações.

**Referência:** branch `main`, commit inicial `9b9593d953fceedb5a323b1f252b2f19243cae62`. **Data desta execução:** 08/12/2026. A árvore estava limpa antes das alterações desta tarefa.

## Estado real encontrado

O repositório já continha a loja, carrinho, checkout, contas, pedidos, pagamentos, webhooks, conciliação, emissão fiscal, logística, RBAC e interface operacional. README e roadmap estavam desatualizados e descreviam recursos transacionais como inexistentes. O check existente cobria painel, catálogo, importação, SEO e fiscal simulado, com pouca cobertura da expansão comercial.

`npm ci` instalou 30 pacotes e informou zero vulnerabilidades de auditoria. A primeira build padrão falhou com `spawn EPERM` ao iniciar o serviço auxiliar do esbuild no sandbox; repetida com execução permitida, compilou. O primeiro check revelou expectativa antiga de 404 para acesso negado por workspace; as expectativas foram corrigidas para o 403 efetivo.

## Correções feitas nesta execução

- Conteúdo de notificações deixou de ser persistido em `body_preview`; erros externos são genéricos, destinatários mascarados e a linha idempotente é criada/reivindicada antes do envio.
- Migração `0008` limpa prévias/mensagens fiscais antigas, revoga links de confirmação/redefinição relacionados e adiciona locks de cobrança, campos de conciliação e reivindicação de notificações.
- AES-GCM v1 com AAD e chaves externas protege CPF, telefone, nome e endereço conforme o escopo documentado; dados legados migram pelo endpoint administrativo, em lotes. Leituras comerciais falham se chave ou migração estiver ausente.
- Senhas novas usam PBKDF2-HMAC-SHA256 versão 2/600.000 iterações e contas antigas migram no login válido.
- Conciliação consulta o provedor e valida ID, pedido, valor e moeda. Não cancela só por prazo local; divergências e chargebacks exigem revisão.
- Build comercial gera Cron `*/15 * * * *` e limite CPU 1.000 ms; demonstração não recebe Cron ou D1 comercial.
- Asaas consulta pagamentos por `externalReference` antes de criar cobrança; consulta malsucedida ou divergência bloqueia nova cobrança. A URL sandbox foi corrigida.
- Asaas permanece habilitado apenas para Pix até que envio de dados/tokenização de cartão seja implementado e homologado; métodos sem suporte são rejeitados antes de qualquer chamada externa.
- Cotações Melhor Envio exigem peso, dimensões e preço cadastrados. Foram removidas dimensões, peso, valor de seguro e prazos inventados; frete manual sem preço não permite cobrança.
- Novos links de verificação/recuperação usam fragmento e o frontend remove fragmento/consulta de token do histórico após ler.
- Testes automatizados ampliados para senha, criptografia/backfill, autenticação do consumidor, expiração/reutilização de token, idempotência de notificação, webhook, Asaas e reconciliação.
- Documentação e exemplo de ambiente foram atualizados.

## Riscos e bloqueios remanescentes

1. **Produção bloqueada até configuração de chave e migração:** chaves reais ainda precisam ser criadas, armazenadas no Cloudflare e guardadas em cofre separado. D1 remoto não recebeu `0008` nem backfill.
2. **Integrações não homologadas:** não foram fornecidas contas/credenciais sandbox para Mercado Pago, Asaas, Focus NFe, Melhor Envio, Resend ou MailChannels; nenhuma chamada real foi feita.
3. **QA de navegador pendente:** não há Playwright nem ferramenta browser conectada. Não foi executado E2E visual/responsivo.
4. **Notificações:** há claim concorrente, backoff e até três tentativas por re-invocação do evento; não existe worker autônomo que refaça envio sem persistir conteúdo/token. Falha de provedor exige observação e nova ação operacional.
5. **Escopo de criptografia:** `customers.email` e `orders.customer_email` seguem em claro para login/comunicação. Controle de acesso ao D1/backups e retenção desses campos continuam necessários.
6. **Infraestrutura externa:** DNS, Access/MFA, R2, Cron ativo, backup/restauração e permissões do Worker não foram alterados nem verificados.
7. **Aprovação comercial e fiscal:** catálogo/compatibilidade, frete, termos, retenção e regras tributárias dependem da empresa e contabilidade.

## Decisão

**NO-GO para operação comercial neste momento.** O código local está preparado para seguir à homologação, mas a chave obrigatória, backfill no D1 alvo, sandbox financeiro/fiscal, ambiente browser e infraestrutura ainda não foram validados. Consulte [PRODUCTION_CHECKLIST.md](PRODUCTION_CHECKLIST.md) para responsáveis e próximos passos.
