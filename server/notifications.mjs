import { maskEmail } from './security.mjs';

function escapeText(value) {
  return String(value ?? '').replace(/[<>]/g, '');
}

const TEMPLATES = {
  welcome: ({ name, verifyUrl }) => ({
    subject: 'Bem-vindo à KORE Motopeças — confirme seu e-mail',
    text: `Olá, ${escapeText(name)}.\n\nSua conta na KORE Motopeças foi criada.\n${verifyUrl ? `Confirme seu e-mail acessando: ${verifyUrl}\n` : ''}\nSe não foi você quem solicitou, ignore esta mensagem.`,
  }),
  verify_email: ({ name, verifyUrl }) => ({
    subject: 'KORE Motopeças — verificação de e-mail',
    text: `Olá, ${escapeText(name)}.\n\nConfirme seu e-mail acessando o link: ${verifyUrl}\nO link expira em 24 horas.`,
  }),
  reset_password: ({ name, resetUrl }) => ({
    subject: 'KORE Motopeças — redefinição de senha',
    text: `Olá, ${escapeText(name)}.\n\nRecebemos um pedido para redefinir sua senha.\nAcesse: ${resetUrl}\nO link expira em 1 hora e pode ser usado apenas uma vez.`,
  }),
  order_received: ({ name, orderNumber, totalFormatted }) => ({
    subject: `Pedido ${escapeText(orderNumber)} recebido — KORE Motopeças`,
    text: `Olá, ${escapeText(name)}.\n\nRecebemos seu pedido ${escapeText(orderNumber)} no valor de ${totalFormatted}.\nVocê pode acompanhar o andamento na sua conta.`,
  }),
  awaiting_confirmation: ({ name, orderNumber }) => ({
    subject: `Pedido ${escapeText(orderNumber)} em confirmação de fornecedor — KORE Motopeças`,
    text: `Olá, ${escapeText(name)}.\n\nSeu pedido ${escapeText(orderNumber)} inclui item(ns) sob consulta de fornecedor. Nossa equipe confirmará a disponibilidade antes de liberar o pagamento.`,
  }),
  payment_confirmed: ({ name, orderNumber, totalFormatted }) => ({
    subject: `Pagamento confirmado · Pedido ${escapeText(orderNumber)} — KORE Motopeças`,
    text: `Olá, ${escapeText(name)}.\n\nO pagamento do pedido ${escapeText(orderNumber)} (${totalFormatted}) foi confirmado. Em breve iniciaremos a separação.`,
  }),
  payment_expired: ({ name, orderNumber }) => ({
    subject: `Pagamento expirado · Pedido ${escapeText(orderNumber)} — KORE Motopeças`,
    text: `Olá, ${escapeText(name)}.\n\nO prazo do pagamento do pedido ${escapeText(orderNumber)} expirou e a reserva de estoque foi liberada.`,
  }),
  order_preparing: ({ name, orderNumber }) => ({
    subject: `Pedido ${escapeText(orderNumber)} em separação — KORE Motopeças`,
    text: `Olá, ${escapeText(name)}.\n\nSeu pedido ${escapeText(orderNumber)} está em separação na nossa expedição.`,
  }),
  order_shipped: ({ name, orderNumber, carrier, trackingCode }) => ({
    subject: `Pedido ${escapeText(orderNumber)} enviado — KORE Motopeças`,
    text: `Olá, ${escapeText(name)}.\n\nSeu pedido ${escapeText(orderNumber)} foi enviado${carrier ? ` via ${escapeText(carrier)}` : ''}.${trackingCode ? ` Código de rastreio: ${escapeText(trackingCode)}.` : ''}`,
  }),
  order_delivered: ({ name, orderNumber }) => ({
    subject: `Pedido ${escapeText(orderNumber)} entregue — KORE Motopeças`,
    text: `Olá, ${escapeText(name)}.\n\nRegistramos a entrega do pedido ${escapeText(orderNumber)}. Obrigado por comprar com a KORE Motopeças.`,
  }),
  order_cancelled: ({ name, orderNumber, reason }) => ({
    subject: `Pedido ${escapeText(orderNumber)} cancelado — KORE Motopeças`,
    text: `Olá, ${escapeText(name)}.\n\nO pedido ${escapeText(orderNumber)} foi cancelado.${reason ? ` Motivo: ${escapeText(reason)}` : ''}`,
  }),
  invoice_available: ({ name, orderNumber, invoiceNumber }) => ({
    subject: `Nota fiscal disponível · Pedido ${escapeText(orderNumber)} — KORE Motopeças`,
    text: `Olá, ${escapeText(name)}.\n\nA NF-e${invoiceNumber ? ` nº ${escapeText(invoiceNumber)}` : ''} do pedido ${escapeText(orderNumber)} foi autorizada e está disponível na sua conta.`,
  }),
};

export function notificationConfigured(env) {
  if (env?.RESEND_API_KEY && env?.KORE_EMAIL_FROM) return { provider: 'resend', configured: true };
  if (env?.MAILCHANNELS_API_KEY && env?.KORE_EMAIL_FROM) return { provider: 'mailchannels', configured: true };
  return { provider: 'sandbox', configured: false };
}

export async function sendNotification(db, env, {
  owner,
  channel = 'email',
  template,
  recipient,
  data = {},
  referenceType = '',
  referenceId = '',
  idempotencyKey = null,
  isDemo = false,
}) {
  if (!db || !owner || !recipient) return { ok: false, skipped: true };
  const builder = TEMPLATES[template];
  if (!builder) throw new Error('Template de notificação desconhecido: ' + template);
  const rendered = builder(data);
  const now = new Date().toISOString();
  const notifId = 'ntf-' + crypto.randomUUID();
  const dedupKey = idempotencyKey || `${owner}:${channel}:${template}:${referenceId}:${notifId}`;

  const existing = idempotencyKey
    ? await db.prepare('SELECT id, status FROM notifications WHERE idempotency_key = ?').bind(dedupKey).first()
    : null;
  if (existing) return { ok: true, id: existing.id, deduplicated: true, status: existing.status };

  let status = 'skipped_sandbox';
  let errorMessage = '';
  let sentAt = null;
  const attempts = 1;
  const config = notificationConfigured(env);

  if (!isDemo && channel === 'email' && config.configured && env.KORE_ENV !== 'test') {
    try {
      if (config.provider === 'resend') {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + env.RESEND_API_KEY,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: env.KORE_EMAIL_FROM,
            to: [recipient],
            subject: rendered.subject,
            text: rendered.text,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw new Error('Resend HTTP ' + res.status);
        status = 'sent';
        sentAt = now;
      } else if (config.provider === 'mailchannels') {
        const res = await fetch('https://api.mailchannels.net/tx/v1/send', {
          method: 'POST',
          headers: {
            'X-Api-Key': env.MAILCHANNELS_API_KEY,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            personalizations: [{ to: [{ email: recipient }] }],
            from: { email: env.KORE_EMAIL_FROM, name: 'KORE Motopeças' },
            subject: rendered.subject,
            content: [{ type: 'text/plain', value: rendered.text }],
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw new Error('MailChannels HTTP ' + res.status);
        status = 'sent';
        sentAt = now;
      }
    } catch (error) {
      status = 'failed';
      errorMessage = String(error.message || 'Falha no envio').slice(0, 240);
    }
  }

  const maskedRecipient = channel === 'email' ? maskEmail(recipient) : String(recipient).slice(-4).padStart(String(recipient).length, '*');
  await db.prepare(
    `INSERT INTO notifications (id, owner, channel, template, recipient, subject, body_preview, status, attempts, idempotency_key, error_message, reference_type, reference_id, created_at, sent_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (idempotency_key) DO NOTHING`,
  ).bind(
    notifId,
    owner,
    channel,
    template,
    maskedRecipient,
    rendered.subject.slice(0, 180),
    rendered.text.slice(0, 500),
    status,
    attempts,
    dedupKey,
    errorMessage,
    referenceType,
    referenceId,
    now,
    sentAt,
  ).run();

  return { ok: status !== 'failed', id: notifId, status };
}
