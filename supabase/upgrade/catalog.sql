create function sellf_backup.catalog() returns jsonb language sql set search_path='' as $catalog$
with ns as (select oid from pg_namespace where nspname in ('public','private')),
objects(name) as (
 select relkind::text||':'||oid::regclass from pg_class where relnamespace in (select * from ns)
 union all select 'column:'||attrelid::regclass||'.'||attname||':'||format_type(atttypid,atttypmod) from pg_attribute join pg_class on attrelid=oid where relnamespace in (select * from ns) and attnum>0 and not attisdropped
 union all select 'function:'||oid::regprocedure from pg_proc where pronamespace in (select * from ns)
 union all select 'type:'||oid::regtype from pg_type where typnamespace in (select * from ns)
 union all select 'policy:'||polrelid::regclass||'.'||polname from pg_policy join pg_class c on c.oid=polrelid where relnamespace in (select * from ns)
 union all select 'trigger:'||tgrelid::regclass||'.'||tgname from pg_trigger join pg_class c on c.oid=tgrelid where not tgisinternal and relnamespace in (select * from ns)
 union all select 'constraint:'||conrelid::regclass||'.'||conname from pg_constraint where connamespace in (select * from ns)
 union all select 'migration:'||version from supabase_migrations.schema_migrations
) select jsonb_agg(name order by name collate "C") from objects;
$catalog$;
