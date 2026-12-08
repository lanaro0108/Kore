# Guia rápido para a equipe KORE

Este guia é para a rotina da loja. O administrador responsável deve fornecer o endereço do painel, habilitar seu usuário no Cloudflare Access e confirmar o perfil necessário. Use MFA e não compartilhe a conta.

## Cadastros e catálogo

1. Abra o painel e entre em **Fornecedores** para cadastrar nome, contato e prazo operacional.
2. Em **Produtos**, cadastre SKU, descrição, marca/fabricante, preço de venda, custo, NCM/CFOP quando orientado pela contabilidade e dimensões/peso reais do pacote.
3. Informe estoque próprio e estoque mínimo conforme contagem física. Cotações de fornecedor são apenas disponibilidade informada; não as registre como estoque próprio.
4. Cadastre OEMs e aplicações com marca, modelo, versão e faixa de anos confirmados. A loja apresenta apenas compatibilidades cadastradas.
5. Envie foto principal e fotos da galeria. Confirme direito de uso e se o produto/foto correspondem ao SKU.
6. Marque **Publicar na loja** só depois de revisar preço, descrição, disponibilidade, aplicação e fotos. Produtos em rascunho não aparecem na vitrine.

## Cotações e importações

Em **Importações**, selecione fornecedor e data, envie CSV/XLSX aceito pela tela, associe as colunas e revise a prévia antes de confirmar. Arquivos repetidos são deduplicados. Marque planilha completa somente se ela de fato contém toda a lista para aquela data; itens omitidos deixam de sustentar disponibilidade pública. Não envie arquivos com dados de consumidores.

Em **Cotações**, confira variações e data das ofertas recebidas. A KORE não lê automaticamente conversas, PDFs ou anexos de WhatsApp; importe apenas arquivos estruturados e autorizados.

## Pedidos e atendimento

Em **Pedidos**, confira itens, endereço, pagamento, origem de estoque e histórico. Itens de fornecedor podem exigir confirmação antes de liberar pagamento. Não marque pedido enviado sem postagem confirmada. Atualize entrega e rastreio a partir da informação real da transportadora.

Em **Financeiro**, confira status e taxas do provedor. Se houver divergência, mantenha o pedido para revisão e encaminhe ao responsável financeiro; não force status nem altere valores diretamente no banco. Pagamento aprovado após cancelamento local precisa de investigação.

Rascunhos fiscais ficam vinculados ao pedido/venda e ambiente. Emissão, cancelamento e tributação devem seguir orientação da contabilidade. Use apenas homologação até autorização formal. Baixe XML/DANFE somente para o pedido correto.

## Problemas comuns

- **Frete não aparece:** confira CEP de origem, credencial Melhor Envio e dimensões/peso reais; retirada ou frete fixo dependem de configuração aprovada. Frete manual sem valor confirmado não pode ser cobrado.
- **Produto não publica:** confira status, loja habilitada, preço, imagem e aplicação cadastrada.
- **Pagamento segue pendente:** aguarde webhook/conciliação e confira painel do provedor; não crie uma cobrança por fora nem marque pago manualmente.
- **Nota rejeitada:** peça ao responsável fiscal para revisar cadastro tributário; preserve o rascunho e a referência.
- **Conta bloqueada:** fale com administrador Access; não compartilhe senha ou token por mensagem.
- **Solicitação de dados pessoais:** registre o pedido e encaminhe ao responsável de privacidade. Não apague registros fiscais/financeiros sem validação.

## Acesso e suporte

O administrador cadastra e desativa pessoas pelo fluxo de **Configurações/Organização**, com permissões mínimas necessárias. Se uma pessoa sair da empresa, remova o acesso Access e revogue o usuário KORE. Para suporte, envie horário aproximado, número do pedido e descrição sem CPF completo, endereço completo, token ou dados de cartão.
