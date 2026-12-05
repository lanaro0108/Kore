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
- Loja: publicação e despublicação, busca por OEM, filtro por categoria/marca e motocicleta, ano inicial/final, faixa de preço e disponibilidade.
- Segurança de leitura: resposta pública não inclui fornecedor, custo de compra ou quantidade de estoque próprio; produto despublicado e imagem correspondente retornam 404.
- Aplicações: intervalo inválido é rejeitado e faixas válidas são consultadas nas duas bordas.
- Importação: idempotência, códigos associados e mapeamento de colunas por fornecedor; estoque informado não vira estoque próprio e uma cotação zero invalida disponibilidade.
- Imagens: bytes JPEG/PNG/WebP validados pelo servidor, chave gerada, acesso público restrito a produto publicado e ausência de binding tratada.
- Host/identidade: host de loja sem login; header interno forjado não abre API/admin; admin sem prova Access recebe 401; `robots.txt` e sitemap.

## Limites de verificação

Os testes executam SQLite e Workers empacotados localmente. Não testam D1 remoto, R2 real, Cloudflare Access real, WhatsApp, Focus NFe real, deploy, desempenho sob carga ou tamanhos reais de tela em browser. A consulta da NF-e usa respostas de teste e não faz emissão. A revisão visual deve ser feita em desktop e celular após configurar dados e imagem reais.
