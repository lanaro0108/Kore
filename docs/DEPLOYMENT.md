# Implantação da loja KORE

Este procedimento publica a Fase 1 em Cloudflare Workers, usando D1 para os dados e, opcionalmente, R2 para imagens. Ele não cria recursos na conta nem executa publicação. Faça a primeira implantação em um ambiente de homologação.

## 1. Preparar Cloudflare

1. Crie ou escolha um banco D1 e anote o UUID. O banco de produção precisa ser o mesmo banco cuja área administrativa será usada para cadastrar os produtos.
2. Escolha dois hostnames HTTPS no mesmo Worker: um público para a loja (por exemplo, `loja.exemplo.com`) e outro para o painel (por exemplo, `admin.exemplo.com`). Configure `KORE_STORE_HOST` e `KORE_ADMIN_HOST` com os hostnames exatos, sem protocolo ou caminho.
3. Configure Cloudflare Access para proteger o hostname administrativo e permita somente as pessoas autorizadas, com MFA. O hostname público da loja não deve exigir login. Ambos devem ser encaminhados ao Worker correto.
4. Crie um bucket R2 privado se quiser habilitar imagens. Não habilite acesso público direto ao bucket.

## 2. Construir o Worker de produção

Instale as dependências e gere a configuração de produção com o mesmo ID/nome de D1 que será usado na migração:

```sh
npm ci
```

No Bash, ajuste os valores para o ambiente de homologação antes do build:

```bash
export KORE_PUBLIC_DEMO=0
export KORE_D1_DATABASE_ID='UUID-DO-D1'
export KORE_D1_DATABASE_NAME='supplyflow'
export KORE_WORKER_NAME='kore-supplyflow'
export KORE_IMAGES_BUCKET='kore-product-images'
npm run build
```

Crie o bucket no painel Cloudflare ou com `npx wrangler r2 bucket create kore-product-images`, defina `KORE_IMAGES_BUCKET` com o nome exato e rode o build novamente. O arquivo `dist/server/wrangler.json` deve conter o binding `PRODUCT_IMAGES` para esse bucket. Para um ambiente sem fotos, omita `KORE_IMAGES_BUCKET`.

Confira `dist/server/wrangler.json` antes de continuar: `main` deve ser `cloudflare.js`, o nome deve identificar o Worker pretendido, o UUID D1 deve ser o correto e o binding R2 deve aparecer se imagens foram habilitadas. Não migre nem publique com o UUID zerado de configuração local.

## 3. Aplicar as migrações

Com Wrangler autenticado na conta pretendida, aplique as migrações no banco remoto:

```sh
npx wrangler d1 export supplyflow --remote --output kore-backup.sql --config dist/server/wrangler.json
npx wrangler d1 migrations apply supplyflow --remote --config dist/server/wrangler.json
```

Guarde a exportação em local protegido e fora do Git. Use o mesmo nome de banco definido em `KORE_D1_DATABASE_NAME`. Faça backup conforme a política da empresa e confira que as migrações `0000`–`0004` foram aplicadas ao banco certo. As migrações da loja são aditivas; os produtos existentes começam como rascunho e não aparecem na loja até serem publicados no painel.

## 4. Configurar variáveis do Worker

Configure em **Settings → Variables and Secrets** do Worker:

| Variável | Valor |
|---|---|
| `KORE_STORE_HOST` | Host público exato, como `loja.exemplo.com` |
| `KORE_ADMIN_HOST` | Host administrativo exato, como `admin.exemplo.com` |
| `KORE_STORE_ORIGIN` | URL canônica HTTPS da loja, sem `/` no final, como `https://loja.exemplo.com` |
| `KORE_STORE_INDEX` | `0` ou ausente em homologação. Use `1` somente no domínio público de produção depois da aprovação. |
| `KORE_STORE_OWNER` | String JSON copiada da propriedade `storeOwner` da resposta privada `GET /api/workspace?mode=live` no painel do owner live escolhido |
| `KORE_WHATSAPP_PHONE` | Número comercial internacional, com DDI e DDD; pode incluir `+` e separadores |

`KORE_STORE_OWNER` aponta a loja para um workspace live existente; não consolida owners nem move dados. Confirme pelo painel e pela equipe que escolheu o workspace correto. Se cada administrador Access tiver uma identidade diferente, os workspaces atuais continuarão separados; antes de escrita por várias contas, defina uma identidade comercial compartilhada e planeje a migração.

Mantenha os segredos já usados pela NF-e apenas como secrets do Worker. Esta fase não precisa de segredo para enviar uma mensagem WhatsApp: o botão abre `wa.me` e a pessoa confirma o envio no próprio aplicativo.

## 5. Publicar e validar

Depois de confirmar hostnames, D1, Access, owner, variáveis e bucket, publique:

```sh
npx wrangler deploy --config dist/server/wrangler.json
```

Verifique em janela anônima que a loja pública abre sem login, que `/api/store/catalog` e um produto publicado respondem corretamente, e que um produto em rascunho retorna 404. No host administrativo, teste o login Access, cadastre um produto de homologação, publique-o, confira imagem e compatibilidade e depois remova os dados de teste conforme o procedimento da empresa. O painel e as APIs administrativas devem retornar erro sem identidade Access. Em homologação, confira o bloqueio de indexação no `robots.txt` e a resposta 404 do sitemap. Após aprovar a produção e ativar `KORE_STORE_INDEX=1`, confira que o sitemap lista somente produtos publicados no domínio canônico. Se uma versão anterior com imagens em cache foi implantada, limpe o cache de URLs `/api/store/images/` no Cloudflare. Confirme as duas políticas antes de direcionar tráfego comercial.

## Desenvolvimento local

`npm run dev` gera o build local e abre a loja em `http://127.0.0.1:4173/` e o painel em `/admin`. Usa SQLite e arquivos de imagem em `.local/`, separados de D1/R2. Para testar sem tocar no SQLite atual, use `npm run dev -- --state-dir /caminho/isolado`. Para mostrar o botão de WhatsApp localmente, defina `KORE_WHATSAPP_PHONE` antes de iniciar o servidor.

## Voltar atrás

O deploy de Worker pode ser revertido para uma versão anterior no painel Cloudflare. A migração D1 não deve ser revertida por remoção manual de colunas/tabelas: faça backup e planeje uma migração corretiva. Os novos campos não são necessários para ler os registros antigos, mas a versão da loja depende das migrações `0003` e `0004`. Ao restaurar uma versão, verifique o acesso às fotos correspondentes no R2.

## GPT Sites

`.openai/hosting.json` identifica o projeto Sites e seu binding D1. O manifesto declara `r2: null`. Para validar publicação no Sites é necessário acesso ao projeto, ao ambiente de homologação e aos bindings efetivos. Os comandos Wrangler acima se referem ao caminho Cloudflare Workers e não alteram a publicação do Sites.
