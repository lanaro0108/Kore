import { apiFetch } from './api-client.mjs';
import { useMemo, useState } from 'react';
import { AlertTriangle, Calculator, Check, Percent } from 'lucide-react';
import { DataTable, Empty, FilterInput, InlineError, PageHeading, Tag } from './components.jsx';
import { money, moneyInput, centsFromInput, normalize, percent } from './model.mjs';
import { Paginated } from './views.jsx';

export function Pricing({ data, mode, canWrite, onRefresh }) {
  const [search, setSearch] = useState('');
  const [taxPct, setTaxPct] = useState('6,00');
  const [feePct, setFeePct] = useState('4,99');
  const [opsPct, setOpsPct] = useState('5,00');
  const [targetMarginPct, setTargetMarginPct] = useState('25,00');
  const [minMarginPct, setMinMarginPct] = useState('15,00');
  const [freightAvg, setFreightAvg] = useState('0,00');
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  const toBps = str => {
    const val = Number(String(str || '0').replace(',', '.'));
    return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) : 0;
  };

  const taxBps = toBps(taxPct);
  const feeBps = toBps(feePct);
  const opsBps = toBps(opsPct);
  const targetBps = toBps(targetMarginPct);
  const minBps = toBps(minMarginPct);
  const freightCents = useMemo(() => {
    try { return centsFromInput(freightAvg || '0', 'frete'); } catch { return 0; }
  }, [freightAvg]);

  const rows = useMemo(() => {
    const totalDeductionRatio = (taxBps + feeBps + opsBps) / 10000;
    const denominator = 1 - totalDeductionRatio - (targetBps / 10000);
    return (data.products || [])
      .filter(p => normalize(p.name + ' ' + p.sku + ' ' + p.category).includes(normalize(search)))
      .map(p => {
        const offers = (data.offersByProduct.get(p.id) || []).filter(o => o.amount != null);
        // Pick best supplier considering total cost + lead time penalty awareness
        const sortedOffers = [...offers].sort((a, b) => a.amount - b.amount);
        const bestOffer = sortedOffers[0] || null;
        const baseCost = bestOffer ? bestOffer.amount + freightCents : null;
        const sale = p.salePrice || 0;
        const variableDeductions = Math.round(sale * totalDeductionRatio);
        const netProfit = baseCost != null ? sale - baseCost - variableDeductions : null;
        const realMargin = sale > 0 && netProfit != null ? netProfit / sale : null;
        const markup = baseCost > 0 && sale > 0 ? (sale - baseCost) / baseCost : null;
        const suggestedPrice = baseCost != null && denominator > 0.05 ? Math.ceil(baseCost / denominator) : null;
        const insufficient = realMargin != null && (realMargin * 10000) < minBps;
        return {
          product: p,
          bestOffer,
          supplierName: bestOffer ? data.bySupplier[bestOffer.supplierId]?.name : '—',
          baseCost,
          netProfit,
          realMargin,
          markup,
          suggestedPrice,
          insufficient,
        };
      });
  }, [data, search, taxBps, feeBps, opsBps, targetBps, minBps, freightCents]);

  const alertCount = rows.filter(r => r.insufficient).length;

  async function applyPrice(productId, salePrice) {
    setBusyId(productId); setError('');
    try {
      const res = await apiFetch('/api/orders?mode=' + encodeURIComponent(mode), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pricing.applyPrice', productId, salePrice }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Erro ao aplicar preço.');
      onRefresh('Preço atualizado manualmente');
    } catch (err) { setError(err.message); }
    finally { setBusyId(''); }
  }

  return <>
    <PageHeading
      title="Precificação e margens"
      subtitle="Simule preço sugerido considerando custo de aquisição, frete de entrada, impostos, taxas e margem líquida"
    />
    <InlineError message={error}/>

    <section className="panel" style={{ padding: 18, marginBottom: 18 }}>
      <div className="field-row">
        <label className="form-field"><span>Impostos est. (%)</span><input value={taxPct} onChange={e => setTaxPct(e.target.value)}/></label>
        <label className="form-field"><span>Taxas pagamento (%)</span><input value={feePct} onChange={e => setFeePct(e.target.value)}/></label>
        <label className="form-field"><span>Despesas operacionais (%)</span><input value={opsPct} onChange={e => setOpsPct(e.target.value)}/></label>
        <label className="form-field"><span>Frete médio aquisição (R$)</span><input value={freightAvg} onChange={e => setFreightAvg(e.target.value)}/></label>
        <label className="form-field"><span>Margem líquida alvo (%)</span><input value={targetMarginPct} onChange={e => setTargetMarginPct(e.target.value)}/></label>
        <label className="form-field"><span>Margem mínima alerta (%)</span><input value={minMarginPct} onChange={e => setMinMarginPct(e.target.value)}/></label>
      </div>
      <p className="view-note" style={{ marginTop: 10 }}>
        Margem líquida = (Preço − Custo − Impostos − Taxas − Operacional) / Preço. Markup = (Preço − Custo) / Custo. Os preços públicos nunca são alterados automaticamente sem sua confirmação explícita.
      </p>
    </section>

    <div className="stat-strip sales-strip">
      <div><span>Produtos analisados</span><strong>{formatInt(rows.length)}</strong></div>
      <div><span>Margem abaixo do mínimo</span><strong className={alertCount ? 'metric-rise' : 'metric-fall'}>{formatInt(alertCount)}</strong></div>
      <div><span>Carga tributária + taxas</span><strong>{((taxBps + feeBps + opsBps) / 100).toFixed(2).replace('.', ',')}%</strong></div>
    </div>

    <section className="panel listing">
      <div className="list-toolbar">
        <FilterInput value={search} onChange={setSearch} placeholder="Buscar peça, SKU ou categoria…"/>
      </div>
      {rows.length ? <Paginated rows={rows} unit={['peça', 'peças']} render={records => (
        <DataTable label="Simulação de precificação" headers={[
          'Peça', 'Melhor fornecedor', { label: 'Custo + Frete', className: 'numeric' },
          { label: 'Preço atual', className: 'numeric' }, { label: 'Margem líq.', className: 'numeric' },
          { label: 'Markup', className: 'numeric' }, { label: 'Sugerido', className: 'numeric' }, { label: 'Ação', className: 'end' },
        ]}>
          {records.map(r => (
            <tr key={r.product.id}>
              <td><div className="record-text"><strong>{r.product.name}</strong><small>{r.product.sku}</small></div></td>
              <td>{r.supplierName}</td>
              <td className="numeric">{money(r.baseCost)}</td>
              <td className="numeric cell-strong">{money(r.product.salePrice)}</td>
              <td className="numeric">
                {r.realMargin == null ? '—' : <Tag tone={r.insufficient ? 'red' : 'green'}>{percent(r.realMargin)}</Tag>}
              </td>
              <td className="numeric muted">{percent(r.markup)}</td>
              <td className="numeric">{money(r.suggestedPrice)}</td>
              <td className="end">
                {canWrite && r.suggestedPrice != null && r.suggestedPrice !== r.product.salePrice ? (
                  <button className="button button-secondary" disabled={busyId === r.product.id}
                    onClick={() => applyPrice(r.product.id, r.suggestedPrice)}>
                    <Check size={14}/>Aplicar {money(r.suggestedPrice)}
                  </button>
                ) : <span className="muted">—</span>}
              </td>
            </tr>
          ))}
        </DataTable>
      )}/> : <Empty icon={Calculator} title="Nenhum produto encontrado" description="Cadastre produtos e cotações de fornecedores para simular preços."/>}
    </section>
  </>;
}
