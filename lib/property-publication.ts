/**
 * Qué puede salir de una propiedad por la API de CBF (owner, 2026-10-21).
 *
 * La llave del sitio es pública (ver `verifyApiKey` en lib/auth.ts): todo lo que una ruta entrega con
 * ella lo puede leer cualquiera. Por eso sólo sale lo que ya es público:
 *
 * - **Publicadas.** La política pública de la Suite y Welcome, que son las dueñas del inventario
 *   (`homepty_new/src/lib/share/publicacion.ts`, `Homepty_welcome/lib/property/publication.ts`):
 *   `status = 'activo'` y, si la capturó un propietario, aprobada. Se replica la política, no se
 *   inventa otra; las copias deben converger.
 * - **Una unidad, con su desarrollo publicado.** Una unidad (`parent_id` no nulo) sólo sale si su
 *   desarrollo también pasa esa política (owner, entradas 177 y 178; ver `desarrollosPublicados`).
 * - **Columnas explícitas.** Las que leen los sitios y son públicas; nunca `select('*')`. No salen
 *   `direccion` (ni calle, números, código postal ni folio real), comisiones, propietario, moderación,
 *   borradores de captura, datos de EasyBroker ni vectores.
 * - **Precio oculto.** Con `show_prices = false` el precio sale `null` y `show_prices` se conserva
 *   para que el sitio diga «Precio a consultar».
 */
import type { SupabaseClient } from "@supabase/supabase-js";

/** Estado de inventario que se publica. */
export const PUBLIC_STATUS = "activo";

/**
 * Filtro `.or()` de PostgREST: una propiedad que capturó un propietario sólo sale aprobada; las demás
 * no pasan por esa puerta. El `origen_propiedad.is.null` no sobra: en SQL `null <> 'owner'` no es
 * verdadero y una propiedad sin origen desaparecería. Juntas reproducen
 * `origen_propiedad IS DISTINCT FROM 'owner' OR aprobacion_status = 'aprobado'`.
 */
export const APPROVAL_GATE =
  "origen_propiedad.is.null,origen_propiedad.neq.owner,aprobacion_status.eq.aprobado";

/** La misma política, para una fila ya leída (p. ej. la propiedad ligada a un post). */
export function esPublicable(fila: {
  status?: unknown;
  origen_propiedad?: unknown;
  aprobacion_status?: unknown;
}): boolean {
  if (fila.status !== PUBLIC_STATUS) return false;
  return fila.origen_propiedad !== "owner" || fila.aprobacion_status === "aprobado";
}

/** Lo que responde una página de una lectura de PostgREST con `count: "exact"`. */
type Pagina = { data: Record<string, unknown>[] | null; error: unknown; count: number | null };

/** Páginas que lee una lectura antes de rendirse con un error: 100 mil filas, muy por encima del inventario más grande (111 unidades). */
const PAGINAS_MAXIMAS = 100;

/**
 * Todas las filas de una lectura, por páginas hasta su conteo: PostgREST corta cada respuesta en su `max-rows` (1000 en la Suite),
 * así que una sola lectura se quedaría corta sin avisar. `leer(desde, hasta)` pide ese rango, con `count: "exact"` y un orden estable.
 * Si una respuesta llega sin conteo, sigue hasta una página vacía en vez de quedarse con la primera; y si a las `PAGINAS_MAXIMAS` no
 * terminó, responde un error en vez de dejar la petición colgada.
 */
async function todasLasFilas(leer: (desde: number, hasta: number) => PromiseLike<Pagina>) {
  const filas: Record<string, unknown>[] = [];
  for (let pagina = 0, desde = 0, total = 1; desde < total; pagina++) {
    if (pagina === PAGINAS_MAXIMAS) return { filas, error: new Error(`la lectura no terminó en ${PAGINAS_MAXIMAS} páginas`) };
    const { data, error, count } = await leer(desde, desde + 999);
    if (error) return { filas, error };
    if (!data?.length) break;
    filas.push(...data);
    desde += data.length;
    total = typeof count === "number" && Number.isFinite(count) ? count : desde + 1;
  }
  return { filas, error: null };
}

/**
 * Una unidad (`parent_id` no nulo) sólo es pública si su desarrollo también lo es, con esta misma política. Owner, entradas
 * 177 y 178: Ruth Flores borró 8 desarrollos y sus 13 unidades, que seguían `activo`, le seguían llegando a su sitio por
 * `/api/cbf/properties`. Sin su desarrollo publicado, la unidad responde como cualquier propiedad no publicada.
 *
 * `parent_id` no tiene llave foránea, así que PostgREST no puede embeber al padre: se le pregunta a la base cuáles de estos
 * desarrollos están publicados, con la política en la consulta.
 */
export async function desarrollosPublicados(
  cliente: SupabaseClient,
  ids: Iterable<number>,
): Promise<{ publicados: Set<number>; error: unknown }> {
  const unicos = [...new Set(ids)];
  if (!unicos.length) return { publicados: new Set(), error: null };
  const { filas, error } = await todasLasFilas((desde, hasta) =>
    cliente
      .from("propiedades")
      .select("id", { count: "exact" })
      .in("id", unicos)
      .eq("status", PUBLIC_STATUS)
      .or(APPROVAL_GATE)
      .order("id", { ascending: true })
      .range(desde, hasta),
  );
  return { publicados: new Set(filas.map((fila) => Number(fila.id))), error };
}

/**
 * El filtro `.or()` de un listado de un inventario: las propiedades sueltas y las unidades de un desarrollo publicado. Va en
 * la consulta, no en memoria, para que el conteo y la paginación (los sitios paginan con `total`) sean los de lo publicado.
 * Lee los desarrollos de las unidades publicadas del inventario y después cuáles de ellos están publicados, las dos por páginas.
 * Sin ningún desarrollo publicado, el filtro deja pasar sólo las sueltas.
 */
export async function filtroDeDesarrolloPublicado(
  cliente: SupabaseClient,
  usuarios: string[],
): Promise<{ filtro: string | null; error: unknown }> {
  const unidades = await todasLasFilas((desde, hasta) =>
    cliente
      .from("propiedades")
      .select("parent_id", { count: "exact" })
      .in("id_usuario", usuarios)
      .eq("status", PUBLIC_STATUS)
      .or(APPROVAL_GATE)
      .not("parent_id", "is", null)
      .order("id", { ascending: true })
      .range(desde, hasta),
  );
  if (unidades.error) return { filtro: null, error: unidades.error };
  const { publicados, error } = await desarrollosPublicados(cliente, unidades.filas.map((fila) => Number(fila.parent_id)));
  if (error) return { filtro: null, error };
  return {
    filtro: publicados.size ? `parent_id.is.null,parent_id.in.(${[...publicados].join(",")})` : "parent_id.is.null",
    error: null,
  };
}

/**
 * Columnas de `propiedades` que salen: las que leen la plantilla, el product shell y los sitios de
 * CBF-Sites. `status` siempre es `activo`, pero la plantilla lo lee para decidir qué publica.
 * Ubicación: la de la Suite y Welcome (colonia, ciudad, estado y coordenadas), sin `direccion`.
 */
export const COLUMNAS_PUBLICAS = [
  "id",
  "nombre",
  "tipo",
  "descripcion",
  "descripcion_estado",
  "descripcion_inversion",
  "caracteristicas",
  "precio",
  "moneda",
  "show_prices",
  "id_tipo_accion",
  "status",
  "area",
  "area_construida",
  "dimension_terreno",
  "habitaciones",
  "banios",
  "medios_banios",
  "estacionamientos",
  "numero_pisos",
  "nivel_piso",
  "colonia",
  "ciudad_nombre",
  "estado_nombre",
  "latitud",
  "longitud",
  "is_unit",
  "parent_id",
  "development_verticals",
  "taxonomy_entries",
  "fecha_inicio",
  "fecha_entrega",
] as const;

/** Relaciones que viajan con la propiedad, con sus columnas públicas. */
const RELACIONES_PUBLICAS = {
  imagenes_propiedades: ["image_url"],
  amenidades_propiedades: ["id_amenidad"],
} as const;

export const SELECT_PROPIEDAD_PUBLICA = [
  ...COLUMNAS_PUBLICAS,
  ...Object.entries(RELACIONES_PUBLICAS).map(([tabla, columnas]) => `${tabla}(${columnas.join(", ")})`),
].join(", ");

export type PropiedadPublica = Record<string, unknown> & { id_tipo_accion?: number | null };

function elegir(fila: Record<string, unknown>, columnas: readonly string[]): Record<string, unknown> {
  const elegidas: Record<string, unknown> = {};
  for (const columna of columnas) if (columna in fila) elegidas[columna] = fila[columna];
  return elegidas;
}

/**
 * Lo que sale de una fila: sólo las columnas públicas que trae (y de sus relaciones, las públicas).
 * Recibe la fila cruda de PostgREST: el `select` se arma en tiempo de ejecución y no tiene tipo.
 * Precio oculto → `null`: ni 0 ni la clave ausente. Los sitios que lo protegen (shell, cassou,
 * asesor-demo) dicen «Precio a consultar» con `null` y «$0» con 0; los que no, «$0» con `null` y
 * «$NaN» sin la clave.
 */
export function proyectarPropiedadPublica(fila: object): PropiedadPublica {
  const cruda = fila as Record<string, unknown>;
  const publica = elegir(cruda, COLUMNAS_PUBLICAS);
  for (const [tabla, columnas] of Object.entries(RELACIONES_PUBLICAS)) {
    const hijas = cruda[tabla];
    if (Array.isArray(hijas)) publica[tabla] = hijas.map((hija) => elegir(hija, columnas));
  }
  if (publica.show_prices === false && "precio" in publica) publica.precio = null;
  return publica as PropiedadPublica;
}
