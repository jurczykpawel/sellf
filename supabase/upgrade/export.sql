-- Suppress only the updater's bookkeeping row, even on loss of the HTTP response.
create function sellf_backup.skip_export() returns trigger language plpgsql set search_path='' as $$
begin return null; end $$;
create trigger sellf_skip_export before insert on supabase_migrations.schema_migrations
for each row when (new.version='20991231000000' and new.name='sellf_export')
execute function sellf_backup.skip_export();

create function public.sellf_export(tbl text,b int) returns jsonb
language plpgsql security definer set search_path='' set statement_timeout to '120s'
set default_transaction_isolation to 'repeatable read' as $page$
declare s text; r record; a jsonb:='[]'; n bigint;
begin
  if (select auth.role()) is distinct from 'service_role' then raise exception 'Forbidden'; end if;
  if tbl='copy' then
    execute $rows$
    set local sellf.exporting='yes';
-- copy rows here
    $rows$;
    return '{}'::jsonb;
  end if;
  if tbl='finish' then
    drop schema sellf_backup cascade;
    drop function public.sellf_export(text,int);
    notify pgrst,'reload schema';
    return '{}'::jsonb;
  end if;
  if tbl='' then
    for r in select relname,pg_relation_size(oid)/8192 blocks from pg_class
      where relnamespace='sellf_backup'::regnamespace and relkind='r' order by relname loop
      execute format('select count(*) from sellf_backup.%I',r.relname) into n;
      a:=a||jsonb_build_array(jsonb_build_array(r.relname,r.blocks,n));
    end loop;
    return jsonb_build_object('list',a,'bytes',(select sum(pg_table_size(oid)) from pg_class
      where relnamespace='sellf_backup'::regnamespace and relkind='r'));
  end if;
  select obj_description(oid,'pg_class') into strict s from pg_class
    where relnamespace='sellf_backup'::regnamespace and relname=tbl and relkind='r';
  execute format('select string_agg(replace(json_build_array(%L,row_to_json(x))::text,chr(10),'' '')||chr(10),'''') from sellf_backup.%I x where ctid >= %L::tid and ctid < %L::tid',s,tbl,'('||b||',0)','('||(b+16)||',0)') into s;
  return jsonb_build_object('data',s,'sha',encode(sha256(convert_to(s,'UTF8')),'hex'));
end $page$;
comment on function public.sellf_export(text,int) is 'Sellf export v1';
revoke all on function public.sellf_export(text,int) from public,anon,authenticated;
grant execute on function public.sellf_export(text,int) to service_role;
-- The 12.7 migration with its return point gets the same limit; the batch resets it.
do $limit$ begin
  if not exists (select from supabase_migrations.schema_migrations where version='20261225090000') then
    alter function public.apply_migration(text,text,text) set statement_timeout to '120s';
  end if;
end $limit$;
notify pgrst,'reload schema';
