"""Run against an isolated local database. Requires Python Playwright and Chromium."""
import os, shutil, tempfile, subprocess, socket
from playwright.sync_api import sync_playwright
from contextlib import ExitStack
with ExitStack() as stack:
    state = stack.enter_context(tempfile.TemporaryDirectory())
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port = sock.getsockname()[1]
    base=f'http://127.0.0.1:{port}'
    server = stack.enter_context(subprocess.Popen(['node','scripts/dev.mjs','--port',str(port),'--state-dir',state],
        env={'PATH':os.environ['PATH'],'KORE_ENV':'test','KORE_PAYMENT_PROVIDER':'sandbox'},stdout=subprocess.PIPE,text=True))
    stack.callback(server.terminate)
    assert any('Loja KORE em' in line for line in server.stdout)
    pw=stack.enter_context(sync_playwright())
    browser=pw.firefox.launch() if os.getenv('QA_BROWSER')=='firefox' else pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or shutil.which('chromium'),args=['--no-proxy-server'])
    stack.callback(browser.close)
    page=browser.new_page(base_url=base)
    page.set_default_timeout(4000)
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    def request(path,data=None,csrf=''):
        headers={'origin':base,'x-csrf-token':csrf}
        r=page.request.fetch(base+path,method='POST' if data else 'GET',headers=headers,data=data)
        assert r.ok,(path,r.status,r.text()[:300])
        return r.json()
    widths=[(320,568),(375,812),(390,844),(430,932),(768,1024),(1366,768),(1440,900),(1920,1080)]
    overflow=[]
    def inspect(name):
        page.wait_for_timeout(450)
        for w,h in widths:
            page.set_viewport_size({'width':w,'height':h})
            page.wait_for_timeout(65)
            excess=page.evaluate('document.documentElement.scrollWidth-innerWidth')
            if excess>1: overflow.append((name,w,excess))
            if os.getenv('QA_SHOTS') and w in (390,1440):
                page.screenshot(path=f"{os.environ['QA_SHOTS']}/{name}-{w}.png",full_page=True)
        print(name,errors,flush=True)
    product=dict(name='Pastilha de freio QA',sku='QA-001',status='active',salePrice=8800)
    for action in ['create','update']:
        if action=='update': product.update(id='qa-product',category='Freios',ownStock=2,storeEnabled=True)
        request('/api/workspace?mode=live',dict(action='product.'+action,data=product,requestId='qa-product' if action=='create' else 'qa-update'))
    account=request('/api/store/auth/register',dict(name='Cliente Local',email='qa@example.test',cpf='52998224725',phone='11987654321',password='Senha-Forte-Local-2026!',privacyAccepted=True))
    request('/api/store/account/addresses',dict(label='Casa',recipientName='Cliente Local',zipcode='01001000',street='Rua Teste',number='10',district='Centro',city='Sao Paulo',state='SP',isDefault=True),account['csrfToken'])
    page.goto('/')
    page.locator('.store-skip').wait_for(state='attached')
    page.bring_to_front()
    page.keyboard.press('Tab')
    assert page.locator(':focus').get_attribute('href')=='#store-main'
    page.get_by_label('Buscar peças').fill('QA-001')
    page.wait_for_timeout(400)
    inspect('home')
    page.locator('a[href^="/produto/"]').first.click()
    page.locator('.store-product-detail').wait_for()
    assert page.locator('script[type="application/ld+json"]').count()
    inspect('produto')
    page.get_by_text('Adicionar ao carrinho',exact=False).first.click()
    page.get_by_text('Peça adicionada ao carrinho').first.wait_for()
    page.goto('/carrinho')
    inspect('carrinho')
    page.goto('/checkout')
    inspect('checkout')
    page.locator('[name=shippingOpt]:enabled').first.check()
    cart=request('/api/store/cart')
    address=request('/api/store/account/addresses')['addresses'][0]
    for option,freight,total in [('unavailable',0,8800),('store-pickup',500,9300),('store-pickup',0,8700)]:
        payload=dict(shippingOptionId=option,reviewedItems=[[i['productId'],i['quantity'],i['unitPrice'],i['fulfillmentSource']] for i in cart['items']],
                     reviewedFreight=freight,reviewedTotal=total,addressId=address['id'],idempotencyKey='qa-changing-shipping',paymentMethod='pix')
        rejected=page.request.post(base+'/api/store/checkout',data=payload,headers={'origin':base,'x-csrf-token':account['csrfToken']})
        assert rejected.status==409,rejected.text()
    assert request('/api/finance?mode=live')['stats']['total']==0
    with page.expect_response('**/api/store/checkout') as event:
        page.locator('button[type=submit]').last.click()
    assert event.value.ok,event.value.text()
    replay=request('/api/store/checkout',event.value.request.post_data_json,account['csrfToken'])
    assert replay['deduplicated']
    inspect('pedido')
    report=request('/api/finance?mode=live')
    assert report['stats']['total']==1,report
    pay=report['payments'][0]
    blocked=page.request.post(base+'/api/shipments?mode=live',headers={'origin':base},data=dict(action='shipment.create',orderId=pay['order_id'],method='manual'))
    assert blocked.status==409,blocked.text()
    request('/api/finance?mode=live',dict(action='payment.confirmManual',paymentId=pay['id']))
    assert request('/api/finance?mode=live')['stats']['grossTotal']==8800
    request('/api/shipments?mode=live',dict(action='shipment.create',orderId=pay['order_id'],carrier='Local',trackingCode='QA123',method='manual'))
    page.goto('/pedido/'+pay['orderNumber'])
    inspect('rastreio')
    assert 'QA123' in page.locator('body').inner_text()
    page.goto('/conta')
    inspect('conta')
    page.evaluate("localStorage.setItem('kore-mode','live')")
    page.goto('/admin#financeiro')
    page.get_by_text('Bruto capturado').wait_for()
    page.get_by_text(pay['orderNumber']).first.wait_for()
    inspect('admin')
    with page.expect_download() as export:
        page.get_by_text('Exportar CSV filtrado').click()
    assert pay['orderNumber'] in export.value.path().read_text(encoding='utf-8-sig')
    search=page.locator('.finance-filters input').first
    search.fill('sem-pedido-qa')
    page.get_by_text('Nenhum pagamento registrado').wait_for()
    search.fill(pay['orderNumber'])
    page.get_by_text(pay['orderNumber'],exact=True).first.wait_for()
    page.goto('/admin#pedidos')
    inspect('pedidos')
    partial=dict(action='payment.refund',paymentId=pay['id'],amount=800,reason='Teste parcial',requestId='partial')
    request('/api/finance?mode=live',partial)
    duplicate=page.request.post(base+'/api/finance?mode=live',headers={'origin':base},data=partial)
    assert duplicate.status==409,duplicate.text()
    assert request('/api/finance?mode=live')['stats']['refundedTotal']==800
    request('/api/finance?mode=live',dict(partial,amount=8000,requestId='final'))
    assert request('/api/finance?mode=live')['stats']['refundedTotal']==8800
    # A supplier-dependent order must remain uncharged until staff confirm the item.
    request('/api/workspace?mode=live',dict(action='supplier.create',data=dict(name='Fornecedor QA',status='active'),requestId='supplier-qa'))
    csrf=account['csrfToken']
    extra=dict(name='Filtro QA',sku='MIX-02',status='active',salePrice=1450)
    request('/api/workspace?mode=live',dict(action='product.create',data=extra,requestId='mix-item'))
    request('/api/workspace?mode=live',dict(action='product.update',data=dict(extra,id='mix-item',ownStock=2,storeEnabled=True),requestId='mix-update'))
    request('/api/store/cart',dict(action='add',productId='mix-item',quantity=1),csrf)
    basket=request('/api/store/cart',dict(action='add',productId='qa-product',quantity=3),csrf)
    assert len(basket['items'])==2
    assert basket['requiresSupplierConfirmation']
    review=[[i['productId'],i['quantity'],i['unitPrice'],i['fulfillmentSource']] for i in basket['items']]
    second=request('/api/store/checkout',dict(payload,reviewedItems=review,reviewedTotal=basket['subtotal'],idempotencyKey='qa-supplier'),csrf)
    assert second['order']['orderStatus']=='awaiting_confirmation' and not second['payment']
    path='/api/store/account/orders/'+second['order']['number']
    item=next(i for i in request(path)['items'] if i['fulfillmentSource']!='own_stock')
    request('/api/orders?mode=live',dict(action='order.confirmSupplier',orderId=second['order']['id'],itemId=item['id'],supplierId='supplier-qa',unitCost=100))
    page.goto('/pedido/'+second['order']['number'])
    page.get_by_text('Gerar Pix').click()
    page.get_by_text('Copiar Pix').wait_for()
    mix=request(path)['payments']
    assert len(mix)==1 and mix[0]['amount']==27850
    request('/api/finance?mode=live',dict(action='payment.confirmManual',paymentId=mix[0]['id']))
    assert request(path)['order']['orderStatus']=='confirmed'
    products=request('/api/workspace?mode=live')['products']
    assert next(i for i in products if i['id']=='mix-item')['ownStock']==1
    assert not errors,errors
    assert not overflow,overflow
    print('OK: compra, reenvio, pagamento, expedição, rastreio e painel')
