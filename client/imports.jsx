import { apiFetch } from './api-client.mjs';
import { useMemo, useRef, useState } from 'react';
import { CalendarDays, Check, FileSpreadsheet, Upload } from 'lucide-react';
import { DataTable, Empty, InlineError, Loading, PageHeading, SelectControl, Tag } from './components.jsx';
import { dayLabel, money, quantityLabel, shiftDay, today } from './model.mjs';
import { Paginated } from './views.jsx';
import { guessColumns, prepareSheet, previewQuotes, readQuotesFile } from './spreadsheet.mjs';
import { demoSupplier, motoExampleRows } from '../shared/moto-demo.mjs';

const noMapping = { code: '', amount: '', stock: '' };

function ColumnSelect({ column, label, headers, mapping, onSelect, optional = false }) {
  return <label className="form-field">
    <span>{label}</span>
    <SelectControl label={label} value={mapping[column]} onChange={event => onSelect(column, event.target.value)}>
      <option value="">{optional ? 'Sem coluna de estoque' : 'Selecione uma coluna'}</option>
      {headers.map((value, index) => <option key={index} value={String(index)}>{value}</option>)}
    </SelectControl>
  </label>;
}

function Preview({ rows, data, source, assign }) {
  return <Paginated rows={rows} unit={['cotação', 'cotações']} render={records =>
    <DataTable label="Prévia das cotações" headers={[
      'Código do fornecedor', 'Peça na KORE', { label: 'Preço', className: 'numeric' }, 'Estoque', 'Situação e alertas',
    ]}>
      {records.map(row => {
        const prior = row.productId ? (data.offersByProduct.get(row.productId) || []).find(o => o.supplierId === source) : null;
        const deltaPct = prior?.amount > 0 && row.amount != null ? ((row.amount - prior.amount) / prior.amount) : null;
        const alert = row.issue ? row.issue :
          deltaPct != null && deltaPct >= 0.1 ? `Aumento de ${(deltaPct * 100).toFixed(1)}%` :
            row.stock === 0 ? 'Ruptura informada (0)' : 'Pronta';
        const tone = row.issue ? 'amber' : (deltaPct >= 0.1 || row.stock === 0) ? 'red' : 'green';
        return <tr key={row.index}>
          <td><strong>{row.code || '—'}</strong></td>
          <td>{row.locked ? data.byProduct[row.productId].name :
            <SelectControl label={'Associar peça ao código ' + (row.code || 'inválido')} value={row.productId}
              onChange={event => assign(row.code, event.target.value)}>
              <option value="">Selecione a peça</option>
              {data.products.map(product => <option key={product.id} value={product.id}>{product.name} · {product.sku}</option>)}
            </SelectControl>}</td>
          <td className="numeric cell-strong">{money(row.amount)}</td>
          <td>{row.stock == null ? '—' : row.stock}</td>
          <td><Tag tone={tone}>{alert}</Tag></td>
        </tr>;
      })}
    </DataTable>}/>;
}

export function Imports({ data, mode, onImported, openReport }) {
  const date = today();
  const [source, setSource] = useState('');
  const [day, setDay] = useState(date);
  const [complete, setComplete] = useState(false);
  const [sheet, setSheet] = useState(null);
  const [columns, setColumns] = useState(noMapping);
  const [associations, setAssociations] = useState({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const readId = useRef(0);
  const savedCodes = useMemo(() => data.supplierCodes.filter(code => code.supplierId === source), [data, source]);
  const rows = useMemo(() => previewQuotes(sheet, columns, data.products, savedCodes, associations), [sheet, columns, data.products, savedCodes, associations]);
  const validColumns = columns.code !== '' && columns.amount !== '' &&
    new Set(Object.values(columns).filter(value => value !== '')).size === Object.values(columns).filter(value => value !== '').length;
  const pending = rows.filter(row => row.issue).length;
  const canImport = source && day && validColumns && rows.length && !pending && !loading && !busy;

  function loadSheet(value, supplierId = source) {
    setSheet(value);
    const saved = data.importMappings?.find(mapping => mapping.supplierId === supplierId);
    setColumns(saved ? { code: saved.code, amount: saved.amount, stock: saved.stock } : guessColumns(value.headers));
    setAssociations({});
    setResult(null);
  }

  async function chooseFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    const sequence = ++readId.current;
    setLoading(true);
    setError('');
    setSheet(null);
    setResult(null);
    try {
      const parsed = await readQuotesFile(file);
      if (sequence === readId.current) loadSheet(parsed);
    } catch (fault) {
      if (sequence === readId.current) setError(fault.message);
    } finally {
      if (sequence === readId.current) setLoading(false);
    }
  }

  function sample(isToday) {
    readId.current++;
    setLoading(false);
    setSource(demoSupplier);
    setDay(isToday ? date : shiftDay(date, -1));
    setComplete(true);
    setError('');
    loadSheet(prepareSheet(isToday ? 'torque-hoje.csv' : 'torque-dia-anterior.csv',
      [['Código', 'Peça', 'Preço de compra', 'Estoque'], ...motoExampleRows(isToday)]));
  }

  function chooseSource(value) {
    setSource(value);
    setAssociations({});
    setResult(null);
    if (sheet) {
      const saved = data.importMappings?.find(mapping => mapping.supplierId === value);
      setColumns(saved ? { code: saved.code, amount: saved.amount, stock: saved.stock } : guessColumns(sheet.headers));
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (!canImport) return;
    setError('');
    setBusy(true);
    try {
      const response = await apiFetch('/api/imports?mode=' + encodeURIComponent(mode), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierId: source, day, complete, fileName: sheet.name, columns,
          rows: rows.map(({ code, productId, amount, stock }) => ({ code, productId, amount, stock })),
        }),
      });
      const output = await response.json();
      if (!response.ok) throw new Error(output.error);
      setResult(output);
      onImported();
    } catch (fault) { setError(fault.message || 'Não foi possível importar.'); }
    finally { setBusy(false); }
  }

  const demo = mode === 'demo' && data.bySupplier[demoSupplier];
  return <>
    <PageHeading title="Importar planilha" subtitle="Confira as cotações antes de registrar os preços no relatório diário."
      actions={<a href="#relatorios" className="button button-secondary">Relatório diário</a>}/>
    {!data.products.length || !data.suppliers.length ?
      <section className="panel"><Empty icon={FileSpreadsheet} title="Cadastre o fornecedor e as peças"
        description="A importação associa cada código da planilha a uma peça cadastrada."
        action={<a className="button button-primary" href={data.suppliers.length ? '#produtos' : '#fornecedores'}>
          {data.suppliers.length ? 'Abrir peças' : 'Abrir fornecedores'}</a>}/></section> :
      <form className="sheet-workflow" onSubmit={submit}>
        {demo && <div className="sheet-demo">
          <div><strong>Planilhas de exemplo · Torque Motopeças</strong><p>Compare dois dias com os códigos do catálogo de motos.</p></div>
          <div><button type="button" className="button button-secondary" onClick={() => sample(false)} disabled={busy}>Dia anterior</button>
            <button type="button" className="button button-secondary" onClick={() => sample(true)} disabled={busy}>Hoje</button></div>
        </div>}
        <section className="panel sheet-settings" aria-labelledby="sheet-source-title">
          <div className="panel-header"><div><h2 id="sheet-source-title">Fornecedor e arquivo</h2><p>CSV ou XLSX com código e preço de compra. No Excel, use a primeira aba.</p></div></div>
          <fieldset className="sheet-fieldset" disabled={busy}>
            <div className="sheet-form-grid">
              <label className="form-field"><span>Fornecedor</span>
                <SelectControl label="Fornecedor da planilha" required value={source} onChange={event => chooseSource(event.target.value)}>
                  <option value="">Selecione</option>
                  {data.suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
                </SelectControl>
              </label>
              <label className="form-field"><span>Data da cotação</span>
                <input type="date" value={day} max={date} required onChange={event => { setDay(event.target.value); setResult(null); }}/>
              </label>
              <label className="form-field"><span>Planilha do fornecedor</span>
                <input type="file" accept=".csv,.xlsx" onChange={chooseFile}/>
              </label>
            </div>
            <label className="sheet-complete">
              <input type="checkbox" checked={complete} onChange={event => { setComplete(event.target.checked); setResult(null); }}/>
              <span><strong>Planilha completa do fornecedor</strong><small>Peças já cotadas por esse fornecedor que estiverem ausentes ficam como Sem cotação.</small></span>
            </label>
          </fieldset>
        </section>
        {error && <InlineError message={error}/>}
        {loading && <div className="panel"><Loading text="Lendo a planilha…"/></div>}
        {sheet && <>
          <section className="panel sheet-settings" aria-labelledby="sheet-columns-title">
            <div className="panel-header"><div><h2 id="sheet-columns-title">Colunas da planilha</h2><p>{sheet.name}</p></div></div>
            <fieldset className="sheet-fieldset sheet-form-grid" disabled={busy}>
              {[
                ['code', 'Código da peça'], ['amount', 'Preço de compra'], ['stock', 'Estoque (opcional)'],
              ].map(([column, label]) => <ColumnSelect column={column} label={label} headers={sheet.headers} mapping={columns}
                onSelect={(key, value) => { setColumns(current => ({ ...current, [key]: value })); setAssociations({}); setResult(null); }} optional={column === 'stock'} key={column}/>)}
            </fieldset>
          </section>
          {validColumns && rows.length ? <section className="panel listing sheet-preview">
            <div className="panel-header"><div><h2>Prévia da importação</h2>
              <p>{pending ? quantityLabel(pending, 'cotação para revisar', 'cotações para revisar') : 'Confira as peças associadas aos códigos.'}</p></div>
            </div>
            <Preview key={sheet.name} rows={rows} data={data} source={source}
              assign={(code, piece) => { setAssociations(previous => ({ ...previous, [code]: piece })); setResult(null); }}/>
          </section> : <InlineError message="Selecione colunas distintas para código, preço e estoque."/>}
          <div className="sheet-submit">
            {result ? <div className="sheet-result" role="status"><Check size={18}/>
              <span>{result.replay ? 'Essa planilha já foi importada nesta data.' : quantityLabel(result.count, 'cotação importada', 'cotações importadas')}</span>
              <button type="button" className="button button-secondary" onClick={() => openReport(result.day)}>Ver relatório de {dayLabel(result.day)}</button>
            </div> : <button className="button button-primary" type="submit" disabled={!canImport}>
              <Upload size={17}/>{busy ? 'Importando…' : validColumns && rows.length ? 'Importar ' + quantityLabel(rows.length, 'cotação', 'cotações') : 'Importar cotações'}
            </button>}
          </div>
        </>}
      </form>}
    {data.imports.length > 0 && <section className="panel listing sheet-history">
      <div className="panel-header"><div><h2>Importações recentes</h2></div></div>
      <DataTable label="Importações recentes" headers={['Arquivo', 'Fornecedor', 'Data da cotação', 'Cotações', 'Cobertura']}>
        {data.imports.map(item => <tr key={item.id}>
          <td><button type="button" className="text-button" onClick={() => openReport(item.day)}>{item.fileName}</button></td>
          <td>{data.bySupplier[item.supplierId].name}</td>
          <td><span className="sheet-date"><CalendarDays size={15}/>{dayLabel(item.day)}</span></td>
          <td>{item.count}</td><td>{item.complete ? 'Planilha completa' : 'Planilha parcial'}</td>
        </tr>)}
      </DataTable>
    </section>}
  </>;
}
