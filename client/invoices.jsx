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

function DraftFields({ draft, sale, isProduction }) {
  const [method, setMethod] = useState(draft.payment || '');
  const [integrated, setIntegrated] = useState(draft.paymentIntegration || '');
  const card = ['03', '04'].includes(method);
  const field = (name, label, extra = {}) => <Field name={name} label={label} value={draft[name]} {...extra}/>;
  return <>
    <section className="invoice-fields">
      <h3>Destinatário</h3>
      <div className="field-row">
        {field('name', 'Nome ou razão social', { limit: 60, value: draft.name ?? sale.customer })}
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
        {field('freight', 'Frete cobrado na nota (R$)', { numeric: 'decimal', limit: 16, value: draft.freight ?? '0,00' })}
      </div>
      {field('total', 'Valor total fiscal (R$)', { numeric: 'decimal', limit: 16, value: draft.total ?? moneyInput(sale.unitPrice * sale.quantity) })}
    </section>
    <section className="invoice-fields">
      <h3>Classificação da peça</h3>
      <div className="field-row">
        {field('ncm', 'NCM', { numeric: 'numeric', limit: 8 })}{field('cfop', 'CFOP', { numeric: 'numeric', limit: 4 })}
      </div>
      <div className="field-row">
        {field('unit', 'Unidade comercial', { limit: 6, value: draft.unit ?? 'UN' })}{field('origin', 'Código de origem', { numeric: 'numeric', limit: 1 })}
      </div>
      <div className="field-row">
        {field('icms', 'CST ou CSOSN do ICMS', { limit: 12 })}{field('pis', 'CST do PIS', { limit: 2, numeric: 'numeric' })}
      </div>
      {field('cofins', 'CST da Cofins', { limit: 2, numeric: 'numeric' })}
      <details className="tax-details">
        <summary>Campos complementares da contabilidade</summary>
        <p>Informe os campos da API validados pela contabilidade para o item e para os totais da NF-e.</p>
        {field('extraItem', 'Tributos do item (JSON)', { rows: 3, limit: 4000 })}
        {field('extraTotals', 'Totais tributários (JSON)', { rows: 3, limit: 4000 })}
        {field('extraInfo', 'Informações complementares', { rows: 2, limit: 2000 })}
      </details>
    </section>
  </>;
}

export function InvoiceDialog({ sale, environment, data, mode, onClose, onChanged }) {
  const [payload, setPayload] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const env = environment || data.fiscal.environment;
  const endpoint = '/api/invoices?' + new URLSearchParams({ mode, sale: sale.id, env });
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
  const canEdit = payload && env === data.fiscal.environment && sale.status !== 'cancelled' &&
    (!invoice || ['draft', 'rejected'].includes(invoice.status));
  const mayRefresh = payload?.configured && invoice && ['sending', 'processing', 'authorized', 'rejected'].includes(invoice.status);
  const isProduction = env === 'producao';
  async function perform(action, draft) {
    setBusy(true);
    setError('');
    setConfirm(false);
    try {
      const response = await apiFetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, draft, revision: invoice?.revision }) });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error);
      setPayload(value);
      setDirty(false);
      onChanged(action === 'save' ? 'Rascunho salvo' : null);
    } catch (err) { setError(err.message || 'Não foi possível concluir.'); }
    finally { setBusy(false); }
  }

  return <Dialog title={'NF-e · Pedido ' + sale.number} subtitle={data.byProduct[sale.productId].name + ' · ' + sale.quantity + ' un.'}
    onClose={onClose} busy={busy} className="wide-dialog invoice-dialog">
    {!payload && !error && <Loading text="Carregando os dados fiscais…"/>}
    {payload && <>
      <div className="invoice-context">
        <div><span>Ambiente fiscal</span><strong>{mode !== 'live' ? 'Demonstração' : fiscalEnvironment[env]}</strong></div>
        <div><span>Valor das peças</span><strong>{money(sale.quantity * sale.unitPrice)}</strong></div>
        {status && <Tag tone={status.tone}>{status.label}</Tag>}
      </div>
      <div className="invoice-notices">
        {mode !== 'live' && <p>Use dados fictícios. Os rascunhos ficam na demonstração.</p>}
        {mode === 'live' && !payload.configured && <p>Configure as credenciais da Focus NFe para solicitar autorização neste ambiente.</p>}
        {mode === 'live' && payload.configured && !payload.canSend && !['sending', 'processing', 'authorized', 'denied', 'cancelled'].includes(invoice?.status) &&
          <p>O envio fica disponível para vendas com pagamento confirmado no ambiente fiscal ativo.</p>}
        {invoice?.message && <p role="status">{invoice.message}</p>}
        {invoice?.key && <p className="access-key"><span>Chave de acesso</span><strong>{invoice.key}</strong></p>}
        {invoice?.number && <p>Número da NF-e {invoice.number}</p>}
      </div>
    </>}
    {canEdit && !confirm && <form id="invoice-draft" key={invoice?.revision ?? 'new'}
      onChange={() => { setDirty(true); setConfirm(false); }}
      onSubmit={event => { event.preventDefault(); if (!busy) perform('save', Object.fromEntries(new FormData(event.currentTarget))); }}>
      <fieldset disabled={busy} className="form-body">
        <DraftFields draft={invoice?.draft || {}} sale={sale} isProduction={isProduction}/>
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
    </div>
    {payload && <footer className="dialog-footer invoice-footer">
      {busy && <Loader2 size={18} className="spin" aria-label="Processando"/>}
      {mayRefresh && <button className="button button-secondary" disabled={busy} onClick={() => perform('refresh')}><RefreshCw size={16}/>Consultar status</button>}
      {invoice?.status === 'authorized' && <>
        {invoice.xml && <a className="button button-secondary" href={endpoint + '&file=xml'}><Download size={16}/>XML</a>}
        {invoice.danfe && <a className="button button-primary" href={endpoint + '&file=danfe'}><Download size={16}/>DANFE</a>}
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
  const sales = new Map(data.sales.map(sale => [sale.id, sale]));
  const invoices = data.invoices.map(invoice => ({ ...invoice, sale: sales.get(invoice.saleId) }));
  const existing = new Set(invoices.filter(invoice => invoice.environment === data.fiscal.environment).map(invoice => invoice.saleId));
  const rows = [
    ...invoices,
    ...data.sales.filter(sale => sale.status !== 'cancelled' && !existing.has(sale.id))
      .map(sale => ({ sale, environment: data.fiscal.environment, status: 'none' })),
  ].filter(item => (!status || status === item.status) && normalize(item.sale.number + ' ' + item.sale.customer).includes(normalize(search)));

  return <>
    <PageHeading title="Notas fiscais" subtitle="Prepare e acompanhe as NF-e vinculadas às vendas"
      actions={<a className="button button-secondary" href="#vendas">Ver vendas</a>}/>
    <div className="fiscal-banner"><FileText size={21}/><div>
      <strong>{mode !== 'live' ? 'Demonstração' : fiscalEnvironment[data.fiscal.environment]}</strong>
      <p>{mode !== 'live' ? 'Rascunhos de teste ficam separados da operação real.' :
        data.fiscal.configured ? 'Emissor Focus NFe configurado neste ambiente.' : 'Cadastre o emissor e as credenciais da Focus NFe para transmitir notas.'}</p>
    </div></div>
    <section className="panel listing">
      <div className="list-toolbar"><FilterInput value={search} onChange={setSearch} placeholder="Buscar pedido ou cliente…"/>
        <SelectControl label="Status da NF-e" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="">Todos os status</option><option value="none">Sem rascunho</option>
          {Object.entries(invoiceStatus).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}
        </SelectControl>
      </div>
      {rows.length ? <Paginated key={search + status} rows={rows} render={records => <DataTable label="NF-e por pedido"
        headers={['Pedido', 'Cliente', 'Ambiente', 'Situação', 'NF-e', { label: 'Ação', className: 'end' }]}>
        {records.map(item => <tr key={item.sale.id + item.environment}>
          <td><strong>{item.sale.number}</strong></td><td>{item.sale.customer}</td><td>{mode !== 'live' ? 'Demonstração' : fiscalEnvironment[item.environment]}</td>
          <td><Tag tone={invoiceStatus[item.status]?.tone}>{invoiceStatus[item.status]?.label || 'Sem rascunho'}</Tag></td>
          <td>{item.number || '—'}</td><td className="end"><button className="text-button" onClick={() => open('invoice', item)}>
            {item.status === 'none' ? 'Preparar NF-e' : 'Ver nota'}</button></td>
        </tr>)}
      </DataTable>}/> : <Empty icon={FileText} title="Nenhuma nota encontrada" description="Abra uma venda para preparar a NF-e."/>}
    </section>
  </>;
}
