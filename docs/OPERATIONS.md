# Operação técnica

## Verificações diárias

- Acompanhe pedidos pendentes, divergências de pagamento, webhooks falhos e avisos da conta do provedor.
- Confirme que Cron Trigger executou e que pagamentos pendentes foram consultados; compare amostras com o painel do provedor.
- Verifique notificações falhas e reenvie apenas por ação operacional que recrie o mesmo evento/idempotency key quando isso for seguro. Não existe botão geral de replay nesta versão.
- Verifique erros de R2, D1, Access, Focus NFe e Melhor Envio sem registrar corpo de requisição, token, CPF ou dados de cartão.

## Deploy

1. Rode `npm ci`, `npm run build`, `npm run check`, `npm run diagnose`.
2. Revise `dist/server/wrangler.json`, branch/commit, D1, bucket, Cron, secrets e changelog.
3. Faça export/backup de D1, R2 e keyring antes de migrações ou rotação.
4. Publique primeiro em staging, aplique migrações, conclua backfill e execute o checklist.
5. Obtenha aceite da empresa e dos responsáveis fiscal/financeiro antes de trocar configuração para produção.

Os comandos e configurações estão em [DEPLOYMENT.md](DEPLOYMENT.md). Não há pipeline de deploy automático configurado neste repositório.

## Rotinas agendadas

O Cron comercial é configurado no Wrangler gerado, `*/15 * * * *` por padrão. Handler faz limpeza limitada de sessões/tokens, libera reservas vencidas e reconcilia até 50 pagamentos elegíveis por chamada. Verifique execução no painel Cloudflare. A rotina não envia e-mail pendente automaticamente.

## Alteração/rotação de chave

Mantenha versão antiga e nova em `KORE_DATA_KEYS`, mude `KORE_DATA_ACTIVE_KEY_ID`, repita backfill protegido até a migração não alterar mais nenhuma linha e verifique amostras legíveis via app. Não remova chave antiga enquanto alguma coluna usa seu ID. Faça backup da chave fora do Cloudflare e do banco, com responsáveis e acesso registrado.

## Contas e permissões

Gerencie administradores pelo Cloudflare Access e organização KORE. Exija MFA, princípio do menor privilégio, revisão trimestral de usuários e revogação no desligamento. Cada alteração de permissão deve ter responsável e justificativa.

## Limitações operacionais

- Backups/restores e logs remotos dependem da configuração da conta Cloudflare; este código não provisiona esses serviços.
- Pagamentos externos, notas fiscais e e-mails podem ter resultado incerto após timeout. Consulte o provedor antes de repetir operação.
- Links de recuperação/verificação antigos podem ser invalidados pela migração 0008; consumidores podem solicitar novo link.
- Cotações de frete sem dimensão confiável não são automaticamente obtidas. Ajuste dados físicos do produto, não valores padrão.
