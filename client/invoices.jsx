import { apiFetch } from './api-client.mjs';
import { useEffect, useState } from 'react';
import { Check, Download, FileText, Loader2, RefreshCw } from 'lucide-react';
import { DataTable, Dialog, Empty, FilterInput, InlineError, Loading, PageHeading, SelectControl, Tag } from './components.jsx';
import { fiscalEnvironment, invoiceStatus } from './invoice-model.mjs';
import { money, moneyInput, normalize } from './model.mjs';
import { Paginated } from './views.jsx';

const payment = { '01': 'Dinheiro', '02': 'Cheque', '03': 'Cartão de crédito', '04': 'Cartão de débito', '15': 'Boleto bancário', '17': 'Pix dinâmico', '20': 'Pix estático', '18': 'Transferência bancária' };

function Field({ name, label, value, options, limit, numeric, rows, type, onChange }) {
  return <label className="form-field">
    <span>{label}</span>
    {options ? <SelectControl name={name} defaultValue={value || ''} label={label} onChange={onChange}>
      <option value="">Selecione</option>{Object.entries(options).map(([key, text]) => <option value={key} key={key}>{text}</option>)}
    </SelectControl> : rows ? <textarea name={name} defaultValue={value} rows={rows} maxLength={limit}/> :
      <input type={type} name={name} defaultValue={value} maxLength={limit} inputMode={numeric}/>}
  </label>;
}

function DraftFields({ draft, sale, order, isProduction }) {
  const [method, setMethod] = useState(draft.payment || '');
  const [integrated, setIntegrated] = useState(draft.paymentIntegration || '');
  const card = ['03', '04'].includes(method);
  const target = order || sale;
  const addr = order?.shippingAddress || {};
  const defaultValues = {
    name: draft.name ?? (order ? order.customerName : sale.customer),
    document: draft.document ?? (order?.customerCpf || ''),
    email: draft.email ?? (order?.customerEmail || ''),
    street: draft.street ?? (addr.street || ''),
    number: draft.number ?? (addr.number || ''),
    district: draft.district ?? (addr.district || ''),
    city: draft.city ?? (addr.city || ''),
    state: draft.state ?? (addr.state || ''),
    zipcode: draft.zipcode ?? (addr.zipcode || ''),
    freight: draft.freight ?? moneyInput(order ? order.freight : 0),
    total: draft.total ?? moneyInput(order ? order.total : sale.unitPrice * sale.quantity),
    ncm: draft.ncm ?? (order?.items?.[0]?.ncm || ''),
    cfop: draft.cfop ?? (order?.items?.[0]?.cfop || '5102'),
    origin: draft.origin ?? (order?.items?.[0]?.origin || '0'),
    unit: draft.unit ?? 'UN',
  };
  const field = (name, label, extra = {}) => <Field name={name} label={label} value={draft[name] ?? defaultValues[name]} {...extra}/>;
  return <>
    <section className="invoice-fields">
      <h3>Destinatário</h3>
      <div className="field-row">
        {field('name', 'Nome ou razão social', { limit: 60 })}
        {field('document', 'CPF ou CNPJ', { limit: 22, numeric: 'numeric' })}
      </div>
      {isProduction && field('email', 'E-mail para enviar XML e DANFE (opcional)', { limit: 60, type: 'email' })}
      <div className="field-row address-row">
        {field('street', 'Logradouro', { limit: 60 })}{field('number', 'Número', { limit: 60 })}
      </div>
      <div className="field-row">
        {field('district', 'Bairro', { limit: 60 })}{field('city', 'Município', { limit: 60 })}
      </div>
      <div className="field-row">
        {field('state', 'UF', { limit: 2 })}{field('zipcode', 'CEP', { limit: 10, numeric: 'numeric' })}
      </div>
      <div className="field-row">
        {field('ieType', 'Tipo de contribuinte', { options: { '1': 'Contribuinte ICMS', '2': 'Contribuinte isento', '9': 'Não contribuinte' } })}
        {field('recipientIE', 'Inscrição estadual, se aplicável', { limit: 14, numeric: 'numeric' })}
      </div>
    </section>
    <section className="invoice-fields">
      <h3>Operação</h3>
      {field('nature', 'Natureza da operação', { limit: 60 })}
      <div className="field-row">
        {field('destination', 'Destino da operação', { options: { '1': 'Interna', '2': 'Interestadual' } })}
        {field('finalConsumer', 'Consumidor final', { options: { '0': 'Não', '1': 'Sim' } })}
      </div>
      <div className="field-row">
        {field('presence', 'Presença do comprador', { options: { '1': 'Presencial', '2': 'Internet', '3': 'Telefone', '5': 'Fora do estabelecimento', '9': 'Não presencial, outros' } })}
        {field('payment', 'Forma de pagamento', { options: payment, onChange: event => setMethod(event.target.value) })}
      </div>
      {card && field('paymentIntegration', 'Integração do cartão', {
        options: { '1': 'Integrado', '2': 'Não integrado' }, onChange: event => setIntegrated(event.target.value),
      })}
      {card && integrated === '1' && <div className="field-row">
        {field('paymentAcquirer', 'CNPJ da credenciadora', { limit: 18, numeric: 'numeric' })}
        {field('paymentAuth', 'Número da autorização', { limit: 128 })}
      </div>}
      <div className="field-row">
        {field('freightMode', 'Modalidade do frete', { options: { '0': 'Contratação pelo emitente', '1': 'Contratação pelo destinatário', '2': 'Contratação por terceiros', '3': 'Transporte próprio do emitente', '4': 'Transporte próprio do destinatário', '9': 'Sem frete' } })}
        {field('freight', 'Frete cobrado na nota (R$)', { numeric: 'decimal', limit: 16 })}
      </div>
      {field('total', 'Valor total fiscal (R$)', { numeric: 'decimal', limit: 16 })}
    </section>
    <section className="invoice-fields">
      <h3>{order ? `Classificação fiscal padrão (${order.items?.length || 0} item(ns))` : 'Classificação da peça'}</h3>
      <div className="field-row">
        {field('ncm', 'NCM padrão', { numeric: 'numeric', limit: 8 })}{field('cfop', 'CFOP padrão', { numeric: 'numeric', limit: 4 })}
      </div>
      <div className="field-row">
        {field('unit', 'Unidade comercial', { limit: 6 })}{field('origin', 'Código de origem padrão', { numeric: 'numeric', limit: 1 })}
      </div>
      <div className="field-row">
        {field('icms', 'CST ou CSOSN do ICMS', { limit: 12 })}{field('pis', 'CST do PIS', { limit: 2, numeric: 'numeric' })}
      </div>
      {field('cofins', 'CST da Cofins', { limit: 2, numeric: 'numeric' })}
      <details className="tax-details">
        <summary>Campos complementares da contabilidade</summary>
        <p>Informe os campos da API validados pela contabilidade para os itens e totais da NF-e.</p>
        {field('extraItem', 'Tributos do item (JSON)', { rows: 3, limit: 4000 })}
        {field('extraTotals', 'Totais tributários (JSON)', { rows: 3, limit: 4000 })}
        {field('extraInfo', 'Informações complementares', { rows: 2, limit: 2000 })}
      </details>
    </section>
  </>;
}

export function InvoiceDialog({ sale, order, environment, data, mode, onClose, onChanged }) {
  const [payload, setPayload] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [showCancel, setShowCancel] = useState(false);
  const [error, setError] = useState('');
  const env = environment || data.fiscal.environment;
  const queryParams = order ? { mode, order: order.id, env } : { mode, sale: sale.id, env };
  const endpoint = '/api/invoices?' + new URLSearchParams(queryParams);
  useEffect(() => {
    const abort = new AbortController();
    apiFetch(endpoint, { signal: abort.signal }).then(async response => {
      const value = await response.json();
      if (!response.ok) throw new Error(value.error);
      setPayload(value);
    }).catch(err => { if (!abort.signal.aborted) setError(err.message); });
    return () => abort.abort();
  }, [endpoint]);

  const invoice = payload?.invoice;
  const status = invoice ? invoiceStatus[invoice.status] : null;
  const targetStatus = order ? order.orderStatus : sale.status;
  const canEdit = payload && env === data.fiscal.environment && targetStatus !== 'cancelled' &&
    (!invoice || ['draft', 'rejected'].includes(invoice.status));
  const mayRefresh = payload?.configured && invoice && ['sending', 'processing', 'authorized', 'rejected'].includes(invoice.status);
  const isProduction = env === 'producao';
  async function perform(action, draft, extra = {}) {
    setBusy(true);
    setError('');
    setConfirm(false);
    setShowCancel(false);
    try {
      const response = await apiFetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, draft, revision: invoice?.revision, ...extra }) });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error);
      setPayload(value);
      setDirty(false);
      onChanged(action === 'save' ? 'Rascunho salvo' : action === 'cancel' ? 'NF-e cancelada' : null);
    } catch (err) { setError(err.message || 'Não foi possível concluir.'); }
    finally { setBusy(false); }
  }

  const subtitle = order
    ? `${order.items?.length || 0} item(ns) · ${order.customerName}`
    : `${data.byProduct[sale.productId].name} · ${sale.quantity} un.`;

  return <Dialog title={'NF-e · Pedido ' + (order ? order.number : sale.number)} subtitle={subtitle}
    onClose={onClose} busy={busy} className="wide-dialog invoice-dialog">
    {!payload && !error && <Loading text="Carregando os dados fiscais…"/>}
    {payload && <>
      <div className="invoice-context">
        <div><span>Ambiente fiscal</span><strong>{mode !== 'live' ? 'Demonstração' : fiscalEnvironment[env]}</strong></div>
        <div><span>Valor das peças</span><strong>{money(order ? order.subtotal : sale.quantity * sale.unitPrice)}</strong></div>
        {status && <Tag tone={status.tone}>{status.label}</Tag>}
      </div>
      <div className="invoice-notices">
        {mode !== 'live' && <p>Use dados fictícios. Os rascunhos ficam na demonstração.</p>}
        {mode === 'live' && !payload.configured && <p>Configure as credenciais da Focus NFe para solicitar autorização neste ambiente.</p>}
        {mode === 'live' && payload.configured && !payload.canSend && !['sending', 'processing', 'authorized', 'denied', 'cancelled'].includes(invoice?.status) &&
          <p>O envio fica disponível para pedidos com pagamento confirmado no ambiente fiscal ativo.</p>}
        {invoice?.message && <p role="status">{invoice.message}</p>}
        {invoice?.key && <p className="access-key"><span>Chave de acesso</span><strong>{invoice.key}</strong></p>}
        {invoice?.number && <p>Número da NF-e {invoice.number}</p>}
      </div>
    </>}
    {canEdit && !confirm && <form id="invoice-draft" key={invoice?.revision ?? 'new'}
      onChange={() => { setDirty(true); setConfirm(false); }}
      onSubmit={event => { event.preventDefault(); if (!busy) perform('save', Object.fromEntries(new FormData(event.currentTarget))); }}>
      <fieldset disabled={busy} className="form-body">
        <DraftFields draft={invoice?.draft || {}} sale={sale} order={order} isProduction={isProduction}/>
      </fieldset>
    </form>}
    <div className="invoice-feedback">
      <InlineError message={error}/>
      {confirm && <div className="confirm-invoice">
        <strong>{isProduction ? 'Emitir NF-e em produção?' : 'Enviar NF-e de homologação?'}</strong>
        <p>{isProduction ? 'A Focus NFe receberá os dados para autorização na SEFAZ.' +
          (invoice?.draft.email ? ' Após a autorização, o emissor enviará XML e DANFE para ' + invoice.draft.email + '.' : '') : 'O emissor processará um documento de teste sem valor fiscal.'}</p>
        <div><button className="button button-secondary" type="button" onClick={() => setConfirm(false)}>Voltar</button>
          <button className="button button-primary" type="button" onClick={() => perform('send')} disabled={busy}>Confirmar envio</button></div>
      </div>}
      {showCancel && <div className="confirm-invoice">
        <strong>Cancelar NF-e autorizada?</strong>
        <label className="form-field" style={{ marginTop: 8 }}><span>Justificativa (mín. 15 caracteres)</span>
          <input value={cancelReason} onChange={e => setCancelReason(e.target.value)} minLength={15} maxLength={255}/>
        </label>
        <div style={{ marginTop: 8 }}>
          <button className="button button-secondary" type="button" onClick={() => setShowCancel(false)}>Voltar</button>
          <button className="button button-primary" type="button" disabled={busy || cancelReason.trim().length < 15}
            onClick={() => perform('cancel', undefined, { justificativa: cancelReason })}>Confirmar cancelamento</button>
        </div>
      </div>}
    </div>
    {payload && <footer className="dialog-footer invoice-footer">
      {busy && <Loader2 size={18} className="spin" aria-label="Processando"/>}
      {mayRefresh && <button className="button button-secondary" disabled={busy} onClick={() => perform('refresh')}><RefreshCw size={16}/>Consultar status</button>}
      {invoice?.status === 'authorized' && <>
        {invoice.xml && <a className="button button-secondary" href={endpoint + '&file=xml'}><Download size={16}/>XML</a>}
        {invoice.danfe && <a className="button button-primary" href={endpoint + '&file=danfe'}><Download size={16}/>DANFE</a>}
        {order && payload.configured && <button type="button" className="button button-secondary" onClick={() => setShowCancel(true)}>Cancelar NF-e</button>}
      </>}
      {canEdit && !confirm && <button type="submit" form="invoice-draft" className="button button-secondary" disabled={busy}>
        <Check size={16}/>Salvar rascunho</button>}
      {canEdit && !confirm && payload.canSend && invoice && <button className="button button-primary" disabled={busy || dirty || confirm} onClick={() => setConfirm(true)}>
        {isProduction ? 'Emitir NF-e' : 'Enviar teste'}</button>}
    </footer>}
  </Dialog>;
}

export function Invoices({ data, mode, open }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const ordersById = new Map((data.orders || []).map(o => [o.id, o]));
  const existingOrderEnv = new Set((data.orderInvoices || []).filter(i => i.environment === data.fiscal.environment).map(i => i.orderId));
  const orderRows = [
    ...(data.orderInvoices || []).map(inv => ({ ...inv, order: ordersById.get(inv.orderId) })).filter(item => item.order),
    ...(data.orders || []).filter(o => o.orderStatus !== 'cancelled' && !existingOrderEnv.has(o.id))
      .map(order => ({ order, environment: data.fiscal.environment, status: 'none' })),
  ].filter(item => (!status || status === item.status) &&
    normalize([item.order.number, item.order.customerName, item.number, item.accessKey].join(' ')).includes(normalize(search)));

  return <>
    <PageHeading title="Notas fiscais" subtitle="Prepare, transmita e acompanhe NF-e de pedidos multi-item"
      actions={<a className="button button-secondary" href="#pedidos">Ver pedidos</a>}/>
    <div className="fiscal-banner"><FileText size={21}/><div>
      <strong>{mode !== 'live' ? 'Demonstração' : fiscalEnvironment[data.fiscal.environment]}</strong>
      <p>{mode !== 'live' ? 'Rascunhos de teste ficam separados da operação real.' :
        data.fiscal.configured ? 'Emissor Focus NFe configurado neste ambiente.' : 'Cadastre o emissor e as credenciais da Focus NFe para transmitir notas.'}</p>
    </div></div>
    <section className="panel listing">
      <div className="list-toolbar"><FilterInput value={search} onChange={setSearch} placeholder="Buscar pedido, cliente, número ou chave…"/>
        <SelectControl label="Status da NF-e" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="">Todos os status</option><option value="none">Sem rascunho</option>
          {Object.entries(invoiceStatus).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}
        </SelectControl>
      </div>
      {orderRows.length ? <Paginated key={search + status} rows={orderRows} render={records => <DataTable label="NF-e por pedido"
        headers={['Pedido', 'Cliente', 'Ambiente', 'Situação', 'NF-e', 'Chave de acesso', { label: 'Ação', className: 'end' }]}>
        {records.map(item => <tr key={item.order.id + item.environment}>
          <td><strong>{item.order.number}</strong></td>
          <td>{item.order.customerName}</td>
          <td>{mode !== 'live' ? 'Demonstração' : fiscalEnvironment[item.environment]}</td>
          <td><Tag tone={invoiceStatus[item.status]?.tone}>{invoiceStatus[item.status]?.label || 'Sem rascunho'}</Tag></td>
          <td>{item.number || '—'}</td>
          <td className="muted" style={{ fontSize: '.78rem' }}>{item.accessKey || '—'}</td>
          <td className="end"><button className="text-button" onClick={() => open('invoice', { order: item.order, environment: item.environment })}>
            {item.status === 'none' ? 'Preparar NF-e' : 'Ver nota'}</button></td>
        </tr>)}
      </DataTable>}/> : <Empty icon={FileText} title="Nenhuma nota encontrada" description="Abra um pedido para preparar a NF-e."/>}
    </section>
  </>;
}
