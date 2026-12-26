insert into supabase_migrations.schema_migrations(version,name) values ('20261225090000','release_2026_12_7');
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
      'orders',(select count(*) from public.payment_transactions a where not exists
        (select from sellf_backup.public__payment_transactions b where a.id=b.id)),
      'accounts',(select count(*) from auth.users a where not exists
        (select from sellf_backup.auth__users b where a.id=b.id)),
      'tables',(select coalesce(jsonb_agg(key order by key),'[]') from jsonb_each(actual) where value is distinct from saved.versions->key),
      'snapshot',md5(actual::text));
    if preview then return summary; end if;
    if confirmed is distinct from summary then raise exception 'Data changed since preview'; end if;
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
  execute $restore$
alter table sellf_backup.public__payment_line_items alter column item_type type text;
-- rebuild here
alter default privileges for role postgres revoke execute on functions from public;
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
