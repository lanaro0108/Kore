import { useMemo, useState } from 'react';
import { publicDemo } from './api-client.mjs';
import { Activity, Building2, Database, Download, FileText, FlaskConical, Package, Pencil, Plus, ShoppingBag, Tag as TagIcon } from 'lucide-react';
import {
  ChangesTable, DataTable, Empty, FilterInput, PageHeading, PeriodSelect, ProductMark, SelectControl, Tag,
} from './components.jsx';
import { invoiceStatus } from './invoice-model.mjs';
import {
  dayLabel, financials, formatInt, money, normalize, percent, priceDirection, quantityLabel, saleStatus, shiftDay, today,
} from './model.mjs';

export function Paginated({ rows, render, unit = ['registro', 'registros'] }) {
  const [page, setPage] = useState(1);
  const size = 15;
  const total = Math.ceil(rows.length / size);
  const current = Math.min(page, total);
  return <>
    {render(rows.slice((current - 1) * size, current * size))}
    <footer className="table-footer">
      <span>{quantityLabel(rows.length, ...unit)}</span>
      {total > 1 && <div className="pagination">
        <button className="button button-secondary" disabled={current <= 1} onClick={() => setPage(current - 1)}>Anterior</button>
        <span>{current} / {total}</span>
        <button className="button button-secondary" disabled={current >= total} onClick={() => setPage(current + 1)}>Próxima</button>
      </div>}
    </footer>
  </>;
}

function StatusFilter({ value, onChange }) {
  return <SelectControl label="Situação do cadastro" value={value} onChange={event => onChange(event.target.value)}>
    <option value="">Todas as situações</option><option value="active">Ativos</option><option value="inactive">Inativos</option>
  </SelectControl>;
}

export function SupplierFilter({ data, value, onChange }) {
  return <SelectControl label="Filtrar por fornecedor" value={value} onChange={event => onChange(event.target.value)}>
    <option value="">Todos os fornecedores</option>
    {data.suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
  </SelectControl>;
}

export function Suppliers({ data, open }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const rows = data.suppliers.filter(supplier => (!status || supplier.status === status) &&
    normalize([supplier.name, supplier.document, supplier.contact, supplier.email].join(' ')).includes(normalize(search)));
  return <>
    <PageHeading title="Fornecedores" subtitle="Contatos, prazos e produtos vinculados"
      actions={<button className="button button-primary" onClick={() => open('supplier')}><Plus size={18}/>Novo fornecedor</button>}/>
    <section className="panel listing">
      <div className="list-toolbar"><FilterInput value={search} onChange={setSearch} placeholder="Buscar fornecedor…"/>
        <StatusFilter value={status} onChange={setStatus}/></div>
      {rows.length ? <Paginated key={search + status} rows={rows} unit={['fornecedor', 'fornecedores']} render={records =>
        <DataTable label="Fornecedores cadastrados" headers={['Fornecedor', 'Contato', 'Produtos', 'Prazo', 'Situação', { label: 'Ações', className: 'end' }]}>
          {records.map(supplier => <tr key={supplier.id}>
            <td><div className="record-title"><span className="row-mark tone-violet"><Building2 size={17}/></span>
              <span><strong>{supplier.name}</strong><small>{supplier.document || supplier.website || 'Fornecedor'}</small></span></div></td>
            <td><div className="record-text"><span>{supplier.contact || '—'}</span>{supplier.email && <small>{supplier.email}</small>}</div></td>
            <td>{formatInt(data.offersBySupplier.get(supplier.id)?.length || 0)}</td>
            <td className="no-wrap">{supplier.leadDays == null ? '—' : quantityLabel(supplier.leadDays, 'dia', 'dias')}</td>
            <td><Tag tone={supplier.status === 'active' ? 'green' : 'neutral'} dot>{supplier.status === 'active' ? 'Ativo' : 'Inativo'}</Tag></td>
            <td className="end"><button className="icon-button" onClick={() => open('supplier', supplier)} aria-label={'Editar ' + supplier.name}><Pencil size={16}/></button></td>
          </tr>)}
        </DataTable>}/> : <Empty icon={Building2} title={data.suppliers.length ? 'Nenhum fornecedor encontrado' : 'Cadastre seu primeiro fornecedor'}
        description={data.suppliers.length ? 'Ajuste a busca ou o filtro de situação.' : 'Use o cadastro para vincular custos de compra e acompanhar os preços.'}
        action={!data.suppliers.length && <button className="button button-secondary" onClick={() => open('supplier')}>Cadastrar fornecedor</button>}/>}
    </section>
  </>;
}

export function Products({ data, open }) {
  const [search, setSearch] = useState('');
  const [supplier, setSupplier] = useState('');
  const [category, setCategory] = useState('');
  const categories = [...new Set(data.products.map(product => product.category).filter(Boolean))].sort();
  const rows = data.products.filter(product => (!category || product.category === category) &&
    (!supplier || data.offersByProduct.get(product.id)?.some(offer => offer.supplierId === supplier)) &&
    normalize([product.name, product.sku, product.category].join(' ')).includes(normalize(search)));
  return <>
    <PageHeading title="Peças" subtitle="Catálogo, preços de venda e ofertas de fornecedores"
      actions={<button className="button button-primary" onClick={() => open('product')}><Plus size={18}/>Novo produto</button>}/>
    <section className="panel listing">
      <div className="list-toolbar">
        <FilterInput value={search} onChange={setSearch} placeholder="Buscar nome ou SKU…"/>
        <SupplierFilter data={data} value={supplier} onChange={setSupplier}/>
        <SelectControl label="Categoria" value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">Todas as categorias</option>{categories.map(name => <option key={name}>{name}</option>)}
        </SelectControl>
      </div>
      {rows.length ? <Paginated key={search + supplier + category} rows={rows} unit={['produto', 'produtos']} render={records =>
        <DataTable label="Produtos cadastrados" headers={['Produto', 'Categoria', 'Fornecedores',
          { label: 'Custo de compra', className: 'numeric' }, { label: 'Preço de venda', className: 'numeric' },
          { label: 'Estoque próprio', className: 'numeric' }, 'Loja', 'Situação', { label: 'Ações', className: 'end' }]}>
          {records.map(product => {
            const offers = data.offersByProduct.get(product.id) || [];
            const best = supplier ? offers.find(offer => offer.supplierId === supplier) : offers[0];
            return <tr key={product.id}>
              <td><div className="record-title"><ProductMark product={product}/><span><strong>{product.name}</strong><small>{product.sku}</small></span></div></td>
              <td>{product.category || '—'}</td>
              <td>{offers.length ? <div className="record-text"><span>{data.bySupplier[best.supplierId].name}</span>
                {offers.length > 1 && <small>{quantityLabel(offers.length, 'oferta', 'ofertas')}</small>}</div> : '—'}</td>
              <td className="numeric">{money(best?.amount)}</td>
              <td className="numeric cell-strong">{money(product.salePrice)}</td>
              <td className="numeric">{product.ownStock}</td>
              <td><Tag tone={product.storeEnabled && product.status === 'active' ? 'green' : 'neutral'}>
                {product.storeEnabled && product.status === 'active' ? 'Publicado' : 'Rascunho'}</Tag></td>
              <td><Tag tone={product.status === 'active' ? 'green' : 'neutral'} dot>{product.status === 'active' ? 'Ativo' : 'Inativo'}</Tag></td>
              <td className="end"><div className="row-actions">
                <button className="icon-button" onClick={() => open('price', { productId: product.id, supplierId: best?.supplierId })}
                  aria-label={'Registrar preço de ' + product.name} title="Registrar preço"><TagIcon size={16}/></button>
                <button className="icon-button" onClick={() => open('product', product)} aria-label={'Editar ' + product.name} title="Editar"><Pencil size={16}/></button>
              </div></td>
            </tr>;
          })}
        </DataTable>}/> : <Empty icon={Package} title={data.products.length ? 'Nenhum produto encontrado' : 'Cadastre seu primeiro produto'}
        description={data.products.length ? 'Ajuste a busca ou os filtros.' : 'Adicione um produto para registrar preços de compra e vendas.'}
        action={!data.products.length && <button className="button button-secondary" onClick={() => open('product')}>Cadastrar produto</button>}/>}
    </section>
  </>;
}

export function exportPrices(rows, data) {
  const safeText = value => /^[\s]*[=+@-]/.test(value) ? "'" + value : value;
  const csvCell = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  const localNumber = cents => cents == null ? '' : (cents / 100).toFixed(2).replace('.', ',');
  const labels = ['Data', 'Peça', 'SKU', 'Fornecedor', 'Data do preço anterior', 'Preço anterior (R$)', 'Preço atual (R$)', 'Diferença (R$)', 'Variação', 'Estoque', 'Situação'];
  const records = rows.map(change => {
    const product = data.byProduct[change.productId];
    const delta = change.amount == null || change.previous == null ? null : change.amount - change.previous;
    const statuses = { up: 'Aumento', down: 'Redução', same: 'Sem mudança', first: 'Primeiro registro', missing: 'Sem cotação' };
    return [dayLabel(change.day), safeText(product.name), safeText(product.sku), safeText(data.bySupplier[change.supplierId].name),
      change.previousDay ? dayLabel(change.previousDay) : '', localNumber(change.previous), localNumber(change.amount),
      localNumber(delta),
      delta != null && change.previous > 0 ? percent(delta / change.previous) : '',
      change.stock ?? '', statuses[priceDirection(change)]];
  });
  const contents = '\uFEFF' + [labels, ...records].map(row => row.map(csvCell).join(';')).join('\r\n');
  const href = URL.createObjectURL(new Blob([contents], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = 'kore-relatorio-' + data.range.start + (data.range.start === data.range.end ? '' : '-a-' + data.range.end) + '.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function RangeForm({ range, setRange }) {
  const [start, setStart] = useState(range.start);
  const [end, setEnd] = useState(range.end);
  return <form className="range-form" onSubmit={event => { event.preventDefault(); setRange({ start, end }); }}>
    <label>De<input type="date" value={start} min={end ? shiftDay(end, -365) : undefined}
      max={end || today()} required onChange={event => setStart(event.target.value)}/></label>
    <label>Até<input type="date" value={end} min={start} max={today()} required onChange={event => setEnd(event.target.value)}/></label>
    <button className="button button-secondary" type="submit">Aplicar período</button>
  </form>;
}

export function Prices({ data, period, changePeriod, setRange, open, openHistory, report = false }) {
  const [search, setSearch] = useState('');
  const [supplier, setSupplier] = useState('');
  const [direction, setDirection] = useState('');
  const rows = useMemo(() => {
    const needle = normalize(search);
    return data.changes.filter(change => {
      const product = data.byProduct[change.productId];
      return (!supplier || supplier === change.supplierId) && (!direction || direction === priceDirection(change)) &&
        normalize(product.name + ' ' + product.sku).includes(needle);
    });
  }, [data, search, supplier, direction]);
  const up = rows.filter(change => priceDirection(change) === 'up').length;
  const down = rows.filter(change => priceDirection(change) === 'down').length;
  const same = rows.filter(change => priceDirection(change) === 'same').length;
  return <>
    <PageHeading title={report ? 'Histórico de preços' : 'Monitoramento de preços'}
      subtitle={report ? 'Consulte e exporte os lançamentos de um período' : 'Compare os preços registrados por produto e fornecedor'}
      actions={report ? <button className="button button-primary" disabled={!rows.length} onClick={() => exportPrices(rows, data)}>
        <Download size={17}/>Exportar CSV</button> : <>
        <PeriodSelect period={period} changePeriod={changePeriod}/>
        <button className="button button-primary" onClick={() => open('price')}><Plus size={18}/>Registrar preço</button>
      </>}/>
    {report && <div className="panel report-period">
      <RangeForm key={data.range.start + data.range.end} range={data.range} setRange={setRange}/>
      <div className="range-caption"><FileText size={16}/>{dayLabel(data.range.start)} a {dayLabel(data.range.end)}</div>
    </div>}
    <div className="stat-strip">
      <div><span>Lançamentos no período</span><strong>{formatInt(rows.length)}</strong></div>
      <div><span>Aumentos</span><strong className="metric-rise">{formatInt(up)}</strong></div>
      <div><span>Reduções</span><strong className="metric-fall">{formatInt(down)}</strong></div>
      <div><span>Sem variação</span><strong>{formatInt(same)}</strong></div>
    </div>
    <section className="panel listing">
      <div className="list-toolbar">
        <FilterInput value={search} onChange={setSearch} placeholder="Buscar produto ou SKU…"/>
        <SupplierFilter data={data} value={supplier} onChange={setSupplier}/>
        <SelectControl label="Tipo de variação" value={direction} onChange={event => setDirection(event.target.value)}>
          <option value="">Todas as variações</option><option value="up">Aumentos</option><option value="down">Reduções</option>
          <option value="same">Sem variação</option><option value="first">Primeiro registro</option>
        </SelectControl>
      </div>
      {rows.length ? <Paginated key={[search, supplier, direction, data.range.start, data.range.end].join('|')} rows={rows}
        unit={['lançamento', 'lançamentos']} render={records => <ChangesTable data={data} rows={records} openHistory={openHistory} showDifference/>}/> :
        <Empty icon={Activity} title="Nenhum lançamento encontrado" description="Ajuste os filtros ou registre um preço de compra."
          action={<button className="button button-secondary" onClick={() => open('price')}>Registrar preço</button>}/>}
    </section>
    <p className="view-note">A comparação usa o último registro do dia e o valor mais recente de um dia anterior. Se houver registros apenas no mesmo dia, usa o primeiro valor desse dia.</p>
  </>;
}

export function Sales({ data, open }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const rows = data.sales.filter(sale => (!status || status === sale.status) &&
    normalize([sale.customer, sale.number, data.byProduct[sale.productId].name].join(' ')).includes(normalize(search)));
  const totals = rows.reduce((total, sale) => {
    if (sale.status === 'cancelled') return total;
    const numbers = financials(sale);
    return { revenue: total.revenue + numbers.revenue, profit: total.profit + numbers.profit };
  }, { revenue: 0, profit: 0 });
  return <>
    <PageHeading title="Vendas e pedidos" subtitle="Acompanhe seus pedidos e a margem de cada venda"
      actions={<button className="button button-primary" onClick={() => open('sale')}><Plus size={18}/>Nova venda</button>}/>
    <div className="stat-strip sales-strip">
      <div><span>Pedidos na seleção</span><strong>{formatInt(rows.length)}</strong></div>
      <div><span>Valor das vendas</span><strong>{money(totals.revenue)}</strong></div>
      <div><span>Lucro estimado</span><strong className={totals.profit < 0 ? 'metric-rise' : 'metric-fall'}>{money(totals.profit)}</strong></div>
    </div>
    <section className="panel listing">
      <div className="list-toolbar">
        <FilterInput value={search} onChange={setSearch} placeholder="Buscar pedido, produto ou cliente…"/>
        <SelectControl label="Situação do pedido" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="">Todas as situações</option>
          {Object.entries(saleStatus).map(([value, item]) => <option key={value} value={value}>{item.text}</option>)}
        </SelectControl>
      </div>
      {rows.length ? <Paginated key={search + status} rows={rows} unit={['pedido', 'pedidos']} render={records =>
        <DataTable label="Vendas e pedidos cadastrados" headers={['Pedido', 'Produto', 'Cliente', 'Data', 'Situação',
          { label: 'Total', className: 'numeric' }, { label: 'Lucro estimado', className: 'numeric' }, 'NF-e']}>
          {records.map(sale => {
            const numbers = financials(sale);
            const invoice = data.invoices.find(item => item.saleId === sale.id && item.environment === data.fiscal.environment);
            return <tr key={sale.id}>
              <td><button className="text-button" onClick={() => open('saleStatus', sale)}>{sale.number}</button></td>
              <td><div className="record-text"><strong>{data.byProduct[sale.productId].name}</strong><small>{quantityLabel(sale.quantity, 'unidade', 'unidades')}</small></div></td>
              <td>{sale.customer}</td><td className="no-wrap">{dayLabel(sale.day)}</td>
              <td><Tag tone={saleStatus[sale.status].tone} dot>{saleStatus[sale.status].text}</Tag></td>
              <td className="numeric cell-strong">{money(numbers.revenue)}</td>
              <td className={'numeric ' + (numbers.profit < 0 ? 'metric-rise' : 'metric-fall')}>{money(numbers.profit)}</td>
              <td>{(invoice || sale.status !== 'cancelled') && <button className="text-button" onClick={() => open('invoice', { sale, environment: invoice?.environment })}>
                {invoice ? invoiceStatus[invoice.status].label : 'Preparar NF-e'}</button>}</td>
            </tr>;
          })}
        </DataTable>}/> : <Empty icon={ShoppingBag} title={data.sales.length ? 'Nenhum pedido encontrado' : 'Registre sua primeira venda'}
        description={data.sales.length ? 'Ajuste a busca ou o filtro de situação.' : 'Vincule um produto e um fornecedor ao pedido para acompanhar o lucro estimado.'}
        action={!data.sales.length && <button className="button button-secondary" onClick={() => open('sale')}>Registrar venda</button>}/>}
    </section>
  </>;
}

export function Settings({ mode, changeMode, fiscal, legacyDemo }) {
  if (publicDemo) return <>
    <PageHeading title="Configurações"/>
    <section className="panel settings-panel">
      <div className="panel-header"><div><h2>Demonstração pública</h2>
        <p>Use dados fictícios. As alterações ficam nesta página e são descartadas quando você recarrega ou fecha a aba.</p>
      </div></div>
    </section>
  </>;
  return <>
    <PageHeading title="Configurações" subtitle="Gerencie o ambiente de trabalho da sua conta"/>
    <section className="panel settings-panel">
      <div className="panel-header"><div><h2>Ambiente de trabalho</h2><p>Cada ambiente tem cadastros, preços e vendas separados.</p></div></div>
      <div className="settings-options">
        {[
          ['demo', FlaskConical, 'Demonstração', 'Explore os fornecedores, as peças de moto e as vendas fictícias.'],
          ['live', Database, 'Minha operação', 'Cadastre os dados reais da sua operação.'],
          ...(legacyDemo ? [['demo-legacy', FlaskConical, 'Demonstração anterior', 'Acesse os cadastros da primeira demonstração.']] : []),
        ].map(([value, Icon, label, description]) => <div className="settings-option" key={value}>
          <span className="row-mark tone-violet"><Icon size={18}/></span>
          <div><strong>{label}</strong><p>{description}</p></div>
          {mode === value ? <Tag tone="violet">Em uso</Tag> :
            <button className="button button-secondary" onClick={() => changeMode(value)}>Abrir ambiente</button>}
        </div>)}
      </div>
    </section>
    <section className="panel settings-panel">
      <div className="panel-header"><div><h2>Integrações</h2></div></div>
      <div className="settings-options">
        <div className="settings-option"><span className="row-mark tone-blue"><Activity size={18}/></span>
          <div><strong>Coleta automática de preços</strong><p>Importe CSV ou XLSX com código e preço de compra. A leitura agendada depende da origem da planilha.</p></div>
          <a className="button button-secondary" href="#importacoes">Importar planilha</a></div>
        <div className="settings-option"><span className="row-mark tone-blue"><FileText size={18}/></span>
          <div><strong>Emissão de NF-e via Focus NFe</strong><p>Definições de tributação e documentos do emitente são configurados com a contabilidade.</p></div>
          <Tag tone={fiscal?.configured ? 'green' : 'neutral'}>{fiscal?.configured ? 'Emissor configurado' : 'Configuração pendente'}</Tag></div>
      </div>
    </section>
  </>;
}
