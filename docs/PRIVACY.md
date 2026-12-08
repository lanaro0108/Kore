# Privacidade e dados pessoais

Este inventário descreve comportamentos do sistema. A empresa deve validar finalidade, base legal, prazos, avisos e solicitações com seu responsável jurídico/privacidade e contabilidade. Não declara conformidade legal.

## Dados tratados

| Dados | Finalidade | Persistência e controle |
|---|---|---|
| Nome, e-mail, senha, CPF, telefone e consentimentos | Conta, autenticação, pedido, contato e preferências. | Senha derivada com PBKDF2; nome/CPF/telefone protegidos por AES-GCM. E-mail permanece em claro para busca/login e comunicação. |
| Endereço, CEP e destinatário | Frete, faturamento e entrega. | Campos de endereço protegidos por AES-GCM. A cotação usa o CEP em memória para consultar a transportadora configurada. |
| Snapshot de pedido, nome/CPF/telefone/endereço | Execução, entrega, suporte e documentos fiscais. | Campos sensíveis protegidos por AES-GCM. E-mail de pedido permanece em claro. Valores e itens guardados para histórico comercial. |
| Rascunhos fiscais | Preparar nota fiscal. | Rascunho protegido por AES-GCM. A Focus NFe recebe os campos necessários quando uma pessoa autorizada solicita a ação. |
| Tokens de sessão e recuperação | Login e operação de conta. | Sessões guardam hash do token e podem ser revogadas. Tokens de confirmação/recuperação são guardados como hash e expiram. URLs novas usam fragmento, removido do histórico do navegador na abertura. |
| Comunicação transacional | Atualização de conta, pagamento e pedido. | Destinatário mascarado; prévia constante sem corpo; falhas genéricas. E-mail é enviado com conteúdo transitório em memória. |
| Atividade do administrador | Segurança e investigação operacional. | RBAC, auditoria e logs limitados; não gravar tokens nem conteúdo pessoal em logs. |

## Controles e limites

- A chave AES-GCM está fora do D1. Faça backup da chave em cofre separado e teste recuperação. Backup do banco sem chave não permite ler campos protegidos.
- `customers.email`, `orders.customer_email`, dados operacionais de entrega e certos identificadores comerciais permanecem visíveis no banco; limite o acesso ao D1 e aos backups.
- O sistema não define prazos universais de retenção nem decide quando documentos fiscais/contábeis podem ser excluídos. A empresa deve aprovar esses prazos.
- O endpoint de exportação do consumidor retorna perfil, endereços, consentimentos e resumo dos pedidos. O fluxo de anonimização remove o acesso e endereços da conta e substitui dados de login; snapshots históricos e retenções legais/contábeis precisam de análise antes de qualquer alteração adicional.
- Pedidos de acesso, correção, exclusão ou oposição devem ser registrados por canal de suporte da empresa e avaliados pelo responsável apropriado.

## Incidente

Preserve evidências sem copiar dados pessoais desnecessários, restrinja credenciais afetadas, valide escopo e backups e envolva responsáveis técnico, jurídico e de privacidade. O procedimento está em [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md).
