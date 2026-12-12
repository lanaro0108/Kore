import { apiFetch } from './api-client.mjs';
import { useEffect, useState } from 'react';
import { Check, Download, RefreshCw, ShieldAlert } from 'lucide-react';
import { DataTable, Dialog, Empty, FilterInput, InlineError, Loading, PageHeading, SelectControl, Tag } from './components.jsx';
import { dayLabel, formatInt, money, moneyInput, centsFromInput } from './model.mjs';
import { paymentStatusMeta } from './admin-orders.jsx';


const methodLabels = {
  pix: 'Pix',
  credit_card: 'Cartão de crédito',
  debit_card: 'Cartão de débito',
  boleto: 'Boleto',
  manual: 'Manual',
};

export function Finance({ mode, canWrite, onRefreshParent }) {
  const [finance, setFinance] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('payments');
  const [search, setSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(null);
  const [refundTarget, setRefundTarget] = useState(null);
  const [loading, setLoading] = useState(true);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [provider, setProvider] = useState('');
  const reset = setter => value => { setPage(1); setter(value); };
  const [rev, setRev] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    const params = new URLSearchParams({mode, from, to, page, provider, method: methodFilter, status: statusFilter, q: search});
    setError('');
    setLoading(true);
    const timer = setTimeout(() => apiFetch('/api/finance?' + params, { signal: ctrl.signal })
      .then(async res => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Falha ao carregar financeiro.');
        if (!ctrl.signal.aborted) setFinance(json);
      })
      .catch(err => {
        if (!ctrl.signal.aborted) { setFinance(null); setError(err.message); }
      })
      .finally(() => { if (!ctrl.signal.aborted) setLoading(false); }), 200);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [mode, rev, page, from, to, provider, methodFilter, statusFilter, search]);

  const payments = finance?.payments || [];
  const stats = finance?.stats || {};

  async function action(body) {
    setBusy(true); setError('');
    try {
      const res = await apiFetch('/api/finance?mode=' + encodeURIComponent(mode), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Erro na operação financeira.');
      setRev(v => v + 1);
      onRefreshParent?.();
    } catch (err) {
      if (['payment.refund','refund.review'].includes(body.action)) throw err;
      setError(err.message);
    }
    finally { setBusy(false); }
  }

  async function exportAll() {
    setBusy(true);
    setError('');
    try {
      const all = [];
      for (let current = 1; current <= finance.pages; current++) {
        const params = new URLSearchParams({mode,from,to,page:current,provider,method:methodFilter,status:statusFilter,q:search});
        const response = await apiFetch('/api/finance?' + params);
        if (!response.ok) throw new Error('Falha ao consultar o histórico. Tente novamente.');
        const report = await response.json();
        if (JSON.stringify(report.stats) !== JSON.stringify(finance.stats)) {
          throw new Error('Os pagamentos mudaram. Atualize os filtros antes de exportar.');
        }
        all.push(...report.payments);
      }
      if (all.length !== finance.stats.total || new Set(all.map(p=>p.id)).size !== all.length)
        throw new Error('Histórico alterado durante a exportação. Atualize a página.');
      exportCsv(all);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  function exportCsv(records) {
    const safe = v => /^[\s]*[=+@-]/.test(String(v)) ? "'" + v : String(v ?? '');
    const cell = v => '"' + safe(v).replaceAll('"', '""') + '"';
    const headers = ['Pedido', 'Cliente', 'Método', 'Provedor', 'ID Provedor', 'Status', 'Bruto (R$)', 'Taxa (R$)', 'Líquido (R$)', 'Data'];
    const rows = records.map(p => [
      p.orderNumber, p.customerName, methodLabels[p.method] || p.method, p.provider, p.provider_payment_id,
      paymentStatusMeta[p.status]?.label || p.status, (p.amount / 100).toFixed(2).replace('.', ','),
      ((p.fee_amount || 0) / 100).toFixed(2).replace('.', ','), (p.net_amount / 100).toFixed(2).replace('.', ','),
      new Date(Date.parse(p.created_at)-10800000).toISOString().slice(0,10),
    ]);
    const csv = '\uFEFF' + [headers, ...rows].map(r => r.map(cell).join(';')).join('\r\n');
    const href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = href; link.download = 'kore-financeiro.csv';
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }



  return <>
    <PageHeading
      title="Financeiro e conciliação"
      subtitle={`Provedor ativo: ${finance?.paymentConfig?.provider || 'não configurado'}`}
      actions={<>
        {canWrite && <button className="button button-secondary" disabled={busy} onClick={() => action({ action: 'payment.reconcile' })}>
          <RefreshCw size={16}/>Conciliar pendentes
        </button>}
        <button className="button button-primary" disabled={busy || loading || !payments.length} onClick={exportAll}>
          <Download size={16}/>Exportar CSV filtrado
        </button>
      </>}
    />
    <InlineError message={error}/>

    <p className="muted">Indicadores por criação do pagamento (UTC−3). As abas de histórico exibem os últimos eventos gerais.</p>
    {loading ? <Loading text="Atualizando financeiro…"/> : finance && <div className="stat-strip dashboard-strip">
      <div><span>Bruto capturado</span><strong>{money(stats.grossTotal || 0)}</strong></div>
      <div><span>Capturas / falhas</span><strong>{stats.paidCount} / {stats.failedCount}</strong></div>
      <div><span>Pix emitidos</span><strong>{stats.pixTotal}</strong></div>
      <div><span>Valores recebidos (líquido)</span><strong className="metric-fall">{money(stats.receivedTotal)}</strong></div>
      <div><span>Valores a receber (pendentes)</span><strong>{money(stats.receivableTotal)}</strong></div>
      <div><span>Taxas de intermediação</span><strong>{money(stats.feesTotal)}</strong></div>
      <div><span>Estornos concluídos</span><strong className="metric-rise">{money(stats.refundedTotal)}</strong></div>
      <div><span>Pix (pagos / pend. / exp.)</span><strong>{stats.pixPaid} / {stats.pixPending} / {stats.pixExpired}</strong></div>
      <div><span>Divergências abertas</span><strong className={stats.divergentCount ? 'metric-rise' : ''}>{formatInt(stats.divergentCount)}</strong></div>
    </div>}

    <div className="finance-tabs" style={{ marginBottom: 14 }}>
      {[['payments', 'Pagamentos'], ['reconciliations', 'Conciliação'], ['refunds', 'Estornos'], ['webhooks', 'Webhooks']].map(([k, lbl]) => (
        <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{lbl}</button>
      ))}
    </div>

    {tab === 'payments' && <section className="panel listing">
      <div className="list-toolbar finance-filters">
        <FilterInput value={search} onChange={reset(setSearch)} placeholder="Pedido, provedor ou ID…"/>
        <label>De <input type="date" value={from} onChange={e => reset(setFrom)(e.target.value)}/></label>
        <label>Até <input type="date" value={to} onChange={e => reset(setTo)(e.target.value)}/></label>
        <SelectControl label="Provedor" value={provider} onChange={e => reset(setProvider)(e.target.value)}>
          <option value="">Todos os provedores</option>
          {['mercadopago','asaas','sandbox','manual'].map(v => <option key={v}>{v}</option>)}
        </SelectControl>
        <SelectControl label="Forma de pagamento" value={methodFilter} onChange={e => reset(setMethodFilter)(e.target.value)}>
          <option value="">Todas as formas</option>
          {Object.entries(methodLabels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </SelectControl>
        <SelectControl label="Status do pagamento" value={statusFilter} onChange={e => reset(setStatusFilter)(e.target.value)}>
          <option value="">Todos os status</option>
          {Object.entries(paymentStatusMeta).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </SelectControl>
      </div>
      <div className="finance-pages">
        <button className="button button-secondary" disabled={page <= 1} onClick={() => setPage(page-1)}>Anterior</button>
        <span>{stats.total || 0} pagamentos · Página {finance?.page || 1} de {finance?.pages || 1}</span>
        <button className="button button-secondary" disabled={page >= (finance?.pages || 1)} onClick={() => setPage(page+1)}>Próxima</button>
      </div>
      {!loading && finance && (payments.length ? (
        <DataTable label="Pagamentos" headers={[
          'Pedido', 'Cliente', 'Forma', 'Provedor', 'Status',
          { label: 'Valor', className: 'numeric' }, { label: 'Taxa', className: 'numeric' }, { label: 'Líquido', className: 'numeric' }, 'Ações',
        ]}>
          {payments.map(p => {
            const meta = paymentStatusMeta[p.status] || { label: p.status, tone: 'neutral' };
            return (
              <tr key={p.id}>
                <td><strong>{p.orderNumber}</strong></td>
                <td>{p.customerName}</td>
                <td>{methodLabels[p.method] || p.method}</td>
                <td><div className="record-text"><span>{p.provider}</span>{p.provider_payment_id && <small>{p.provider_payment_id}</small>}</div></td>
                <td><Tag tone={meta.tone}>{meta.label}</Tag></td>
                <td className="numeric">{money(p.amount)}</td>
                <td className="numeric muted">{money(p.fee_amount)}</td>
                <td className="numeric cell-strong">{money(p.net_amount)}</td>
                <td><div className="row-actions">
                  {canWrite && p.status === 'pending' && (p.provider === 'sandbox' || p.method === 'manual') && (
                    <button className="button button-secondary" disabled={busy} onClick={() => action({ action: 'payment.confirmManual', paymentId: p.id })}>
                      <Check size={14}/>Confirmar
                    </button>
                  )}
                  {canWrite && ['paid', 'partially_refunded'].includes(p.status) && (
                    <button className="button button-secondary" disabled={busy} onClick={() => setRefundTarget({ ...p, requestId: crypto.randomUUID() })}>Estornar</button>
                  )}
                </div></td>
              </tr>
            );
          })}
        </DataTable>
      ) : <Empty title="Nenhum pagamento registrado" description="Os pagamentos gerados no checkout aparecerão aqui."/>)}
    </section>}

    {tab === 'reconciliations' && <section className="panel listing">
      {(finance?.reconciliations || []).length ? <DataTable label="Conciliações" headers={['Pedido', 'Esperado', 'Provedor', 'Taxa', 'Status', 'Verificado em', 'Ação']}>
        {finance.reconciliations.map(r => (
          <tr key={r.id}>
            <td><strong>{r.orderNumber}</strong></td>
            <td className="numeric">{money(r.expected_amount)}</td>
            <td className="numeric">{money(r.provider_amount)}</td>
            <td className="numeric">{money(r.provider_fee)}</td>
            <td><Tag tone={r.status === 'matched' || r.status === 'resolved' ? 'green' : 'red'}>{r.status}</Tag></td>
            <td className="no-wrap">{dayLabel(r.checked_at.slice(0, 10))}</td>
            <td>{canWrite && r.status === 'divergent' && (
              <button className="button button-secondary" disabled={busy} onClick={() => action({ action: 'reconciliation.resolve', reconciliationId: r.id, notes: 'Divergência validada pelo financeiro' })}>Resolver</button>
            )}</td>
          </tr>
        ))}
      </DataTable> : <Empty title="Sem registros de conciliação" description="Conciliações são geradas automaticamente na confirmação de pagamento."/>}
    </section>}

    {tab === 'refunds' && <section className="panel listing">
      {(finance?.refunds || []).length ? <DataTable label="Estornos" headers={['Pedido', 'Valor', 'Motivo', 'Status', 'Solicitado por', 'Data', 'Conferência']}>
        {finance.refunds.map(r => (
          <tr key={r.id}>
            <td><strong>{r.orderNumber}</strong></td>
            <td className="numeric cell-strong">{money(r.amount)}</td>
            <td>{r.reason}</td>
            <td><Tag tone={r.status === 'completed' ? 'green' : 'red'}>{r.status}</Tag></td>
            <td>{r.requested_by}</td>
            <td className="no-wrap">{dayLabel(r.created_at.slice(0, 10))}</td>
            <td>{canWrite && r.status === 'pending' ? <button className="button button-secondary" onClick={() => setReview(r)}>Conferir</button> : r.provider_refund_id || '—'}</td>
          </tr>
        ))}
      </DataTable> : <Empty title="Nenhum estorno efetuado" description="Estornos parciais e totais são registrados aqui."/>}
    </section>}

    {tab === 'webhooks' && <section className="panel listing">
      {(finance?.webhooks || []).length ? <DataTable label="Webhooks financeiros" headers={['Provedor', 'Evento', 'Assinatura', 'Status', 'Tentativas', 'Recebido em', 'Erro']}>
        {finance.webhooks.map(w => (
          <tr key={w.id}>
            <td><strong>{w.provider}</strong></td>
            <td>{w.eventType}</td>
            <td><Tag tone={w.signatureValid ? 'green' : 'red'}>{w.signatureValid ? 'Válida' : 'Inválida'}</Tag></td>
            <td><Tag tone={w.status === 'processed' ? 'green' : w.status === 'failed' ? 'red' : 'neutral'}>{w.status}</Tag></td>
            <td className="numeric">{w.attempts}</td>
            <td className="no-wrap">{w.receivedAt.slice(0, 19).replace('T', ' ')}</td>
            <td>{w.errorMessage || '—'}</td>
          </tr>
        ))}
      </DataTable> : <Empty icon={ShieldAlert} title="Nenhum webhook recebido" description="As notificações assinadas dos provedores aparecerão aqui."/>}
    </section>}

    {review && <RefundReview row={review} close={() => setReview(null)} action={action}/>}
    {refundTarget && <RefundDialog payment={refundTarget} onClose={() => setRefundTarget(null)} onSubmit={async (amount, reason) => {
      await action({ action: 'payment.refund', paymentId: refundTarget.id, requestId: refundTarget.requestId, amount, reason });
      setRefundTarget(null);
    }}/>}
  </>;
}

function RefundDialog({ payment, onClose, onSubmit }) {
  const [amount, setAmount] = useState(moneyInput(payment.amount));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <Dialog title={'Estornar pedido ' + payment.orderNumber} subtitle={'Valor original: ' + money(payment.amount)} onClose={onClose} busy={busy}>
    <form onSubmit={async e => {
      e.preventDefault();
      setError('');
      try {
        const cents = centsFromInput(amount, 'valor do estorno');
        setBusy(true);
        await onSubmit(cents, reason);
      } catch (err) { setError(err.message); setBusy(false); }
    }}>
      <fieldset disabled={busy} className="form-body">
        <label className="form-field"><span>Valor do estorno (R$)</span><input required value={amount} onChange={e => setAmount(e.target.value)}/></label>
        <label className="form-field"><span>Motivo do estorno</span><input required value={reason} onChange={e => setReason(e.target.value)} maxLength={240} placeholder="Ex.: Cancelamento solicitado pelo cliente"/></label>
        <InlineError message={error}/>
      </fieldset>
      <footer className="dialog-footer">
        <button type="button" className="button button-secondary" onClick={onClose}>Voltar</button>
        <button type="submit" className="button button-primary" disabled={busy}>Confirmar estorno</button>
      </footer>
    </form>
  </Dialog>;
}


function RefundReview({ row, close, action }) {
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  return <Dialog title={'Conferir estorno · ' + row.orderNumber} onClose={close} busy={busy}>
    <form onSubmit={async e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      setBusy(true);
      try {
        await action({action:'refund.review',refundId:row.id,reference:data.get('reference'),
          outcome:data.get('outcome'),confirmed:data.has('confirmed')});
        close();
      } catch (err) { setError(err.message); setBusy(false); }
    }}>
      <fieldset className="form-body" disabled={busy}>
        <p>Confira {money(row.amount)} no extrato do provedor. Esta ação atualiza apenas o registro local. Se ainda estiver em análise, feche sem salvar.</p>
        <label className="form-field">Protocolo da operação<input required name="reference" minLength={5} maxLength={100}/></label>
        <label className="form-field">Resultado confirmado<select required name="outcome" defaultValue="">
          <option value="">Selecione</option><option value="completed">Estorno concluído</option>
          <option value="failed">Estorno recusado definitivamente</option></select></label>
        <label><input required type="checkbox" name="confirmed"/> Conferi o pedido, o valor e o protocolo no provedor.</label>
        <InlineError message={error}/>
      </fieldset>
      <footer className="dialog-footer"><button type="button" className="button button-secondary" onClick={close}>Cancelar</button>
        <button disabled={busy} className="button button-primary">Registrar conferência</button></footer>
    </form>
  </Dialog>;
}
