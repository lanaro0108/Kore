import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, ArrowRight, Bike, Check, ChevronDown, CircleAlert, MessageCircle, Package, Search, SlidersHorizontal } from 'lucide-react';
import { apiFetch, publicDemo } from './api-client.mjs';
import { Brand } from './components.jsx';
import { dayLabel, money } from './model.mjs';

const api = '/api/store';
const root = document.getElementById('app');

function Catalog() {
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({ category: '', brand: '', make: '', model: '', version: '', year: '', availability: '', minPrice: '', maxPrice: '' });
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState('all');
  const [showFilters, setShowFilters] = useState(false);
  const [catalog, setCatalog] = useState(null);
  const [motorcycles, setMotorcycles] = useState([]);
  const [error, setError] = useState('');
  const modelOptions = useMemo(() => [...new Set(motorcycles.filter(item => !filters.make || item.make === filters.make).map(item => item.model))].sort(), [motorcycles, filters.make]);
  const versionOptions = useMemo(() => [...new Set(motorcycles.filter(item => (!filters.make || item.make === filters.make) && (!filters.model || item.model === filters.model)).map(item => item.version))].sort(), [motorcycles, filters.make, filters.model]);
  const yearOptions = useMemo(() => [...new Set(motorcycles.filter(item => (!filters.make || item.make === filters.make) && (!filters.model || item.model === filters.model) && (!filters.version || item.version === filters.version)).flatMap(item => Array.from({ length: item.yearTo - item.yearFrom + 1 }, (_, index) => String(item.yearFrom + index))))].sort(), [motorcycles, filters.make, filters.model, filters.version]);

  useEffect(() => {
    apiFetch(api + '/motorcycles').then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Não foi possível carregar as aplicações.');
      setMotorcycles(result.items || []);
    }).catch(fault => setError(fault.message));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page) });
    if (selection === 'featured') params.set('featured', '1');
    if (selection === 'newest') params.set('sort', 'newest');
    if (query.trim()) params.set('q', query.trim());
    for (const [key, value] of Object.entries(filters)) {
      if (!value) continue;
      params.set(key, ['minPrice', 'maxPrice'].includes(key) ? String(Math.round(Number(value) * 100)) : value);
    }
    const controller = new AbortController();
    apiFetch(api + '/catalog?' + params, { signal: controller.signal }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Não foi possível carregar o catálogo.');
      setCatalog(result);
      setError('');
    }).catch(fault => { if (!controller.signal.aborted) setError(fault.message); });
    return () => controller.abort();
  }, [query, filters, page, selection]);

  function filter(key, value) {
    setPage(1);
    setFilters(current => ({ ...current, [key]: value,
      ...(key === 'make' ? { model: '', version: '', year: '' } : {}),
      ...(key === 'model' ? { version: '', year: '' } : {}),
      ...(key === 'version' ? { year: '' } : {}),
    }));
  }

  return <>
    <section className="store-hero">
      <div className="store-hero-copy">
        <h1>Peças para a sua moto</h1>
        <p>Busque por nome, SKU ou código OEM e confira as aplicações cadastradas.</p>
        <label className="store-search"><Search size={20}/><input type="search" value={query}
          onChange={event => { setQuery(event.target.value); setPage(1); }} placeholder="Ex.: pastilha de freio"
          aria-label="Buscar peças"/></label>
      </div>
      <img className="store-hero-photo" src="/assets/store-hero.webp" alt="" fetchPriority="high" width="1200" height="800"/>
    </section>

    {publicDemo && <div className="store-demo-note">Demonstração com dados fictícios. Solicitações não serão enviadas.</div>}
    <section className="store-fitment-filter panel" id="compatibilidade" aria-labelledby="fitment-title">
      <div className="store-fitment-heading">
        <span className="store-fitment-icon"><Bike size={22}/></span>
        <div><h2 id="fitment-title">Encontre pela sua moto</h2><p>Selecione a aplicação para filtrar o catálogo.</p></div>
      </div>
      <div className="store-bike-fields">
        <Select label="Marca da moto" value={filters.make} onChange={value => filter('make', value)}
          options={[...new Set(motorcycles.map(item => item.make))].sort()} placeholder="Selecione"/>
        <Select label="Modelo" value={filters.model} onChange={value => filter('model', value)} options={modelOptions}
          placeholder="Todos" disabled={!filters.make || !modelOptions.length}/>
        <Select label="Versão" value={filters.version} onChange={value => filter('version', value)} options={versionOptions}
          placeholder="Todas" disabled={!filters.model || !versionOptions.length}/>
        <Select label="Ano" value={filters.year} onChange={value => filter('year', value)} options={yearOptions}
          placeholder="Todos" disabled={!filters.model || !yearOptions.length}/>
      </div>
    </section>
    <section className="store-catalog" aria-labelledby="catalog-title">
      <div className="store-catalog-heading">
        <h2 id="catalog-title">Catálogo de peças</h2>
        <span className="store-count" aria-live="polite">{catalog
          ? `${catalog.total} ${catalog.total === 1 ? 'produto' : 'produtos'}` : 'Carregando catálogo'}</span>
      </div>
      <div className="store-catalog-layout">
        <aside className="store-filters panel" aria-label="Filtros do catálogo">
          <h3><SlidersHorizontal size={17}/>Filtros</h3>
          <button className="button button-secondary store-toggle" type="button" aria-expanded={showFilters}
            aria-controls="part-filters" onClick={() => setShowFilters(value => !value)}>
            <SlidersHorizontal size={17}/>Filtros de peças<ChevronDown size={16}/>
          </button>
          <div id="part-filters" className={'store-filter-row' + (showFilters ? ' expanded' : '')}>
            <Select label="Categoria" value={filters.category} onChange={value => filter('category', value)}
              options={catalog?.categories || []} placeholder="Todas"/>
            <Select label="Marca da peça" value={filters.brand} onChange={value => filter('brand', value)}
              options={catalog?.brands || []} placeholder="Todas"/>
            <Select label="Disponibilidade" value={filters.availability} onChange={value => filter('availability', value)} options={[
              { value: 'own', label: 'Estoque próprio' }, { value: 'supplier', label: 'Informada por fornecedor' },
              { value: 'confirm', label: 'Consultar disponibilidade' },
            ]} placeholder="Todas"/>
            <PriceInput label="Preço mínimo (R$)" value={filters.minPrice} onChange={value => filter('minPrice', value)}/>
            <PriceInput label="Preço máximo (R$)" value={filters.maxPrice} onChange={value => filter('maxPrice', value)}/>
          </div>
        </aside>
        <div className="store-results">
          <div className="store-selection" role="group" aria-label="Seleção do catálogo">
            {[['all', 'Todos'], ['featured', 'Destaques'], ['newest', 'Mais recentes']].map(([value, label]) =>
              <button key={value} type="button" aria-pressed={selection === value}
                onClick={() => { setSelection(value); setPage(1); }}>{label}</button>)}
          </div>
          {error ? <div className="store-message" role="alert"><CircleAlert size={19}/><span>{error}</span></div> : !catalog ?
            <div className="store-message" role="status">Carregando peças…</div> : catalog.items.length ? <>
              <div className="store-product-grid">{catalog.items.map(product => <ProductCard key={product.slug} product={product}/>)}</div>
              {catalog.totalPages > 1 && <nav className="store-pagination" aria-label="Páginas do catálogo">
                <button className="store-page-button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}><ArrowLeft size={17}/>Anterior</button>
                <span>Página {page} de {catalog.totalPages}</span>
                <button className="store-page-button" disabled={page >= catalog.totalPages} onClick={() => setPage(value => value + 1)}>Próxima<ArrowRight size={17}/></button>
              </nav>}
            </> : <div className="store-empty"><Package size={28}/><strong>Nenhuma peça encontrada</strong><span>Ajuste a busca ou os filtros e tente novamente.</span></div>}
        </div>
      </div>
    </section>
  </>;
}

function Select({ label, value, onChange, options, placeholder, disabled = false }) {
  return <label className="store-select"><span>{label}</span><span className="store-select-control"><select aria-label={label} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
    <option value="">{placeholder}</option>{options.map(option => typeof option === 'string' ?
      <option key={option} value={option}>{option}</option> : <option key={option.value} value={option.value}>{option.label}</option>)}
  </select><ChevronDown size={15}/></span></label>;
}

function PriceInput({ label, value, onChange }) {
  return <label className="store-select"><span>{label}</span><input className="store-price-input" type="number" min="0" step="0.01" value={value}
    onChange={event => onChange(event.target.value)} placeholder="0,00"/></label>;
}

function ProductCard({ product }) {
  return <article className="store-product-card">
    <a className="store-product-image" href={'/produto/' + encodeURIComponent(product.slug)} aria-label={'Ver ' + product.name}>
      {product.imageUrl ? <img src={product.imageUrl} alt="" loading="lazy"/> : <span className="store-image-placeholder"><Package size={34}/></span>}
    </a>
    <div className="store-product-info">
      <div className="store-product-meta">{product.category || 'Peça'}{product.manufacturer && <span> · {product.manufacturer}</span>}</div>
      <h3><a href={'/produto/' + encodeURIComponent(product.slug)}>{product.name}</a></h3>
      <p className="store-sku">SKU {product.sku}</p>
      <strong className="store-price">{money(product.salePrice)}</strong>
      <Availability product={product}/>
    </div>
  </article>;
}

function Availability({ product }) {
  if (product.availability === 'own') return <span className="store-availability own"><Check size={15}/>Em estoque próprio</span>;
  if (product.availability === 'supplier') return <span className="store-availability supplier">Disponibilidade informada em {dayLabel(product.availabilityDay)} · confirme antes da compra</span>;
  return <span className="store-availability confirm">Consulte a disponibilidade</span>;
}

function ProductPage() {
  let slug = window.location.pathname.slice('/produto/'.length);
  try { slug = decodeURIComponent(slug); } catch { slug = ''; }
  const [product, setProduct] = useState(null);
  const [error, setError] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [photo, setPhoto] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    apiFetch(api + '/products/' + encodeURIComponent(slug), { signal: controller.signal }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Produto não encontrado.');
      setProduct(result);
      document.title = result.name + ' | KORE Motopeças';
    }).catch(fault => { if (!controller.signal.aborted) setError(fault.message); });
    return () => controller.abort();
  }, [slug]);
  const message = product ? `Olá, gostaria de solicitar um orçamento para ${product.name} (SKU ${product.sku}), quantidade ${quantity}.` : '';
  const whatsapp = product?.whatsappPhone && !publicDemo ? `https://wa.me/${product.whatsappPhone}?text=${encodeURIComponent(message)}` : '';

  if (error) return <section className="store-detail-message"><CircleAlert size={24}/><h1>Produto indisponível</h1><p>{error}</p><a className="store-button" href="/">Voltar ao catálogo</a></section>;
  if (!product) return <div className="store-message" role="status">Carregando produto…</div>;

  return <>
    <a className="store-back" href="/"><ArrowLeft size={17}/>Voltar ao catálogo</a>
    <article className="store-product-detail">
      <div>
        <div className="store-detail-image">{product.imageUrls[photo] ? <img src={product.imageUrls[photo]} alt={product.name}/> :
          <span className="store-image-placeholder"><Package size={58}/></span>}</div>
        {product.imageUrls.length > 1 && <div className="store-photo-options" role="group" aria-label="Fotos do produto">
          {product.imageUrls.map((url, index) => <button key={url} type="button" onClick={() => setPhoto(index)}
            aria-label={`Ver foto ${index + 1}`} aria-pressed={index === photo}><img src={url} alt=""/></button>)}
        </div>}
      </div>
      <div className="store-detail-copy">
        <span className="store-eyebrow">{product.category || 'PEÇAS E ACESSÓRIOS'}{product.manufacturer ? ' · ' + product.manufacturer : ''}</span>
        <h1>{product.name}</h1>
        {product.descriptionShort && <p className="store-detail-lead">{product.descriptionShort}</p>}
        <div className="store-detail-price">{money(product.salePrice)}</div>
        <Availability product={product}/>
        <dl className="store-specs">
          <div><dt>SKU interno</dt><dd>{product.sku}</dd></div>
          {product.manufacturerCode && <div><dt>Código do fabricante</dt><dd>{product.manufacturerCode}</dd></div>}
          {product.oemCodes.length > 0 && <div><dt>Códigos OEM</dt><dd>{product.oemCodes.join(', ')}</dd></div>}
        </dl>
        <label className="store-quantity">Quantidade<input type="number" min="1" max="100" value={quantity} onChange={event => setQuantity(Math.max(1, Math.min(100, Math.trunc(Number(event.target.value)) || 1)))}/></label>
        {whatsapp ? <a className="store-button" href={whatsapp} target="_blank" rel="noopener noreferrer">Solicitar orçamento pelo WhatsApp <ArrowRight size={17}/></a> :
          <p className="store-no-contact">{publicDemo ? 'A demonstração não envia solicitações.' : 'O contato comercial ainda não está configurado.'}</p>}
        <small className="store-quote-note">Esta solicitação não gera pedido nem confirma pagamento.</small>
      </div>
    </article>
    <section className="store-detail-section"><h2>Descrição</h2><p>{product.description || 'Não há descrição completa cadastrada.'}</p></section>
    <section className="store-detail-section"><h2>Compatibilidade</h2>
      {product.fitments.length ? <ul className="store-fitments">{product.fitments.map((item, index) => <li key={index}><strong>{item.make} {item.model} {item.version}</strong><span>{item.yearFrom}–{item.yearTo}</span>{item.notes && <small>{item.notes}</small>}</li>)}</ul> :
        <p>Esta peça ainda não tem compatibilidade cadastrada. Confirme a aplicação com a equipe antes da compra.</p>}
    </section>
    {product.related.length > 0 && <section className="store-detail-section"><h2>Outras peças da categoria</h2><div className="store-product-grid">{product.related.map(item => <ProductCard key={item.slug} product={item}/>)}</div></section>}
  </>;
}

function PrivacyPage() {
  return <article className="store-privacy">
    <span className="store-eyebrow">KORE · PRIVACIDADE</span>
    <h1>Privacidade</h1>
    <p>O catálogo público permite pesquisar produtos sem criar uma conta. A KORE ainda não oferece cadastro de consumidor, checkout ou pagamento pelo site.</p>
    <h2>Solicitação de orçamento</h2>
    <p>Ao escolher o WhatsApp, o site abre uma conversa com o contato comercial configurado e preenche apenas o produto, o SKU e a quantidade escolhida. Você decide se envia a mensagem. Não inclua CPF, endereço ou dados de pagamento nessa solicitação.</p>
    <h2>Dados técnicos de navegação</h2>
    <p>A infraestrutura Cloudflare processa dados técnicos necessários para entregar e proteger o site. A empresa deve validar os detalhes de retenção, os canais de atendimento e a versão final desta política antes da publicação comercial.</p>
    <h2>Pedidos de privacidade</h2>
    <p>Para publicar esta página, a KORE deve informar um canal de contato para solicitações relacionadas a dados pessoais e validar este texto com o responsável pela empresa.</p>
  </article>;
}

function Storefront() {
  const detail = window.location.pathname.startsWith('/produto/');
  const phone = root.dataset.whatsappPhone;
  const privacy = window.location.pathname === '/politica-de-privacidade';
  return <div className="storefront">
    <a className="store-skip" href="#store-main">Pular para o conteúdo</a>
    <header className="store-header masthead">
      <div className="store-header-inner masthead-inner">
        <a className="store-brand brand-link" href="/" aria-label="KORE Motopeças, início"><Brand/><span>Motopeças</span></a>
        <nav className="masthead-nav" aria-label="Navegação principal">
          <a className={privacy ? undefined : 'active'} href="/#catalog-title">Catálogo</a>
          <a href="/#compatibilidade">Compatibilidade</a>
        </nav>
        {phone && <a className="store-contact mode-pill" href={'https://wa.me/' + phone} target="_blank"
          rel="noopener noreferrer" aria-label="Atendimento pelo WhatsApp"><MessageCircle size={16}/><span>Atendimento</span></a>}
      </div>
    </header>
    <main className="store-main" id="store-main">{privacy ? <PrivacyPage/> : detail ? <ProductPage/> : <Catalog/>}</main>
    <footer className="store-footer" id="store-footer"><div><Brand/><p>Peças e acessórios para motocicletas.</p></div><div><strong>Atendimento</strong>{phone ? <p><a href={'https://wa.me/' + phone} target="_blank" rel="noopener noreferrer">Fale com a equipe pelo WhatsApp</a></p> : <p>Contato comercial ainda indisponível.</p>}</div><a href="/politica-de-privacidade">Privacidade</a><span>© KORE</span></footer>
  </div>;
}

createRoot(root).render(<Storefront/>);
