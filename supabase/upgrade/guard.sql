-- Compare the installed structure before the release can replace any object.
create table sellf_backup.guard (reason text, structure jsonb, versions jsonb);
alter table sellf_backup.guard enable row level security;
revoke all on sellf_backup.guard from public,anon,authenticated;
insert into sellf_backup.guard(reason)
with actual as (select jsonb_array_elements_text(sellf_backup.catalog()) as name),
expected as (select jsonb_array_elements_text($expected$
-- manifest here
$expected$::jsonb) as name)
select (select coalesce(a.name,e.name) from actual a full join expected e using(name)
  where a.name is null or e.name is null order by a.name nulls last limit 1);

-- Physical row identity and inserting transaction change on UPDATE, including HOT.
-- A rewrite can cause a conservative refusal. No customer fields enter diagnostics.
create function sellf_backup.versions() returns jsonb language plpgsql set search_path='' as $versions$
declare r record; stamp text; result jsonb:='{}';
begin
  for r in select c.oid::regclass as relation, relkind
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where nspname in ('public','private','auth','supabase_migrations','sellf_backup') and relkind in ('r','S')
      and not (nspname='sellf_backup' and relname='guard')
      and not (nspname='auth' and relname='schema_migrations')
      and not (nspname='public' and relname in ('rate_limits','application_rate_limits'))
    order by nspname,relname
  loop
    if r.relkind='S' then
      execute format('select json_build_array(last_value,is_called)::text from %s t',r.relation) into stamp;
    else
      execute format('lock table %s in share mode',r.relation);
      execute format($query$
        select count(*)||':'||coalesce(encode(sha256(convert_to(
          string_agg(ctid::text||':'||xmin::text,',' order by ctid),'UTF8')),'hex'),'')
        from %s$query$,r.relation) into stamp;
    end if;
    result := result || jsonb_build_object(r.relation::text, stamp);
  end loop;
  return result;
end $versions$;
