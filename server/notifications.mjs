import { revealSensitive } from './data-protection.mjs';
import { maskEmail } from './security.mjs';

const PRIVATE_PREVIEW = 'Conteúdo omitido por segurança e privacidade.';

function sanitizeStoredText(value, maxLength = 180) {
  return String(value ?? '')
    .replace(/https?:\/\/\S+/gi, '[URL removida]')
    .replace(/(?:\btoken|password|senha|secret|authorization|bearer|code|reset|verify)\s*[=:?&]\s*[^\s&]+/gi, '[credencial removida]')
    .replace(/\b\d{3}[.\s-]?\d{3}[.\s-]?\d{3}[-.\s]?\d{2}\b/g, '[CPF removido]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[e-mail removido]')
    .replace(/\b(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?9?\d{4}[-\s]?\d{4}\b/g, '[telefone removido]')
    .slice(0, maxLength);
}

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
  const maskedRecipient = channel === 'email' ? maskEmail(recipient) : String(recipient).slice(-4).padStart(String(recipient).length, '*');
  await db.prepare(
    `INSERT INTO notifications (id, owner, channel, template, recipient, subject, body_preview, status, attempts, idempotency_key, error_message, reference_type, reference_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, '', ?, ?, ?) ON CONFLICT (idempotency_key) DO NOTHING`,
  ).bind(notifId, owner, channel, template, maskedRecipient, sanitizeStoredText(rendered.subject), PRIVATE_PREVIEW,
    dedupKey, referenceType, referenceId, now).run();

  const row = await db.prepare('SELECT id, status, attempts, processing_until, next_attempt_at FROM notifications WHERE idempotency_key = ?')
    .bind(dedupKey).first();
  if (!row) return { ok: false, status: 'failed' };
  if (['sent', 'skipped_sandbox'].includes(row.status) || Number(row.attempts) >= 3) {
    return { ok: row.status !== 'failed', id: row.id, deduplicated: true, status: row.status };
  }
  if ((row.processing_until && row.processing_until > now) || (row.next_attempt_at && row.next_attempt_at > now)) {
    return { ok: true, id: row.id, deduplicated: true, status: 'pending' };
  }

  const claimToken = crypto.randomUUID();
  const processingUntil = new Date(Date.now() + 60_000).toISOString();
  const claim = await db.prepare(
    `UPDATE notifications SET processing_token = ?, processing_until = ?
     WHERE id = ? AND status IN ('pending', 'failed') AND attempts < 3
       AND (processing_until IS NULL OR processing_until <= ?)
       AND (next_attempt_at IS NULL OR next_attempt_at <= ?)`,
  ).bind(claimToken, processingUntil, row.id, now, now).run();
  if (!claim.meta.changes) return { ok: true, id: row.id, deduplicated: true, status: 'pending' };

  let status = 'skipped_sandbox';
  let errorMessage = '';
  let sentAt = null;
  let nextAttemptAt = null;
  const config = notificationConfigured(env);

  if (!isDemo && channel === 'email' && config.configured && env.KORE_ENV !== 'test') {
    try {
      if (config.provider === 'resend') {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + env.RESEND_API_KEY,
            'Idempotency-Key': row.id,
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
      // Provider exceptions can contain request URLs, addresses, or response data.
      // Keep only an operational marker; never persist the exception text.
      errorMessage = 'Falha no envio pelo provedor de e-mail.';
    }
  }

  const attempts = Number(row.attempts) + (status === 'sent' || status === 'failed' ? 1 : 0);
  if (status === 'failed' && attempts < 3) nextAttemptAt = new Date(Date.now() + 60_000 * (2 ** (attempts - 1))).toISOString();
  await db.prepare(
    `UPDATE notifications SET status = ?, attempts = ?, error_message = ?, sent_at = ?, next_attempt_at = ?, processing_token = NULL, processing_until = NULL
     WHERE id = ? AND processing_token = ?`,
  ).bind(status, attempts, errorMessage, sentAt, nextAttemptAt, row.id, claimToken).run();

  return { ok: status !== 'failed', id: row.id, status, attempts, retryAfter: nextAttemptAt };
}

// Only reconstruct current commercial events. Never replay password or verification links.
export async function retryOrderMail(db, env, owner) {
  if (!notificationConfigured(env).configured || env.KORE_ENV === 'test') return 0;
  const now = new Date().toISOString();
  const { results } = await db.prepare(`
    SELECT n.idempotency_key,n.template,o.id,o.number,o.customer_email,o.customer_name,o.total
    FROM notifications n JOIN orders o ON o.owner=n.owner AND o.id=n.reference_id
    WHERE n.owner=? AND n.channel='email' AND n.reference_type='order' AND o.customer_email<>''
      AND n.status IN ('failed','pending') AND n.attempts<3
      AND (n.processing_until IS NULL OR n.processing_until<=?)
      AND (n.next_attempt_at IS NULL OR n.next_attempt_at<=?)
      AND CASE n.template
        WHEN 'order_received' THEN o.order_status='pending_payment'
        WHEN 'awaiting_confirmation' THEN o.order_status='awaiting_confirmation'
        WHEN 'payment_confirmed' THEN o.order_status='confirmed' AND o.payment_status='paid'
        WHEN 'payment_expired' THEN o.payment_status='expired'
        WHEN 'order_preparing' THEN o.order_status='preparing'
        WHEN 'order_shipped' THEN o.order_status='shipped'
        WHEN 'order_delivered' THEN o.order_status='delivered'
        WHEN 'order_cancelled' THEN o.order_status='cancelled'
        WHEN 'invoice_available' THEN o.fiscal_status='authorized'
        ELSE 0 END
    ORDER BY n.created_at LIMIT 10`).bind(owner,now,now).all();
  let sent = 0;
  for (const row of results) {
    try {
      const name = await revealSensitive(env, 'order:' + owner + ':' + row.id + ':customer_name', row.customer_name);
      const data = { name, orderNumber: row.number,
        totalFormatted: (row.total/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}) };
      if (row.template === 'order_shipped') {
        const shipment = await db.prepare('SELECT carrier,tracking_code AS trackingCode FROM shipments WHERE owner=? AND order_id=? AND id=?')
          .bind(owner,row.id,row.idempotency_key.split(':')[1] || '').first();
        Object.assign(data, shipment);
      }
      const result = await sendNotification(db,env,{ owner, template: row.template, recipient: row.customer_email,
        data, referenceType:'order', referenceId:row.id, idempotencyKey:row.idempotency_key });
      if (result.status === 'sent' && !result.deduplicated) sent++;
    } catch (error) { console.error('KORE retry email', error.name); }
  }
  return sent;
}
