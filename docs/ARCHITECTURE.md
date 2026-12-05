# Arquitetura

KORE continua um monólito modular: React 19, JavaScript ES Modules, esbuild, Cloudflare Workers e D1. O desenvolvimento usa SQLite local por `node:sqlite`; a API de demonstração isolada usa `sql.js` no navegador.

## Superfícies

| Superfície | Host sugerido | Acesso | Responsabilidade |
|---|---|---|---|
| KORE Store | `www.seudominio.com` | Público | Catálogo, filtros, produto, disponibilidade e solicitação de orçamento via WhatsApp. |
| KORE Admin | `admin.seudominio.com` | Cloudflare Access | Fornecedores, produtos, cotações, estoque próprio, vendas e NF-e existente. |

`KORE_STORE_HOST` e `KORE_ADMIN_HOST` comparam o hostname exato. O host público é encaminhado sem identidade e não recebe rotas ou shell administrativos. O host admin é validado pelo adaptador Cloudflare; o adaptador substitui o header interno de identidade depois de validar a identidade do runtime ou o JWT Access. Com os hosts configurados, nomes diferentes são negados. Configure Access no hostname administrativo e não no hostname público.

Se nenhum hostname for configurado, o adaptador mantém o modo legado, que exige Access para todo o Worker. Isso evita publicar por engano rotas privadas como públicas, mas a loja não ficará acessível publicamente até configurar os dois hosts.

## Rotas relevantes

- Store: `GET /`, `/produto/:slug`, `/politica-de-privacidade`, `/robots.txt`, `/sitemap.xml`.
- API pública somente leitura: `GET /api/store/catalog`, `/api/store/motorcycles`, `/api/store/products/:slug`, `/api/store/images/:key`.
- Admin: `/admin`; APIs já existentes `/api/workspace`, `/api/history`, `/api/imports`, `/api/invoices`; imagem `/api/product-image`.

A loja usa filtros SQL parametrizados, paginação de 24 registros e dados exclusivamente de produtos ativos e publicados. A resposta pública não contém owner, fornecedor, custo de compra ou número do estoque do fornecedor. A disponibilidade de fornecedor exige dado do dia; é identificada como informada e pede confirmação. O estoque próprio aparece como “Em estoque”, sem expor a quantidade.

## Owner comercial

Os dados live existentes continuam associados ao owner calculado pela identidade Cloudflare. A resposta privada `/api/workspace` inclui `storeOwner` para configurar `KORE_STORE_OWNER` no Worker. Isso aponta a loja para um workspace live existente e não migra registros. Administradores Access diferentes continuam com owners diferentes; para uma empresa com mais de um administrador, planeje e valide uma migração para uma identidade comercial compartilhada antes de permitir escrita por várias contas.

## Imagens e cache

O Worker valida assinatura de JPEG, PNG ou WebP, tipo declarado e limite de 3 MB. A chave é gerada pelo servidor e a extensão vem dos bytes detectados. A interface tenta reduzir a imagem para WebP e 1800 px. O binding R2 permanece privado: a rota pública só serve a chave referenciada por um produto ativo e publicado. Desenvolvimento usa arquivos em `.local/product-images/`.

APIs de catálogo usam cache público de 30 segundos; imagens usam chave imutável. Painel, APIs administrativas e respostas de Access são `no-store`. O cache público não contém dados pessoais ou administrativos.

## Segurança e limites

Não há CORS aberto. A CSP permite scripts, fontes, estilos e imagens do próprio Worker. Host administrativo recebe `noindex`; `robots.txt` não substitui Access. O backend atual ainda não tem RBAC, rate limit de domínio, trilha geral de auditoria ou autenticação de consumidor.

Workers têm limite de memória de 128 MB; D1 tem limite de 10 GB no plano pago e consultas devem usar índices e resultados limitados. O catálogo usa páginas pequenas. O painel legado ainda carrega algumas coleções completas. Consulte [limites de Workers](https://developers.cloudflare.com/workers/platform/limits/) e [limites de D1](https://developers.cloudflare.com/d1/platform/limits/) antes de aumentar importações ou relatórios.

A galeria preserva a capa no cadastro de produto e relaciona fotos adicionais ao mesmo owner. A loja usa o mesmo conjunto de estilos do painel para tipografia, cabeçalho, controles e cores. O banner é ilustrativo. As imagens dos produtos exibidos vêm do catálogo cadastrado.
