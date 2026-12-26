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

create function public.sellf_return(preview boolean) returns jsonb
language plpgsql security definer set search_path='' set statement_timeout to '120s' as $return$
declare saved sellf_backup.guard%rowtype; actual jsonb; changed text;
begin
  if (select auth.role()) is distinct from 'service_role' then raise exception 'Forbidden'; end if;
  perform pg_advisory_xact_lock(hashtext('sellf_apply_migration'));
  if preview then
    return jsonb_build_object(
      'orders',(select count(*) from public.payment_transactions a where not exists
        (select from sellf_backup.public__payment_transactions b where a.id=b.id)),
      'accounts',(select count(*) from auth.users a where not exists
        (select from sellf_backup.auth__users b where a.id=b.id)));
  end if;
  select * into strict saved from sellf_backup.guard;
  if saved.reason is not null then raise exception 'Unexpected structure: %',saved.reason; end if;
  actual := sellf_backup.versions();
  -- CASCADE must not silently remove views or foreign keys in other schemas.
  select object_name into changed from (
    select conrelid::regclass::text as object_name from pg_constraint c
      join pg_class referenced on referenced.oid=c.confrelid
      where referenced.relnamespace in ('public'::regnamespace,'private'::regnamespace)
        and c.connamespace not in ('public'::regnamespace,'private'::regnamespace)
    union all
    select rw.ev_class::regclass::text from pg_depend d
      join pg_rewrite rw on d.classid='pg_rewrite'::regclass and rw.oid=d.objid
      join pg_class v on v.oid=rw.ev_class
      join pg_class referenced on d.refclassid='pg_class'::regclass and referenced.oid=d.refobjid
      where referenced.relnamespace in ('public'::regnamespace,'private'::regnamespace)
        and v.relnamespace not in ('public'::regnamespace,'private'::regnamespace)
  ) external_objects limit 1;
  if found then raise exception 'External dependency: %',changed; end if;
  if saved.structure is distinct from sellf_backup.catalog() then
    select coalesce(a.name,b.name) into changed from jsonb_array_elements_text(sellf_backup.catalog()) a(name)
      full join jsonb_array_elements_text(saved.structure) b(name) using(name)
      where a.name is null or b.name is null limit 1;
    raise exception 'Structure changed: %',changed;
  end if;
  if saved.versions is distinct from actual then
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
revoke all on function public.sellf_return(boolean) from public,anon,authenticated;
grant execute on function public.sellf_return(boolean) to service_role;
update sellf_backup.guard set structure=sellf_backup.catalog(),versions=sellf_backup.versions() where true;
notify pgrst,'reload schema';
