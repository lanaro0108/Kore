# KORE · SupplyFlow

Painel administrativo para fornecedores, catálogo, preços de compra e pedidos, com uma loja pública para peças de motocicleta. O modo Demonstração usa dados fictícios separados dos cadastros de Minha operação.

## Loja pública — Fase 1

No ambiente local, a loja abre em `/` e o painel em `/admin`. Cadastre produtos no painel, preencha descrição, marca, OEM e aplicações, informe estoque próprio adicione a foto principal e as fotos da galeria, e marque **Publicar na loja**. Marque **Destacar no catálogo** para incluir o item na seleção de destaques. A demonstração mostra somente itens fictícios selecionados. Em produção, a loja lê produtos publicados no workspace live configurado; veja [implantação](docs/DEPLOYMENT.md) antes de publicar.

A loja permite busca e filtros, páginas de produto, contato por WhatsApp e catálogo amigável a mecanismos de busca. Nesta fase o WhatsApp é um pedido de orçamento iniciado pelo visitante; não há carrinho, pagamento, checkout ou pedido confirmado. Cotações de fornecedor não são estoque próprio e aparecem como disponibilidade recente sujeita a confirmação.

## Executar localmente

Use Node.js 22.13 ou superior.

```sh
npm ci
npm run dev
```

O endereço local padrão é http://127.0.0.1:4173. A prévia usa SQLite e imagens em `.local/` com uma identidade local. A versão hospedada usa Cloudflare D1 e Cloudflare Access. O código da prévia fica fora do Worker publicado.

```sh
npm run build
npm run check
```

O build gera o Worker e a migração em `dist/`. Os registros são armazenados em centavos. O relatório usa o último preço de cada dia e compara com a observação mais recente de um dia anterior. Quando só há registros do mesmo dia, usa o primeiro deles como referência. A venda guarda preço, custo, frete e taxas na data do lançamento.

A página inicial do painel administrativo abre o boletim diário com comparação por peça e fornecedor. O histórico permite outro intervalo e ambos os relatórios exportam a seleção em CSV. A leitura agendada depende de uma fonte autorizada pelo fornecedor.

## Publicar no Cloudflare Workers

O build padrão é a demonstração pública, sem D1 comercial. Para publicar a versão com loja pública, painel protegido, D1 e hostnames separados, siga [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Configure `KORE_PUBLIC_DEMO=0`, aplique as migrações no D1 pretendido e proteja com Cloudflare Access apenas o hostname administrativo. Não conecte dados comerciais à implantação de demonstração.

## Importar cotações

A tela Importações lê CSV ou a primeira aba de um XLSX, com cabeçalho, até 500 cotações e arquivo de até 2 MB. Escolha o fornecedor e a data, selecione as colunas de código, preço e estoque opcional e confirme a prévia. Os códigos são associados às peças cadastradas. A associação é reutilizada nas próximas planilhas do mesmo fornecedor.

Um arquivo confirmado como planilha completa permite sinalizar peças que ficaram sem cotação na data. A data e o valor da última cotação continuam visíveis. A repetição da mesma importação para o mesmo fornecedor e dia é identificada pelo conteúdo mapeado. No modo Demonstração, use as planilhas de dois dias da Torque Motopeças para percorrer o fluxo.

## NF-e

Os rascunhos ficam vinculados à venda e ao ambiente fiscal. A integração usa a API Focus NFe e modela NF-e de saída de mercadoria de uma venda com um item. A conta do emissor, o certificado, os dados tributários e o fluxo de dropshipping devem ser definidos com a contabilidade. Configure no ambiente do servidor:

- `FOCUS_NFE_CNPJ` e `FOCUS_NFE_IE` do emissor cadastrado na Focus NFe
- `FOCUS_NFE_TOKEN_HOMOLOGACAO` como segredo
- `FOCUS_NFE_ENV=producao` e `FOCUS_NFE_TOKEN_PRODUCAO` como segredo quando a emissão em produção estiver validada

A configuração padrão usa homologação. A demonstração salva apenas rascunhos e não chama a API. A consulta recupera o estado e permite baixar XML e DANFE quando retornados pelo emissor. Ao informar o e-mail do destinatário em produção, a Focus NFe envia os arquivos após a autorização. Os testes de integração usam respostas simuladas e não emitem notas.
