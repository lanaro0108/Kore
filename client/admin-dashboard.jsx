import { useMemo, useState } from 'react';
import { AlertTriangle, BarChart3, CheckCircle2, Clock, Package, RefreshCw, ShoppingBag, TrendingUp } from 'lucide-react';
import { DataTable, Empty, PageHeading, SelectControl, Tag } from './components.jsx';
import { dayLabel, formatInt, money, percent, shiftDay, today } from './model.mjs';

export function AdminDashboard({ data, onAdjustStock, onOpenOrder }) {
  const [days, setDays] = useState(30);
  const endDay = today();
  const startDay = shiftDay(endDay, 1 - days);

  const metrics = useMemo(() => {
    const orders = (data.orders || []).filter(o => o.day >= startDay && o.day <= endDay);
    let grossRevenue = 0;
    let netReceived = 0;
    let totalCost = 0;
    let totalFees = 0;
    let totalFreight = 0;
    let paidCount = 0;
    let pendingCount = 0;
    let cancelledCount = 0;
    const productSales = new Map();
    const dailyMap = new Map();

    for (const o of orders) {
      if (o.orderStatus === 'cancelled') {
        cancelledCount++;
        continue;
      }
      grossRevenue += o.total;
      totalFreight += o.freight || 0;
      totalFees += o.fees || 0;

      const isPaid = ['paid', 'partially_refunded'].includes(o.paymentStatus);
      if (isPaid) {
        paidCount++;
        netReceived += o.total - (o.fees || 0);
        const dayEntry = dailyMap.get(o.day) || { day: o.day, orders: 0, revenue: 0 };
        dayEntry.orders++;
        dayEntry.revenue += o.total;
        dailyMap.set(o.day, dayEntry);
      } else {
        pendingCount++;
      }

      for (const item of o.items || []) {
        totalCost += (item.unitCost || 0) * item.quantity;
        if (isPaid) {
          const prev = productSales.get(item.productId) || {
            productId: item.productId, name: item.productName, sku: item.sku, qty: 0, revenue: 0,
          };
          prev.qty += item.quantity;
          prev.revenue += item.total;
          productSales.set(item.productId, prev);
        }
      }
    }

    const activeOrders = orders.length - cancelledCount;
    const avgTicket = activeOrders > 0 ? Math.round(grossRevenue / activeOrders) : 0;
    const grossMargin = grossRevenue - totalCost;
    const estimatedOperating = grossRevenue - totalCost - totalFees - totalFreight;
    const marginRatio = grossRevenue > 0 ? grossMargin / grossRevenue : null;

    const criticalStock = (data.products || []).filter(p => {
      const available = Math.max(0, (p.ownStock || 0) - (p.reservedStock || 0));
      return p.status === 'active' && (available <= (p.minStock || 0) || (p.minStock > 0 && available <= p.minStock));
    }).slice(0, 12);

    const topProducts = [...productSales.values()].sort((a, b) => b.qty - a.qty).slice(0, 8);
    const dailySeries = [...dailyMap.values()].sort((a, b) => a.day.localeCompare(b.day));

    return {
      totalOrders: orders.length,
      paidCount,
      pendingCount,
      cancelledCount,
      grossRevenue,
      netReceived,
      avgTicket,
      totalCost,
      totalFees,
      totalFreight,
      grossMargin,
      estimatedOperating,
      marginRatio,
      criticalStock,
      topProducts,
      dailySeries,
    };
  }, [data.orders, data.products, startDay, endDay]);

  const maxDailyRevenue = Math.max(1, ...metrics.dailySeries.map(d => d.revenue));

  return <>
    <PageHeading
      title="Visão geral da operação"
      subtitle={`Indicadores reais de ${dayLabel(startDay)} até ${dayLabel(endDay)}`}
      actions={<SelectControl label="Período do dashboard" value={days} onChange={e => setDays(Number(e.target.value))}>
        <option value={1}>Hoje</option>
        <option value={7}>Últimos 7 dias</option>
        <option value={14}>Últimos 14 dias</option>
        <option value={30}>Últimos 30 dias</option>
        <option value={90}>Últimos 90 dias</option>
      </SelectControl>}
    />

    <div className="stat-strip dashboard-strip">
      <div><span>Faturamento bruto</span><strong>{money(metrics.grossRevenue)}</strong></div>
      <div><span>Recebido líquido (pós-taxas)</span><strong>{money(metrics.netReceived)}</strong></div>
      <div><span>Ticket médio</span><strong>{money(metrics.avgTicket)}</strong></div>
      <div><span>Custo das mercadorias</span><strong>{money(metrics.totalCost)}</strong></div>
      <div><span>Margem bruta estimada</span><strong className={metrics.grossMargin < 0 ? 'metric-rise' : 'metric-fall'}>
        {money(metrics.grossMargin)} {metrics.marginRatio != null && <small>({percent(metrics.marginRatio)})</small>}
      </strong></div>
      <div><span>Resultado operacional est.</span><strong className={metrics.estimatedOperating < 0 ? 'metric-rise' : 'metric-fall'}>
        {money(metrics.estimatedOperating)}
      </strong></div>
    </div>

    <div className="stat-strip sales-strip">
      <div><span>Pedidos no período</span><strong>{formatInt(metrics.totalOrders)}</strong></div>
      <div><span>Pagos</span><strong className="metric-fall">{formatInt(metrics.paidCount)}</strong></div>
      <div><span>Pendentes / confirmação</span><strong>{formatInt(metrics.pendingCount)}</strong></div>
      <div><span>Cancelados</span><strong className="metric-rise">{formatInt(metrics.cancelledCount)}</strong></div>
      <div><span>Taxas registradas</span><strong>{money(metrics.totalFees)}</strong></div>
      <div><span>Frete registrado</span><strong>{money(metrics.totalFreight)}</strong></div>
    </div>

    <p className="view-note">
      Os valores acima consideram pedidos reais registrados no período. O resultado operacional é uma estimativa gerencial (faturamento bruto menos custo de mercadoria, taxas e frete) e não substitui apuração contábil.
    </p>

    <div className="dashboard-grid">
      <section className="panel listing">
        <div className="panel-header">
          <div><h2>Evolução de vendas pagas</h2><p>Faturamento confirmado por dia no período</p></div>
        </div>
        {metrics.dailySeries.length ? <div className="daily-bars">
          {metrics.dailySeries.map(d => (
            <div className="daily-bar-row" key={d.day}>
              <span className="no-wrap">{dayLabel(d.day)}</span>
              <div className="daily-bar-track"><span style={{ width: Math.max(4, Math.round(d.revenue / maxDailyRevenue * 100)) + '%' }}/></div>
              <strong className="numeric">{money(d.revenue)}</strong>
              <small className="muted">{formatInt(d.orders)} ped.</small>
            </div>
          ))}
        </div> : <Empty icon={BarChart3} title="Sem vendas pagas neste período" description="Os gráficos são preenchidos somente com pedidos pagos reais."/>}
      </section>

      <section className="panel listing">
        <div className="panel-header">
          <div><h2>Produtos mais vendidos</h2><p>Itens de pedidos com pagamento confirmado</p></div>
        </div>
        {metrics.topProducts.length ? <DataTable label="Produtos mais vendidos" headers={['Peça', { label: 'Qtd.', className: 'numeric' }, { label: 'Receita', className: 'numeric' }]}>
          {metrics.topProducts.map(item => (
            <tr key={item.productId}>
              <td><div className="record-text"><strong>{item.name}</strong><small>{item.sku}</small></div></td>
              <td className="numeric">{formatInt(item.qty)}</td>
              <td className="numeric cell-strong">{money(item.revenue)}</td>
            </tr>
          ))}
        </DataTable> : <Empty icon={ShoppingBag} title="Sem itens vendidos no período" description="Acompanhe os produtos mais procurados assim que houver pedidos pagos."/>}
      </section>
    </div>

    <section className="panel listing" style={{ marginTop: 18 }}>
      <div className="panel-header">
        <div><h2>Estoque próprio crítico</h2><p>Peças ativas com saldo disponível menor ou igual ao estoque mínimo</p></div>
      </div>
      {metrics.criticalStock.length ? <DataTable label="Estoque próprio crítico" headers={[
        'Produto', { label: 'Físico', className: 'numeric' }, { label: 'Reservado', className: 'numeric' },
        { label: 'Disponível', className: 'numeric' }, { label: 'Mínimo', className: 'numeric' }, { label: 'Ação', className: 'end' },
      ]}>
        {metrics.criticalStock.map(p => {
          const avail = Math.max(0, (p.ownStock || 0) - (p.reservedStock || 0));
          return (
            <tr key={p.id}>
              <td><div className="record-text"><strong>{p.name}</strong><small>{p.sku}</small></div></td>
              <td className="numeric">{formatInt(p.ownStock || 0)}</td>
              <td className="numeric">{formatInt(p.reservedStock || 0)}</td>
              <td className="numeric"><Tag tone={avail === 0 ? 'red' : 'amber'}>{formatInt(avail)}</Tag></td>
              <td className="numeric">{formatInt(p.minStock || 0)}</td>
              <td className="end">
                <button className="button button-secondary" onClick={() => onAdjustStock(p)}>Ajustar saldo</button>
              </td>
            </tr>
          );
        })}
      </DataTable> : <Empty icon={CheckCircle2} title="Nenhum item em alerta crítico" description="Cadastre um estoque mínimo nas peças para monitorar rupturas."/>}
    </section>
  </>;
}
