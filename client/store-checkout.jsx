import { basketReview } from '../shared/checkout.mjs';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Copy, CreditCard, Lock, Package, QrCode, ShoppingCart, Trash2, Truck } from 'lucide-react';
import { apiFetch } from './api-client.mjs';
import { money } from './model.mjs';
import { AuthPanel, OrderDetailView } from './store-account.jsx';

export function CartPage({ cart, auth, onCartChange, onCheckout }) {
  const [zipcode, setZipcode] = useState('');
  const [quote, setQuote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function updateQty(productId, quantity) {
    setBusy(true); setError('');
    try {
      const res = await apiFetch('/api/store/cart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(auth?.csrfToken ? { 'x-csrf-token': auth.csrfToken } : {}) },
        body: JSON.stringify({ action: 'set', productId, quantity }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      onCartChange(json);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function calcFreight(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const res = await apiFetch('/api/store/shipping/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zipcode }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setQuote(json);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <div className="store-account-wrap">
    <a className="store-back" href="/"><ArrowLeft size={16}/>Continuar comprando</a>
    <h1>Carrinho de compras</h1>
    {error && <div className="store-notice error" role="alert">{error}</div>}
    {cart?.hasPriceChanges && (
      <div className="store-demo-note">O preço de um ou mais itens foi atualizado conforme o catálogo vigente. Confira os valores antes de finalizar.</div>
    )}
    {cart?.requiresSupplierConfirmation && (
      <div className="store-demo-note">Seu carrinho contém itens de fornecedor ou sob consulta. Ao confirmar o pedido, nossa equipe validará a disponibilidade antes da cobrança.</div>
    )}

    {!cart?.items?.length ? (
      <div className="store-empty" style={{ marginTop: 18 }}>
        <ShoppingCart size={28}/>
        <strong>Seu carrinho está vazio</strong>
        <span>Adicione peças do catálogo para calcular o frete e finalizar seu pedido.</span>
        <a className="store-button" href="/">Ver catálogo de peças</a>
      </div>
    ) : (
      <div className="store-checkout-grid">
        <section className="panel" style={{ padding: 18 }}>
          {cart.items.map(item => (
            <div key={item.productId} className="cart-line">
              <div className="cart-thumb">
                {item.imageUrl ? <img src={item.imageUrl} alt=""/> : <Package size={24}/>}
              </div>
              <div className="cart-line-info">
                <a href={'/produto/' + encodeURIComponent(item.slug)}><strong>{item.name}</strong></a>
                <small className="muted">SKU {item.sku} · {item.fulfillmentSource === 'own_stock' ? 'Estoque próprio' : item.fulfillmentSource === 'supplier' ? 'Fornecedor' : 'Sob consulta'}</small>
                {!item.available && <small style={{ color: 'var(--red)', display: 'block' }}>Item indisponível no momento — remova para continuar.</small>}
                {item.priceChanged && <small style={{ color: '#765b13', display: 'block' }}>Preço atualizado de {money(item.previousPrice)} para {money(item.unitPrice)}</small>}
              </div>
              <div className="cart-line-qty">
                <input type="number" min="1" max="100" aria-label={'Quantidade de ' + item.name} value={item.quantity}
                  disabled={busy} onChange={e => updateQty(item.productId, Math.max(1, Math.min(100, Number(e.target.value) || 1)))}/>
                <button type="button" className="icon-button" aria-label={'Remover ' + item.name} disabled={busy}
                  onClick={() => updateQty(item.productId, 0)}><Trash2 size={16}/></button>
              </div>
              <strong className="numeric">{money(item.lineTotal)}</strong>
            </div>
          ))}
        </section>

        <aside className="panel" style={{ padding: 18 }}>
          <h3>Resumo do pedido</h3>
          <form onSubmit={calcFreight} style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <input required maxLength={9} value={zipcode} onChange={e => setZipcode(e.target.value)} placeholder="CEP para frete (00000-000)" style={{ flex: 1, padding: '8px 10px', border: '1px solid #d5d8e5', borderRadius: 6 }}/>
            <button type="submit" className="button button-secondary" disabled={busy}>Calcular</button>
          </form>
          {quote?.options?.length > 0 && <ul className="timeline-list" style={{ marginTop: 10 }}>
            {quote.options.map(opt => (
              <li key={opt.id}><strong>{opt.carrier} — {opt.service}</strong>: {opt.requiresQuoteConfirmation && opt.freightCents === 0 ? 'A confirmar' : money(opt.freightCents)}
                {opt.estimatedDays != null && ` (${opt.estimatedDays} dia(s) úteis)`}</li>
            ))}
          </ul>}
          <div className="sale-totals" style={{ marginTop: 14 }}>
            <div><span>Subtotal</span><strong>{money(cart.subtotal)}</strong></div>
            <div><span>Entrega</span><strong>{quote?.options?.[0] ? (quote.options[0].freightCents > 0 ? money(quote.options[0].freightCents) : 'A confirmar / retirada') : 'Calcular no checkout'}</strong></div>
          </div>
          <button type="button" className="store-button" style={{ width: '100%', marginTop: 16 }}
            disabled={busy || cart.hasUnavailable} onClick={onCheckout}>
            Ir para o checkout <ArrowRight size={17}/>
          </button>
        </aside>
      </div>
    )}
  </div>;
}

export function CheckoutPage({ cart, auth, onAuthChange, onCartRefresh }) {
  const [addresses, setAddresses] = useState([]);
  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [useNewAddress, setUseNewAddress] = useState(false);
  const [newAddress, setNewAddress] = useState({ label: 'Entrega', recipientName: '', zipcode: '', street: '', number: '', complement: '', district: '', city: '', state: '', isDefault: true });
  const [cpf, setCpf] = useState(auth?.customer?.cpf || '');
  const [phone, setPhone] = useState(auth?.customer?.phone || '');
  const [quote, setQuote] = useState(null);
  const [shippingOptionId, setShippingOptionId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('pix');
  const [paymentConfig, setPaymentConfig] = useState({ configured: false, supportedMethods: [] });
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const idempotencyRef = useRef('chk-' + crypto.randomUUID());

  useEffect(() => {
    if (!auth?.customer) return;
    setCpf(auth.customer.cpf || '');
    setPhone(auth.customer.phone || '');
    apiFetch('/api/store/account/addresses').then(r => r.json()).then(data => {
      const list = data.addresses || [];
      setAddresses(list);
      if (list.length) {
        const def = list.find(a => a.isDefault) || list[0];
        setSelectedAddressId(def.id);
        setUseNewAddress(false);
      } else {
        setUseNewAddress(true);
      }
    }).catch(() => {});
  }, [auth?.customer]);

  useEffect(() => {
    let active = true;
    apiFetch('/api/store/payment-methods').then(r => r.json()).then(config => {
      if (!active) return;
      const supportedMethods = Array.isArray(config.supportedMethods) ? config.supportedMethods : [];
      setPaymentConfig({ configured: Boolean(config.configured), supportedMethods });
      setPaymentMethod(current => supportedMethods.includes(current) ? current : (supportedMethods[0] || 'pix'));
    }).catch(() => {
      if (active) setPaymentConfig({ configured: false, supportedMethods: [] });
    });
    return () => { active = false; };
  }, []);

  const activeZipcode = useNewAddress
    ? newAddress.zipcode
    : (addresses.find(a => a.id === selectedAddressId)?.zipcode || '');

  const [refreshQuote, setRefreshQuote] = useState(0);
  const basket = JSON.stringify(basketReview(cart?.items || []));
  useEffect(() => {
    setQuote(null);
    setShippingOptionId('');
    const clean = String(activeZipcode || '').replace(/\D/g, '');
    if (clean.length !== 8 || basket === '[]') return;
    const controller = new AbortController();
    apiFetch('/api/store/shipping/quote', {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ zipcode: clean }),
    }).then(async response => {
      const q = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok || !q.options?.length) throw new Error();
      setQuote(q);
    }).catch(() => {
      if (!controller.signal.aborted) setQuote({ failed: true });
    });
    return () => controller.abort();
  }, [activeZipcode, basket, refreshQuote, selectedAddressId, useNewAddress]);

  if (!auth?.customer) {
    return <div className="store-account-wrap">
      <a className="store-back" href="/carrinho"><ArrowLeft size={16}/>Voltar ao carrinho</a>
      <h1>Finalizar pedido</h1>
      <AuthPanel redirectNote="Entre na sua conta ou faça um cadastro rápido para continuar o checkout. Seu carrinho será mantido." onAuthenticated={onAuthChange}/>
    </div>;
  }

  if (result) {
    return <OrderDetailView orderNumber={result.order.number} auth={auth} onBack={() => { window.location.href = '/conta'; }}/>;
  }

  if (!cart?.items?.length) {
    return <div className="store-account-wrap">
      <h1>Finalizar pedido</h1>
      <div className="store-empty"><ShoppingCart size={28}/><strong>Seu carrinho está vazio</strong><a className="store-button" href="/">Voltar ao catálogo</a></div>
    </div>;
  }

  const chosenShipping = quote?.options?.find(o => o.id === shippingOptionId);
  const total = cart.subtotal + (chosenShipping?.freightCents || 0);

  async function submitCheckout(e) {
    e.preventDefault();
    if (busy || !chosenShipping || chosenShipping.id === 'manual-quote') return;
    if (!cart.requiresSupplierConfirmation && (!paymentConfig.configured || !paymentConfig.supportedMethods.includes(paymentMethod))) {
      setError('O pagamento não está disponível neste ambiente. Tente novamente mais tarde.');
      return;
    }
    setError(''); setBusy(true);
    try {
      const payload = {
        idempotencyKey: idempotencyRef.current,
        cpf,
        phone,
        ...(useNewAddress ? { address: newAddress } : { addressId: selectedAddressId }),
        shippingOptionId,
        reviewedItems: basketReview(cart.items),
        reviewedFreight: chosenShipping.freightCents,
        reviewedTotal: total,
        paymentMethod,
        notes,
      };
      const res = await apiFetch('/api/store/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': auth.csrfToken },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (res.status === 409) {
        setRefreshQuote(v => v+1);
        onCartRefresh?.();
      }
      if (!res.ok) throw new Error(json.error || 'Não foi possível concluir o pedido.');
      setResult(json);
      onCartRefresh?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="store-account-wrap">
    <a className="store-back" href="/carrinho"><ArrowLeft size={16}/>Voltar ao carrinho</a>
    <h1>Finalizar pedido</h1>
    {error && <div className="store-notice error" role="alert">{error}</div>}
    <form onSubmit={submitCheckout} className="store-checkout-grid">
      <div style={{ display: 'grid', gap: 16 }}>
        <section className="panel" style={{ padding: 18 }}>
          <h3>1. Dados pessoais do comprador</h3>
          <div className="field-row" style={{ marginTop: 10 }}>
            <label className="form-field"><span>CPF (para emissão fiscal)</span><input required maxLength={14} value={cpf} onChange={e => setCpf(e.target.value)} placeholder="000.000.000-00"/></label>
            <label className="form-field"><span>Telefone / WhatsApp</span><input required maxLength={20} value={phone} onChange={e => setPhone(e.target.value)} placeholder="(11) 99999-9999"/></label>
          </div>
        </section>

        <section className="panel" style={{ padding: 18 }}>
          <h3>2. Endereço de entrega</h3>
          {addresses.length > 0 && <div style={{ marginTop: 10, display: 'grid', gap: 8 }}>
            {addresses.map(a => (
              <label key={a.id} className="sheet-complete">
                <input type="radio" name="addr" checked={!useNewAddress && selectedAddressId === a.id}
                  onChange={() => { setUseNewAddress(false); setSelectedAddressId(a.id); }}/>
                <span><strong>{a.label || 'Endereço'}</strong> — {a.street}, {a.number}, {a.district}, {a.city}/{a.state} (CEP {a.zipcode})</span>
              </label>
            ))}
            <label className="sheet-complete">
              <input type="radio" name="addr" checked={useNewAddress} onChange={() => setUseNewAddress(true)}/>
              <span>Informar outro endereço</span>
            </label>
          </div>}
          {useNewAddress && <div className="store-form-grid" style={{ marginTop: 12 }}>
            <label className="form-field"><span>Nome do destinatário</span><input required value={newAddress.recipientName} onChange={e => setNewAddress({ ...newAddress, recipientName: e.target.value })}/></label>
            <div className="field-row">
              <label className="form-field"><span>CEP</span><input required maxLength={9} value={newAddress.zipcode} onChange={e => setNewAddress({ ...newAddress, zipcode: e.target.value })}/></label>
              <label className="form-field"><span>UF</span><input required maxLength={2} value={newAddress.state} onChange={e => setNewAddress({ ...newAddress, state: e.target.value.toUpperCase() })}/></label>
            </div>
            <div className="field-row">
              <label className="form-field"><span>Logradouro</span><input required value={newAddress.street} onChange={e => setNewAddress({ ...newAddress, street: e.target.value })}/></label>
              <label className="form-field"><span>Número</span><input required value={newAddress.number} onChange={e => setNewAddress({ ...newAddress, number: e.target.value })}/></label>
            </div>
            <div className="field-row">
              <label className="form-field"><span>Complemento</span><input value={newAddress.complement} onChange={e => setNewAddress({ ...newAddress, complement: e.target.value })}/></label>
              <label className="form-field"><span>Bairro</span><input required value={newAddress.district} onChange={e => setNewAddress({ ...newAddress, district: e.target.value })}/></label>
            </div>
            <label className="form-field"><span>Cidade</span><input required value={newAddress.city} onChange={e => setNewAddress({ ...newAddress, city: e.target.value })}/></label>
          </div>}
        </section>

        <section className="panel" style={{ padding: 18 }}>
          <h3>3. Modalidade de entrega</h3>
          {quote?.failed ? <button type="button" className="store-button" onClick={() => setRefreshQuote(v => v+1)}>Tentar calcular o frete novamente</button> : quote?.options?.length ? <div style={{ marginTop: 10, display: 'grid', gap: 8 }}>
            {quote.options.map(opt => (
              <label key={opt.id} className="sheet-complete">
                <input type="radio" name="shippingOpt" disabled={opt.id === 'manual-quote'} checked={shippingOptionId === opt.id} onChange={() => setShippingOptionId(opt.id)}/>
                <span><strong>{opt.carrier} — {opt.service}</strong> · {opt.freightCents > 0 ? money(opt.freightCents) : (opt.requiresQuoteConfirmation ? 'Frete a confirmar' : 'Grátis')}
                  {opt.note && <small>{opt.note}</small>}</span>
              </label>
            ))}
          </div> : <p className="muted" style={{ marginTop: 8 }}>Informe um CEP válido para exibir as opções de entrega.</p>}
        </section>

        <section className="panel" style={{ padding: 18 }}>
          <h3>4. Forma de pagamento</h3>
          {cart.requiresSupplierConfirmation ? (
            <p className="store-demo-note" style={{ marginTop: 10 }}>
              Como este pedido inclui peça(s) de fornecedor sem confirmação imediata, nenhuma cobrança será gerada agora. Nossa equipe confirmará o estoque e liberará o pagamento.
            </p>
          ) : (
            paymentConfig.configured && paymentConfig.supportedMethods.length ? (
              <div style={{ marginTop: 10, display: 'grid', gap: 8 }}>
                {paymentConfig.supportedMethods.map(method => <label key={method} className="sheet-complete">
                  <input type="radio" name="pay" checked={paymentMethod === method} onChange={() => setPaymentMethod(method)}/>
                  <span><strong>{method === 'pix' ? 'Pix' : method === 'credit_card' ? 'Cartão de crédito' : 'Cartão de débito'}</strong>
                    <small>{method === 'pix' ? 'QR Code e Copia e Cola gerado na hora.' : 'Checkout seguro do provedor de pagamentos.'}</small></span>
                </label>)}
              </div>
            ) : <p className="store-demo-note" style={{ marginTop: 10 }}>Nenhuma forma de pagamento está habilitada neste ambiente.</p>
          )}
          <label className="form-field" style={{ marginTop: 12 }}><span>Observações do pedido (opcional)</span>
            <textarea rows="2" maxLength={500} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Informe detalhes sobre a moto ou entrega se necessário."/>
          </label>
        </section>
      </div>

      <aside className="panel" style={{ padding: 18, alignSelf: 'start' }}>
        <h3>Revisão do pedido</h3>
        <ul className="timeline-list" style={{ marginTop: 10 }}>
          {cart.items.map(it => <li key={it.productId}>{it.quantity}× <strong>{it.name}</strong> — {money(it.lineTotal)}</li>)}
        </ul>
        <div className="sale-totals" style={{ marginTop: 14 }}>
          <div><span>Subtotal</span><strong>{money(cart.subtotal)}</strong></div>
          <div><span>Frete</span><strong>{chosenShipping ? (chosenShipping.freightCents > 0 ? money(chosenShipping.freightCents) : 'Grátis') : '—'}</strong></div>
          <div><span>Total</span><strong>{money(total)}</strong></div>
        </div>
        <button type="submit" className="store-button" style={{ width: '100%', marginTop: 16 }} disabled={busy || !chosenShipping || chosenShipping.id === 'manual-quote' || (!cart.requiresSupplierConfirmation && (!paymentConfig.configured || !paymentConfig.supportedMethods.includes(paymentMethod)))}>
          <Lock size={16}/>{busy ? 'Processando…' : cart.requiresSupplierConfirmation ? 'Solicitar confirmação do pedido' : 'Confirmar pedido e pagar'}
        </button>
      </aside>
    </form>
  </div>;
}
