import { id, InputError, str } from './input.mjs';
import { normalizeEmail, readJsonBody, verifySameOrigin } from './security.mjs';

export const ROLES = {
  owner: 'Proprietário',
  admin: 'Administrador',
  finance: 'Financeiro',
  operations: 'Operacional',
  support: 'Atendimento',
  viewer: 'Consulta',
};

const ROLE_PERMISSIONS = {
  owner: new Set(['*']),
  admin: new Set([
    'workspace.read', 'suppliers.write', 'products.write', 'stock.write', 'prices.write',
    'imports.write', 'orders.read', 'orders.write', 'payments.read', 'payments.write',
    'fiscal.read', 'fiscal.write', 'logistics.read', 'logistics.write', 'pricing.read',
    'pricing.write', 'customers.read', 'reports.export', 'audit.read', 'org.read',
  ]),
  finance: new Set([
    'workspace.read', 'orders.read', 'payments.read', 'payments.write', 'fiscal.read',
    'pricing.read', 'reports.export', 'audit.read', 'org.read',
  ]),
  operations: new Set([
    'workspace.read', 'suppliers.write', 'products.write', 'stock.write', 'prices.write',
    'imports.write', 'orders.read', 'orders.write', 'logistics.read', 'logistics.write',
    'pricing.read', 'fiscal.read', 'org.read',
  ]),
  support: new Set([
    'workspace.read', 'orders.read', 'orders.support', 'customers.read', 'fiscal.read',
    'logistics.read', 'org.read',
  ]),
  viewer: new Set([
    'workspace.read', 'orders.read', 'payments.read', 'fiscal.read', 'pricing.read',
    'logistics.read', 'org.read',
  ]),
};

export function hasPermission(role, permission) {
  const perms = ROLE_PERMISSIONS[role];
  if (!perms) return false;
  return perms.has('*') || perms.has(permission);
}

export function requirePermission(ctx, permission) {
  if (!ctx || !hasPermission(ctx.role, permission)) {
    throw new InputError('Seu perfil (' + (ROLES[ctx?.role] || 'sem acesso') + ') não tem permissão para esta ação.', 403);
  }
}

export function listPermissions(role) {
  return [...(ROLE_PERMISSIONS[role] || [])];
}

export async function recordAudit(db, ctx, action, resourceType, resourceId = '', details = {}, requestId = '') {
  if (!db || !ctx?.owner) return;
  try {
    await db.prepare(
      `INSERT INTO audit_logs (id, owner, actor_user_id, actor_identity, actor_role, action, resource_type, resource_id, details_json, request_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      'aud-' + crypto.randomUUID(),
      ctx.owner,
      ctx.userId || '',
      ctx.identity || '',
      ctx.role || '',
      String(action).slice(0, 80),
      String(resourceType).slice(0, 60),
      String(resourceId || '').slice(0, 120),
      JSON.stringify(details || {}).slice(0, 4000),
      String(requestId || '').slice(0, 100),
      new Date().toISOString(),
    ).run();
  } catch (error) {
    console.error('Audit log error', error.name);
  }
}

export async function resolveAdminContext(request, env, db, mode) {
  const identity = request.headers.get('oai-authenticated-user-id');
  if (!identity) throw new InputError('Entre com sua conta para abrir o painel.', 401);
  const email = (request.headers.get('oai-authenticated-user-email') || '').trim().toLowerCase();
  const displayName = (request.headers.get('oai-authenticated-user-name') || '').trim();
  const keys = { live: 'live', demo: 'demo-motos', 'demo-legacy': 'demo' };
  if (!Object.hasOwn(keys, mode)) throw new InputError('Ambiente inválido.');

  if (mode !== 'live') {
    return {
      mode,
      owner: JSON.stringify([identity, keys[mode]]),
      orgId: null,
      orgName: mode === 'demo' ? 'Demonstração KORE' : 'Demonstração anterior',
      userId: identity,
      identity,
      email,
      name: displayName || 'Operador Demo',
      role: 'owner',
      permissions: ['*'],
      isDemo: true,
    };
  }

  const now = new Date().toISOString();
  let user = await db.prepare('SELECT id, identity, email, name, status FROM admin_users WHERE identity = ?').bind(identity).first();
  if (!user) {
    const userId = 'usr-' + crypto.randomUUID();
    await db.prepare(
      `INSERT INTO admin_users (id, identity, email, name, status, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?) ON CONFLICT (identity) DO NOTHING`,
    ).bind(userId, identity, email, displayName, now, now).run();
    user = await db.prepare('SELECT id, identity, email, name, status FROM admin_users WHERE identity = ?').bind(identity).first();
  } else {
    await db.prepare(
      `UPDATE admin_users SET last_seen_at = ?, email = CASE WHEN ? <> '' THEN ? ELSE email END,
       name = CASE WHEN ? <> '' THEN ? ELSE name END WHERE id = ?`,
    ).bind(now, email, email, displayName, displayName, user.id).run();
  }
  if (!user || user.status !== 'active') {
    throw new InputError('Sua conta administrativa está desativada.', 403);
  }

  let membership = await db.prepare(
    `SELECT m.org_id AS orgId, m.role, m.status, o.name AS orgName, o.workspace_owner AS workspaceOwner,
            o.document, o.email AS orgEmail, o.phone AS orgPhone, o.settings_json AS settingsJson
     FROM org_members m JOIN organizations o ON o.id = m.org_id
     WHERE m.user_id = ? AND m.status = 'active'
     ORDER BY o.is_primary DESC, m.created_at ASC LIMIT 1`,
  ).bind(user.id).first();

  if (!membership) {
    const invite = await db.prepare(
      `SELECT id, org_id AS orgId, role FROM org_invites
       WHERE status = 'pending' AND (identity = ? OR (? <> '' AND LOWER(email) = ?))
       ORDER BY created_at DESC LIMIT 1`,
    ).bind(identity, email, email).first();

    if (invite) {
      await db.batch([
        db.prepare(
          `INSERT INTO org_members (org_id, user_id, role, status, invited_by, created_at, updated_at)
           VALUES (?, ?, ?, 'active', 'invite', ?, ?)
           ON CONFLICT (org_id, user_id) DO UPDATE SET role = excluded.role, status = 'active', updated_at = excluded.updated_at`,
        ).bind(invite.orgId, user.id, invite.role, now, now),
        db.prepare(`UPDATE org_invites SET status = 'accepted', accepted_at = ? WHERE id = ?`).bind(now, invite.id),
      ]);
      membership = await db.prepare(
        `SELECT m.org_id AS orgId, m.role, m.status, o.name AS orgName, o.workspace_owner AS workspaceOwner,
                o.document, o.email AS orgEmail, o.phone AS orgPhone, o.settings_json AS settingsJson
         FROM org_members m JOIN organizations o ON o.id = m.org_id
         WHERE m.user_id = ? AND m.org_id = ? AND m.status = 'active'`,
      ).bind(user.id, invite.orgId).first();
    }
  }

  if (!membership) {
    const existingPrimary = await db.prepare('SELECT id, workspace_owner AS workspaceOwner FROM organizations WHERE is_primary = 1 LIMIT 1').first();
    const disabledMembership = await db.prepare('SELECT 1 FROM org_members WHERE user_id = ? AND status = \'inactive\'').bind(user.id).first();
    if (disabledMembership) {
      throw new InputError('Seu acesso a este workspace foi desativado.', 403);
    }
    if (existingPrimary) {
      throw new InputError('Acesso restrito ao workspace comercial. Solicite um convite ao proprietário.', 403);
    }
    const configuredOwner = typeof env.KORE_STORE_OWNER === 'string' && env.KORE_STORE_OWNER.includes('"live"')
      ? env.KORE_STORE_OWNER : JSON.stringify([identity, 'live']);
    const ownWorkspaceOwner = JSON.stringify([identity, 'live']);
    const existingOwnData = await db.prepare('SELECT 1 FROM workspaces WHERE owner = ?').bind(ownWorkspaceOwner).first();
    const chosenOwner = existingOwnData ? ownWorkspaceOwner : configuredOwner;
    const orgId = 'org-kore-live';
    await db.batch([
      db.prepare(
        `INSERT INTO organizations (id, name, slug, workspace_owner, is_primary, created_at, updated_at)
         VALUES (?, 'KORE Motopeças', 'kore', ?, 1, ?, ?) ON CONFLICT (id) DO NOTHING`,
      ).bind(orgId, chosenOwner, now, now),
      db.prepare(
        `INSERT INTO org_members (org_id, user_id, role, status, invited_by, created_at, updated_at)
         VALUES (?, ?, 'owner', 'active', 'bootstrap', ?, ?) ON CONFLICT (org_id, user_id) DO NOTHING`,
      ).bind(orgId, user.id, now, now),
      db.prepare('INSERT OR IGNORE INTO workspaces (owner, initialized_at) VALUES (?, ?)').bind(chosenOwner, now),
    ]);
    membership = await db.prepare(
      `SELECT m.org_id AS orgId, m.role, m.status, o.name AS orgName, o.workspace_owner AS workspaceOwner,
              o.document, o.email AS orgEmail, o.phone AS orgPhone, o.settings_json AS settingsJson
       FROM org_members m JOIN organizations o ON o.id = m.org_id
       WHERE m.user_id = ? AND m.org_id = ?`,
    ).bind(user.id, orgId).first();
  }

  return {
    mode,
    owner: membership.workspaceOwner,
    orgId: membership.orgId,
    orgName: membership.orgName,
    orgDocument: membership.document,
    orgEmail: membership.orgEmail,
    orgPhone: membership.orgPhone,
    orgSettings: JSON.parse(membership.settingsJson || '{}'),
    userId: user.id,
    identity: user.identity,
    email: user.email,
    name: user.name || user.email || user.identity,
    role: membership.role,
    permissions: listPermissions(membership.role),
    isDemo: false,
  };
}

export async function handleOrgAdmin(request, db, ctx) {
  if (ctx.isDemo) {
    return Response.json({
      organization: { id: 'demo', name: 'Demonstração KORE', role: 'owner', members: [], invites: [], auditLogs: [] },
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  const noStore = { 'Cache-Control': 'private, no-store' };
  const url = new URL(request.url);

  if (request.method === 'GET') {
    requirePermission(ctx, 'org.read');
    const [members, invites, audits] = await db.batch([
      db.prepare(
        `SELECT m.user_id AS userId, u.identity, u.email, u.name, m.role, m.status, m.created_at AS createdAt, u.last_seen_at AS lastSeenAt
         FROM org_members m JOIN admin_users u ON u.id = m.user_id
         WHERE m.org_id = ? ORDER BY m.created_at ASC`,
      ).bind(ctx.orgId),
      db.prepare(
        `SELECT id, email, identity, role, status, created_at AS createdAt
         FROM org_invites WHERE org_id = ? AND status = 'pending' ORDER BY created_at DESC`,
      ).bind(ctx.orgId),
      hasPermission(ctx.role, 'audit.read')
        ? db.prepare(
          `SELECT id, actor_identity AS actorIdentity, actor_role AS actorRole, action, resource_type AS resourceType,
                  resource_id AS resourceId, details_json AS detailsJson, created_at AS createdAt
           FROM audit_logs WHERE owner = ? ORDER BY created_at DESC LIMIT 100`,
        ).bind(ctx.owner)
        : db.prepare('SELECT 1 WHERE 0'),
    ]);
    return Response.json({
      organization: {
        id: ctx.orgId,
        name: ctx.orgName,
        document: ctx.orgDocument,
        email: ctx.orgEmail,
        phone: ctx.orgPhone,
        settings: ctx.orgSettings,
        workspaceOwner: ctx.owner,
      },
      currentUser: { userId: ctx.userId, identity: ctx.identity, email: ctx.email, name: ctx.name, role: ctx.role },
      members: members.results,
      invites: invites.results,
      auditLogs: audits.results,
      roles: ROLES,
    }, { headers: noStore });
  }

  if (request.method !== 'POST') throw new InputError('Método indisponível.', 405);
  verifySameOrigin(request);
  const body = await readJsonBody(request, 16384);
  if (ctx.role !== 'owner') {
    throw new InputError('Somente o proprietário pode alterar configurações e membros da organização.', 403);
  }
  const now = new Date().toISOString();

  switch (body.action) {
    case 'org.update': {
      const name = str(body.name, 'nome da empresa', 120, true);
      const document = str(body.document, 'CNPJ', 25);
      const email = body.email ? normalizeEmail(body.email, false) : '';
      const phone = str(body.phone, 'telefone', 40);
      await db.prepare(
        `UPDATE organizations SET name = ?, document = ?, email = ?, phone = ?, updated_at = ? WHERE id = ?`,
      ).bind(name, document, email, phone, now, ctx.orgId).run();
      await recordAudit(db, ctx, 'org.update', 'organization', ctx.orgId, { name });
      return Response.json({ ok: true }, { headers: noStore });
    }
    case 'member.invite': {
      const email = body.email ? normalizeEmail(body.email, false) : '';
      const targetIdentity = str(body.identity, 'identidade Cloudflare', 120);
      if (!email && !targetIdentity) throw new InputError('Informe o e-mail ou a identidade de acesso do colaborador.');
      const role = String(body.role || '');
      if (!Object.hasOwn(ROLES, role)) throw new InputError('Papel administrativo inválido.');
      const inviteId = 'inv-' + crypto.randomUUID();
      await db.prepare(
        `INSERT INTO org_invites (id, org_id, email, identity, role, status, invited_by, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
      ).bind(inviteId, ctx.orgId, email, targetIdentity, role, ctx.userId, now).run();
      await recordAudit(db, ctx, 'member.invite', 'org_invite', inviteId, { email, targetIdentity, role });
      return Response.json({ ok: true, id: inviteId }, { headers: noStore });
    }
    case 'member.revokeInvite': {
      const inviteId = id(body.inviteId);
      await db.prepare(`UPDATE org_invites SET status = 'revoked' WHERE id = ? AND org_id = ?`).bind(inviteId, ctx.orgId).run();
      await recordAudit(db, ctx, 'member.revokeInvite', 'org_invite', inviteId);
      return Response.json({ ok: true }, { headers: noStore });
    }
    case 'member.update': {
      const userId = id(body.userId);
      if (userId === ctx.userId && body.status === 'inactive') {
        throw new InputError('Você não pode desativar o próprio acesso de proprietário.');
      }
      const role = String(body.role || '');
      const status = body.status === 'inactive' ? 'inactive' : 'active';
      if (!Object.hasOwn(ROLES, role)) throw new InputError('Papel administrativo inválido.');
      if (userId === ctx.userId && role !== 'owner') {
        const owners = await db.prepare(`SELECT COUNT(*) AS total FROM org_members WHERE org_id = ? AND role = 'owner' AND status = 'active'`).bind(ctx.orgId).first();
        if ((owners?.total || 0) <= 1) throw new InputError('Deve existir ao menos um proprietário ativo na empresa.');
      }
      const res = await db.prepare(
        `UPDATE org_members SET role = ?, status = ?, updated_at = ? WHERE org_id = ? AND user_id = ?`,
      ).bind(role, status, now, ctx.orgId, userId).run();
      if (!res.meta.changes) throw new InputError('Membro não encontrado.', 404);
      await recordAudit(db, ctx, 'member.update', 'org_member', userId, { role, status });
      return Response.json({ ok: true }, { headers: noStore });
    }
    default:
      throw new InputError('Operação organizacional inválida.');
  }
}
