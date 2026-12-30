set -e
export PGPASSWORD=grace_ci_only; P="psql -h localhost -U grace -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "select pg_terminate_backend(pid) from pg_stat_activity where datname like 'vs11%'" >/dev/null
$P -d postgres -c "drop database if exists load_t with (force)"; $P -d postgres -c "create database load_t template vs11_spike_a"
$P -d load_t <<'SQL'
create temp table src as select * from "Product" where published and slug is not null;
do $$ declare cols text; vals text; begin
 select string_agg(quote_ident(column_name),','), string_agg(case column_name when 'id' then '100000+g*1000+id' when 'itemNumber' then '''L-''||g||''-''||id' when 'slug' then 'slug||''-l''||g' else quote_ident(column_name) end,',') into cols, vals from information_schema.columns where table_name='Product' and is_generated='NEVER';
 execute format('insert into "Product"(%s) select %s from src, generate_series(1,24) g', cols, vals); end $$;
insert into "WebsiteOffer"("websiteId","productId",title,"priceUsd","imageKeys",live,"updatedAt") select o."websiteId",100000+g*1000+o."productId",o.title,o."priceUsd",o."imageKeys",true,now() from "WebsiteOffer" o, generate_series(1,24) g where exists(select 1 from "Product" p where p.id=100000+g*1000+o."productId");
do $$ declare cols text; vals text; begin
 select string_agg(quote_ident(column_name),','), string_agg(case column_name when 'productId' then '100000+g*1000+"productId"' when 'id' then '500000+g*1000+id' else quote_ident(column_name) end,',') into cols, vals from information_schema.columns where table_name='ProductImage';
 execute format('insert into "ProductImage"(%s) select %s from "ProductImage", generate_series(1,24) g where "productId"<100000 and exists(select 1 from "Product" p where p.id=100000+g*1000+"productId")', cols, vals); end $$;
select "websiteId",count(*) from "WebsiteOffer" group by 1;
SQL
for i in $(seq -w 1 ${1:-20}); do $P -d postgres -c "drop database if exists load_$i with (force)" -c "create database load_$i template load_t"; rm -rf /tmp/load/p$i; cp -r $2 /tmp/load/p$i; done
