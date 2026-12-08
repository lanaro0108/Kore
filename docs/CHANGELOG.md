# Registro de alterações

## 2026-12-08 · Hardening e prontidão comercial

- Não persistir conteúdo de notificação; reivindicar registro idempotente antes do envio e saneá-lo para consultas administrativas.
- Proteger campos pessoais definidos com AES-GCM v1, rotação por keyring e backfill administrativo em lotes; migração 0008 também limpa registros sensíveis antigos.
- Atualizar PBKDF2 e migrar hashes legados após login válido.
- Consultar provedores em reconciliação, recuperar cobrança Asaas por referência, configurar Cron no build comercial e corrigir endpoint Asaas sandbox.
- Expor no checkout somente métodos configurados; Asaas aceita Pix até o caminho de cartão ser implementado e homologado.
- Exigir dados reais de dimensões/peso para cotação Melhor Envio e impedir pagamento quando o frete manual não tem preço confirmado.
- Links de confirmação e redefinição usam fragmento, removido do histórico no frontend.
- Adicionar testes de proteção de dados, autenticação do consumidor, tokens, notificações, webhook, Asaas e reconciliação.
- Atualizar documentação e adicionar `.env.example`, `npm run diagnose`.

## Histórico anterior

Consulte os commits do repositório para alterações anteriores. A documentação desta revisão foi corrigida para descrever checkout, pedidos, pagamentos e operação que já estavam presentes antes desta entrega.
