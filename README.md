# KORE · SupplyFlow

Painel administrativo para fornecedores, catálogo, preços de compra e pedidos. O modo Demonstração usa um catálogo fictício de peças de moto, separado dos cadastros de Minha operação. Quem usou a primeira demonstração pode acessá-la no seletor de ambiente.

## Executar localmente

Use Node.js 22.13 ou superior.

```sh
npm ci
npm run dev
```

O endereço local padrão é http://127.0.0.1:4173. A prévia usa SQLite em `.local/` e uma identidade local. A versão hospedada usa Cloudflare D1 e a identidade injetada pelo Sites. O código da prévia fica fora do Worker publicado.

```sh
npm run build
npm run check
```

O build gera o Worker e a migração em `dist/`. Os registros são armazenados em centavos. O relatório usa o último preço de cada dia e compara com a observação mais recente de um dia anterior. Quando só há registros do mesmo dia, usa o primeiro deles como referência. A venda guarda preço, custo, frete e taxas na data do lançamento.

A página inicial abre o boletim diário com comparação por peça e fornecedor. O histórico permite outro intervalo e ambos os relatórios exportam a seleção em CSV. A leitura agendada depende de uma fonte autorizada pelo fornecedor.

## Publicar no Cloudflare Workers

1. Crie ou selecione um banco D1 e configure `KORE_D1_DATABASE_ID` nas variáveis de **Builds** do Worker. Se os nomes diferirem dos padrões, configure também `KORE_D1_DATABASE_NAME` (padrão `supplyflow`) e `KORE_WORKER_NAME` (padrão `kore-supplyflow`).
2. Defina `npm run build` como comando de build e `npx wrangler deploy --config dist/server/wrangler.json` como comando de deploy. O build também gera o redirecionamento para que `npx wrangler deploy` encontre o mesmo arquivo na raiz.
3. Antes de abrir o painel aos usuários, aplique as migrações ao banco remoto. Em uma sessão autorizada a acessar o D1, rode `npm run build` com o mesmo ID de banco e então:

   ```sh
   npx wrangler d1 migrations apply DB --remote --config dist/server/wrangler.json
   ```

4. No Cloudflare Zero Trust, proteja o endereço do Worker com um aplicativo **Access** e uma política para os usuários autorizados. Nas variáveis de execução do Worker, defina `KORE_ACCESS_ISSUER` com o endereço da equipe, por exemplo `https://minha-equipe.cloudflareaccess.com`, e `KORE_ACCESS_AUDIENCE` com a tag AUD do aplicativo. O Worker verifica assinatura, emissor, audiência e prazo de validade do token antes de abrir o painel. Cada conta tem seus próprios registros.

O Cloudflare Workers usa o banco configurado para esse deploy. Ele começa vazio em **Minha operação** e preenche o catálogo fictício ao abrir **Demonstração**.

## Importar cotações

A tela Importações lê CSV ou a primeira aba de um XLSX, com cabeçalho, até 500 cotações e arquivo de até 2 MB. Escolha o fornecedor e a data, selecione as colunas de código, preço e estoque opcional e confirme a prévia. Os códigos são associados às peças cadastradas. A associação é reutilizada nas próximas planilhas do mesmo fornecedor.

Um arquivo confirmado como planilha completa permite sinalizar peças que ficaram sem cotação na data. A data e o valor da última cotação continuam visíveis. A repetição da mesma importação para o mesmo fornecedor e dia é identificada pelo conteúdo mapeado. No modo Demonstração, use as planilhas de dois dias da Torque Motopeças para percorrer o fluxo.

## NF-e

Os rascunhos ficam vinculados à venda e ao ambiente fiscal. A integração usa a API Focus NFe e modela NF-e de saída de mercadoria de uma venda com um item. A conta do emissor, o certificado, os dados tributários e o fluxo de dropshipping devem ser definidos com a contabilidade. Configure no ambiente do servidor:

- `FOCUS_NFE_CNPJ` e `FOCUS_NFE_IE` do emissor cadastrado na Focus NFe
- `FOCUS_NFE_TOKEN_HOMOLOGACAO` como segredo
- `FOCUS_NFE_ENV=producao` e `FOCUS_NFE_TOKEN_PRODUCAO` como segredo quando a emissão em produção estiver validada

A configuração padrão usa homologação. A demonstração salva apenas rascunhos e não chama a API. A consulta recupera o estado e permite baixar XML e DANFE quando retornados pelo emissor. Ao informar o e-mail do destinatário em produção, a Focus NFe envia os arquivos após a autorização. Os testes de integração usam respostas simuladas e não emitem notas.
