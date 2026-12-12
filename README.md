# KORE · SupplyFlow

Consulte primeiro a [validação local de 12/12/2026](docs/VALIDACAO_LOCAL.md) para os resultados atuais, instruções e pendências de homologação.

KORE é uma aplicação comercial para uma empresa de motopeças. Reúne loja pública, painel administrativo, fornecedores, catálogo, compatibilidade por motocicleta, importação de preços, estoque, contas de consumidores, carrinho, checkout, pedidos, pagamentos, conciliação, emissão fiscal, logística e notificações.

O código contém esses fluxos, mas as integrações externas ainda precisam de credenciais e homologação. O estado desta entrega e os bloqueios estão em [docs/PROJECT_AUDIT.md](docs/PROJECT_AUDIT.md) e [docs/PRODUCTION_CHECKLIST.md](docs/PRODUCTION_CHECKLIST.md). A aplicação não foi publicada nem recebeu cobranças ou emitiu documentos fiscais reais.

## Executar localmente

Requer Node.js 22.13 ou superior.

```sh
npm ci
npm run build
npm run check
npm run dev
```

A loja local abre em `http://127.0.0.1:4173/` e o painel em `/admin`. O servidor local usa SQLite, imagens e uma chave de proteção de dados em `.local/`, diretório ignorado pelo Git. Para um banco descartável, use `npm run dev -- --state-dir .local/smoke` e remova esse diretório ao terminar.

`npm run check` usa SQLite temporário e integrações simuladas; não envia e-mails nem faz chamadas comerciais reais. O build deve existir antes do comando. `npm run diagnose` verifica configuração sem imprimir segredos e não comprova conectividade ou homologação.

## Fluxos disponíveis

- Loja com busca, filtros, compatibilidade cadastrada, galeria, carrinho e conta de consumidor.
- Pedidos com vários itens, reserva de estoque próprio e confirmação operacional de disponibilidade de fornecedor.
- Mercado Pago e Asaas no código; sandbox e produção precisam ser configurados e validados separadamente.
- Webhooks autenticados e reconciliação financeira periódica configurada no build comercial.
- Rascunhos e operação Focus NFe; credenciais, regras fiscais e autorização contábil são externas.
- Cotação Melhor Envio quando houver credencial e dimensões/peso confiáveis; retirada e frete fixo podem ser configurados. Sem frete confirmado, o checkout impede a cobrança.
- Resend ou MailChannels para e-mail, e link `wa.me` para atendimento por WhatsApp.

Veja [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) para distinguir código implementado de serviço homologado.

## Implantação

O build padrão produz uma demonstração pública isolada. Para gerar o Worker comercial, configure variáveis de build e execute o procedimento de [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Esse guia inclui D1, R2, Cloudflare Access, MFA, chaves de criptografia, secrets, Cron, migração, backup e homologação. Nenhum secret real deve ser commitado.

## Documentação

- [Arquitetura](docs/ARCHITECTURE.md) · [Banco e migrações](docs/DATABASE.md) · [Ambiente](docs/ENVIRONMENT.md)
- [Segurança](docs/SECURITY.md) · [Privacidade](docs/PRIVACY.md) · [Testes](docs/TESTING.md)
- [Operação do cliente](docs/HANDOVER.md) · [Operação técnica](docs/OPERATIONS.md) · [Incidentes](docs/INCIDENT_RESPONSE.md)
- [Checklist de produção](docs/PRODUCTION_CHECKLIST.md) · [Relatório desta entrega](docs/RELEASE_REPORT.md) · [Roadmap](docs/ROADMAP.md)
