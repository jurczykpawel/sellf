insert into supabase_migrations.schema_migrations(version,name) values ('__to_version__','__to_name__');
-- Compare with the clean target release too. A concurrent DDL change must not
-- become trusted just because it happened while the migration was running.
with actual as (select jsonb_array_elements_text(sellf_backup.catalog()) as name),
expected as (select jsonb_array_elements_text($expected$
-- target here
$expected$::jsonb) as name)
update sellf_backup.guard set reason=(
  select coalesce(a.name,e.name) from actual a full join expected e using(name)
    where a.name is null or e.name is null order by a.name nulls last limit 1
) where reason is null;

create function public.sellf_return(preview boolean, confirmed jsonb default null) returns jsonb
language plpgsql security definer set search_path='' set statement_timeout to '120s' as $return$
declare saved sellf_backup.guard%rowtype; actual jsonb; changed text; summary jsonb;
begin
  if (select auth.role()) is distinct from 'service_role' then raise exception 'Forbidden'; end if;
  perform pg_advisory_xact_lock(hashtext('sellf_apply_migration'));
  select * into strict saved from sellf_backup.guard;
  actual := sellf_backup.versions();
  if preview or confirmed is not null then
    summary := jsonb_build_object(
      'shop_version',(select encode(sha256(convert_to(jsonb_object_agg(key,value)::text,'UTF8')),'hex')
        from jsonb_each(actual) where key like 'public.%' or key like 'private.%'),
      'orders',(select count(*) from public.payment_transactions a where not exists
        (select from sellf_backup.public__payment_transactions b where a.id=b.id)),
      'accounts',(select count(*) from auth.users a where not exists
        (select from sellf_backup.auth__users b where a.id=b.id)),
      'tables',(select coalesce(jsonb_agg(key order by key),'[]') from jsonb_each(actual) where value is distinct from saved.versions->key));
    if preview then return summary || jsonb_build_object('reason',saved.reason); end if;
    if summary->'orders' is distinct from confirmed->'orders'
      or summary->'shop_version' is distinct from confirmed->'shop_version'
      or summary->'accounts' is distinct from confirmed->'accounts'
      or jsonb_typeof(confirmed->'tables') is distinct from 'array'
      or exists (select from jsonb_array_elements_text(summary->'tables') t(name)
        where name not like 'auth.%' and not ((confirmed->'tables') ? name))
    then raise exception 'Data changed since preview'; end if;
  end if;
  if saved.reason is not null then raise exception 'Unexpected structure: %',saved.reason; end if;
  if saved.structure is distinct from sellf_backup.catalog() then
    select coalesce(a.name,b.name) into changed from jsonb_array_elements_text(sellf_backup.catalog()) a(name)
      full join jsonb_array_elements_text(saved.structure) b(name) using(name)
      where a.name is null or b.name is null limit 1;
    raise exception 'Structure changed: %',changed;
  end if;
  if confirmed is not null and exists(select from jsonb_each(saved.versions)
      where (key like 'sellf_backup.%' or key like 'supabase_migrations.%') and value is distinct from actual->key)
    then raise exception 'Backup or registry changed'; end if;
  if confirmed is null and saved.versions is distinct from actual then
    select key into changed from jsonb_each(actual) where value is distinct from saved.versions->key limit 1;
    raise exception 'Data changed: %',changed;
  end if;
  -- Keep issued numbers, including a first nextval that changed only is_called.
  if confirmed is not null then
    with live as materialized (select last_value,is_called from public.payment_order_number_seq)
    update sellf_backup.public__payment_order_number_seq b
      set last_value=s.last_value, is_called=s.is_called from live s
      where (s.last_value,s.is_called) > (b.last_value,b.is_called);
  end if;
  execute $restore$
alter table sellf_backup.public__payment_line_items alter column item_type type text;
-- rebuild here
alter default privileges for role postgres revoke execute on functions from public;
do $permissions$
declare wanted jsonb; current_acl jsonb; item jsonb; granting boolean;
begin
  select permissions into strict wanted from sellf_backup.guard;
  -- Table revocations can remove column grants, so re-read before granting.
  foreach granting in array array[false,true] loop
    current_acl := sellf_backup.acl_snapshot();
    for item in select jsonb_array_elements(case when granting then wanted else current_acl end)
      except select jsonb_array_elements(case when granting then current_acl else wanted end)
    loop
      execute format('%s%s %s on %s %s %s%s',item->>0,case when granting then 'grant' else 'revoke' end,
        item->>1,item->>2,case when granting then 'to' else 'from' end,item->>3,
        case when granting and (item->>4)::boolean then ' with grant option' else '' end);
    end loop;
  end loop;
  if sellf_backup.acl_snapshot() is distinct from wanted then raise exception 'Permission mismatch'; end if;
end $permissions$;
drop schema sellf_backup cascade;
notify pgrst,'reload schema';
$restore$;
  return jsonb_build_object('restored',true);
end $return$;
comment on function public.sellf_return(boolean,jsonb) is 'Sellf return v1';
revoke all on function public.sellf_return(boolean,jsonb) from public,anon,authenticated;
grant execute on function public.sellf_return(boolean,jsonb) to service_role;
update sellf_backup.guard set structure=sellf_backup.catalog(),versions=sellf_backup.versions() where true;
notify pgrst,'reload schema';
