import { apiFetch } from './api-client.mjs';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, CalendarDays, ChevronDown, Headphones, Keyboard, Lamp, Loader2, Minus,
  Package, Plug, Search, X, CircleAlert,
} from 'lucide-react';
import { dayLabel, money, percent, priceDirection } from './model.mjs';

export function Brand({ className = '' }) {
  return <svg className={'kore-brand ' + className} viewBox="0 0 812 168" role="img" aria-label="KORE">
    <path className="brand-base" d="M94 1H62C45 1 34 6 24 17L13 29C4 38 0 49 0 62v63c0 6 3 8 8 3l80-80c4-4 6-8 6-12zM8 154l62-60c4-4 6-4 10 0l29 29c3 3 3 7 0 10l-22 21c-8 8-18 11-31 11H32c-11 0-19-2-24-6-3-2-3-3 0-5z"/>
    <path className="brand-accent" d="M91 74l65-62C164 4 174 0 187 0h51c7 0 8 3 3 7l-81 75c9-1 15 3 21 9l66 65c4 4 3 8-3 8h-51c-11 0-20-4-29-12L91 81c-3-2-3-5 0-7z"/>
    <g className="brand-base" transform="translate(304 26)">
      <path d="M4 3h14c3 0 4 2 4 5v90c0 3-1 5-4 5H4c-3 0-4-2-4-5V8c0-3 1-5 4-5zm28 45L88 4c2-2 5-2 8-2h18c3 0 4 2 1 5L62 51l53 45c4 3 3 7-1 7H96c-4 0-6-1-8-3L32 55c-3-2-3-5 0-7z"/>
      <path fillRule="evenodd" d="M186 0h10c37 0 59 15 59 51v3c0 35-22 51-59 51h-10c-37 0-63-16-63-51v-3c0-36 26-51 63-51zm0 20c-27 0-41 8-41 32s14 33 41 33h10c26 0 38-9 38-33s-12-32-38-32z"/>
      <path fillRule="evenodd" d="M277 1h62c28 0 45 9 45 32 0 20-12 28-31 30l30 35c2 3 1 5-2 5h-18c-3 0-4-1-6-3l-32-37h-32v35c0 4-2 5-5 5h-12c-4 0-5-1-5-5V7c0-4 2-6 6-6zm16 20v23h45c16 0 24-2 24-12 0-8-8-11-24-11z"/>
      <path d="M447 0h56c3 0 4 1 4 4v11c0 3-1 5-4 5h-57c-14 0-22 6-23 20h75c3 0 4 1 3 4l-5 11c-2 3-4 5-7 5h-66v23h80c3 0 4 2 4 5v11c0 3-1 5-4 5h-98c-3 0-4-2-4-5V44c0-30 15-44 46-44z"/>
    </g>
  </svg>;
}

export function Dialog({ title, subtitle, onClose, children, className = '', busy = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className={'dialog ' + className} aria-labelledby="dialog-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onClick={event => { if (event.target === ref.current && !busy) onClose(); }}>
    <div className="dialog-frame">
      <header className="dialog-heading">
        <div><h2 id="dialog-title">{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
        <button type="button" className="icon-button" aria-label="Fechar" onClick={onClose} disabled={busy}><X size={20}/></button>
      </header>
      {children}
    </div>
  </dialog>;
}

export function Empty({ icon: Icon = Package, title, description, action }) {
  return <div className="empty-state">
    <div className="empty-icon"><Icon size={23}/></div>
    <h3>{title}</h3>
    {description && <p>{description}</p>}
    {action}
  </div>;
}

export function Loading({ text = 'Carregando dados…' }) {
  return <div className="loading" role="status"><Loader2 size={20} className="spin"/>{text}</div>;
}

export function InlineError({ message }) {
  return message ? <div className="inline-error" role="alert"><CircleAlert size={17}/>{message}</div> : null;
}

export function PageHeading({ title, subtitle, actions }) {
  return <div className="page-heading">
    <div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
    {actions && <div className="heading-actions">{actions}</div>}
  </div>;
}

export function SelectControl({ label, value, onChange, children, icon: Icon, className = '', ...props }) {
  return <div className={'select-control ' + (Icon ? 'has-icon ' : '') + className}>
    {Icon && <Icon size={16} className="select-start" aria-hidden="true"/>}
    <select aria-label={label} value={value} onChange={onChange} {...props}>{children}</select>
    <ChevronDown className="select-chevron" size={15} aria-hidden="true"/>
  </div>;
}

export function PeriodSelect({ period, changePeriod }) {
  return <SelectControl label="Período do painel" icon={CalendarDays} value={period} onChange={event => changePeriod(Number(event.target.value))}>
    <option value={1}>Hoje</option>
    <option value={7}>Últimos 7 dias</option>
    <option value={14}>Últimos 14 dias</option>
    <option value={30}>Últimos 30 dias</option>
  </SelectControl>;
}

export function FilterInput({ value, onChange, placeholder }) {
  return <div className="filter-input">
    <Search size={17} aria-hidden="true"/>
    <input value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} aria-label={placeholder}/>
    {value && <button type="button" className="clear-button" aria-label="Limpar busca" onClick={() => onChange('')}><X size={15}/></button>}
  </div>;
}

const motorcycleTiles = { 'moto-pads': 'pads', 'moto-oil': 'oil', 'moto-drive': 'drive', 'moto-plug': 'plug' };

export function ProductMark({ product }) {
  if (Object.hasOwn(motorcycleTiles, product?.id)) {
    return <span aria-hidden="true" className={'row-mark part-photo part-' + motorcycleTiles[product.id]}/>;
  }
  let Icon = Package;
  let tone = 'violet';
  if (/fone|som/i.test(product?.name)) { Icon = Headphones; tone = 'rose'; }
  else if (/cabo|hub|carregador/i.test(product?.name)) { Icon = Plug; tone = 'violet'; }
  else if (/teclado|mouse/i.test(product?.name)) { Icon = Keyboard; tone = 'blue'; }
  else if (/luz|luminária/i.test(product?.name)) { Icon = Lamp; tone = 'amber'; }
  return <span aria-hidden="true" className={'row-mark tone-' + tone}><Icon size={17} strokeWidth={1.8}/></span>;
}

export function Tag({ children, tone = 'neutral', dot = false }) {
  return <span className={'tag tone-' + tone}>{dot && <i aria-hidden="true"/>}{children}</span>;
}

export function PriceTag({ change }) {
  const direction = priceDirection(change);
  if (direction === 'missing') return <Tag tone="amber">Sem cotação</Tag>;
  if (direction === 'first') return <Tag>Primeiro registro</Tag>;
  if (direction === 'same') return <Tag><Minus size={13}/>0,0%</Tag>;
  const up = direction === 'up';
  const Icon = up ? ArrowUp : ArrowDown;
  return <Tag tone={up ? 'red' : 'green'}>
    <Icon size={13}/>{change.previous > 0
      ? (up ? '+' : '') + percent((change.amount - change.previous) / change.previous)
      : (up ? '+' : '') + money(change.amount - change.previous)}
  </Tag>;
}

export function DataTable({ headers, children, label, className = '' }) {
  return <div className={'table-scroll ' + className}>
    <table aria-label={label}>
      <thead><tr>{headers.map((header, index) => <th key={index} scope="col" className={header.className || ''}>
        {typeof header === 'string' ? header : header.label}
      </th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}

export function ChangesTable({ rows, data, openHistory, showDifference = false }) {
  return <DataTable label="Histórico de preços por produto e fornecedor" headers={[
    'Produto', 'Fornecedor', { label: 'Preço anterior', className: 'numeric' },
    { label: 'Preço atual', className: 'numeric' },
    ...(showDifference ? [{ label: 'Diferença', className: 'numeric' }] : []), 'Variação', 'Data',
  ]}>
    {rows.map(change => {
      const product = data.byProduct[change.productId];
      return <tr key={change.entry}>
        <td><button className="table-record" onClick={() => openHistory(change.productId, change.supplierId)}>
          <ProductMark product={product}/><span><strong>{product.name}</strong><small>{product.sku}</small></span>
        </button></td>
        <td>{data.bySupplier[change.supplierId].name}</td>
        <td className="numeric muted">{money(change.previous)}</td>
        <td className="numeric cell-strong">{money(change.amount)}</td>
        {showDifference && <td className="numeric">{money(change.previous == null ? null : change.amount - change.previous)}</td>}
        <td><PriceTag change={change}/></td>
        <td className="no-wrap muted">{dayLabel(change.day)}</td>
      </tr>;
    })}
  </DataTable>;
}

export function History({ data, mode, productId, supplierId, onClose }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    const abort = new AbortController();
    const query = new URLSearchParams({ mode, product: productId, supplier: supplierId });
    apiFetch('/api/history?' + query, { signal: abort.signal })
      .then(async response => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error);
        setResult(payload);
      })
      .catch(error => { if (!abort.signal.aborted) setResult({ error: error.message }); });
    return () => abort.abort();
  }, [mode, productId, supplierId]);

  return <Dialog title="Histórico de preços" subtitle={data.byProduct[productId]?.name + ' · ' + data.bySupplier[supplierId]?.name}
    onClose={onClose} className="wide-dialog">
    {!result ? <Loading/> : result.error ? <InlineError message={result.error}/> :
      <DataTable label="Lançamentos de preço" headers={['Data', { label: 'Preço', className: 'numeric' }, { label: 'Estoque', className: 'numeric' }, 'Variação']}>
        {result.entries.map((row, index) => <tr key={row.entry}>
          <td><strong>{dayLabel(row.day)}</strong></td>
          <td className="numeric cell-strong">{money(row.amount)}</td>
          <td className="numeric">{row.stock == null ? '—' : row.stock}</td>
          <td><PriceTag change={{ ...row, previous: result.entries[index + 1]?.amount }}/></td>
        </tr>)}
      </DataTable>}
  </Dialog>;
}
