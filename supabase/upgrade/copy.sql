-- Schema names are reserved by the updater. Never replace an unrelated schema.
do $copy$
declare
  source record;
  target text;
  exporting boolean := coalesce(current_setting('sellf.exporting',true),'')='yes';
  bytes bigint := pg_database_size(current_database());
begin
  if exporting then
    -- Leave headroom for the copy, WAL and other disk users.
    if bytes + 3 * (select sum(pg_table_size(c.oid)) from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where relkind='r' and nspname in ('public','private','supabase_migrations','auth')) > 1650000000 then
      raise exception 'Insufficient database disk for export' using errcode='53100';
    end if;
    set local lock_timeout='150ms';
  elsif bytes < 500000000 and bytes + (select sum(pg_table_size(c.oid)) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where relkind='r' and nspname in ('public','private','supabase_migrations','auth')) > 450000000 then
    raise exception 'Database backup would exceed 450 MB';
  end if;
  if to_regnamespace('sellf_backup') is not null then
    if obj_description(to_regnamespace('sellf_backup'),'pg_namespace') is distinct from 'Sellf upgrade v1' then
      raise exception 'Unrecognized sellf_backup';
    end if;
    drop schema sellf_backup cascade;
    -- The public entry point contains dynamic SQL and has no catalog dependency.
    if to_regprocedure('public.sellf_export(text,integer)') is not null
      and obj_description(to_regprocedure('public.sellf_export(text,integer)'),'pg_proc')='Sellf export v1' then
      drop function public.sellf_export(text,int);
    end if;
  end if;
  if not exporting then
    for target in select oid::regprocedure::text from pg_proc where pronamespace='public'::regnamespace
      and proname='sellf_return' and obj_description(oid,'pg_proc')='Sellf return v1'
    loop execute format('drop function %s',target); end loop;
  end if;
  create schema sellf_backup;
  comment on schema sellf_backup is 'Sellf upgrade v1';
  revoke all on schema sellf_backup from public, anon, authenticated;
  for source in
    select pg_class.oid::regclass as relation, relkind, nspname, relname
    from pg_class join pg_namespace n on n.oid=relnamespace
    where relkind in ('r','S') and (nspname in ('public','private','supabase_migrations')
      or (nspname='auth' and relname in ('users','identities','mfa_factors')))
    order by nspname,relname
  loop
    target := source.nspname||'__'||source.relname;
    if octet_length(target)>63 or target !~ '^[a-zA-Z0-9_]+$' then target := 'table_'||md5(target); end if;
    if source.relkind='r' then
      execute format('lock table %s in share mode',source.relation);
    end if;
    execute format('create table sellf_backup.%I as table %s',target,source.relation);
    execute format('comment on table sellf_backup.%I is %L',target,source.nspname||'__'||source.relname);
    execute format('alter table sellf_backup.%I enable row level security',target);
    execute format('revoke all on sellf_backup.%I from public,anon,authenticated',target);
  end loop;
end $copy$;
