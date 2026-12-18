-- Unidades de desarrollos borrados (2026-12-18) · Lo que `GET /api/cbf/properties` de un sitio debe contar, con la regla de las entradas
-- 177 y 178: lo publicado de su inventario (status = 'activo' y el gate de aprobación) y, de eso, lo que queda si una unidad sólo sale con
-- su desarrollo publicado. Es la comprobación de `pagination.total` en producción: si no es el número de `con_la_regla`, algo se ocultó de
-- más o de menos. Sólo lectura, sin datos personales en la salida (dos conteos):
--
--   psql "$(security find-generic-password -s homepty-suite-database-url -w)" -X -v sitio=ruth-flores -f regla.sql
--
-- El 2026-12-18, para `ruth-flores`: publicadas 166, con_la_regla 153.
set default_transaction_read_only = on;

with sitio as (
  select id, user_id_supabase from user_sites where subdomain = :'sitio'
),
inventario as (
  select user_id_supabase as id_usuario from sitio
  union
  select s.user_id from site_inventory_sources s join sitio on s.site_id = sitio.id where s.enabled
),
publicada as (
  select p.id, p.parent_id from propiedades p
  where p.id_usuario in (select id_usuario from inventario)
    and p.status = 'activo'
    and (p.origen_propiedad is distinct from 'owner' or p.aprobacion_status = 'aprobado')
)
select
  count(*) as publicadas,
  count(*) filter (where publicada.parent_id is null or exists (
    select 1 from propiedades d
    where d.id = publicada.parent_id
      and d.status = 'activo'
      and (d.origen_propiedad is distinct from 'owner' or d.aprobacion_status = 'aprobado')
  )) as con_la_regla
from publicada;
