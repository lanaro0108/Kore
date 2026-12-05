# Testes e verificação

## Comandos

```sh
npm ci
npm run dev
npm run build
npm run check
```

`npm run dev` abre a loja em `http://127.0.0.1:4173/` e o painel em `http://127.0.0.1:4173/admin`. D1 local e imagens ficam em `.local/`, separados de produção. `npm run check` exige o build gerado primeiro.

## Cobertura de `scripts/check.mjs`

- Regressão do painel: demonstração isolada, owner, fornecedor, produto, cotação, venda, CSV e NF-e simulada.
- Loja: criação repetida do mesmo cadastro com OEM e aplicações, destaque, ordenação por data, publicação e despublicação, busca por OEM, filtro por categoria/marca e motocicleta, ano inicial/final, faixa de preço e disponibilidade.
- Segurança de leitura: resposta pública não inclui fornecedor, custo de compra ou quantidade de estoque próprio; produto despublicado e imagem correspondente retornam 404.
- Aplicações: intervalo inválido é rejeitado e faixas válidas são consultadas nas duas bordas.
- Importação: idempotência, códigos associados e mapeamento de colunas por fornecedor; estoque informado não vira estoque próprio e uma cotação zero invalida disponibilidade.
- Imagens: validação de assinatura e MIME, chave gerada, limite de cinco fotos adicionais, remoção, isolamento por owner, origem da mutação, ausência de binding e acesso público somente enquanto o produto estiver publicado.
- Host/identidade: host de loja sem login; header interno forjado não abre API/admin; admin sem prova Access recebe 401.
- SEO: título e URL canônica por produto, imagem de compartilhamento, dados estruturados e conteúdo inicial. Sitemap e indexação somente quando configurados.

## Validação no Chromium

Os seguintes fluxos passaram em 05/12/2026 em um SQLite isolado criado com `--state-dir`. O banco de desenvolvimento padrão ficou sem produtos de teste.

- Painel a 1440 px: cadastro e publicação pelo formulário, com envio de capa e foto adicional.
- Loja a 1440 e 390 px: busca por OEM, destaque, compatibilidade por marca/modelo/versão/ano, troca de foto, estoque próprio exibido e URL de orçamento com referência e quantidade. A URL foi inspecionada sem enviar mensagem.
- A 390 px: filtros recolhíveis e tabela administrativa acessível. A 320 px: links da loja visíveis e ausência de rolagem horizontal na página inicial.
- Após despublicar no painel, o detalhe retornou 404.
- O Worker de demonstração abriu o catálogo e o detalhe no navegador e bloqueou indexação e orçamento.

Para repetir manualmente, crie um SQLite descartável com `npm run dev -- --state-dir /caminho/isolado`, escolha **Minha operação** no painel e cadastre uma peça de teste com OEM, aplicação, duas imagens e publicação habilitada. Acesse a loja em outra sessão, filtre a peça, confira a galeria e despublique ao terminar.

## Limites de verificação

O build comercial foi conferido com identificadores de teste para D1 e R2. O ambiente local não verifica a conexão real a D1, R2, Cloudflare Access, GPT Sites, entrega pelo WhatsApp, Focus NFe real ou desempenho sob carga. As funções fiscais foram testadas com respostas simuladas.
