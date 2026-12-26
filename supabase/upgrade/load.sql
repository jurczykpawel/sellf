truncate supabase_migrations.schema_migrations;
do $load$
declare r record;
begin
  for r in select relname,replace(relname,'__','.') t from pg_class
    where relnamespace='sellf_backup'::regnamespace and relkind='r'
      and relname not like 'auth__%' and relname<>'guard' order by relname loop
    if exists(select from pg_class where oid=to_regclass(r.t) and relkind='S') then
      execute format('select setval(%L,last_value,is_called) from sellf_backup.%I',r.t,r.relname);
    elsif r.t='public.payment_line_items' then
      insert into public.payment_line_items
      select (json_populate_record(null::public.payment_line_items,row_to_json(x))).*
      from sellf_backup.public__payment_line_items x;
    else
      execute format('insert into %s overriding system value select * from sellf_backup.%I',r.t,r.relname);
    end if;
  end loop;
end $load$;
