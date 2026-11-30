import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, CalendarDays, Download, FileSpreadsheet, FileText, Plus } from 'lucide-react';
import { DataTable, Empty, FilterInput, Loading, PriceTag, ProductMark, SelectControl } from './components.jsx';
import { Paginated, SupplierFilter, exportPrices } from './views.jsx';
import { dayLabel, formatInt, longDayLabel, money, normalize, priceDirection, quantityLabel, shiftDay } from './model.mjs';

const filterLabels = { all: 'Mudanças e faltas', up: 'Aumentos', down: 'Reduções', same: 'Sem variação', missing: 'Sem cotação', first: 'Primeiro registro' };

function Movement({ rows, missing, direction, onFilter, day }) {
  const counts = { up: 0, down: 0, same: 0, first: 0 };
  const changedPieces = new Set();
  const suppliers = new Set();
  for (const row of rows) {
    const kind = priceDirection(row);
    counts[kind]++;
    suppliers.add(row.supplierId);
    if (kind === 'up' || kind === 'down') changedPieces.add(row.productId);
  }
  const max = Math.max(1, counts.down, counts.up);
  return <section className="daily-movement" aria-label="Resumo das variações do dia">
    <div className="movement-total">
      <span>Peças com alteração</span>
      <strong>{formatInt(changedPieces.size)}</strong>
      <p>{quantityLabel(rows.length, 'cotação', 'cotações')} <i>·</i> {quantityLabel(suppliers.size, 'fornecedor', 'fornecedores')}</p>
    </div>
    <div className="movement-comparison">
      <div className="movement-labels" role="group" aria-label="Filtrar por sentido da variação">
        {['down', 'up'].map(kind => {
          const Icon = kind === 'down' ? ArrowDown : ArrowUp;
          return <button key={kind} className={'movement-filter ' + kind} aria-pressed={direction === kind}
            onClick={() => onFilter(direction === kind ? 'all' : kind)}>
            <span><Icon size={16}/>{filterLabels[kind]}</span><strong>{formatInt(counts[kind])}</strong>
          </button>;
        })}
      </div>
      <div className="movement-axis" key={day} aria-hidden="true">
        <div><span className="bar-down" style={{ width: counts.down / max * 88 + '%' }}/></div>
        <div><span className="bar-up" style={{ width: counts.up / max * 88 + '%' }}/></div>
      </div>
      <div className="movement-foot">
        <button type="button" aria-pressed={direction === 'same'} onClick={() => onFilter(direction === 'same' ? 'all' : 'same')}>
          {formatInt(counts.same)} sem variação</button>
        <button type="button" aria-pressed={direction === 'missing'} onClick={() => onFilter(direction === 'missing' ? 'all' : 'missing')}>
          {formatInt(missing)} sem cotação</button>
        <button type="button" aria-pressed={direction === 'first'} onClick={() => onFilter(direction === 'first' ? 'all' : 'first')}>
          {quantityLabel(counts.first, 'primeiro registro', 'primeiros registros')}</button>
      </div>
    </div>
  </section>;
}

function DailyRows({ rows, data, openHistory }) {
  return <DataTable label="Variações de preço por peça e fornecedor" className="daily-table" headers={[
    'Peça e fornecedor', { label: 'Preço anterior', className: 'numeric' }, { label: 'Preço atual', className: 'numeric' },
    { label: 'Diferença', className: 'numeric' }, { label: 'Variação', className: 'end' },
  ]}>
    {rows.map(row => {
      const product = data.byProduct[row.productId];
      const supplier = data.bySupplier[row.supplierId];
      const delta = row.previous == null || row.amount == null ? null : row.amount - row.previous;
      return <tr key={row.entry}>
        <td className="daily-item">
          <button className="table-record" onClick={() => openHistory(row.productId, row.supplierId)}>
            <ProductMark product={product}/><span><strong>{product.name}</strong><small>{supplier.name} <i>·</i> {product.sku}</small></span>
          </button>
        </td>
        <td className="numeric daily-prior" data-label="Anterior"><span>{money(row.previous)}</span>
          {row.previousDay && <small>{dayLabel(row.previousDay)}</small>}</td>
        <td className="numeric cell-strong daily-current" data-label="Atual">{money(row.amount)}</td>
        <td data-label="Diferença" className={'numeric daily-delta ' + (delta < 0 ? 'metric-fall' : delta > 0 ? 'metric-rise' : '')}>
          {delta > 0 ? '+' : ''}{money(delta)}</td>
        <td className="end daily-tag"><PriceTag change={row}/></td>
      </tr>;
    })}
  </DataTable>;
}

export function DailyReport({ data, day, setDay, latestDay, open, openHistory, fault, retry }) {
  const [direction, setDirection] = useState('all');
  const [supplier, setSupplier] = useState('');
  const [search, setSearch] = useState('');
  const [order, setOrder] = useState('impact');
  const rows = useMemo(() => {
    if (!data) return [];
    const needle = normalize(search);
    const missing = data.missingQuotes.map(row => ({
      ...row, missing: true, day, entry: 'missing:' + row.supplierId + ':' + row.productId, amount: null,
    }));
    const filtered = [...data.changes, ...missing].filter(row => {
      const product = data.byProduct[row.productId];
      const kind = priceDirection(row);
      const relevant = direction === 'all' ? ['up', 'down', 'missing'].includes(kind) : kind === direction;
      return relevant && (!supplier || supplier === row.supplierId) &&
        normalize(product.name + ' ' + product.sku + ' ' + data.bySupplier[row.supplierId].name).includes(needle);
    });
    const impact = row => row.amount == null || row.previous == null ? 0 : Math.abs(row.amount - row.previous);
    return order === 'impact' ? filtered.sort((a, b) => impact(b) - impact(a)) : filtered;
  }, [data, day, direction, order, search, supplier]);

  const daySources = new Set(data?.dayImports.filter(item => !supplier || supplier === item.supplierId).map(item => item.supplierId));
  const lastImport = data?.imports.find(item => !supplier || supplier === item.supplierId);
  const lastLogged = data?.offers.reduce((latest, row) => row.day && row.day > latest ? row.day : latest, '');
  return <div className="daily-report">
    <div className="report-heading">
      <div>
        <div className="report-date"><CalendarDays size={16}/><time dateTime={day}>{longDayLabel(day)}</time></div>
        <h1>Relatório diário<span aria-hidden="true">.</span></h1>
        <p>Aumentos e reduções no custo de compra das peças.</p>
      </div>
      <div className="report-actions">
        <div className="date-controls" aria-label="Data do relatório">
          <button className="button button-secondary" onClick={() => setDay(shiftDay(day, -1))}>Anterior</button>
          <input type="date" aria-label="Data do relatório" value={day} max={latestDay} onChange={event => {
            const next = event.target.value;
            if (next && next <= latestDay) setDay(next);
          }}/>
          <button className="button button-secondary" disabled={day === latestDay} onClick={() => setDay(shiftDay(day, 1))}>Próximo</button>
        </div>
        <a className="button button-primary" href="#importacoes"><FileSpreadsheet size={18}/>Importar planilha</a>
      </div>
    </div>
    {data && <Movement rows={data.changes} missing={data.missingQuotes.length} direction={direction} onFilter={setDirection} day={day}/>}
    {data && <div className="report-sources"><FileSpreadsheet size={16}/>
      <span>{daySources.size ? 'Planilha importada de ' + quantityLabel(daySources.size, 'fornecedor', 'fornecedores') :
        'Sem planilha importada nesta data' + (lastImport ? ' · Última cotação importada em ' + dayLabel(lastImport.day) : '')}</span>
    </div>}
    {!data ? <section className="report-loading">
      {fault ? <Empty icon={FileText} title="Falha ao carregar o relatório" description={fault}
        action={<button className="button button-secondary" onClick={() => retry()}>Tentar novamente</button>}/> : <Loading text="Carregando o relatório…"/>}
    </section> : <section className="report-results" aria-labelledby="movement-title">
      <div className="report-results-heading">
        <div>
          <h2 id="movement-title">Variações por peça</h2>
          <p>Comparação com o último preço observado.</p>
        </div>
        <div className="report-links">
          {day !== latestDay && <button className="button button-secondary" onClick={() => setDay(latestDay)}>Hoje</button>}
          <button className="button button-secondary" onClick={() => open('price', { day })}><Plus size={16}/>Registrar preço</button>
          <a className="button button-secondary" href="#monitoramento">Ver período</a>
          <button className="button button-secondary" disabled={!rows.length} onClick={() => exportPrices(rows, data)}><Download size={16}/>Exportar CSV</button>
        </div>
      </div>
      <div className="report-filters">
        <FilterInput value={search} onChange={setSearch} placeholder="Buscar peça, SKU ou fornecedor…"/>
        <SupplierFilter data={data} value={supplier} onChange={setSupplier}/>
        <SelectControl label="Tipo de variação" value={direction} onChange={event => setDirection(event.target.value)}>
          {Object.entries(filterLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </SelectControl>
        <SelectControl label="Ordenar resultado" value={order} onChange={event => setOrder(event.target.value)}>
          <option value="impact">Maior diferença</option><option value="recent">Mais recentes</option>
        </SelectControl>
      </div>
      {rows.length ? <Paginated key={[day, supplier, direction, search, order].join('/')} rows={rows} unit={['cotação', 'cotações']}
        render={records => <DailyRows rows={records} data={data} openHistory={openHistory}/>}/> :
        <Empty icon={FileText} title={data.changes.length ? 'Nenhuma cotação neste filtro' : 'Sem cotações nesta data'}
          description={data.changes.length ? 'Consulte outros tipos de variação ou fornecedores.' : 'Registre um preço para começar o acompanhamento do dia.'}
          action={lastLogged && lastLogged !== day && !data.changes.length ?
            <button className="button button-secondary" onClick={() => setDay(lastLogged)}>Ver {dayLabel(lastLogged)}</button> : null}/>}
      <p className="report-note">A data sob o preço anterior indica a referência. Sem cotação indica que a peça esteve ausente em uma planilha completa.</p>
    </section>}
  </div>;
}
