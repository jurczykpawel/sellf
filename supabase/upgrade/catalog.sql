create function sellf_backup.catalog() returns jsonb language sql set search_path='' as $catalog$
with ns as (select oid from pg_namespace where nspname in ('public','private')),
-- Include dependency identities in the clean-release manifest. Objects without
-- a namespace (policies, defaults, rules, publications) also carry their owner.
refs(c,id) as (
 select 'pg_class'::regclass,oid from pg_class where relnamespace in (select * from ns) or relnamespace=to_regnamespace('sellf_backup')
 union all select 'pg_proc'::regclass,oid from pg_proc where pronamespace in (select * from ns) or pronamespace=to_regnamespace('sellf_backup')
 union all select 'pg_type'::regclass,oid from pg_type where typnamespace in (select * from ns) or typnamespace=to_regnamespace('sellf_backup')
 union all select classid,objid from pg_depend where refclassid='pg_namespace'::regclass
   and (refobjid in (select * from ns) or refobjid=to_regnamespace('sellf_backup'))
   and classid not in ('pg_class'::regclass,'pg_proc'::regclass,'pg_type'::regclass)
), objects(name) as (
 select distinct 'dependency:'||o.type||':'||o.identity
 from pg_depend d join refs on (refclassid,refobjid)=(c,id)
 cross join lateral pg_identify_object(classid,objid,objsubid) o
 where coalesce(o.schema,'') not in ('pg_toast','sellf_backup','private','public')
 and not exists(select from pg_trigger where classid='pg_trigger'::regclass and oid=objid and tgisinternal)
 union all select relkind::text||':'||oid::regclass||':'||jsonb_build_array(relrowsecurity,relforcerowsecurity,reloptions)::text||case
   when relkind in ('v','m') then md5(case
     -- PG 17 omits redundant qualifiers in these two single-table views.
     when relname='payment_system_health' then replace(pg_get_viewdef(oid),'payment_transactions.','')
     when relname='rate_limit_summary' then replace(pg_get_viewdef(oid),'rate_limits.','')
     else pg_get_viewdef(oid) end)
   when relkind='i' then md5(pg_get_indexdef(oid)) else '' end from pg_class where relnamespace in (select * from ns)
 union all select 'column:'||attrelid::regclass||'.'||attname||':'||format_type(atttypid,atttypmod)||':'||
   jsonb_build_array(attnotnull,pg_get_expr(adbin,adrelid))::text from pg_attribute join pg_class c on attrelid=c.oid
   left join pg_attrdef on adrelid=attrelid and adnum=attnum where relnamespace in (select * from ns) and attnum>0 and not attisdropped
 union all select 'function:'||oid::regprocedure||':'||md5(pg_get_functiondef(oid)) from pg_proc where pronamespace in (select * from ns)
 union all select 'type:'||oid::regtype from pg_type where typnamespace in (select * from ns)
 union all select 'policy:'||polrelid::regclass||'.'||polname||':'||md5(jsonb_build_array(polcmd,polpermissive,
   array(select u::regrole::text from unnest(polroles) u order by 1),pg_get_expr(polqual,polrelid),pg_get_expr(polwithcheck,polrelid))::text)
   from pg_policy join pg_class c on c.oid=polrelid where relnamespace in (select * from ns)
 union all select 'trigger:'||tgrelid::regclass||'.'||tgname||':'||md5(pg_get_triggerdef(t.oid)||tgenabled::text)
   from pg_trigger t join pg_class c on c.oid=tgrelid where not tgisinternal and (relnamespace in (select * from ns) or tgrelid in ('auth.users'::regclass,'auth.identities'::regclass))
 union all select 'constraint:'||conrelid::regclass||'.'||conname||':'||md5(pg_get_constraintdef(oid,true)) from pg_constraint where connamespace in (select * from ns)
 union all select 'migration:'||version from supabase_migrations.schema_migrations
) select jsonb_agg(name order by name collate "C") from objects;
$catalog$;
