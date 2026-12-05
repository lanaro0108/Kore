# Auditoria do projeto KORE

## Estado inicial

Auditoria feita antes das mudanças desta fase. O checkout estava limpo em `main`, alinhado a `origin/main`. A árvore real contém os módulos React, Worker, D1/SQLite, importação de planilhas e NF-e listados no README. Não havia frontend público de loja, cadastro de compatibilidade, catálogo público nem gerenciamento de imagens.

### Arquitetura e fluxos existentes

- Frontend: React 19 com uma aplicação administrativa, arquivos JSX por tela, CSS próprio, ícones Lucide e estado carregado por `/api/workspace`. A navegação usa hash no painel.
- Backend: Worker modular com `server/api.mjs`, operações D1 parametrizadas, migrações SQL e um adaptador de desenvolvimento com SQLite local. `server/cloudflare.mjs` valida Cloudflare Access por identidade do runtime ou JWT assinado.
- Identidade: as rotas administrativas exigem `oai-authenticated-user-id`; em produção o Worker Cloudflare substitui esse header depois de validar a identidade. O owner é serializado com a identidade individual e o ambiente. Não há papéis ou permissões por função.
- Demonstração: usa owner separado, dados fictícios e API local isolada; a implantação pública de demonstração não liga D1.
- Dados: fornecedores e produtos são escopados por `owner`; cotações vinculam produto e fornecedor; vendas existentes têm um item; preços, custo, frete e taxas ficam em centavos. As migrações `0000`–`0002` criam a base, NF-e e importações.
- Integrações: importação manual de CSV/XLSX (até 500 linhas, 2 MB), cotações idempotentes e associação de códigos. A NF-e Focus NFe suporta rascunho, envio, consulta e download, com configuração de produção por segredo.
- Deploy: o build esbuild gera `dist/server/wrangler.json`. O caminho de produção usa D1 e Access; o caminho padrão gera demonstração pública.

### Funcionalidades reaproveitadas

Painel, cadastro de fornecedor e produto, cotações/histórico, vendas de um item, relatório diário, importação, associação de SKU do fornecedor, NF-e, SQL parametrizado, demonstração separada, identidade KORE, componentes e estilos existentes.

### Riscos encontrados

| Gravidade | Diagnóstico | Tratamento nesta fase |
|---|---|---|
| Alta | O owner atual é individual. Administradores diferentes podem ver catálogos e dados separados para a mesma empresa. | Preservado para não mover dados sem identificar o workspace correto. A loja aponta explicitamente para um owner live. Uma migração de identidade comercial compartilhada continua pendente se houver mais de um administrador. |
| Alta | O campo `prices.stock` é informação do fornecedor, não estoque próprio. | Campo novo `products.own_stock`; a loja não mostra a quantidade do fornecedor e identifica sua disponibilidade como informada e sujeita a confirmação. |
| Alta | Access é a barreira administrativa e o backend não tem RBAC; uma identidade autorizada tem as operações do workspace. | A separação por hostname fica no Worker e as APIs administrativas permanecem no host protegido. MFA e política de menor privilégio ainda dependem da configuração Access da empresa. |
| Alta | Vendas e NF-e suportam um único produto por venda. | Preservado. Pedidos com múltiplos itens permanecem na fase transacional/fiscal futura. |
| Média | O relatório administrativo carrega coleções sem paginação para algumas consultas. | O catálogo público novo usa paginação de 24 itens e índices. A paginação do painel existente é local e pode exigir evolução quando o histórico crescer. |
| Média | Não havia backup/recuperação operacional documentado nem teste de navegador. | Procedimentos documentados; teste visual ainda depende de navegador disponível e validação da loja real. |
| Média | Não há integração de entrada por WhatsApp, e-mail ou download automático de catálogo do fornecedor. | Importador CSV/XLSX agora memoriza mapeamento por fornecedor. A automação de entrada via WhatsApp exige conta, webhook e credenciais comerciais e não foi ativada. |
| Baixa | Não há suite de teste visual ou E2E de navegador no repositório. | `scripts/check.mjs` foi ampliado para testar API, isolamento, publicação, fitment e imagens com SQLite local. |

### Dados simulados e dados reais

`server/demo.mjs` e `shared/moto-demo.mjs` geram dados fictícios somente para demonstração/testes. No ambiente comercial, a loja lê registros reais do D1 do owner configurado. A compatibilidade publicada é a que um administrador cadastrou; a aplicação não consulta nem raspa catálogos externos.

### Dependências e segurança

Dependências diretas: React/React DOM, esbuild, `jose`, `sql.js`, Lucide, PapaParse, read-excel-file e fontes. `npm ci` instalou o lockfile e o audit retornou zero vulnerabilidades na linha de base. Inputs administrativos usam validação e SQL parametrizado. Não há rate limit de aplicação, trilha geral de auditoria, CSRF token ou RBAC. Access, cookies e proteção de borda precisam ser configurados na conta Cloudflare.

### NF-e e fluxos fiscais

O fluxo usa venda existente com um item e dados fiscais fornecidos no formulário. Homologação é o padrão; emissão real depende de credenciais, certificado, configuração tributária e aprovação contábil/comercial. `scripts/check.mjs` substitui o `fetch` do provedor por respostas simuladas; não emite nota real.

### Resultado dos testes iniciais

- `npm ci`: passou após permitir o acesso ao registry; 30 pacotes adicionados, 0 vulnerabilidades reportadas.
- `npm run build`: passou após permitir o processo auxiliar do esbuild, bloqueado pelo sandbox na primeira tentativa.
- `npm run check`: passou. Cobria catálogo de demonstração, CSV, importação idempotente, cotação ausente, isolamento por owner e Focus NFe simulada.
- Node encontrado: `v26.14.0`; o projeto declara `>=22.13.0`.
- Na verificação final, `npm run dev` abriu loja e painel e `/api/store/catalog` respondeu com HTTP 200 (catálogo vazio, como esperado sem produtos publicados). Não houve browser automatizado instalado/disponível; a revisão visual permanece pendente.

## Decisões incrementais

1. Manter React, Worker, D1 e SQL local; adicionar a loja como outro bundle e shell no mesmo monólito modular.
2. Manter hosts público e administrativo explícitos. A camada Cloudflare só encaminha o host público sem identidade; o host administrativo valida Access/JWT e injeta a identidade confiável.
3. Manter migração aditiva `0003_storefront.sql`; todos os produtos existentes iniciam como rascunho público, sem alterar preços, cotações, vendas ou notas.
4. Usar R2 privado por binding para imagens e armazenamento local em `.local/product-images/` no desenvolvimento.
5. Tratar dados de fornecedor como disponibilidade recente informada, não como estoque confirmado da KORE. A importação completa do dia também pode invalidar um item ausente.
6. Não habilitar pagamentos, checkout, conta de consumidor, emissão fiscal nova nem entrega nesta fase.

## Validação final desta entrega

- `npm ci`: concluído com 30 pacotes instalados e zero vulnerabilidades reportadas no audit inicial.
- `npm run build`: passou após as mudanças finais.
- `npm run check`: passou com as verificações ampliadas de catálogo, compatibilidade, publicação, imagens, disponibilidade, importação, isolamento e NF-e simulada.
- `npm run dev`: abriu `/` e `/admin`; `/api/store/catalog` respondeu HTTP 200 com total zero antes do cadastro de produtos publicados.
- `git diff --check`: passou. A revisão visual em navegador e os testes de integração remota seguem pendentes.

## Revisão do commit `06986d5`

O checkout inicial estava em `ae8f8a2` e limpo. Seus testes existentes passaram antes da atualização. O checkout foi atualizado por fast-forward para a `main` do GitHub em `06986d5`, que já continha a primeira implementação da Fase 1. A estrutura atual inclui `client/storefront.jsx`, `server/store.mjs` e `0003_storefront.sql`. No painel local, o SQLite é `node:sqlite`; `sql.js` é usado na demonstração dentro do navegador.

| Gravidade | Achado na revisão | Correção |
|---|---|---|
| Alta | A imagem de um item despublicado podia continuar no cache por um ano. | O Worker consulta o estado de publicação a cada leitura da imagem e envia `no-store`. Se a versão antiga tiver sido publicada, limpe o cache de imagens no Cloudflare durante a troca. |
| Alta | Um owner de demonstração podia ser configurado como fonte do catálogo hospedado. | O catálogo hospedado aceita exclusivamente owner live. O catálogo fictício passa seu contexto explicitamente no navegador. |
| Média | Metadados genéricos eram substituídos antes de renderizar os dados do produto. Ambientes de demonstração e homologação podiam ser indexados. | Metadados, dados estruturados e conteúdo inicial do produto são gerados juntos. Indexação exige origem HTTPS canônica e ativação explícita. |
| Média | A repetição de um cadastro com OEMs ou aplicações podia falhar ao tentar inserir novamente as relações. | A criação usa o identificador da requisição e uma transação. Cadastros já concluídos podem ser repetidos sem alterar o produto. |
| Média | Uma única imagem limitava a apresentação da peça. | A foto principal permanece compatível com os cadastros anteriores. A migração `0004_store_merchandising.sql` adiciona galeria e destaques. |
| Média | Faltava validação do fluxo completo da loja em um navegador. | A lista de validação está em [TESTING.md](TESTING.md). |

`npm ci`, `npm run build` e `npm run check` passaram na linha de base `ae8f8a2` e na versão `06986d5` antes das mudanças desta revisão. `npm audit` encontrou zero vulnerabilidades conhecidas no lockfile consultado. Access, D1, R2, WhatsApp e Focus NFe com configurações comerciais exigem homologação externa.
