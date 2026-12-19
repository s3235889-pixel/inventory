// A line spans every order for one store, order date, shift and catalog item.
// Keep the source rows so an older split order can still be inspected or corrected.
const OrderLines = (() => {
  function quantities(row) {
    const ordered = Number(row.quantity);
    const actual = row.actual_quantity;
    if (actual != null && String(actual).trim() !== '' && Number.isFinite(Number(actual))) {
      return Math.max(0, Number(actual));
    }
    const shortage = String(row.note || '').match(/缺(?:貨)?\s*(\d+(?:\.\d+)?)/);
    return Math.max(0, ordered - Number(shortage?.[1] || 0));
  }

  function summarize(parts) {
    if (parts.length === 1) return { ...parts[0], parts };
    const quantity = parts.reduce((sum, row) => sum + Number(row.quantity), 0);
    const actual = parts.reduce((sum, row) => sum + quantities(row), 0);
    const shortage = Math.max(0, quantity - actual);
    return {
      ...parts[0], parts, quantity, actual_quantity: actual,
      note: shortage ? `缺${shortage}(實出${actual})` : '',
      is_checked: parts.every(row => row.is_checked)
    };
  }

  function group(rows) {
    const groups = new Map();
    for (const row of rows) {
      const { store_id, order_date, shift } = row.orders;
      const key = JSON.stringify([store_id, order_date, shift, row.item_id]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    return Array.from(groups.values(), summarize);
  }

  function snapshot(rows) {
    return rows.map(({ order_item_id, quantity }) => ({ order_item_id, quantity }));
  }

  async function submit(client, storeId, date, shift, queue, supplement) {
    const items = queue.map(item => ({
      item_id: Number(item.itemId), quantity: Number(item.quantity)
    }));
    if (supplement) {
      // One transaction for the entire cart, including items not ordered before.
      const { error } = await client.rpc('add_order_supplement', {
        p_store_id: storeId, p_order_date: date, p_shift: shift, p_items: items
      });
      if (error) throw error;
      return;
    }

    // Regular orders still create a new batch.
    const { data, error } = await client.from('orders')
      .insert({ store_id: storeId, order_date: date, shift }).select('order_id');
    if (error) throw error;
    const payload = items.map(item => ({ ...item, order_id: data[0].order_id, is_checked: false }));
    const result = await client.from('order_items').insert(payload);
    if (result.error) throw result.error;
  }

  async function setShipment(client, line, { checked = null, shortage = null }) {
    const { data, error } = await client.rpc('set_order_line_shipment', {
      p_parts: snapshot(line.parts), p_checked: checked, p_shortage: shortage
    });
    if (error) throw error;
    const updated = new Map(data.map(row => [row.order_item_id, row]));
    for (const part of line.parts) {
      const row = updated.get(part.order_item_id);
      if (!row) throw new Error('叫貨明細已變更，請重新整理。');
      Object.assign(part, row);
    }
    Object.assign(line, summarize(line.parts));
  }

  async function deleteRows(client, rows) {
    const { error } = await client.rpc('delete_order_lines_if_unchanged', { p_parts: snapshot(rows) });
    if (error) throw error;
  }

  return { group, submit, setShipment, deleteRows };
})();

if (typeof module !== 'undefined') module.exports = OrderLines;
