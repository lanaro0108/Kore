# Roadmap

## Implementado no repositório

- Gestão de fornecedores, catálogo, cotações/importação CSV/XLSX, vendas, produtos, OEM e compatibilidade cadastrada.
- Loja pública com busca, filtros, catálogo, detalhes, galeria, conta do consumidor, carrinho e checkout.
- Pedidos multi-item, reserva de estoque próprio e fluxo de confirmação de fornecedor.
- Módulos de pagamento, webhooks, conciliação, estornos administrativos, financeiro, logística, notificações e Focus NFe.
- RBAC administrativo, auditoria, privacidade do consumidor, hardening de senha, proteção de dados em repouso e rotina de manutenção.

Esses itens têm graus diferentes de teste. Código local não comprova integração externa nem aprovação comercial; veja [PROJECT_AUDIT.md](PROJECT_AUDIT.md) e [PRODUCTION_CHECKLIST.md](PRODUCTION_CHECKLIST.md).

## Próximas entregas

| Prioridade | Trabalho | Critério de aceite |
|---|---|---|
| Bloqueio de lançamento | Configurar chaves, D1/R2, Access/MFA, hostnames e Cron; migrar registros pessoais existentes; confirmar backups e recuperação. | Checklist externo com responsáveis e evidência de ambiente de homologação. |
| Alta | Homologar um provedor financeiro escolhido e todos os fluxos de notificação. | Compra sandbox, webhook duplicado/inválido, reconciliação, chargeback/estorno investigados e evidência do provedor. |
| Alta | Homologar Focus NFe e operação fiscal. | Dados, CFOP/NCM/tributação e venda/pedido revisados pela contabilidade; testes em homologação autorizados. |
| Alta | Validar Safari e aparelhos físicos após Chromium e Firefox. | Playwright ou navegador disponível; compra ponta a ponta em ambiente isolado e resoluções acordadas documentadas. |
| Média | Tratar falhas permanentes após as tentativas automáticas. | Procedimento e UX de nova tentativa que não retenham tokens em claro e documentem duplicidade residual do provedor. |
| Média | Aprovar política comercial, conteúdo da loja, catálogo e política de privacidade. | Responsável da empresa valida preços, estoque, compatibilidade, frete, prazos, textos e retenção. |

Não há integração automática de WhatsApp inbound, nem captura de catálogo PDF, nem conectores automáticos de fornecedores. Essas melhorias dependem de formato, contrato, permissão e dados de amostra.
