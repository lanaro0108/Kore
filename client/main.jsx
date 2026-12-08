import { apiFetch, publicDemo } from './api-client.mjs';
import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity, Building2, Check, Database, FlaskConical, Menu, Package, Search, Settings as SettingsIcon, ShoppingBag, X,
} from 'lucide-react';
import { Brand, Dialog, Empty, FilterInput, History, InlineError, Loading, PageHeading } from './components.jsx';
import { DailyReport } from './daily-report.jsx';
import { InvoiceDialog, Invoices } from './invoices.jsx';
import { Imports } from './imports.jsx';
import { RecordForm, StockAdjustDialog } from './forms.jsx';
import { Prices, Products, Sales, Settings, Suppliers } from './views.jsx';
import { AdminDashboard } from './admin-dashboard.jsx';
import { Orders } from './admin-orders.jsx';
import { Finance } from './admin-finance.jsx';
import { Pricing } from './admin-pricing.jsx';
import { model, normalize, shiftDay, today } from './model.mjs';

const links = {
  dashboard: 'Visão geral',
  pedidos: 'Pedidos',
  financeiro: 'Financeiro',
  produtos: 'Peças',
  precificacao: 'Precificação',
  importacoes: 'Importações',
  fornecedores: 'Fornecedores',
  relatorios: 'Cotações',
  'notas-fiscais': 'Notas fiscais',
  vendas: 'Vendas legado',
  monitoramento: 'Histórico de preços',
  configuracoes: 'Configurações',
};
const defaultPage = 'relatorios';
const mainPages = ['dashboard', 'pedidos', 'financeiro', 'produtos', 'precificacao', 'importacoes', 'fornecedores', 'relatorios', 'notas-fiscais'];
const modeLabels = { demo: 'Demonstração', live: 'Minha operação', 'demo-legacy': 'Demonstração anterior' };

function locationPage() {
  const hash = window.location.hash.slice(1);
  return Object.hasOwn(links, hash) ? hash : defaultPage;
}

function currentMode() {
  if (publicDemo) return 'demo';
  try {
    const mode = localStorage.getItem('kore-mode');
    return Object.hasOwn(modeLabels, mode) ? mode : 'demo';
  }
  catch { return 'demo'; }
}

function Masthead({ page, mode, openSearch, openMode, drawer, toggleDrawer, closeDrawer }) {
  return <header className="masthead admin-masthead">
    <div className="masthead-inner">
      <a className="brand-link" href={'#' + defaultPage} onClick={closeDrawer} aria-label="KORE, relatório diário"><Brand/></a>
      {drawer && <button className="nav-backdrop" onClick={closeDrawer} aria-label="Fechar menu"/>}
      <nav className={'masthead-nav' + (drawer ? ' nav-expanded' : '')} aria-label="Menu principal" id="navigation">
        {mainPages.map(route => <a key={route} href={'#' + route} onClick={closeDrawer}
          aria-current={route === page ? 'page' : undefined} className={route === page ? 'active' : ''}>{links[route]}</a>)}
      </nav>
      <div className="masthead-tools">
        <button className="icon-button masthead-search" onClick={openSearch} aria-label="Buscar no painel" title="Buscar (Ctrl K)"><Search size={19}/></button>
        {publicDemo ? <span className="mode-pill"><FlaskConical size={15}/><span>Demonstração pública</span></span> :
          <button className="mode-pill" onClick={openMode} aria-label="Trocar ambiente">
            {mode === 'live' ? <Database size={15}/> : <FlaskConical size={15}/>}
            <span>{modeLabels[mode]}</span>
          </button>}
        <a className="icon-button settings-link" href="#configuracoes" aria-label="Configurações"
          aria-current={page === 'configuracoes' ? 'page' : undefined}><SettingsIcon size={19}/></a>
        <button className="icon-button masthead-menu" aria-label={drawer ? 'Fechar menu' : 'Abrir menu'}
          aria-expanded={drawer} aria-controls="navigation" onClick={toggleDrawer}>{drawer ? <X size={22}/> : <Menu size={22}/>}</button>
      </div>
    </div>
  </header>;
}

function WorkspaceDialog({ mode, legacyDemo, onClose, onChange }) {
  return <Dialog title="Trocar ambiente" subtitle="Cada ambiente tem uma base de dados própria." onClose={onClose}>
    <div className="workspace-choices">
      {[
        ['demo', FlaskConical, modeLabels.demo, 'Catálogo fictício de peças de moto.'],
        ['live', Database, modeLabels.live, 'Dados cadastrados por você.'],
        ...(legacyDemo ? [['demo-legacy', FlaskConical, modeLabels['demo-legacy'], 'Cadastros da primeira demonstração.']] : []),
      ].map(([id, Icon, label, details]) => <button key={id} className={'workspace-choice' + (id === mode ? ' selected' : '')} onClick={() => onChange(id)}>
        <span className="row-mark tone-violet"><Icon size={18}/></span>
        <span className="workspace-choice-label"><strong>{label}</strong><small>{details}</small></span>
        {id === mode && <Check size={18} className="workspace-check"/>}
      </button>)}
    </div>
  </Dialog>;
}

function SearchDialog({ data, onClose, open }) {
  const [query, setQuery] = useState('');
  const needle = normalize(query);
  const results = data && needle ? [
    ...data.suppliers.map(item => ({ id: 'f-' + item.id, item, title: item.name, type: 'Fornecedor', icon: Building2, kind: 'supplier', keywords: item.contact })),
    ...data.products.map(item => ({ id: 'p-' + item.id, item, title: item.name, type: 'Produto', icon: Package, kind: 'product', keywords: item.sku })),
    ...data.sales.map(item => ({ id: 's-' + item.id, item, title: item.number + ' · ' + item.customer, type: 'Pedido', icon: ShoppingBag, kind: 'saleStatus', keywords: '' })),
  ].filter(result => normalize(result.title + ' ' + result.keywords).includes(needle)).slice(0, 10) : [];
  return <Dialog title="Buscar no painel" onClose={onClose}>
    <div className="search-dialog-content">
      <FilterInput value={query} onChange={setQuery} placeholder="Nome, SKU ou número do pedido"/>
      {!needle && <p className="muted search-help">Busque por fornecedor, produto ou pedido.</p>}
      {needle && !results.length && <p className="muted search-help">Nenhum registro encontrado.</p>}
      {results.length > 0 && <ul className="search-results">{results.map(({ id, icon: Icon, title, type, kind, item }) =>
        <li key={id}><button onClick={() => open(kind, item)}><span className="row-mark tone-violet"><Icon size={17}/></span>
          <span><strong>{title}</strong><small>{type}</small></span></button></li>)}</ul>}
    </div>
  </Dialog>;
}

function App() {
  const [page, setPage] = useState(locationPage);
  const [mode, setMode] = useState(currentMode);
  const [period, setPeriod] = useState(7);
  const [dated] = useState(today);
  const [reportDay, setReportDay] = useState(dated);
  const [reportRange, setReportRange] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [failure, setFailure] = useState(null);
  const [revision, setRevision] = useState(0);
  const [modal, setModal] = useState(null);
  const [drawer, setDrawer] = useState(false);
  const [toast, setToast] = useState(null);
  const span = page === 'relatorios' ? { start: reportDay, end: reportDay } :
    reportRange || { start: shiftDay(dated, 1 - period), end: dated };
  const key = [mode, span.start, span.end].join('/');
  const data = useMemo(() => snapshot?.key === key ? model(snapshot.data) : null, [snapshot, key]);

  useEffect(() => {
    const handle = () => { setPage(locationPage()); setDrawer(false); window.scrollTo({ top: 0 }); };
    window.addEventListener('hashchange', handle);
    return () => window.removeEventListener('hashchange', handle);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ mode, from: span.start, to: span.end });
    setFailure(null);
    apiFetch('/api/workspace?' + query, { signal: controller.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Não foi possível carregar os dados.');
        setSnapshot({ key, data: result });
      })
      .catch(error => { if (!controller.signal.aborted) setFailure({ message: error.message, key }); });
    return () => controller.abort();
  }, [key, revision]);

  useEffect(() => {
    const handle = event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setModal(current => current ? current : { kind: 'search' });
      }
      if (event.key === 'Escape') setDrawer(false);
    };
    document.addEventListener('keydown', handle);
    return () => document.removeEventListener('keydown', handle);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4600);
    return () => clearTimeout(timer);
  }, [toast]);

  function changeMode(next) {
    setModal(null);
    if (next === mode) return;
    setMode(next);
    setToast(modeLabels[next] + ' em uso');
    try { localStorage.setItem('kore-mode', next); } catch { /* Preferences are optional. */ }
  }

  const open = (kind, record) => setModal({ kind, record });
  const close = () => setModal(null);
  const openHistory = (productId, supplierId) => open('history', { productId, supplierId });
  const saved = message => {
    close();
    setRevision(value => value + 1);
    setToast(message);
  };
  const refresh = message => {
    setRevision(value => value + 1);
    if (message) setToast(message);
  };
  const openReport = day => {
    setReportDay(day);
    window.location.hash = 'relatorios';
  };
  const common = { data, open, period, changePeriod: setPeriod, setRange: setReportRange, openHistory };
  const perms = new Set(data?.user?.permissions || []);
  const can = perm => perms.has('*') || perms.has(perm);
  const fault = failure?.key === key ? failure.message : null;

  return <div className="application">
    <a className="skip-link" href="#main-content" onClick={event => { event.preventDefault(); document.getElementById('main-content')?.focus(); }}>Ir para o conteúdo</a>
    <Masthead page={page} mode={mode} drawer={drawer} toggleDrawer={() => setDrawer(value => !value)}
      closeDrawer={() => setDrawer(false)} openSearch={() => open('search')} openMode={() => open('mode')}/>
    <main className="content" id="main-content" tabIndex="-1">
      {page === 'relatorios' ? <DailyReport data={data} day={reportDay} latestDay={dated} setDay={setReportDay}
        open={open} openHistory={openHistory} fault={fault} retry={refresh}/> :
        page === 'configuracoes' ? <Settings mode={mode} changeMode={changeMode} fiscal={data?.fiscal} legacyDemo={data?.legacyDemo} integrations={data?.integrations} user={data?.user}/> : !data ? <>
        <PageHeading title={links[page]}/>
        <section className="panel">
          {fault ? <Empty icon={Activity} title="Não foi possível abrir os dados" description={fault}
            action={<button className="button button-primary" onClick={() => refresh()}>Tentar novamente</button>}/> : <Loading/>}
        </section>
      </> : <>
        {fault && <InlineError message={fault}/>}
        {page === 'dashboard' && <AdminDashboard data={data} onAdjustStock={product => open('stock', product)} onOpenOrder={() => { window.location.hash = 'pedidos'; }}/>}
        {page === 'pedidos' && <Orders data={data} mode={mode} canWrite={can('orders.write')} onRefresh={refresh}
          openInvoiceForOrder={order => open('invoice', { order, environment: data.fiscal?.environment })}/>}
        {page === 'financeiro' && <Finance mode={mode} canWrite={can('payments.write')} onRefreshParent={refresh}/>}
        {page === 'precificacao' && <Pricing data={data} mode={mode} canWrite={can('pricing.write')} onRefresh={refresh}/>}
        {page === 'fornecedores' && <Suppliers {...common}/>}
        {page === 'produtos' && <Products {...common}/>}
        {page === 'importacoes' && <Imports data={data} mode={mode} openReport={openReport} onImported={() => refresh()}/>}
        {page === 'monitoramento' && <Prices {...common} report/>}
        {page === 'vendas' && <Sales {...common}/>}
        {page === 'notas-fiscais' && <Invoices data={data} mode={mode} open={open}/>}
      </>}
    </main>
    {modal?.kind === 'mode' && <WorkspaceDialog mode={mode} legacyDemo={data?.legacyDemo} onClose={close} onChange={changeMode}/>}
    {modal?.kind === 'search' && <SearchDialog data={data} onClose={close} open={open}/>}
    {modal?.kind === 'invoice' && data && <InvoiceDialog {...modal.record} mode={mode} data={data} onClose={close} onChanged={refresh}/>}
    {modal?.kind === 'stock' && data && <StockAdjustDialog product={modal.record} data={data} mode={mode} onClose={close} onSaved={saved}/>}
    {modal?.kind === 'history' && data && <History data={data} mode={mode} {...modal.record} onClose={close}/>}
    {modal && ['supplier', 'product', 'price', 'sale', 'saleStatus'].includes(modal.kind) && data &&
      <RecordForm key={modal.kind + ':' + (modal.record?.id || modal.record?.productId || '')}
        {...modal} data={data} mode={mode} onClose={close} onSaved={saved} open={open}/>}
    {toast && <div className="toast" role="status"><Check size={19}/><span>{toast}</span>
      <button className="icon-button" onClick={() => setToast(null)} aria-label="Dispensar aviso"><X size={16}/></button></div>}
  </div>;
}

createRoot(document.getElementById('app')).render(<App/>);
