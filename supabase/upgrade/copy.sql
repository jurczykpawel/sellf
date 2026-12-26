-- Schema names are reserved by the updater. Never replace an unrelated schema.
do $copy$
declare
  source record;
  target text;
begin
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
    if octet_length(target)>63 then raise exception 'Table name too long: %', target; end if;
    if source.relkind='r' then
      execute format('lock table %s in share mode',source.relation);
    end if;
    execute format('create table sellf_backup.%I as table %s',target,source.relation);
    execute format('alter table sellf_backup.%I enable row level security',target);
    execute format('revoke all on sellf_backup.%I from public,anon,authenticated',target);
  end loop;
end $copy$;
