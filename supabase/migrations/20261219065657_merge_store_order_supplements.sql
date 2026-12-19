-- Keep pre-existing orders and item IDs intact. No rewrite of historical data.
-- Invoker functions use the same table grants and policies as the calling client.
create function public.add_order_supplement(
  p_store_id integer, p_order_date date, p_shift text, p_items jsonb
) returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  target_order integer;
  line_id integer;
  prior_actual integer;
  entry record;
begin
  if p_store_id is null or p_order_date is null
     or p_order_date >= (now() at time zone 'Asia/Taipei')::date
     or p_shift is null or p_shift not in ('下午', '打烊')
     or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception '請確認補點門市、日期、時段與品項。';
  end if;

  -- Serialize simultaneous supplements even when no original order exists.
  perform pg_advisory_xact_lock(p_store_id, p_order_date - date '2000-01-01');
  select o.order_id into target_order
    from public.orders o
   where o.store_id = p_store_id and o.order_date = p_order_date and o.shift = p_shift
   order by o.order_id limit 1 for update;
  if not found then
    insert into public.orders(store_id,order_date,shift)
    values (p_store_id,p_order_date,p_shift) returning order_id into target_order;
  end if;

  for entry in
    select x.item_id, sum(x.quantity)::integer as qty,
           bool_and(coalesce(x.quantity between 1 and 20, false)) as valid
      from jsonb_to_recordset(p_items) as x(item_id integer, quantity integer)
     group by x.item_id order by x.item_id
  loop
    if not entry.valid or not exists (
      select from public.items it where it.item_id = entry.item_id
       and (it.store_id is null or it.store_id = p_store_id)
    ) then
      raise exception '補點品項或數量無效，請重新確認。';
    end if;

    -- The original item can be on a different order from the first batch.
    select i.order_item_id, coalesce(i.actual_quantity,
           greatest(0, i.quantity - substring(i.note from '^缺([0-9]+)')::integer))
      into line_id, prior_actual
      from public.order_items i join public.orders o using (order_id)
     where o.store_id = p_store_id and o.order_date = p_order_date and o.shift = p_shift
       and i.item_id = entry.item_id
     order by i.order_item_id limit 1 for update of i;
    if found then
      -- A new unchecked item normally contributes its full quantity to the
      -- report. Preserve the prior shortage and only rewrite generated notes.
      update public.order_items i
         set quantity = i.quantity + entry.qty,
             is_checked = false,
             actual_quantity = i.actual_quantity + entry.qty,
             note = case
               when i.note ~ '^缺[0-9]+\(實出[0-9]+\)$' then
                 format('缺%s(實出%s)', greatest(0, i.quantity - prior_actual), prior_actual + entry.qty)
               else i.note end
       where i.order_item_id = line_id;
      if not found then raise exception '補點未成功，請重新整理。'; end if;
    else
      insert into public.order_items(order_id,item_id,quantity,is_checked)
      values (target_order,entry.item_id,entry.qty,false);
    end if;
  end loop;
end;
$$;

-- Validate the complete displayed line before accepting a check or shortage.
-- A concurrent supplement invalidates the snapshot instead of being marked shipped.
create function public.set_order_line_shipment(
  p_parts jsonb, p_checked boolean, p_shortage integer
) returns table(order_item_id integer, quantity integer, is_checked boolean, actual_quantity integer, note text)
language plpgsql security invoker set search_path = ''
as $$
declare
  target record;
  part record;
  n integer := 0;
  remaining integer := p_shortage;
  missing integer;
begin
  if jsonb_typeof(p_parts) is distinct from 'array' or jsonb_array_length(p_parts) = 0
     or num_nonnulls(p_checked, p_shortage) <> 1 or p_shortage < 0 then
    raise exception '請確認出貨明細。';
  end if;
  select o.store_id, o.order_date, o.shift, i.item_id into strict target
    from public.order_items i join public.orders o using (order_id)
   where i.order_item_id = (p_parts->0->>'order_item_id')::integer;
  perform pg_advisory_xact_lock(target.store_id, target.order_date - date '2000-01-01');

  -- Allocate shortages to the newest lines first so an older full shipment
  -- remains intact when an addition cannot be filled.
  for part in
    select i.order_item_id, i.quantity
      from public.order_items i join public.orders o using (order_id)
     where o.store_id = target.store_id and o.order_date = target.order_date
       and o.shift = target.shift and i.item_id = target.item_id
     order by i.order_item_id desc for update of i
  loop
    if not (p_parts @> jsonb_build_array(to_jsonb(part))) then
      raise exception '叫貨數量已變更，請重新核對。';
    end if;
    n := n + 1;
    if p_checked is not null then
      return query update public.order_items i set is_checked = p_checked
       where i.order_item_id = part.order_item_id
       returning i.order_item_id,i.quantity,i.is_checked,i.actual_quantity,i.note::text;
    else
      missing := least(remaining, part.quantity);
      remaining := remaining - missing;
      return query update public.order_items i
         set actual_quantity = part.quantity - missing,
             note = case when missing = 0 then '正常'
                         else format('缺%s(實出%s)', missing, part.quantity - missing) end
       where i.order_item_id = part.order_item_id
       returning i.order_item_id,i.quantity,i.is_checked,i.actual_quantity,i.note::text;
    end if;
    if not found then raise exception '出貨明細儲存失敗。'; end if;
  end loop;
  if n <> jsonb_array_length(p_parts) or remaining > 0 then
    raise exception '叫貨明細已變更，請重新核對。';
  end if;
end;
$$;

-- Roll back the whole selection if a supplement changed any selected quantity.
create function public.delete_order_lines_if_unchanged(p_parts jsonb)
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  n integer;
begin
  delete from public.order_items i
   using jsonb_to_recordset(p_parts) as p(order_item_id integer, quantity integer)
   where i.order_item_id = p.order_item_id and i.quantity = p.quantity;
  get diagnostics n = row_count;
  if n = 0 or n <> jsonb_array_length(p_parts) then
    raise exception '叫貨明細已變更，未刪除任何品項。請重新整理。';
  end if;
end;
$$;

revoke all on function public.add_order_supplement(integer,date,text,jsonb),
  public.set_order_line_shipment(jsonb,boolean,integer),
  public.delete_order_lines_if_unchanged(jsonb) from public;
grant execute on function public.add_order_supplement(integer,date,text,jsonb),
  public.set_order_line_shipment(jsonb,boolean,integer),
  public.delete_order_lines_if_unchanged(jsonb) to anon, authenticated;
