-- Store stable SQL identities, including the grantor for exact verification.
create function sellf_backup.acl_snapshot() returns jsonb language sql set search_path='' as $acl$
with ns as (select * from pg_namespace where nspname in ('public','private')),
objects(prefix,target,col,rights) as (
  select '', 'schema '||quote_ident(nspname), '', coalesce(nspacl,acldefault('n',nspowner)) from ns
  union all select '', case relkind when 'S' then 'sequence ' else 'table ' end||oid::regclass, '',
    coalesce(relacl,acldefault(case relkind when 'S' then 's' else 'r' end::"char",relowner))
    from pg_class where relnamespace in (select oid from ns) and relkind in ('r','p','v','m','f','S')
  union all select '', 'table '||attrelid::regclass, format('(%I)',attname), attacl
    from pg_attribute join pg_class on oid=attrelid where relnamespace in (select oid from ns)
      and attnum>0 and not attisdropped and attacl is not null
  union all select '', 'function '||oid::regprocedure, '', coalesce(proacl,acldefault('f',proowner))
    from pg_proc where pronamespace in (select oid from ns)
  union all select 'alter default privileges for role postgres '||scope, k.target, '',
    coalesce(d.defaclacl,acldefault(case kind when 'S' then 's' else kind end::"char",'postgres'::regrole))
    from (values ('r','tables'),('S','sequences'),('f','functions'),('T','types'),('n','schemas')) k(kind,target)
    cross join (select 0::oid id,'' scope union all select oid,format('in schema %I ',nspname) from pg_namespace) n
    left join pg_default_acl d on d.defaclrole='postgres'::regrole
      and d.defaclobjtype=k.kind::"char" and d.defaclnamespace=n.id
    where n.id=0 or d.oid is not null
), entries as (
  select jsonb_build_array(prefix,privilege_type||col,target,
    case grantee when 0 then 'PUBLIC' else quote_ident(pg_get_userbyid(grantee)) end,is_grantable,grantor) entry
  from objects cross join lateral aclexplode(rights)
) select jsonb_agg(entry order by entry) from entries;
$acl$;

-- Compare the installed structure before the release can replace any object.
create table sellf_backup.guard (reason text, structure jsonb, versions jsonb, permissions jsonb);
alter table sellf_backup.guard enable row level security;
revoke all on sellf_backup.guard from public,anon,authenticated;
insert into sellf_backup.guard(reason,permissions)
with actual as (select jsonb_array_elements_text(sellf_backup.catalog()) as name),
expected as (select jsonb_array_elements_text($expected$
-- manifest here
$expected$::jsonb) as name)
select (select coalesce(a.name,e.name) from actual a full join expected e using(name)
  where a.name is null or e.name is null order by a.name nulls last limit 1), sellf_backup.acl_snapshot();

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
