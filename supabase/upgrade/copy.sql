-- Schema names are reserved by the updater. Never replace an unrelated schema.
do $copy$
declare
  source record;
  target text;
  exporting boolean := coalesce(current_setting('sellf.exporting',true),'')='yes';
  snapshot boolean := exporting and current_setting('transaction_isolation')='repeatable read';
  stage text := nullif(current_setting('sellf.stage',true),'');
  bytes bigint := pg_database_size(current_database());
  size_bytes bigint;
begin
  -- Prepare the export endpoint separately so a failed copy cannot roll
  -- back cleanup of a return point whose matching code was overwritten.
  if not exporting then
    for target in select oid::regprocedure::text from pg_proc where pronamespace='public'::regnamespace
      and ((proname='sellf_export' and obj_description(oid,'pg_proc')='Sellf export v1')
        or (stage is distinct from 'manual' and proname='sellf_return' and obj_description(oid,'pg_proc')='Sellf return v1'))
    loop execute format('drop function %s',target); end loop;
    foreach target in array array['sellf_export_data','sellf_backup'] loop
      if stage='manual' and target='sellf_backup' then continue; end if;
      if obj_description(to_regnamespace(target),'pg_namespace')='Sellf upgrade v1' then
        execute format('drop schema %I cascade',target);
      end if;
    end loop;
    target := case when stage is null then 'sellf_backup' else 'sellf_export_data' end;
    execute format('create schema %I',target);
    execute format('comment on schema %I is %L',target,'Sellf upgrade v1');
    execute format('revoke all on schema %I from public,anon,authenticated',target);
    if stage is not null then return; end if;
  end if;
  select sum(pg_table_size(c.oid)) into size_bytes from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where relkind='r' and nspname in ('public','private','supabase_migrations','auth');
  if exporting then
    if bytes + 3 * size_bytes > 1650000000 then
      raise exception 'Insufficient database disk for export' using errcode='53100';
    end if;
    set local lock_timeout='150ms';
    if snapshot then
      -- Protect even the last table from a rewrite or TRUNCATE while the shop keeps writing.
      select string_agg(c.oid::regclass::text,',' order by nspname,relname) into target
      from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where relkind='r' and (nspname in ('public','private','supabase_migrations')
        or (nspname='auth' and relname in ('users','identities','mfa_factors')));
      execute 'lock table '||target||' in access share mode';
      -- A rewrite committed before the locks is empty for this snapshot; the runner retries 55P03.
      if exists (select from pg_class c join pg_namespace n on n.oid=c.relnamespace where relkind='r'
        and nspname in ('public','private','supabase_migrations','auth') and relfilenode<>pg_relation_filenode(c.oid)) then
        raise exception 'Table rewritten before the copy' using errcode='55P03';
      end if;
    end if;
  elsif bytes < 500000000 and bytes + size_bytes > 450000000 then
    raise exception 'Database backup would exceed 450 MB';
  end if;
  for source in
    select pg_class.oid::regclass as relation, relkind, nspname, relname
    from pg_class join pg_namespace n on n.oid=relnamespace
    where relkind in ('r','S') and (nspname in ('public','private','supabase_migrations')
      or (nspname='auth' and relname in ('users','identities','mfa_factors')))
    order by nspname,relname
  loop
    target := source.nspname||'__'||source.relname;
    if octet_length(target)>63 or target !~ '^[a-zA-Z0-9_]+$' then target := 'table_'||md5(target); end if;
    if source.relkind='r' and not snapshot then
      execute format('lock table %s in share mode',source.relation);
    end if;
    execute format('create table sellf_backup.%I as table %s',target,source.relation);
    execute format('comment on table sellf_backup.%I is %L',target,source.nspname||'__'||source.relname);
    execute format('alter table sellf_backup.%I enable row level security',target);
    execute format('revoke all on sellf_backup.%I from public,anon,authenticated',target);
  end loop;
end $copy$;
