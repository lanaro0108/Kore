import { useEffect, useState } from 'react';
import { ArrowLeft, Check, Copy, Download, LogOut, MapPin, Package, RefreshCw, Shield, ShoppingBag, Trash2, Truck, User } from 'lucide-react';
import { apiFetch, publicDemo } from './api-client.mjs';
import { dayLabel, money } from './model.mjs';

const orderStatusLabel = {
  pending_payment: 'Aguardando pagamento',
  awaiting_confirmation: 'Aguardando confirmação de fornecedor',
  confirmed: 'Pagamento confirmado',
  preparing: 'Em separação',
  shipped: 'Enviado',
  delivered: 'Entregue',
  cancelled: 'Cancelado',
  refunded: 'Estornado',
};

const authLinkTokens = (() => {
  const url = new URL(window.location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const initialReset = fragment.get('reset') || url.searchParams.get('reset') || '';
  const initialVerify = fragment.get('verify') || url.searchParams.get('verify') || '';
  if (initialReset || initialVerify) {
    url.hash = '';
    url.searchParams.delete('reset');
    url.searchParams.delete('verify');
    window.history.replaceState(window.history.state, '', url.pathname + url.search);
  }
  return { initialReset, initialVerify };
})();

export function AuthPanel({ onAuthenticated, redirectNote = '' }) {
  const { initialReset, initialVerify } = authLinkTokens;
  const [mode, setMode] = useState(initialReset ? 'reset' : 'login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [cpf, setCpf] = useState('');
  const [phone, setPhone] = useState('');
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [token, setToken] = useState(initialReset);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!initialVerify) return;
    apiFetch('/api/store/auth/verify-email', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: initialVerify }),
    }).then(async res => {
      const json = await res.json();
      if (res.ok) setNotice('E-mail verificado com sucesso.');
      else setError(json.error || 'Não foi possível verificar o e-mail.');
    }).catch(() => {});
  }, [initialVerify]);

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setError(''); setNotice(''); setBusy(true);
    try {
      if (mode === 'login') {
        const res = await apiFetch('/api/store/auth/login', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao entrar.');
        onAuthenticated(json);
      } else if (mode === 'register') {
        const res = await apiFetch('/api/store/auth/register', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, email, password, cpf, phone, privacyAccepted, marketingConsent }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Erro ao criar conta.');
        onAuthenticated(json);
      } else if (mode === 'forgot') {
        const res = await apiFetch('/api/store/auth/forgot-password', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error);
        setNotice(json.message);
      } else if (mode === 'reset') {
        const res = await apiFetch('/api/store/auth/reset-password', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, password }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error);
        setNotice('Senha redefinida com sucesso. Entre com sua nova senha.');
        setMode('login');
        setPassword('');
      }
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <section className="store-auth-card panel">
    <div className="store-auth-tabs">
      <button type="button" aria-pressed={mode === 'login'} onClick={() => { setMode('login'); setError(''); }}>Entrar</button>
      <button type="button" aria-pressed={mode === 'register'} onClick={() => { setMode('register'); setError(''); }}>Criar conta</button>
      <button type="button" aria-pressed={mode === 'forgot'} onClick={() => { setMode('forgot'); setError(''); }}>Recuperar senha</button>
    </div>
    {redirectNote && <p className="store-demo-note" style={{ marginBottom: 14 }}>{redirectNote}</p>}
    {notice && <div className="store-notice success" role="status"><Check size={16}/><span>{notice}</span></div>}
    {error && <div className="store-notice error" role="alert">{error}</div>}
    <form onSubmit={submit} className="store-form-grid">
      {mode === 'register' && (
        <label className="form-field"><span>Nome completo</span><input required maxLength={120} value={name} onChange={e => setName(e.target.value)}/></label>
      )}
      {mode !== 'reset' && (
        <label className="form-field"><span>E-mail</span><input type="email" required maxLength={160} value={email} onChange={e => setEmail(e.target.value)}/></label>
      )}
      {mode === 'reset' && (
        <label className="form-field"><span>Código de recuperação</span><input required value={token} onChange={e => setToken(e.target.value)}/></label>
      )}
      {mode !== 'forgot' && (
        <label className="form-field"><span>{mode === 'reset' ? 'Nova senha (mín. 8 caracteres)' : 'Senha'}</span>
          <input type="password" required minLength={8} maxLength={128} value={password} onChange={e => setPassword(e.target.value)}/></label>
      )}
      {mode === 'register' && <>
        <div className="field-row">
          <label className="form-field"><span>CPF (opcional, exigido no checkout)</span><input maxLength={14} value={cpf} onChange={e => setCpf(e.target.value)} placeholder="000.000.000-00"/></label>
          <label className="form-field"><span>Telefone / WhatsApp</span><input type="tel" maxLength={20} value={phone} onChange={e => setPhone(e.target.value)} placeholder="(11) 99999-9999"/></label>
        </div>
        <label className="sheet-complete">
          <input type="checkbox" checked={privacyAccepted} onChange={e => setPrivacyAccepted(e.target.checked)} required/>
          <span>Li e concordo com a <a href="/politica-de-privacidade" style={{ textDecoration: 'underline' }}>Política de Privacidade</a> da KORE.</span>
        </label>
        <label className="sheet-complete">
          <input type="checkbox" checked={marketingConsent} onChange={e => setMarketingConsent(e.target.checked)}/>
          <span>Aceito receber novidades e atualizações comerciais por e-mail (opcional).</span>
        </label>
      </>}
      <button type="submit" className="store-button" disabled={busy}>
        {busy ? 'Aguarde…' : mode === 'login' ? 'Entrar na conta' : mode === 'register' ? 'Criar conta' : mode === 'forgot' ? 'Enviar instruções' : 'Salvar nova senha'}
      </button>
    </form>
  </section>;
}

export function OrderDetailView({ orderNumber, auth, onBack }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [returnReason, setReturnReason] = useState('');
  const [rev, setRev] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    apiFetch('/api/store/account/orders/' + encodeURIComponent(orderNumber), { signal: ctrl.signal })
      .then(async res => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Pedido não encontrado.');
        setDetail(json);
      }).catch(err => { if (!ctrl.signal.aborted) setError(err.message); });
    return () => ctrl.abort();
  }, [orderNumber, rev]);

  async function post(path, body = {}) {
    setBusy(true); setError('');
    try {
      const res = await apiFetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': auth.csrfToken },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Falha na operação.');
      setRev(v => v + 1);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  if (error && !detail) return <div className="store-detail-message"><p>{error}</p><a className="store-button" href="/conta">Voltar para minha conta</a></div>;
  if (!detail) return <div className="store-message">Carregando detalhes do pedido…</div>;

  const { order, items, payments, shipments, shipmentEvents, invoice, history, returns } = detail;
  const activePayment = payments[0] || null;
  const paidReview = order.orderStatus === 'pending_payment' && order.paymentStatus === 'paid';

  return <section className="store-account-section">
    <button type="button" className="store-back" onClick={onBack}><ArrowLeft size={16}/>Voltar aos pedidos</button>
    <div className="panel" style={{ padding: 22 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <span className="store-eyebrow">PEDIDO {order.number}</span>
          <h2 style={{ marginTop: 4 }}>{paidReview ? 'Pagamento recebido em revisão' : orderStatusLabel[order.orderStatus] || order.orderStatus}</h2>
          <p className="muted">Realizado em {dayLabel(order.orderedDay)} · Total {money(order.total)}</p>
        </div>
        <button type="button" className="button button-secondary" onClick={() => setRev(v => v + 1)}><RefreshCw size={15}/>Atualizar</button>
      </div>

      {error && <div className="store-notice error" style={{ marginTop: 12 }}>{error}</div>}

      {order.orderStatus === 'awaiting_confirmation' && (
        <div className="store-demo-note" style={{ marginTop: 14 }}>
          Este pedido possui item(ns) com disponibilidade de fornecedor ou sob consulta. Nossa equipe está confirmando o prazo e liberará o pagamento em seguida.
        </div>
      )}

      {paidReview && <p role="status">Recebemos o pagamento. Aguarde a conferência da loja antes da expedição.</p>}
      {!paidReview && order.orderStatus === 'pending_payment' && (!activePayment || activePayment.status === 'failed') &&
        <section className="panel" style={{ padding: 16, marginTop: 16 }}>
          <h3>Concluir pagamento de {money(order.total)}</h3>
          {detail.paymentMethods?.length ? detail.paymentMethods.map(method =>
            <button type="button" className="store-button" key={method} disabled={busy}
              onClick={() => post('/api/store/account/orders/' + encodeURIComponent(order.number) + '/pay',
                { paymentMethod: method, idempotencyKey: 'resume-' + crypto.randomUUID() })}>
              {method === 'pix' ? 'Gerar Pix' : method === 'credit_card' ? 'Pagar com crédito' : 'Pagar com débito'}
            </button>) : <p>Pagamento indisponível no momento. Tente novamente mais tarde.</p>}
        </section>}
      {!paidReview && activePayment && order.orderStatus === 'pending_payment' && activePayment.status === 'pending' && (
        <div className="panel" style={{ padding: 16, marginTop: 16, background: '#f7f8fe' }}>
          <h3>Pagamento ({activePayment.method === 'pix' ? 'Pix' : 'Checkout'}) — {money(activePayment.amount)}</h3>
          {activePayment.pixCopyPaste && <>
            <p className="muted" style={{ marginTop: 6 }}>Copie o código Pix abaixo e pague no aplicativo do seu banco{activePayment.expiresAt ? ` até ${activePayment.expiresAt.slice(11, 16)} UTC` : ''}:</p>
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <input aria-label="Código Pix" readOnly value={activePayment.pixCopyPaste} style={{ flex: 1, minWidth: 220, padding: 8, border: '1px solid #d5d8e5', borderRadius: 6 }}/>
              <button type="button" className="button button-secondary" onClick={async () => {
                try {
                  await navigator.clipboard.writeText(activePayment.pixCopyPaste);
                  setCopied(true); setTimeout(() => setCopied(false), 2000);
                } catch { setError('Selecione o código Pix e copie manualmente.'); }
              }}><Copy size={15}/>{copied ? 'Copiado' : 'Copiar Pix'}</button>
            </div>
          </>}
          {activePayment.checkoutUrl && (
            <div style={{ marginTop: 10 }}>
              <a className="store-button" href={activePayment.checkoutUrl} target="_blank" rel="noopener noreferrer">Abrir checkout de pagamento</a>
            </div>
          )}
        </div>
      )}

      <div style={{ marginTop: 18 }}>
        <h3>Itens do pedido</h3>
        <div className="table-scroll" style={{ marginTop: 8 }}>
          <table>
            <thead><tr><th>Peça</th><th>SKU</th><th>Qtd.</th><th>Unitário</th><th>Total</th></tr></thead>
            <tbody>
              {items.map(it => (
                <tr key={it.id}>
                  <td><strong>{it.productName}</strong></td>
                  <td>{it.sku}</td>
                  <td>{it.quantity}</td>
                  <td>{money(it.unitPrice)}</td>
                  <td><strong>{money(it.total)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="sale-totals" style={{ marginTop: 12 }}>
          <div><span>Subtotal</span><strong>{money(order.subtotal)}</strong></div>
          <div><span>Frete ({order.shippingService || order.shippingMethod})</span><strong>{money(order.freight)}</strong></div>
          <div><span>Total</span><strong>{money(order.total)}</strong></div>
        </div>
      </div>

      {invoice && (
        <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid #e0e1e9' }}>
          <h3>Documento fiscal (NF-e {invoice.number})</h3>
          <p className="muted">Chave: {invoice.accessKey}</p>
          <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
            {invoice.hasDanfe && <a className="button button-primary" href={`/api/store/account/invoices/${encodeURIComponent(order.number)}?file=danfe`}><Download size={15}/>Baixar DANFE (PDF)</a>}
            {invoice.hasXml && <a className="button button-secondary" href={`/api/store/account/invoices/${encodeURIComponent(order.number)}?file=xml`}><Download size={15}/>Baixar XML</a>}
          </div>
        </div>
      )}

      <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid #e0e1e9' }}>
        <h3>Entrega e rastreamento</h3>
        {shipments.length ? shipments.map(s => (
          <div key={s.id} style={{ marginTop: 8 }}>
            <strong>{s.carrier || s.method} {s.service && '· ' + s.service}</strong> — Status: <strong>{s.status}</strong>
            {s.trackingCode && <span> · Código de rastreio: <code>{s.trackingCode}</code></span>}
          </div>
        )) : <p className="muted">Aguardando geração de remessa.</p>}
        {shipmentEvents.length > 0 && <ul className="timeline-list" style={{ marginTop: 8 }}>
          {shipmentEvents.map((ev, i) => <li key={i}>{ev.occurredAt.slice(0, 16).replace('T', ' ')} — <strong>{ev.description}</strong> {ev.location && `(${ev.location})`}</li>)}
        </ul>}
      </div>

      {!paidReview && ['pending_payment', 'awaiting_confirmation'].includes(order.orderStatus) && (
        <div style={{ marginTop: 18 }}>
          <button type="button" className="button button-secondary" disabled={busy} onClick={() => post(`/api/store/account/orders/${encodeURIComponent(order.number)}/cancel`, { reason: 'Cancelado pelo cliente' })}>
            Cancelar pedido
          </button>
        </div>
      )}

      {['confirmed', 'preparing', 'shipped', 'delivered'].includes(order.orderStatus) && returns.length === 0 && (
        <form style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid #e0e1e9' }} onSubmit={e => {
          e.preventDefault();
          post(`/api/store/account/orders/${encodeURIComponent(order.number)}/return`, { reason: returnReason });
        }}>
          <h3>Solicitar cancelamento ou devolução</h3>
          <div className="field-row" style={{ marginTop: 8 }}>
            <input required minLength={5} maxLength={400} value={returnReason} onChange={e => setReturnReason(e.target.value)} placeholder="Descreva o motivo da solicitação…"/>
            <button type="submit" className="button button-secondary" disabled={busy}>Enviar solicitação</button>
          </div>
        </form>
      )}
    </div>
  </section>;
}

export function AccountPage({ auth, onAuthChange }) {
  const [tab, setTab] = useState('orders');
  const [orders, setOrders] = useState([]);
  const [addresses, setAddresses] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [profileName, setProfileName] = useState(auth?.customer?.name || '');
  const [profileCpf, setProfileCpf] = useState(auth?.customer?.cpf || '');
  const [profilePhone, setProfilePhone] = useState(auth?.customer?.phone || '');
  const [marketing, setMarketing] = useState(Boolean(auth?.customer?.marketingConsent));
  const [whatsapp, setWhatsapp] = useState(Boolean(auth?.customer?.whatsappConsent));

  const [newAddr, setNewAddr] = useState({ label: 'Casa', recipientName: '', zipcode: '', street: '', number: '', complement: '', district: '', city: '', state: '', isDefault: true });

  useEffect(() => {
    if (!auth?.customer) return;
    setProfileName(auth.customer.name || '');
    setProfileCpf(auth.customer.cpf || '');
    setProfilePhone(auth.customer.phone || '');
    setMarketing(Boolean(auth.customer.marketingConsent));
    setWhatsapp(Boolean(auth.customer.whatsappConsent));
    Promise.all([
      apiFetch('/api/store/account/orders').then(r => r.json()),
      apiFetch('/api/store/account/addresses').then(r => r.json()),
      apiFetch('/api/store/account/sessions').then(r => r.json()),
    ]).then(([o, a, s]) => {
      setOrders(o.orders || []);
      setAddresses(a.addresses || []);
      setSessions(s.sessions || []);
    }).catch(() => {});
  }, [auth?.customer]);

  if (!auth?.customer) {
    return <div className="store-account-wrap">
      <h1>Minha conta</h1>
      <p className="muted" style={{ marginBottom: 16 }}>Acompanhe seus pedidos, endereços, notas fiscais e preferências de privacidade.</p>
      <AuthPanel onAuthenticated={data => onAuthChange(data)}/>
    </div>;
  }

  if (selectedOrder) {
    return <OrderDetailView orderNumber={selectedOrder} auth={auth} onBack={() => setSelectedOrder(null)}/>;
  }

  async function saveProfile(e) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const res = await apiFetch('/api/store/account/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': auth.csrfToken },
        body: JSON.stringify({ name: profileName, cpf: profileCpf, phone: profilePhone, marketingConsent: marketing, whatsappConsent: whatsapp }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setNotice('Dados atualizados com sucesso.');
      const me = await apiFetch('/api/store/auth/me').then(r => r.json());
      onAuthChange(me);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function addAddress(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const res = await apiFetch('/api/store/account/addresses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': auth.csrfToken },
        body: JSON.stringify(newAddr),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      const list = await apiFetch('/api/store/account/addresses').then(r => r.json());
      setAddresses(list.addresses || []);
      setNewAddr({ label: 'Outro', recipientName: '', zipcode: '', street: '', number: '', complement: '', district: '', city: '', state: '', isDefault: false });
      setNotice('Endereço salvo.');
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function logout() {
    await apiFetch('/api/store/auth/logout', { method: 'POST', headers: { 'x-csrf-token': auth.csrfToken } });
    onAuthChange({ customer: null });
  }

  return <div className="store-account-wrap">
    <div className="store-account-heading">
      <div>
        <span className="store-eyebrow">CONTA DO CLIENTE</span>
        <h1>Olá, {auth.customer.name}</h1>
        <p className="muted">{auth.customer.email} {auth.customer.emailVerified ? '· Verificado' : '· Aguardando verificação de e-mail'}</p>
      </div>
      <button type="button" className="button button-secondary" onClick={logout}><LogOut size={16}/>Sair</button>
    </div>

    <div className="store-account-tabs">
      <button type="button" aria-pressed={tab === 'orders'} onClick={() => setTab('orders')}><ShoppingBag size={15}/>Meus pedidos ({orders.length})</button>
      <button type="button" aria-pressed={tab === 'addresses'} onClick={() => setTab('addresses')}><MapPin size={15}/>Endereços ({addresses.length})</button>
      <button type="button" aria-pressed={tab === 'profile'} onClick={() => setTab('profile')}><User size={15}/>Dados e privacidade</button>
    </div>

    {notice && <div className="store-notice success" role="status"><Check size={16}/><span>{notice}</span></div>}
    {error && <div className="store-notice error" role="alert">{error}</div>}

    {tab === 'orders' && <section className="panel" style={{ padding: 18 }}>
      {orders.length ? <div className="table-scroll">
        <table>
          <thead><tr><th>Pedido</th><th>Data</th><th>Status</th><th>Pagamento</th><th>Total</th><th>Ação</th></tr></thead>
          <tbody>
            {orders.map(o => (
              <tr key={o.id}>
                <td><strong>{o.number}</strong></td>
                <td>{dayLabel(o.day)}</td>
                <td>{orderStatusLabel[o.orderStatus] || o.orderStatus}</td>
                <td>{o.paymentStatus}</td>
                <td><strong>{money(o.total)}</strong></td>
                <td><button type="button" className="text-button" onClick={() => setSelectedOrder(o.number)}>Ver detalhes</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div> : <div className="store-empty"><Package size={26}/><strong>Você ainda não realizou pedidos</strong><a className="store-button" href="/">Explorar catálogo</a></div>}
    </section>}

    {tab === 'addresses' && <div className="dashboard-grid">
      <section className="panel" style={{ padding: 18 }}>
        <h3>Endereços salvos</h3>
        {addresses.length ? addresses.map(a => (
          <div key={a.id} style={{ padding: '10px 0', borderBottom: '1px solid #ececf2', display: 'flex', justifyContent: 'space-between', gap: 10 }}>
            <div>
              <strong>{a.label || 'Endereço'} {a.isDefault ? '(Principal)' : ''}</strong>
              <p className="muted">{a.recipientName} — {a.street}, {a.number} {a.complement}, {a.district}, {a.city}/{a.state} · CEP {a.zipcode}</p>
            </div>
            <button type="button" className="icon-button" aria-label="Excluir endereço" onClick={async () => {
              await apiFetch('/api/store/account/addresses', {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': auth.csrfToken },
                body: JSON.stringify({ action: 'delete', addressId: a.id }),
              });
              setAddresses(prev => prev.filter(x => x.id !== a.id));
            }}><Trash2 size={16}/></button>
          </div>
        )) : <p className="muted">Nenhum endereço cadastrado.</p>}
      </section>
      <section className="panel" style={{ padding: 18 }}>
        <h3>Novo endereço</h3>
        <form onSubmit={addAddress} className="store-form-grid">
          <div className="field-row">
            <label className="form-field"><span>Identificação</span><input value={newAddr.label} onChange={e => setNewAddr({ ...newAddr, label: e.target.value })} placeholder="Casa, Oficina…"/></label>
            <label className="form-field"><span>Destinatário</span><input required value={newAddr.recipientName} onChange={e => setNewAddr({ ...newAddr, recipientName: e.target.value })}/></label>
          </div>
          <div className="field-row">
            <label className="form-field"><span>CEP</span><input required maxLength={9} value={newAddr.zipcode} onChange={e => setNewAddr({ ...newAddr, zipcode: e.target.value })} placeholder="00000-000"/></label>
            <label className="form-field"><span>UF</span><input required maxLength={2} value={newAddr.state} onChange={e => setNewAddr({ ...newAddr, state: e.target.value.toUpperCase() })} placeholder="SP"/></label>
          </div>
          <div className="field-row">
            <label className="form-field"><span>Logradouro</span><input required value={newAddr.street} onChange={e => setNewAddr({ ...newAddr, street: e.target.value })}/></label>
            <label className="form-field"><span>Número</span><input required value={newAddr.number} onChange={e => setNewAddr({ ...newAddr, number: e.target.value })}/></label>
          </div>
          <div className="field-row">
            <label className="form-field"><span>Complemento</span><input value={newAddr.complement} onChange={e => setNewAddr({ ...newAddr, complement: e.target.value })}/></label>
            <label className="form-field"><span>Bairro</span><input required value={newAddr.district} onChange={e => setNewAddr({ ...newAddr, district: e.target.value })}/></label>
          </div>
          <label className="form-field"><span>Cidade</span><input required value={newAddr.city} onChange={e => setNewAddr({ ...newAddr, city: e.target.value })}/></label>
          <label className="sheet-complete"><input type="checkbox" checked={newAddr.isDefault} onChange={e => setNewAddr({ ...newAddr, isDefault: e.target.checked })}/><span>Definir como endereço principal</span></label>
          <button type="submit" className="store-button" disabled={busy}>Salvar endereço</button>
        </form>
      </section>
    </div>}

    {tab === 'profile' && <div className="dashboard-grid">
      <section className="panel" style={{ padding: 18 }}>
        <h3>Dados pessoais e consentimentos</h3>
        <form onSubmit={saveProfile} className="store-form-grid">
          <label className="form-field"><span>Nome completo</span><input required value={profileName} onChange={e => setProfileName(e.target.value)}/></label>
          <div className="field-row">
            <label className="form-field"><span>CPF</span><input maxLength={14} value={profileCpf} onChange={e => setProfileCpf(e.target.value)}/></label>
            <label className="form-field"><span>Telefone</span><input maxLength={20} value={profilePhone} onChange={e => setProfilePhone(e.target.value)}/></label>
          </div>
          <label className="sheet-complete"><input type="checkbox" checked={marketing} onChange={e => setMarketing(e.target.checked)}/><span>Comunicações comerciais por e-mail</span></label>
          <label className="sheet-complete"><input type="checkbox" checked={whatsapp} onChange={e => setWhatsapp(e.target.checked)}/><span>Atualizações de pedidos por WhatsApp</span></label>
          <button type="submit" className="store-button" disabled={busy}>Salvar alterações</button>
        </form>
      </section>
      <section className="panel" style={{ padding: 18 }}>
        <h3><Shield size={16}/> Sessões e direitos LGPD</h3>
        <p className="muted" style={{ marginBottom: 10 }}>Sessões ativas: {sessions.length}</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="button button-secondary" onClick={async () => {
            await apiFetch('/api/store/account/sessions', {
              method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': auth.csrfToken },
              body: JSON.stringify({ allOthers: true }),
            });
            setNotice('Outras sessões encerradas.');
          }}>Encerrar outras sessões</button>
          <a className="button button-secondary" href="/api/store/account/privacy-export" download="kore-meus-dados.json"><Download size={15}/>Baixar meus dados (JSON)</a>
        </div>
        <div style={{ marginTop: 18, paddingTop: 12, borderTop: '1px solid #ececf2' }}>
          <button type="button" className="button button-secondary" onClick={async () => {
            if (!window.confirm('Deseja anonimizar sua conta? Seus dados pessoais de cadastro serão removidos mantendo apenas registros fiscais exigidos por lei.')) return;
            await apiFetch('/api/store/account/anonymize', {
              method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': auth.csrfToken },
              body: JSON.stringify({ confirm: 'ANONIMIZAR' }),
            });
            onAuthChange({ customer: null });
          }}>Solicitar exclusão / anonimização da conta</button>
        </div>
      </section>
    </div>}
  </div>;
}
