import { apiFetch } from './api-client.mjs';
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

function ProductFields({ record, data }) {
  const [supplier, setSupplier] = useState('');
  return <>
    <Field label="Nome do produto"><input name="name" autoFocus required maxLength={120} defaultValue={record?.name} placeholder="Ex. Hub USB-C 7 em 1"/></Field>
    <div className="field-row">
      <Field label="SKU"><input name="sku" required maxLength={55} defaultValue={record?.sku} placeholder="Ex. TEC-001"/></Field>
      <Field label="Categoria"><input name="category" maxLength={70} defaultValue={record?.category} placeholder="Ex. Eletrônicos"/></Field>
    </div>
    <div className="field-row">
      <MoneyField label="Preço de venda" name="salePrice" defaultValue={moneyInput(record?.salePrice)}/>
      <Status value={record?.status}/>
    </div>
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

function prepare(kind, form, record) {
  const raw = Object.fromEntries(form.entries());
  const values = { ...raw };
  if (kind === 'supplier') values.leadDays = raw.leadDays === '' ? null : Number(raw.leadDays);
  if (kind === 'product') values.salePrice = centsFromInput(raw.salePrice, 'preço de venda');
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
  if (record?.id) values.id = record.id;
  return values;
}

export function RecordForm({ kind, record, data, mode, onClose, onSaved, open }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const attempted = useRef(null);
  const [createTitle, editTitle, success] = formTitles[kind];
  const showPricePrerequisite = kind === 'price' && (!data.products.length || !data.suppliers.length);
  const showSalePrerequisite = kind === 'sale' && !data.offers.length;
  const title = kind === 'saleStatus' ? 'Pedido ' + record.number : record?.id ? editTitle : createTitle;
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
      const values = prepare(kind, new FormData(event.currentTarget), record);
      const action = kind === 'price' ? 'price.record' : kind === 'saleStatus' ? 'sale.update' : kind + '.' + (record?.id ? 'update' : 'create');
      const key = JSON.stringify([action, values]);
      if (attempted.current?.key !== key) attempted.current = { key, id: crypto.randomUUID() };
      setBusy(true);
      const response = await apiFetch('/api/workspace?mode=' + mode, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, data: values, requestId: attempted.current.id }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Tente novamente.');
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
              {kind === 'product' && <ProductFields record={record} data={data}/>}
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
