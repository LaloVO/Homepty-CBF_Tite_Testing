// Unidades de desarrollos borrados (2026-12-18) · Un Supabase local de mentira para correr CBF con `next build` + `next start` y pedirle
// sus rutas con `curl`, sin tocar la base: sirve `/rest/v1/*` con el PostgREST falso de las pruebas (scripts/postgrest-falso.mjs) sobre la
// instantánea de producción de `contra-produccion.mjs` (sólo lectura, no se versiona), más lo mínimo para que la llave del sitio pase:
// su huella en `site_api_keys` con su sitio (`ruth`, activo), `usuario_eliminado` en falso y un inventario sin fuentes extra. Tres posts
// de Ruth ligados a 842 (de un desarrollo borrado), 745 (de un desarrollo publicado) y 742 (el desarrollo). Con `FALLA=desarrollo`, la
// lectura de los desarrollos publicados (`select=id&id=in.(…)`) responde 500. Una escritura responde 405 (la anotación del uso de la
// llave la ignora: no decide el acceso).
//
// Uso:  node docs/unidades-de-desarrollos-borrados-2026-12-18/supabase-local.mjs <instantanea.json> <llave> [puerto=54398]
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

import { postgrestFalso } from "../../scripts/postgrest-falso.mjs";

const [, , instantanea, llave, puerto = "54398"] = process.argv;
const texto = readFileSync(instantanea, "utf8").split("\n").filter(Boolean).pop() ?? "[]";
const propiedades = JSON.parse(texto);
const sitio = { id: "sitio-local", user_id_supabase: "ruth", organization_id: null, is_active: true, lifecycle_status: "active" };
const tablas = {
  propiedades,
  accionespropiedades: [],
  site_inventory_sources: [],
  site_api_keys: [{ id: "llave-local", key_sha256: createHash("sha256").update(llave).digest("hex"), retired_at: null, site_id: sitio.id }],
  hub_posts: [842, 745, 742].map((property_id, i) => ({
    id: `post-${property_id}`, title: `Post de ${property_id}`, content: "…", tags: [], property_id, community_id: null,
    author_id: "ruth", is_published: true, created_at: `2026-12-1${i}T10:00:00Z`,
  })),
};
const embebidos = {
  site_api_keys: { site: () => sitio },
  hub_posts: { property: (post) => propiedades.find((p) => p.id === post.property_id) ?? null, community: () => null },
};
const falla = process.env.FALLA === "desarrollo"
  ? (tabla, params) => tabla === "propiedades" && params.get("select") === "id" && (params.get("id") ?? "").startsWith("in.")
  : undefined;
const responder = postgrestFalso({ tablas, embebidos, falla });

createServer(async (peticion, respuesta) => {
  const url = new URL(peticion.url ?? "/", `http://127.0.0.1:${puerto}`);
  if (url.pathname === "/rest/v1/rpc/usuario_eliminado") {
    respuesta.writeHead(200, { "Content-Type": "application/json" }).end("false");
    return;
  }
  if (!url.pathname.startsWith("/rest/v1/")) {
    respuesta.writeHead(404, { "Content-Type": "application/json" }).end('{"message":"sólo /rest/v1"}');
    return;
  }
  const cabeceras = Object.fromEntries(Object.entries(peticion.headers).map(([clave, valor]) => [clave, String(valor)]));
  const salida = await responder(url.toString(), { method: peticion.method, headers: cabeceras });
  respuesta.writeHead(salida.status, Object.fromEntries(salida.headers));
  respuesta.end(Buffer.from(await salida.arrayBuffer()));
}).listen(Number(puerto), "127.0.0.1", () => console.log(`Supabase falso en 127.0.0.1:${puerto}${falla ? " (falla la lectura de los desarrollos)" : ""}`));
