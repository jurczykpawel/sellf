truncate supabase_migrations.schema_migrations;
do $load$
declare r record; cols text; values_sql text;
begin
  for r in select relname,replace(relname,'__','.') t from pg_class
    where relnamespace='sellf_backup'::regnamespace and relkind='r'
      and relname not like 'auth__%' and relname<>'guard'
      and (not starts_with(relname,'supabase_migrations__') or relname='supabase_migrations__schema_migrations') order by relname loop
    if exists(select from pg_class where oid=to_regclass(r.t) and relkind='S') then
      execute format('select setval(%L,last_value,is_called) from sellf_backup.%I',r.t,r.relname);
    else
      select string_agg(format('%I',attname),',' order by attnum),
        string_agg(format('%I::%s',attname,atttypid::regtype),',' order by attnum)
      into cols,values_sql from pg_attribute
      where attrelid=r.t::regclass and attnum>0 and not attisdropped and attgenerated='';
      execute format('insert into %s (%s) overriding system value select %s from sellf_backup.%I',
        r.t,cols,values_sql,r.relname);
    end if;
  end loop;
end $load$;
