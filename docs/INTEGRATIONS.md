# Integrações

## Imagens — Cloudflare R2

Produção usa um bucket privado com binding `PRODUCT_IMAGES`; o Worker atende uploads e leituras. Desenvolvimento salva os objetos em `.local/product-images/` e não precisa de conta externa. O D1 guarda somente chaves e tipos. Cada peça pode ter uma foto principal e até cinco fotos adicionais.

Para habilitar: crie um bucket, defina `KORE_IMAGES_BUCKET` antes de `npm run build`, confira o binding `PRODUCT_IMAGES` no `dist/server/wrangler.json` e publique no Worker certo. Se não houver binding, o painel recebe erro explícito e a operação de upload não grava arquivo.

Consulta de preço em 03/12/2026: a tabela oficial do R2 Standard inclui 10 GB-mês, 1 milhão de operações Classe A e 10 milhões Classe B por mês; tráfego de saída do R2 é gratuito. Acima da faixa incluída, a tabela consultada informa US$ 0,015/GB-mês, US$ 4,50 por milhão de escritas e US$ 0,36 por milhão de leituras. A tarifa e o uso da conta devem ser conferidos antes de contratar/configurar o bucket, porque preços e franquias mudam. [Preços oficiais do R2](https://developers.cloudflare.com/r2/pricing/). A API por binding de Worker está descrita em [Workers API do R2](https://developers.cloudflare.com/r2/get-started/workers-api/).

## WhatsApp

Na Fase 1, WhatsApp é um link `wa.me` para o número E.164 configurado em `KORE_WHATSAPP_PHONE`. A mensagem inclui nome, SKU e quantidade; não inclui CPF, endereço, pagamento nem afirma que houve pedido pago. O visitante ainda precisa tocar em enviar.

Não há webhook inbound nem leitura de anexos recebidos. Para importar anexos automaticamente, a empresa precisaria autorizar WhatsApp Business Platform, possuir ativos/telefone e credenciais da Meta, configurar webhook verificável e definir a regra de identificação do fornecedor. O download de mídia e a validação de assinatura/replay precisam seguir a documentação Meta. A integração deve ser aprovada comercialmente antes de ativar. [Visão geral oficial do WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/) e [webhooks do WhatsApp](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-whatsapp/).

## Atualização de estoque e preços de fornecedores

O fluxo disponível recebe arquivo CSV/XLSX pelo painel, pede confirmação/prévia, guarda coluna e código associados por fornecedor e atualiza o histórico. Uma planilha completa pode sinalizar itens ausentes. O catálogo usa somente a cotação mais recente do dia para exibir uma informação cautelosa e nunca converte `prices.stock` em `products.own_stock`.

WhatsApp, PDF, página restrita ou catálogo sem layout aberto não são ingeridos automaticamente. Até configurar canal estruturado/autorizado, o operador baixa a planilha e envia no painel; cadastro manual fica para novos códigos ou arquivos não estruturados.

## Focus NFe

Integração já existente permanece isolada em `server/invoices.mjs`. As credenciais são segredos do Worker; homologação é o padrão. Produção exige dados do emissor, certificado, regras fiscais e aprovação da contabilidade. A integração atual modela uma venda com um item e os testes usam respostas simuladas.

## Não habilitado

Esta fase não integra pagamento, Pix, cartão, frete, rastreamento, conta de consumidor ou webhook financeiro. Um único provedor deve ser escolhido e aprovado na Fase 2; não armazenar dados completos de cartão.
