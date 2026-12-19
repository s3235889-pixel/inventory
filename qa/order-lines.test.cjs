const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const OrderLines = require('../order-lines.js');

function line(id, quantity, props = {}, order = {}) {
  return {
    order_item_id: id, item_id: 11, quantity, is_checked: false, actual_quantity: null,
    items: { item_name: '高湯' }, ...props,
    orders: { order_id: id, store_id: 1, order_date: '2026-12-31', shift: '打烊', ...order }
  };
}

test('combine earlier batches without crossing store, date, shift or item IDs', () => {
  const rows = [
    line(1, 5, { is_checked: true, actual_quantity: 4 }),
    line(2, 2, { note: '缺1(實出1)' }),
    line(3, 7, {}, { shift: '下午' }), line(4, 8, {}, { store_id: 2 }),
    line(5, 9, {}, { order_date: '2027-01-01' }), line(6, 10, { item_id: 12 })
  ];
  const grouped = OrderLines.group(rows);
  assert.deepEqual(grouped.map(row => row.quantity), [7,7,8,9,10]);
  assert.equal(grouped[0].actual_quantity, 5);
  assert.equal(grouped[0].note, '缺2(實出5)');
  assert.equal(grouped[0].is_checked, false);
  assert.equal(grouped[0].parts.length, 2);
  assert.equal(rows[0].quantity, 5);
});

test('ship and delete against the original quantities for each row', async () => {
  const [group] = OrderLines.group([line(21, 3), line(22, 4)]);
  const calls = [];
  const client = { rpc: async (name, args) => {
    calls.push({ name, args });
    return { data: args.p_parts.map(part => ({ ...part, is_checked: true })).reverse() };
  }};
  await OrderLines.setShipment(client, group, { checked: true });
  assert.equal(group.is_checked, true);
  assert.ok(group.parts.every(part => part.is_checked));
  await OrderLines.deleteRows(client, group.parts);
  const parts = [{ order_item_id: 21, quantity: 3 }, { order_item_id: 22, quantity: 4 }];
  assert.deepEqual(calls, [
    { name: 'set_order_line_shipment', args: { p_parts: parts, p_checked: true, p_shortage: null } },
    { name: 'delete_order_lines_if_unchanged', args: { p_parts: parts } }
  ]);
  await assert.rejects(OrderLines.setShipment({rpc: async () => ({error:new Error('stale')})},
    group, {checked:false}), /stale/);
  assert.equal(group.is_checked, true);
});

test('regular orders keep the selected date and create a fresh batch', async () => {
  const writes = [];
  const client = { from: table => ({ insert(payload) {
    writes.push([table, payload]);
    return { select: () => ({ data: [{ order_id: 99 }] }) };
  }}) };
  await OrderLines.submit(client, 3, '2026-12-31', '下午', [{itemId:'11', quantity:'6'}], false);
  assert.deepEqual(writes, [
    ['orders', {store_id: 3, order_date: '2026-12-31', shift: '下午'}],
    ['order_items', [{order_id:99, item_id:11, quantity:6, is_checked:false}]]
  ]);
});

// Run the actual inline handlers against a small offline DOM and a stubbed client.
for (const file of ['index.html', 'index2.html']) {
  test(file + ' open supplement at yesterday closing, reset, duplicate tap and refresh', async () => {
    const html = fs.readFileSync(require.resolve('../'+file), 'utf8');
    assert.match(html, /src="order-lines\.js\?/);
    const els = {};
    function el(id) {
      return els[id] ??= {
        value:'', classList:{add(){},remove(){}}, children:[],
        set innerHTML(v) { this.children=[]; this.html=v; },
        appendChild(child) { this.children.push(child); }
      };
    }
    const rpc = [], reads = [], alerts = [], prompts = [];
    const client = {
      async rpc(name, params) {
        rpc.push(structuredClone({name,params}));
        return rpc.length === 1 ? {} : { error: new Error('網路中斷') };
      },
      from(table) {
        assert.equal(table, 'order_items');
        return {
          select() { return this; },
          eq(field, value) { reads.push([field,value]); return this; },
          order() { return {data:[line(1,5), line(2,2)]}; }
        };
      }
    };
    const ctx = vm.createContext({
      OrderLines, supabase: { createClient: () => client },
      Date: class extends Date { static now(){ return Date.parse('2026-12-31T16:01:00Z'); } },
      document: {getElementById:el, addEventListener(){}, querySelectorAll:()=>[], createElement:()=>({})},
      alert: msg=>alerts.push(msg), confirm: msg=>{prompts.push(msg);return true;}
    });
    const run = code => vm.runInContext(code, ctx);
    run(html.match(/<script>([\s\S]+?)<\/script>/)[1]);
    el('filter-cat').value = '其他類別';
    el('filter-shift').value = '下午';
    const add = "pendingQueue.push({itemName:'高湯', itemId:'11', quantity:'2'})";
    const details = el('supplement-details');
    const handler = html.match(/<details id="supplement-details"[^>]*ontoggle="([^"]+)"/)[1];
    const toggle = open => {
      details.open = open;
      run("(function(){" + handler + "}).call(document.getElementById('supplement-details'))");
    };
    run("currentActiveStore='測試'; currentStoreId=1; setDefaultDateAndShift();"+add);
    assert.equal(el('order-target-date').value, '2027-01-01');
    assert.equal(el('work-shift-select').value, '下午');
    toggle(true);
    assert.equal(el('notice-target-date').innerText, '2026-12-31 打烊');
    el('order-target-date').value = '2026-12-30';
    el('work-shift-select').value = '下午';
    run('checkOrderDateNotice()');
    toggle(false);
    assert.equal(el('order-target-date').value, '2026-12-30');
    assert.equal(el('work-shift-select').value, '下午');
    assert.equal(el('notice-target-date').innerText, '2026-12-30 下午');
    toggle(true);
    assert.equal(el('notice-target-date').innerText, '2026-12-31 打烊');
    run('setOrderDateToday()');
    assert.equal(details.open, false);
    assert.equal(el('order-target-date').value, '2027-01-01');
    assert.equal(el('work-shift-select').value, '下午');
    toggle(true);
    assert.equal(el('order-target-date').value, '2026-12-31');
    assert.equal(el('work-shift-select').value, '打烊');
    await Promise.all([run('submitBatch()'),run('submitBatch()')]);
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /高湯 ＋2/);
    assert.deepEqual(rpc, [{name:'add_order_supplement',params:{
      p_store_id:1, p_order_date:'2026-12-31',p_shift:'打烊',p_items:[{item_id:11,quantity:2}]
    }}]);
    assert.deepEqual(reads,[['orders.store_id',1],['orders.order_date','2026-12-31']]);
    assert.equal(el('filter-date').value,'2026-12-31');
    assert.equal(el('filter-shift').value, '打烊');
    assert.equal(el('filter-cat').value,'');
    assert.equal(el('table-body').children.length,1);
    assert.match(el('table-body').children[0].innerHTML, />7<\/td>/);
    assert.equal(run('pendingQueue.length'),0);
    assert.equal(el('btn-submit-batch').disabled,true);
    run(add);
    await run('submitBatch()');
    assert.match(alerts.at(-1),/網路中斷/);
    assert.equal(run('pendingQueue.length'),1);
    assert.equal(el('btn-submit-batch').disabled,false);
    assert.equal(el('inventory-main').inert,false);
  });
}
