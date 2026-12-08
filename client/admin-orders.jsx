import { apiFetch } from './api-client.mjs';
import { useMemo, useState } from 'react';
import { Check, FileText, Loader2, Package, Plus, ShoppingBag, Trash2, Truck } from 'lucide-react';
import { DataTable, Dialog, Empty, FilterInput, InlineError, PageHeading, SelectControl, Tag } from './components.jsx';
import { centsFromInput, dayLabel, formatInt, money, moneyInput, normalize, quantityLabel, today } from './model.mjs';
import { Paginated } from './views.jsx';

export const orderStatusMeta = {
  pending_payment: { label: 'Aguardando pagamento', tone: 'amber' },
  awaiting_confirmation: { label: 'Confirmar fornecedor', tone: 'violet' },
  confirmed: { label: 'Confirmado', tone: 'blue' },
  preparing: { label: 'Em separação', tone: 'blue' },
  shipped: { label: 'Enviado', tone: 'violet' },
  delivered: { label: 'Entregue', tone: 'green' },
  cancelled: { label: 'Cancelado', tone: 'red' },
  refunded: { label: 'Estornado', tone: 'red' },
};

export const paymentStatusMeta = {
  pending: { label: 'Pendente', tone: 'amber' },
  processing: { label: 'Processando', tone: 'blue' },
  authorized: { label: 'Autorizado', tone: 'blue' },
  paid: { label: 'Pago', tone: 'green' },
  partially_refunded: { label: 'Estorno parcial', tone: 'amber' },
  refunded: { label: 'Estornado', tone: 'red' },
  failed: { label: 'Recusado', tone: 'red' },
  expired: { label: 'Expirado', tone: 'neutral' },
  cancelled: { label: 'Cancelado', tone: 'neutral' },
};

const VALID_NEXT_ORDER_STATUS = {
  pending_payment: ['confirmed', 'cancelled'],
  awaiting_confirmation: ['pending_payment', 'confirmed', 'cancelled'],
  confirmed: ['preparing', 'shipped', 'cancelled'],
  preparing: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
  refunded: [],
};

export function Orders({ data, mode, canWrite, onRefresh, openInvoiceForOrder }) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState(null);
  const [creating, setCreating] = useState(false);

  const orders = data.orders || [];
  const rows = useMemo(() => orders.filter(o =>
    (!statusFilter || o.orderStatus === statusFilter) &&
    normalize([o.number, o.customerName, o.customerEmail, ...(o.items || []).map(i => i.productName + ' ' + i.sku)].join(' ')).includes(normalize(search)),
  ), [orders, search, statusFilter]);

  const selectedOrder = orders.find(o => o.id === selectedOrderId) || null;
  const totalRevenue = rows.filter(o => o.orderStatus !== 'cancelled').reduce((acc, o) => acc + o.total, 0);

  return <>
    <PageHeading
      title="Pedidos e vendas"
      subtitle="Pedidos com múltiplos itens, reservas de estoque, confirmação de fornecedor e expedição"
      actions={canWrite && <button className="button button-primary" onClick={() => setCreating(true)}><Plus size={18}/>Novo pedido</button>}
    />
    <div className="stat-strip sales-strip">
      <div><span>Pedidos listados</span><strong>{formatInt(rows.length)}</strong></div>
      <div><span>Valor total (ativos)</span><strong>{money(totalRevenue)}</strong></div>
      <div><span>Aguardando fornecedor</span><strong>{formatInt(rows.filter(o => o.orderStatus === 'awaiting_confirmation').length)}</strong></div>
    </div>

    <section className="panel listing">
      <div className="list-toolbar">
        <FilterInput value={search} onChange={setSearch} placeholder="Buscar número, cliente, produto ou SKU…"/>
        <SelectControl label="Status do pedido" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
          <option value="">Todos os status</option>
          {Object.entries(orderStatusMeta).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </SelectControl>
      </div>
      {rows.length ? <Paginated key={search + statusFilter} rows={rows} unit={['pedido', 'pedidos']} render={records => (
        <DataTable label="Pedidos" headers={[
          'Pedido', 'Itens', 'Cliente', 'Data', 'Status', 'Pagamento', 'Envio',
          { label: 'Total', className: 'numeric' }, { label: 'NF-e', className: 'end' },
        ]}>
          {records.map(o => {
            const st = orderStatusMeta[o.orderStatus] || { label: o.orderStatus, tone: 'neutral' };
            const pst = paymentStatusMeta[o.paymentStatus] || { label: o.paymentStatus, tone: 'neutral' };
            const inv = (data.orderInvoices || []).find(i => i.orderId === o.id && i.environment === data.fiscal?.environment);
            return (
              <tr key={o.id}>
                <td><button className="text-button" onClick={() => setSelectedOrderId(o.id)}>{o.number}</button></td>
                <td><div className="record-text">
                  <strong>{o.items?.[0]?.productName || '—'}</strong>
                  <small>{quantityLabel(o.items?.length || 0, 'item', 'itens')} · {o.channel}</small>
                </div></td>
                <td><div className="record-text"><span>{o.customerName}</span>{o.customerEmail && <small>{o.customerEmail}</small>}</div></td>
                <td className="no-wrap">{dayLabel(o.day)}</td>
                <td><Tag tone={st.tone} dot>{st.label}</Tag></td>
                <td><Tag tone={pst.tone}>{pst.label}</Tag></td>
                <td><Tag tone={o.shippingStatus === 'delivered' ? 'green' : o.shippingStatus === 'in_transit' ? 'violet' : 'neutral'}>{o.shippingStatus}</Tag></td>
                <td className="numeric cell-strong">{money(o.total)}</td>
                <td className="end">
                  <button className="text-button" onClick={() => openInvoiceForOrder(o)}>
                    <FileText size={14}/> {inv ? inv.status : 'NF-e'}
                  </button>
                </td>
              </tr>
            );
          })}
        </DataTable>
      )}/> : <Empty icon={ShoppingBag} title="Nenhum pedido encontrado" description="Os pedidos da loja e os pedidos lançados no painel aparecem aqui."/>}
    </section>

    {creating && <NewOrderDialog data={data} mode={mode} onClose={() => setCreating(false)} onCreated={() => { setCreating(false); onRefresh('Pedido criado'); }}/>}
    {selectedOrder && <OrderDetailDialog order={selectedOrder} data={data} mode={mode} canWrite={canWrite}
      onClose={() => setSelectedOrderId(null)} onChanged={msg => { onRefresh(msg); }} openInvoice={() => openInvoiceForOrder(selectedOrder)}/>}
  </>;
}

function NewOrderDialog({ data, mode, onClose, onCreated }) {
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [freight, setFreight] = useState('0,00');
  const [fees, setFees] = useState('0,00');
  const [paymentStatus, setPaymentStatus] = useState('pending');
  const [internalNotes, setInternalNotes] = useState('');
  const [lines, setLines] = useState([{ productId: '', supplierId: '', quantity: 1, unitPrice: '', unitCost: '', fulfillmentSource: 'own_stock' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const addLine = () => setLines(prev => [...prev, { productId: '', supplierId: '', quantity: 1, unitPrice: '', unitCost: '', fulfillmentSource: 'own_stock' }]);
  const updateLine = (idx, patch) => setLines(prev => prev.map((l, i) => i === idx ? { ...l, ...patch } : l));
  const removeLine = idx => setLines(prev => prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev);

  const chooseProduct = (idx, prodId) => {
    const prod = data.byProduct[prodId];
    const offer = data.offersByProduct.get(prodId)?.[0];
    const hasOwn = (prod?.ownStock || 0) - (prod?.reservedStock || 0) > 0;
    updateLine(idx, {
      productId: prodId,
      unitPrice: moneyInput(prod?.salePrice),
      supplierId: offer?.supplierId || '',
      unitCost: moneyInput(offer?.amount ?? 0),
      fulfillmentSource: hasOwn ? 'own_stock' : 'supplier',
    });
  };

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setError('');
    try {
      const payloadItems = lines.map(l => ({
        productId: l.productId,
        supplierId: l.supplierId || null,
        quantity: Number(l.quantity),
        unitPrice: centsFromInput(l.unitPrice, 'preço unitário'),
        unitCost: centsFromInput(l.unitCost || '0,00', 'custo unitário'),
        fulfillmentSource: l.fulfillmentSource,
      }));
      setBusy(true);
      const res = await apiFetch('/api/orders?mode=' + encodeURIComponent(mode), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'order.create',
          requestId: 'ord-' + crypto.randomUUID(),
          customerName,
          customerEmail,
          customerPhone,
          freight: centsFromInput(freight, 'frete'),
          fees: centsFromInput(fees, 'taxas'),
          paymentStatus,
          internalNotes,
          day: today(),
          items: payloadItems,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Erro ao criar pedido.');
      onCreated();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return <Dialog title="Novo pedido multi-item" subtitle="Adicione uma ou mais peças e escolha a origem de atendimento" onClose={onClose} className="wide-dialog" busy={busy}>
    <form onSubmit={submit}>
      <fieldset disabled={busy} className="form-body">
        <div className="field-row">
          <label className="form-field"><span>Nome do cliente</span><input required value={customerName} onChange={e => setCustomerName(e.target.value)} maxLength={120}/></label>
          <label className="form-field"><span>E-mail (opcional)</span><input type="email" value={customerEmail} onChange={e => setCustomerEmail(e.target.value)} maxLength={160}/></label>
        </div>
        <div className="field-row">
          <label className="form-field"><span>Telefone (opcional)</span><input value={customerPhone} onChange={e => setCustomerPhone(e.target.value)} maxLength={30}/></label>
          <label className="form-field"><span>Pagamento inicial</span>
            <SelectControl value={paymentStatus} onChange={e => setPaymentStatus(e.target.value)}>
              <option value="pending">Pendente (reserva estoque próprio)</option>
              <option value="paid">Já pago</option>
            </SelectControl>
          </label>
        </div>

        <div className="form-section">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <h3>Itens do pedido</h3>
            <button type="button" className="button button-secondary" onClick={addLine}><Plus size={15}/>Adicionar item</button>
          </div>
          {lines.map((line, idx) => {
            const offers = data.offersByProduct.get(line.productId) || [];
            return <div key={idx} className="panel" style={{ padding: 12, marginBottom: 10 }}>
              <div className="field-row">
                <label className="form-field"><span>Produto</span>
                  <SelectControl required value={line.productId} onChange={e => chooseProduct(idx, e.target.value)}>
                    <option value="">Selecione</option>
                    {data.products.map(p => <option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}
                  </SelectControl>
                </label>
                <label className="form-field"><span>Origem</span>
                  <SelectControl value={line.fulfillmentSource} onChange={e => updateLine(idx, { fulfillmentSource: e.target.value })}>
                    <option value="own_stock">Estoque próprio</option>
                    <option value="supplier">Fornecedor</option>
                    <option value="confirm">Sob consulta</option>
                  </SelectControl>
                </label>
              </div>
              <div className="field-row">
                <label className="form-field"><span>Fornecedor (se aplicável)</span>
                  <SelectControl value={line.supplierId} onChange={e => {
                    const off = offers.find(o => o.supplierId === e.target.value);
                    updateLine(idx, { supplierId: e.target.value, unitCost: moneyInput(off?.amount ?? 0) });
                  }}>
                    <option value="">Sem fornecedor</option>
                    {data.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </SelectControl>
                </label>
                <label className="form-field"><span>Quantidade</span>
                  <input type="number" min="1" max="10000" required value={line.quantity} onChange={e => updateLine(idx, { quantity: e.target.value })}/>
                </label>
              </div>
              <div className="field-row">
                <label className="form-field"><span>Preço unitário (R$)</span><input required value={line.unitPrice} onChange={e => updateLine(idx, { unitPrice: e.target.value })}/></label>
                <label className="form-field"><span>Custo unitário (R$)</span><input value={line.unitCost} onChange={e => updateLine(idx, { unitCost: e.target.value })}/></label>
                {lines.length > 1 && <button type="button" className="icon-button" onClick={() => removeLine(idx)} aria-label="Remover item"><Trash2 size={16}/></button>}
              </div>
            </div>;
          })}
        </div>

        <div className="field-row">
          <label className="form-field"><span>Frete cobrado (R$)</span><input value={freight} onChange={e => setFreight(e.target.value)}/></label>
          <label className="form-field"><span>Taxas estimadas (R$)</span><input value={fees} onChange={e => setFees(e.target.value)}/></label>
        </div>
        <label className="form-field"><span>Observações internas</span><textarea rows="2" value={internalNotes} onChange={e => setInternalNotes(e.target.value)} maxLength={500}/></label>
        <InlineError message={error}/>
      </fieldset>
      <footer className="dialog-footer">
        <button type="button" className="button button-secondary" onClick={onClose}>Cancelar</button>
        <button type="submit" className="button button-primary" disabled={busy}>{busy && <Loader2 size={16} className="spin"/>}Salvar pedido</button>
      </footer>
    </form>
  </Dialog>;
}

function OrderDetailDialog({ order, data, mode, canWrite, onClose, onChanged, openInvoice }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nextStatus, setNextStatus] = useState('');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState(order.internalNotes || '');
  const [carrier, setCarrier] = useState(order.shippingCarrier || 'Correios');
  const [service, setService] = useState(order.shippingService || 'SEDEX');
  const [trackingCode, setTrackingCode] = useState('');
  const [shipMethod, setShipMethod] = useState(order.shippingMethod || 'manual');

  const validTransitions = VALID_NEXT_ORDER_STATUS[order.orderStatus] || [];

  async function postOrder(path, payload, msg) {
    setBusy(true); setError('');
    try {
      const res = await apiFetch(path + '?mode=' + encodeURIComponent(mode), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Falha na operação.');
      onChanged(msg);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <Dialog title={'Pedido ' + order.number} subtitle={`${order.customerName} · ${dayLabel(order.day)}`} onClose={onClose} className="wide-dialog" busy={busy}>
    <div className="form-body">
      <div className="invoice-context">
        <div><span>Comercial</span><strong>{orderStatusMeta[order.orderStatus]?.label || order.orderStatus}</strong></div>
        <div><span>Pagamento</span><strong>{paymentStatusMeta[order.paymentStatus]?.label || order.paymentStatus}</strong></div>
        <div><span>Fiscal</span><strong>{order.fiscalStatus}</strong></div>
        <div><span>Entrega</span><strong>{order.shippingStatus}</strong></div>
      </div>

      <div className="sale-totals">
        <div><span>Subtotal</span><strong>{money(order.subtotal)}</strong></div>
        <div><span>Frete</span><strong>{money(order.freight)}</strong></div>
        <div><span>Total</span><strong>{money(order.total)}</strong></div>
      </div>

      {order.shippingAddress?.street && (
        <p className="view-note">
          Endereço: {order.shippingAddress.street}, {order.shippingAddress.number} — {order.shippingAddress.district}, {order.shippingAddress.city}/{order.shippingAddress.state} · CEP {order.shippingAddress.zipcode}
        </p>
      )}

      <div className="form-section">
        <h3>Itens do pedido</h3>
        <DataTable label="Itens" headers={['Peça', 'Origem', { label: 'Qtd', className: 'numeric' }, { label: 'Unit.', className: 'numeric' }, { label: 'Custo', className: 'numeric' }, { label: 'Total', className: 'numeric' }, 'Confirmação']}>
          {(order.items || []).map(item => (
            <tr key={item.id}>
              <td><div className="record-text"><strong>{item.productName}</strong><small>{item.sku}</small></div></td>
              <td>{item.fulfillmentSource === 'own_stock' ? 'Estoque próprio' : item.fulfillmentSource === 'supplier' ? 'Fornecedor' : 'Sob consulta'}</td>
              <td className="numeric">{item.quantity}</td>
              <td className="numeric">{money(item.unitPrice)}</td>
              <td className="numeric">{money(item.unitCost)}</td>
              <td className="numeric cell-strong">{money(item.total)}</td>
              <td>{item.supplierConfirmed ? <Tag tone="green">Confirmado</Tag> : canWrite ? (
                <button className="button button-secondary" disabled={busy} onClick={() => {
                  const supId = item.supplierId || data.offersByProduct.get(item.productId)?.[0]?.supplierId || data.suppliers[0]?.id;
                  if (!supId) return setError('Cadastre um fornecedor antes de confirmar.');
                  postOrder('/api/orders', {
                    action: 'order.confirmSupplier', orderId: order.id, itemId: item.id, supplierId: supId, unitCost: item.unitCost || 0,
                  }, 'Fornecedor confirmado');
                }}>Confirmar fornecedor</button>
              ) : <Tag tone="amber">Pendente</Tag>}</td>
            </tr>
          ))}
        </DataTable>
      </div>

      {canWrite && (
        <div className="form-section">
          <h3>Status e observações internas</h3>
          <div className="field-row">
            <label className="form-field"><span>Avançar status comercial</span>
              <SelectControl value={nextStatus} onChange={e => setNextStatus(e.target.value)}>
                <option value="">Manter atual ({orderStatusMeta[order.orderStatus]?.label})</option>
                {validTransitions.map(s => <option key={s} value={s}>{orderStatusMeta[s]?.label || s}</option>)}
              </SelectControl>
            </label>
            <label className="form-field"><span>Motivo / justificativa</span>
              <input value={reason} onChange={e => setReason(e.target.value)} maxLength={200} placeholder="Opcional"/>
            </label>
          </div>
          <label className="form-field"><span>Observações internas</span>
            <textarea rows="2" value={notes} onChange={e => setNotes(e.target.value)} maxLength={1000}/>
          </label>
          <div style={{ marginTop: 8, display: 'flex', gap: 10 }}>
            <button type="button" className="button button-primary" disabled={busy} onClick={() => postOrder('/api/orders', {
              action: 'order.updateStatus', orderId: order.id, orderStatus: nextStatus || order.orderStatus, internalNotes: notes, reason,
            }, 'Pedido atualizado')}>Salvar alteração</button>
            <button type="button" className="button button-secondary" onClick={openInvoice}><FileText size={16}/>Abrir NF-e</button>
          </div>
        </div>
      )}

      <div className="form-section">
        <h3>Logística e rastreamento</h3>
        {(order.shipments || []).length > 0 && <DataTable label="Remessas" headers={['Modalidade', 'Transportadora', 'Rastreio', 'Status', 'Ações']}>
          {order.shipments.map(s => (
            <tr key={s.id}>
              <td>{s.method}</td>
              <td>{s.carrier || '—'} {s.service ? '· ' + s.service : ''}</td>
              <td>{s.trackingCode || '—'}</td>
              <td><Tag tone={s.status === 'delivered' ? 'green' : 'blue'}>{s.status}</Tag></td>
              <td>{canWrite && s.status !== 'delivered' && s.status !== 'cancelled' && (
                <div style={{ display: 'flex', gap: 6 }}>
                  {s.status !== 'in_transit' && <button className="button button-secondary" disabled={busy} onClick={() => postOrder('/api/shipments', {
                    action: 'shipment.update', shipmentId: s.id, status: 'in_transit', description: 'Objeto em trânsito',
                  }, 'Remessa em trânsito')}>Em trânsito</button>}
                  <button className="button button-secondary" disabled={busy} onClick={() => postOrder('/api/shipments', {
                    action: 'shipment.update', shipmentId: s.id, status: 'delivered', description: 'Entrega confirmada',
                  }, 'Entrega registrada')}>Marcar entregue</button>
                </div>
              )}</td>
            </tr>
          ))}
        </DataTable>}
        {canWrite && !['cancelled', 'refunded'].includes(order.orderStatus) && (
          <div className="field-row" style={{ marginTop: 10 }}>
            <label className="form-field"><span>Modalidade</span>
              <SelectControl value={shipMethod} onChange={e => setShipMethod(e.target.value)}>
                <option value="manual">Envio manual / transportadora</option>
                <option value="carrier">Transportadora integrada</option>
                <option value="pickup">Retirada na loja</option>
              </SelectControl>
            </label>
            <label className="form-field"><span>Transportadora</span><input value={carrier} onChange={e => setCarrier(e.target.value)}/></label>
            <label className="form-field"><span>Rastreio</span><input value={trackingCode} onChange={e => setTrackingCode(e.target.value)} placeholder="BR123456789"/></label>
            <div style={{ alignSelf: 'end' }}>
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => postOrder('/api/shipments', {
                action: 'shipment.create', orderId: order.id, method: shipMethod, carrier, service, trackingCode,
              }, 'Remessa registrada')}><Truck size={15}/>Registrar remessa</button>
            </div>
          </div>
        )}
      </div>

      <div className="form-section">
        <h3>Linha do tempo</h3>
        <ul className="timeline-list">
          {(order.history || []).map(h => (
            <li key={h.id}><strong>{h.domain}</strong>: {h.fromStatus ? `${h.fromStatus} -> ` : ''}{h.toStatus} · <span>{h.reason}</span> <small className="muted">({h.createdAt.slice(0, 16).replace('T', ' ')})</small></li>
          ))}
        </ul>
      </div>
      <InlineError message={error}/>
    </div>
    <footer className="dialog-footer">
      <button type="button" className="button button-secondary" onClick={onClose}>Fechar</button>
    </footer>
  </Dialog>;
}
