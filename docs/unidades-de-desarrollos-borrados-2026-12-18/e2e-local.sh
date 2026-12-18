#!/usr/bin/env bash
# Unidades de desarrollos borrados (2026-12-18) · CBF construido (`next build`) y servido con `next start`, contra el Supabase falso local
# (supabase-local.mjs) sobre la instantánea de producción del inventario de `ruth-flores`: la lista (por páginas), por id y los posts, con
# `curl` y una llave de prueba. Después, en la misma instancia, el Supabase falso pasa a fallar la lectura de los desarrollos.
#
# Construye él mismo una copia de `git archive HEAD` en un directorio temporal (la URL de Supabase queda escrita en el build: tiene que ser
# la local), con `pnpm install --frozen-lockfile --offline` (Turbopack no acepta un node_modules enlazado fuera de la raíz) y el mismo
# `next build` de `pnpm build` (Turbopack); con `--webpack`, `next build --webpack`.
#
# Uso, desde la raíz de CBF:  bash docs/unidades-de-desarrollos-borrados-2026-12-18/e2e-local.sh <instantanea.json> [--webpack]
set -u
INSTANTANEA="$1"; EMPAQUETADOR="${2:-}"
RAIZ="$(pwd)"
D=docs/unidades-de-desarrollos-borrados-2026-12-18
B=http://127.0.0.1:3912
LLAVE=cbf_live_llavelocaldeprueba00000000000000
RUTH_13="842 1291 1190 1193 1209 1210 1214 1217 1218 1227 1221 1294 1295"
COPIA="$(mktemp -d /private/tmp/cbf-e2e-XXXXXX)"
git archive HEAD | tar -x -C "$COPIA"
cd "$COPIA" || exit 1
echo "# $(git -C "$RAIZ" rev-parse --short HEAD), construida en una copia con next build ${EMPAQUETADOR:-(Turbopack)}"
pnpm install --frozen-lockfile --offline > /tmp/e2e-cbf-install.log 2>&1 || { echo "pnpm install falló (ver /tmp/e2e-cbf-install.log)"; exit 1; }
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54398 SUPABASE_SERVICE_ROLE_KEY=llave-local-de-prueba NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=llave-local-de-prueba
./node_modules/.bin/next build $EMPAQUETADOR > /tmp/e2e-cbf-build.log 2>&1 || { echo "next build falló (ver /tmp/e2e-cbf-build.log)"; exit 1; }

levantar_supabase() { env ${1:-} node --no-warnings "$D/supabase-local.mjs" "$INSTANTANEA" "$LLAVE" 54398 > /dev/null 2>&1 & SUPABASE=$!; sleep 2; }
pedir() { curl -s -o /tmp/e2e-cbf.json -w '%{http_code}' --max-time 60 -H "Authorization: Bearer $LLAVE" "$B$1"; }
resumen_lista() {
  node -e '
    const ruth13 = process.argv[1].split(" ").map(Number);
    const vistas = []; let total = null, estados = [];
    for (const archivo of process.argv.slice(2)) {
      const c = JSON.parse(require("fs").readFileSync(archivo, "utf8"));
      if (!c.data) { estados.push(JSON.stringify(c)); continue; }
      total = c.pagination.total; vistas.push(...c.data.map((p) => p.id));
    }
    console.log(estados.length ? `error ${estados.join(" ")}` : `total ${total}, recibidas ${vistas.length} (${new Set(vistas).size} distintas), de las 13: [${ruth13.filter((id) => vistas.includes(id))}]`);
  ' "$RUTH_13" "$@"
}
lista() {
  local e1 e2; e1=$(pedir "/api/cbf/properties?limit=100&offset=0"); cp /tmp/e2e-cbf.json /tmp/e2e-cbf-0.json
  e2=$(pedir "/api/cbf/properties?limit=100&offset=100"); cp /tmp/e2e-cbf.json /tmp/e2e-cbf-1.json
  echo "GET /api/cbf/properties (2 páginas de 100) -> $e1 $e2 $(resumen_lista /tmp/e2e-cbf-0.json /tmp/e2e-cbf-1.json)"
}
por_id() {
  local linea=""
  for id in $1; do linea="$linea $id:$(pedir "/api/cbf/properties/$id")"; done
  echo "GET /api/cbf/properties/[id] ->$linea  (cuerpo de la última: $(head -c 60 /tmp/e2e-cbf.json))"
}
por_desarrollo() {
  for id in $1; do echo "GET /api/cbf/properties?parent_id=$id -> $(pedir "/api/cbf/properties?parent_id=$id") total $(node -e 'const c=JSON.parse(require("fs").readFileSync("/tmp/e2e-cbf.json","utf8")); console.log(c.pagination ? c.pagination.total : JSON.stringify(c))')"; done
}
posts() {
  echo "GET /api/cbf/posts -> $(pedir /api/cbf/posts) $(node -e 'const c=JSON.parse(require("fs").readFileSync("/tmp/e2e-cbf.json","utf8")); console.log(c.data ? c.data.map((p) => `${p.id}: ${p.property ? "property " + p.property.id : "property null"}`).join(", ") : JSON.stringify(c))')"
}

levantar_supabase
./node_modules/.bin/next start -p 3912 -H 127.0.0.1 > /tmp/e2e-cbf-next.log 2>&1 & NEXT=$!
sleep 6
echo "# 1. La base responde (el inventario de ruth-flores: 166 publicadas, 13 de ellas unidades de sus 8 desarrollos borrados)"
lista; por_id "$RUTH_13"; por_id "745 816 817 742 814"; por_desarrollo "841 1293 742 814"; posts
echo "# 2. La misma instancia de next start, ahora con la lectura de los desarrollos fallando"
kill "$SUPABASE"; wait "$SUPABASE" 2>/dev/null; levantar_supabase FALLA=desarrollo
lista; por_id "745 842"; por_id "742 814"; posts
kill "$SUPABASE" "$NEXT"; wait 2>/dev/null
cd "$RAIZ" && rm -rf "$COPIA"
