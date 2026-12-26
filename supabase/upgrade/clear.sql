do $clean$
declare r record;
begin
 for r in select oid::regprocedure sig from pg_proc where pronamespace='public'::regnamespace loop
 execute format('drop function if exists %s cascade',r.sig);end loop;
 for r in select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' loop
 execute format('drop table if exists public.%I cascade',r.relname);end loop;
 for r in select relname from pg_class where relnamespace='public'::regnamespace and relkind='S' loop
 execute format('drop sequence if exists public.%I cascade',r.relname);end loop;
end $clean$;
drop type public.line_item_type cascade;
drop schema private cascade;
alter default privileges for role postgres in schema public revoke all on tables from postgres,service_role;
alter default privileges for role postgres in schema public revoke all on functions from postgres,service_role;
alter default privileges for role postgres in schema public revoke all on sequences from postgres,authenticated,service_role;
alter default privileges for role postgres grant execute on functions to public;
