import { apiFetch, publicDemo } from './api-client.mjs';
import { useRef, useState } from 'react';
import { Check, Loader2, Package, ShoppingBag, Tag as TagIcon } from 'lucide-react';
import { Dialog, Empty, InlineError, SelectControl, Tag } from './components.jsx';
import { centsFromInput, dayLabel, financials, money, moneyInput, percent, saleStatus, today } from './model.mjs';

function Field({ label, hint, children }) {
  return <label className="form-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

function Status({ value = 'active' }) {
  return <Field label="Situação do cadastro"><SelectControl name="status" defaultValue={value}>
    <option value="active">Ativo</option><option value="inactive">Inativo</option>
  </SelectControl></Field>;
}

function MoneyField({ label, name, value, defaultValue, onChange, required = true }) {
  return <Field label={label}><div className="money-field">
    <span aria-hidden="true">R$</span>
    <input name={name} inputMode="decimal" value={value} defaultValue={defaultValue}
      onChange={onChange} required={required} placeholder="0,00" maxLength={17}/>
  </div></Field>;
}

function SupplierFields({ record }) {
  return <>
    <Field label="Nome do fornecedor"><input name="name" autoFocus required maxLength={120} defaultValue={record?.name} placeholder="Ex. Atlas Distribuição"/></Field>
    <div className="field-row">
      <Field label="CNPJ"><input name="document" maxLength={25} defaultValue={record?.document} placeholder="00.000.000/0000-00"/></Field>
      <Status value={record?.status}/>
    </div>
    <div className="field-row">
      <Field label="Nome do contato"><input name="contact" maxLength={100} defaultValue={record?.contact}/></Field>
      <Field label="Telefone"><input type="tel" name="phone" maxLength={40} defaultValue={record?.phone}/></Field>
    </div>
    <Field label="E-mail"><input type="email" name="email" maxLength={160} defaultValue={record?.email}/></Field>
    <div className="field-row">
      <Field label="Site"><input name="website" maxLength={250} placeholder="https://" defaultValue={record?.website}/></Field>
      <Field label="Prazo de entrega (dias)"><input type="number" name="leadDays" min="0" max="365" defaultValue={record?.leadDays ?? ''}/></Field>
    </div>
  </>;
}

function PriceNumbers({ latest, initialDay }) {
  const date = today();
  return <>
    <div className="field-row">
      <MoneyField label="Preço de compra" name="amount" defaultValue={moneyInput(latest?.amount)}/>
      <Field label="Estoque informado"><input type="number" name="stock" min="0" max="9999999"
        placeholder="Opcional" defaultValue={latest?.stock ?? ''}/></Field>
    </div>
    <Field label="Data da consulta"><input type="date" name="day" defaultValue={initialDay || date} max={date} required/></Field>
  </>;
}

function ProductFields({ record, data, mode }) {
  const [supplier, setSupplier] = useState('');
  return <>
    <Field label="Nome do produto"><input name="name" autoFocus required maxLength={120} defaultValue={record?.name} placeholder="Ex. Pastilha de freio dianteira"/></Field>
    <div className="field-row">
      <Field label="SKU interno"><input name="sku" required maxLength={55} defaultValue={record?.sku} placeholder="Ex. FRE-001"/></Field>
      <Field label="Categoria"><input name="category" maxLength={70} defaultValue={record?.category} placeholder="Ex. Freios"/></Field>
    </div>
    <div className="field-row">
      <Field label="Marca da peça"><input name="manufacturer" maxLength={100} defaultValue={record?.manufacturer} placeholder="Marca informada no produto"/></Field>
      <Field label="Código do fabricante"><input name="manufacturerCode" maxLength={90} defaultValue={record?.manufacturerCode}/></Field>
    </div>
    <Field label="Descrição resumida"><input name="descriptionShort" maxLength={240} defaultValue={record?.descriptionShort}/></Field>
    <Field label="Descrição completa"><textarea name="description" rows="4" maxLength={5000} defaultValue={record?.description}/></Field>
    <Field label="Códigos OEM (um por linha)"><textarea name="oemCodes" rows="3" maxLength={2800} defaultValue={(record?.oemCodes || []).join('\n')}/></Field>
    <div className="field-row">
      <MoneyField label="Preço de venda" name="salePrice" defaultValue={moneyInput(record?.salePrice)}/>
      <Status value={record?.status}/>
    </div>
    <div className="field-row">
      <Field label="Estoque próprio confirmado"><input type="number" name="ownStock" min="0" max="9999999" required defaultValue={record?.ownStock ?? 0}/></Field>
      <Field label="Estoque mínimo (alerta)"><input type="number" name="minStock" min="0" max="9999999" defaultValue={record?.minStock ?? 0}/></Field>
    </div>
    <div className="field-row">
      <Field label="NCM padrão (8 dígitos)"><input name="ncm" maxLength={8} inputMode="numeric" defaultValue={record?.ncm ?? ''} placeholder="Ex. 87141000"/></Field>
      <Field label="CFOP padrão"><input name="cfopDefault" maxLength={4} inputMode="numeric" defaultValue={record?.cfopDefault ?? ''} placeholder="Ex. 5102"/></Field>
      <Field label="Peso (gramas)"><input type="number" name="weightGrams" min="0" max="500000" defaultValue={record?.weightGrams ?? 500}/></Field>
    </div>
    <label className="sheet-complete product-publish">
      <input type="checkbox" name="storeEnabled" defaultChecked={Boolean(record?.storeEnabled)}/>
      <span><strong>Publicar na loja</strong><small>Somente produtos ativos e publicados aparecem no catálogo.</small></span>
    </label>
    <label className="sheet-complete">
      <input type="checkbox" name="storeFeatured" defaultChecked={Boolean(record?.storeFeatured)}/>
      <span>Destacar no catálogo</span>
    </label>
    <label className="sheet-complete">
      <input type="checkbox" name="allowSupplierCheckout" defaultChecked={Boolean(record?.allowSupplierCheckout)}/>
      <span>Permitir checkout direto sem confirmação prévia quando usar estoque de fornecedor</span>
    </label>
    <Field label="Aplicações verificadas (uma por linha)"><textarea name="fitments" rows="4" maxLength="12000"
      defaultValue={(record?.fitments || []).map(item => [item.make, item.model, item.version, item.yearFrom, item.yearTo, item.notes].join(' | ')).join('\n')}
      placeholder="Honda | CG 160 | Fan | 2016 | 2020 | Confirmar encaixe"/>
      <small>Formato: marca | modelo | versão | ano inicial | ano final | observação. Cadastre apenas aplicações verificadas.</small>
    </Field>
    {!publicDemo && <div className="form-section">
      <h3>Fotos do produto</h3>
      <Field label="Foto principal" hint="JPEG, PNG ou WebP. Até 3 MB após a otimização.">
        <input type="file" name="image" accept="image/jpeg,image/png,image/webp"/>
      </Field>
      {record?.imageKey && <label className="sheet-complete product-image-remove"><input type="checkbox" name="removeImage"/>
        <span>Remover foto principal</span></label>}
      {(record?.galleryImages || []).map((key, index) => <label className="product-gallery-edit" key={key}>
        <img src={productImageEndpoint(mode, record.id) + '&image=' + encodeURIComponent(key)} alt=""/>
        <input type="checkbox" name="removeGalleryImage" value={key}/> Remover foto adicional {index + 1}
      </label>)}
      <Field label="Adicionar foto à galeria" hint="Até cinco fotos adicionais. Você pode enviar uma por vez.">
        <input type="file" name="galleryImage" accept="image/jpeg,image/png,image/webp"/>
      </Field>
    </div>}
    {!record && data.suppliers.length > 0 && <div className="form-section">
      <h3>Preço inicial de fornecedor</h3>
      <Field label="Fornecedor"><SelectControl name="supplierId" value={supplier} onChange={event => setSupplier(event.target.value)}>
        <option value="">Vincular depois</option>
        {data.suppliers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </SelectControl></Field>
      {supplier && <PriceNumbers/>}
    </div>}
  </>;
}

function PriceFields({ record, data }) {
  const [product, setProduct] = useState(record?.productId || '');
  const [supplier, setSupplier] = useState(record?.supplierId || '');
  const latest = data.offersByProduct.get(product)?.find(offer => offer.supplierId === supplier);
  return <>
    <Field label="Produto"><SelectControl name="productId" value={product} onChange={event => { setProduct(event.target.value); setSupplier(''); }} required>
      <option value="">Selecione o produto</option>
      {data.products.map(item => <option key={item.id} value={item.id}>{item.name} · {item.sku}</option>)}
    </SelectControl></Field>
    <Field label="Fornecedor"><SelectControl name="supplierId" value={supplier} onChange={event => setSupplier(event.target.value)} required>
      <option value="">Selecione o fornecedor</option>
      {data.suppliers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </SelectControl></Field>
    {latest && <div className="last-price"><TagIcon size={16}/><span>Último preço de compra <strong>{money(latest.amount)}</strong></span>
      <small>{dayLabel(latest.day)}</small></div>}
    <PriceNumbers key={product + '/' + supplier} latest={latest} initialDay={record?.day}/>
  </>;
}

function SaleStatusSelect({ current = 'received' }) {
  return <Field label="Situação do pedido"><SelectControl name="status" defaultValue={current}>
    {Object.entries(saleStatus).map(([key, status]) => <option key={key} value={key}>{status.text}</option>)}
  </SelectControl></Field>;
}

function SaleTotals({ numbers }) {
  return <div className="sale-totals" aria-live="polite">
    <div><span>Valor da venda</span><strong>{money(numbers.revenue)}</strong></div>
    <div><span>Custo total</span><strong>{money(numbers.cost)}</strong></div>
    <div><span>Lucro estimado</span><strong className={numbers.profit < 0 ? 'metric-rise' : 'metric-fall'}>{money(numbers.profit)}
      {numbers.margin != null && <small> ({percent(numbers.margin)})</small>}</strong></div>
  </div>;
}

function SaleFields({ data }) {
  const [product, setProduct] = useState('');
  const [supplier, setSupplier] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [freight, setFreight] = useState('0,00');
  const [fees, setFees] = useState('0,00');
  const [quantity, setQuantity] = useState('1');
  const offers = data.offersByProduct.get(product) || [];
  const chooseProduct = value => {
    setProduct(value);
    setUnitPrice(moneyInput(data.byProduct[value]?.salePrice));
    const selection = data.offersByProduct.get(value)?.[0];
    setSupplier(selection?.supplierId || '');
    setUnitCost(moneyInput(selection?.amount));
  };
  const chooseSupplier = value => {
    setSupplier(value);
    setUnitCost(moneyInput(offers.find(offer => offer.supplierId === value)?.amount));
  };
  let numbers;
  try {
    numbers = financials({ quantity: Number(quantity), unitPrice: centsFromInput(unitPrice, 'preço unitário'),
      unitCost: centsFromInput(unitCost, 'custo unitário'), freight: centsFromInput(freight, 'frete'), fees: centsFromInput(fees, 'taxas') });
  } catch { /* Incomplete inputs do not have a calculable total. */ }
  const date = today();
  return <>
    <Field label="Cliente"><input name="customer" autoFocus required maxLength={120} placeholder="Nome do cliente"/></Field>
    <div className="field-row">
      <Field label="Número do pedido"><input name="number" maxLength={60} placeholder="Gerado se ficar vazio"/></Field>
      <Field label="Data da venda"><input type="date" name="day" defaultValue={date} max={date} required/></Field>
    </div>
    <Field label="Produto"><SelectControl name="productId" required value={product} onChange={event => chooseProduct(event.target.value)}>
      <option value="">Selecione o produto</option>
      {data.products.filter(item => data.offersByProduct.has(item.id)).map(item => <option key={item.id} value={item.id}>{item.name} · {item.sku}</option>)}
    </SelectControl></Field>
    <div className="field-row">
      <Field label="Fornecedor"><SelectControl name="supplierId" required value={supplier} onChange={event => chooseSupplier(event.target.value)}>
        <option value="">Selecione o fornecedor</option>
        {offers.map(offer => <option key={offer.supplierId} value={offer.supplierId}>{data.bySupplier[offer.supplierId].name}</option>)}
      </SelectControl></Field>
      <Field label="Quantidade"><input type="number" name="quantity" min="1" max="10000" required value={quantity} onChange={event => setQuantity(event.target.value)}/></Field>
    </div>
    <div className="field-row">
      <MoneyField label="Preço unitário de venda" name="unitPrice" value={unitPrice} onChange={event => setUnitPrice(event.target.value)}/>
      <MoneyField label="Custo unitário de compra" name="unitCost" value={unitCost} onChange={event => setUnitCost(event.target.value)}/>
    </div>
    <div className="field-row">
      <MoneyField label="Frete" name="freight" value={freight} onChange={event => setFreight(event.target.value)}/>
      <MoneyField label="Taxas" name="fees" value={fees} onChange={event => setFees(event.target.value)}/>
    </div>
    <SaleStatusSelect/>
    {numbers && Number(quantity) > 0 && <SaleTotals numbers={numbers}/>}
  </>;
}

function SaleDetails({ record, data }) {
  const steps = ['received', 'paid', 'ordered', 'shipped', 'delivered'];
  const progress = steps.indexOf(record.status);
  return <>
    <div className="sale-overview">
      <div><span>Produto</span><strong>{data.byProduct[record.productId].name}</strong></div>
      <div><span>Fornecedor</span><strong>{data.bySupplier[record.supplierId].name}</strong></div>
      <div><span>Data da venda</span><strong>{dayLabel(record.day)}</strong></div>
      <div><span>Quantidade</span><strong>{record.quantity}</strong></div>
    </div>
    <SaleTotals numbers={financials(record)}/>
    <div className="form-section">
      <h3>Acompanhamento</h3>
      {progress < 0 ? <Tag tone="red">Pedido cancelado</Tag> : <ol className="order-steps">
        {steps.map((step, index) => <li key={step} className={index <= progress ? 'complete' : ''}>
          <span>{index <= progress && <Check size={12}/>}</span>{saleStatus[step].text}
        </li>)}
      </ol>}
      <SaleStatusSelect current={record.status}/>
      <Field label="Código de rastreio"><input name="tracking" maxLength={100} defaultValue={record.tracking} placeholder="Opcional"/></Field>
    </div>
  </>;
}

const formTitles = {
  supplier: ['Novo fornecedor', 'Editar fornecedor', 'Fornecedor salvo'],
  product: ['Novo produto', 'Editar produto', 'Produto salvo'],
  price: ['Registrar preço', 'Registrar preço', 'Preço registrado'],
  sale: ['Nova venda', 'Nova venda', 'Venda registrada'],
  saleStatus: ['Editar pedido', 'Editar pedido', 'Pedido atualizado'],
};

function prepare(kind, form, record, savedId) {
  const raw = Object.fromEntries(form.entries());
  const values = { ...raw };
  if (kind === 'supplier') values.leadDays = raw.leadDays === '' ? null : Number(raw.leadDays);
  if (kind === 'product') {
    values.salePrice = centsFromInput(raw.salePrice, 'preço de venda');
    values.ownStock = Number(raw.ownStock);
    values.minStock = Number(raw.minStock || 0);
    values.weightGrams = Number(raw.weightGrams || 500);
    values.storeEnabled = form.get('storeEnabled') === 'on';
    values.storeFeatured = form.get('storeFeatured') === 'on';
    values.allowSupplierCheckout = form.get('allowSupplierCheckout') === 'on';
    values.oemCodes = String(raw.oemCodes || '').split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    values.fitments = String(raw.fitments || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
      const [make = '', model = '', version = '', yearFrom = '', yearTo = '', ...notes] = line.split('|').map(value => value.trim());
      return { make, model, version, yearFrom: Number(yearFrom), yearTo: Number(yearTo), notes: notes.join(' | ').slice(0, 240) };
    });
    values.removeImage = form.get('removeImage') === 'on';
    delete values.image;
  }
  if (kind === 'price' || (kind === 'product' && raw.supplierId)) {
    values.amount = centsFromInput(raw.amount, 'preço de compra');
    values.stock = raw.stock === '' ? null : Number(raw.stock);
  }
  if (kind === 'sale') {
    values.unitPrice = centsFromInput(raw.unitPrice, 'preço de venda');
    values.unitCost = centsFromInput(raw.unitCost, 'custo de compra');
    values.freight = centsFromInput(raw.freight, 'frete');
    values.fees = centsFromInput(raw.fees, 'taxas');
    values.quantity = Number(raw.quantity);
  }
  if (record?.id || savedId) values.id = record?.id || savedId;
  return values;
}

async function optimizedImage(file) {
  if (file.size > 12 * 1024 * 1024) throw new Error('A imagem original deve ter até 12 MB.');
  if (typeof createImageBitmap !== 'function') {
    if (file.size > 3 * 1024 * 1024) throw new Error('Este navegador não conseguiu otimizar a imagem. Use um arquivo de até 3 MB.');
    return file;
  }
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error('Não foi possível ler a imagem selecionada.'); }
  try {
    if (bitmap.width * bitmap.height > 50000000) throw new Error('A imagem tem resolução muito alta.');
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Não foi possível otimizar a imagem.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const output = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.84));
    if (output?.type === 'image/webp' && output.size <= 3 * 1024 * 1024) return output;
    if (file.size <= 3 * 1024 * 1024) return file;
    throw new Error('A imagem otimizada ainda ultrapassa 3 MB.');
  } finally { bitmap.close(); }
}

function productImageEndpoint(mode, productId) {
  return '/api/product-image?mode=' + encodeURIComponent(mode) + '&product=' + encodeURIComponent(productId);
}

async function changeProductImage(path, image) {
  const response = await apiFetch(path, image ? { method: 'POST', headers: { 'Content-Type': image.type }, body: image }
    : { method: 'DELETE' });
  const result = await response.json();
  if (!response.ok) throw new Error('Cadastro salvo. ' + (result.error || 'Não foi possível atualizar as fotos.'));
}

export function RecordForm({ kind, record, data, mode, onClose, onSaved, open }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [savedId, setSavedId] = useState('');
  const attempted = useRef(null);
  const [createTitle, editTitle, success] = formTitles[kind];
  const showPricePrerequisite = kind === 'price' && (!data.products.length || !data.suppliers.length);
  const showSalePrerequisite = kind === 'sale' && !data.offers.length;
  const title = kind === 'saleStatus' ? 'Pedido ' + record.number : record?.id || savedId ? editTitle : createTitle;
  const subtitle = kind === 'saleStatus' ? record.customer : {
    supplier: 'Dados comerciais e contato',
    product: 'Identificação e preço de venda',
    price: 'Adicione um lançamento ao histórico do produto',
    sale: 'Registre o pedido e confira o lucro estimado',
  }[kind];

  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    setError('');
    try {
      const form = event.currentTarget;
      const formData = new FormData(form);
      const image = formData.get('image');
      const galleryImage = formData.get('galleryImage');
      const values = prepare(kind, formData, record, savedId);
      const isEdit = Boolean(record?.id || savedId);
      const action = kind === 'price' ? 'price.record' : kind === 'saleStatus' ? 'sale.update' : kind + '.' + (isEdit ? 'update' : 'create');
      const key = JSON.stringify([action, values]);
      if (attempted.current?.key !== key) attempted.current = { key, id: crypto.randomUUID() };
      setBusy(true);
      const cover = image?.size ? await optimizedImage(image) : null;
      const additional = galleryImage?.size ? await optimizedImage(galleryImage) : null;
      const response = await apiFetch('/api/workspace?mode=' + mode, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, data: values, requestId: attempted.current.id }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Tente novamente.');
      if (kind === 'product') {
        const productId = record?.id || savedId || attempted.current.id;
        setSavedId(productId);
        const imageEndpoint = productImageEndpoint(mode, productId);
        if (cover || values.removeImage) {
          await changeProductImage(imageEndpoint, cover);
          form.elements.namedItem('image').value = '';
          const removeCover = form.elements.namedItem('removeImage');
          if (removeCover) removeCover.checked = false;
        }
        for (const imageKey of formData.getAll('removeGalleryImage')) {
          await changeProductImage(imageEndpoint + '&image=' + encodeURIComponent(imageKey));
        }
        if (additional) {
          await changeProductImage(imageEndpoint + '&slot=gallery', additional);
          form.elements.namedItem('galleryImage').value = '';
        }
      }
      onSaved(success);
    } catch (err) {
      setError(err.message || 'Não foi possível salvar o registro.');
    } finally {
      setBusy(false);
    }
  };

  return <Dialog title={title} subtitle={subtitle} onClose={onClose} className="form-dialog" busy={busy}>
    {showPricePrerequisite ? <Empty icon={Package} title="Cadastre o produto e o fornecedor primeiro"
      action={<button className="button button-primary" onClick={() => open(!data.suppliers.length ? 'supplier' : 'product')}>
        {!data.suppliers.length ? 'Cadastrar fornecedor' : 'Cadastrar produto'}</button>}/> :
      showSalePrerequisite ? <Empty icon={ShoppingBag} title="Registre um preço de compra primeiro"
        description="Para calcular o lucro, a venda precisa de um produto com preço de fornecedor."
        action={<button className="button button-primary" onClick={() => open('price')}>Registrar preço</button>}/> :
        <form onSubmit={submit}>
          <fieldset disabled={busy}>
            <div className="form-body">
              {kind === 'supplier' && <SupplierFields record={record}/>}
              {kind === 'product' && <ProductFields record={record} data={data} mode={mode}/>}
              {kind === 'price' && <PriceFields record={record} data={data}/>}
              {kind === 'sale' && <SaleFields data={data}/>}
              {kind === 'saleStatus' && <SaleDetails record={record} data={data}/>}
              <InlineError message={error}/>
            </div>
            <footer className="dialog-footer">
              <button type="button" className="button button-secondary" onClick={onClose}>Cancelar</button>
              <button type="submit" className="button button-primary">{busy && <Loader2 size={17} className="spin"/>}
                {busy ? 'Salvando…' : kind === 'price' ? 'Salvar preço' : kind === 'sale' ? 'Registrar venda' : 'Salvar'}</button>
            </footer>
          </fieldset>
        </form>}
  </Dialog>;
}


export function StockAdjustDialog({ product, data, mode, onClose, onSaved }) {
  const [movementType, setMovementType] = useState('in');
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const movements = (data.stockMovements || []).filter(m => m.productId === product.id).slice(0, 10);

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch('/api/orders?mode=' + encodeURIComponent(mode), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'stock.adjust',
          productId: product.id,
          movementType,
          quantity: Number(quantity),
          reason,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Erro ao ajustar estoque.');
      onSaved('Estoque próprio atualizado');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return <Dialog title={'Estoque próprio · ' + product.name} subtitle={`SKU ${product.sku} · Físico: ${product.ownStock || 0} · Reservado: ${product.reservedStock || 0}`} onClose={onClose} className="wide-dialog" busy={busy}>
    <form onSubmit={submit}>
      <fieldset disabled={busy} className="form-body">
        <div className="field-row">
          <Field label="Movimentação">
            <SelectControl value={movementType} onChange={e => setMovementType(e.target.value)}>
              <option value="in">Entrada (+)</option>
              <option value="out">Saída manual (−)</option>
              <option value="adjustment">Definir saldo exato</option>
            </SelectControl>
          </Field>
          <Field label="Quantidade"><input type="number" min={movementType === 'adjustment' ? 0 : 1} max={9999999} required value={quantity} onChange={e => setQuantity(e.target.value)}/></Field>
        </div>
        <Field label="Motivo da movimentação"><input required maxLength={240} value={reason} onChange={e => setReason(e.target.value)} placeholder="Ex.: Recebimento de nota de compra, inventário…"/></Field>
        <InlineError message={error}/>
        {movements.length > 0 && <div className="form-section">
          <h3>Movimentações recentes</h3>
          <ul className="timeline-list">
            {movements.map(m => (
              <li key={m.id}><strong>{m.movementType}</strong>: {m.previousStock} -&gt; {m.newStock} ({m.quantity}) · <span>{m.reason}</span></li>
            ))}
          </ul>
        </div>}
      </fieldset>
      <footer className="dialog-footer">
        <button type="button" className="button button-secondary" onClick={onClose}>Fechar</button>
        <button type="submit" className="button button-primary" disabled={busy}>{busy && <Loader2 size={16} className="spin"/>}Salvar movimentação</button>
      </footer>
    </form>
  </Dialog>;
}
