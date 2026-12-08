# Resposta a incidentes

Este runbook organiza a resposta técnica; envolva a liderança, privacidade/jurídico e contabilidade conforme o incidente. Não apague evidências nem declare impacto legal sem avaliação apropriada.

## 1. Conter e preservar

1. Registre horário, ambiente, serviço e sintomas. Guarde IDs de pedido, payment ID, webhook ID ou correlation ID, sem copiar payload sensível.
2. Restrinja temporariamente credencial/usuário afetado e preserve export de D1/logs necessários em local com controle de acesso.
3. Não marque pagamentos ou notas manualmente só para remover alerta. Consulte fonte primária do provedor e registre divergência.

## 2. Secret ou chave exposta

- Revogue e substitua token de API, webhook, Access ou e-mail no painel do provedor. Atualize secret no Worker e valide em staging.
- Para chave AES comprometida, gere novo ID e chave, configure keyring com chave antiga + nova, faça backfill de todas as tabelas e verifique término antes de remover a antiga.
- Se uma chave foi perdida, não gere outra usando o mesmo ID. Preserve banco e procure cópia da chave no cofre aprovado. Sem a chave correspondente, campos criptografados não podem ser autenticados/recuperados.
- Considere invalidação de sessões/tokens se credenciais ou dados de conta puderem ter sido acessados.

## 3. Webhook e divergência financeira

1. Salve apenas IDs e status; não confie no corpo do webhook como comprovante isolado.
2. Consulte o pagamento autenticado no painel/API do provedor.
3. Compare referência do pedido, ID da cobrança, valor, moeda, status e histórico.
4. Se divergente, preserve bloqueio e escale ao financeiro. Chargeback/estorno exige análise humana; não force o estado no banco.
5. Depois de corrigir credencial/indisponibilidade, aguarde ou execute a conciliação operacional prevista; confirme o estado persistido e a reserva/estoque.

## 4. Falha de e-mail/fiscal/logística

- Use status da notificação e painel do provedor; a mensagem enviada não fica armazenada em preview.
- Antes de repetir envio de reset/verificação, gere link novo; não recupere token de logs.
- Antes de repetir NF-e, consulte a mesma referência na Focus NFe. Nunca gere outra referência até saber o estado da primeira.
- Antes de nova cobrança, procure a cobrança no provedor por external reference.
- Para logística, valide código e pedido com transportadora; não invente previsão de entrega.

## 5. Restauração

Restaure D1, objetos R2 e keyring compatíveis em ambiente isolado. Confirme migrations, constraints, acesso e abertura de registros protegidos antes de redirecionar tráfego. Mudanças destrutivas no D1 não devem ser revertidas manualmente; planeje migração corretiva ou restauração aprovada.

## 6. Comunicação e encerramento

Registre escopo, decisão, responsável, contenção, serviço afetado e follow-up. Encaminhe eventual avaliação de comunicação a consumidores/autoridades ao responsável legal/privacidade. Revise o incidente e atualize controles/runbooks sem reproduzir dados pessoais no relatório.
