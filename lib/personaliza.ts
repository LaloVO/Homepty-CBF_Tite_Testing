/**
 * HPY-224 (owner, entrada 195, 2026-12-22): el sitio viene incluido en los planes y, después de contratar, la Suite manda al usuario a
 * `https://sites.homepty.com/personaliza?t=<token>` a llenar el formulario de personalización, paso previo al primer meet de ajustes.
 *
 * El contrato es la migración de la Suite `20261222160000_hpy224_mercado_pago_y_sitio_incluido.sql`:
 * - `public.site_intake_open(p_token)`, `public.site_intake_permitir_subida(p_token)` y `public.site_intake_submit(p_token, p_intake)`, sólo
 *   para `service_role` (CBF las llama con su cliente de servicio, `lib/supabase.ts`). El enlace es la capacidad: de un solo uso, de una
 *   orden, vence en 14 días.
 * - El bucket privado `site-intake-assets` (10 MB por archivo; png, jpeg, webp, svg, gif y pdf). Las rutas que acepta
 *   `site_intake_submit` son `<orden>/<nombre>` con `[A-Za-z0-9._-]{1,200}`.
 *
 * Este módulo no toca la base: es la forma de `p_intake` y las reglas de `site_intake_submit`, iguales aquí para dar el error de cada campo
 * antes de llamarla (la función las vuelve a revisar bajo el candado del enlace). Lo usan el formulario (navegador) y las rutas (servidor).
 */
import { z } from "zod";
import { nombreSeguro } from "@/lib/site-files";

/** De `/personaliza` siempre se vuelve aquí: ahí se pide un enlace nuevo y se ve en qué va el sitio. */
export const MI_SITIO_URL = "https://app.homepty.com/my-site";

export const BUCKET_DEL_FORMULARIO = "site-intake-assets";
/** `file_size_limit` del bucket (10485760). El bucket lo cierra igual; aquí se avisa antes de subir. */
export const MAX_BYTES_POR_ARCHIVO = 10 * 1024 * 1024;
/** `allowed_mime_types` del bucket: si uno cambia, cambian los dos. */
export const TIPOS_DE_ARCHIVO = ["image/png", "image/jpeg", "image/webp", "image/svg+xml", "image/gif", "application/pdf"] as const;
export const ACEPTA_ARCHIVOS = ".png,.jpg,.jpeg,.webp,.svg,.gif,.pdf," + TIPOS_DE_ARCHIVO.join(",");
/**
 * Tope de archivos por orden (abuso y espacio del bucket, que paga Homepty, durante los 14 días del enlace): 100 permisos de subida, y el
 * formulario guarda a lo más 31 (30 referencias y el logo); el resto del margen es para reemplazar uno. Lo cuenta la base, permiso por
 * permiso y bajo el candado de la orden (`site_intake_permitir_subida`): un permiso firmado y sin usar todavía no es un archivo, así que
 * contar lo que hay en la carpeta no ponía tope (revisión independiente de CBF, hallazgo 1). Sin la respuesta de la base no se firma.
 */
export const MENSAJE_DEL_TOPE_DE_ARCHIVOS =
  "Ya subiste muchos archivos para este formulario. Envíalo con los que tienes y vemos lo demás en tu meet.";
/** `jsonb_array_length(...) > 30` en `site_intake_submit` (enlaces, archivos y referencias del catálogo). */
export const MAX_REFERENCIAS = 30;
export const MAX_COLORES = 12;

const TIPO_POR_EXTENSION: Record<string, (typeof TIPOS_DE_ARCHIVO)[number]> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  gif: "image/gif",
  pdf: "application/pdf",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Cualquier ruta que `site_intake_submit` podría aceptar; la de ESTA orden se revisa con `esRutaDeLaOrden`. */
const RUTA_DE_ALGUNA_ORDEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[A-Za-z0-9._-]{1,200}$/;

/** `length()` de PostgreSQL cuenta caracteres, no unidades UTF-16: un emoji es 1 allá y 2 en `String.length`. */
const largo = (texto: string) => [...texto].length;

/**
 * Lo que Postgres no puede guardar: U+0000 (jsonb responde 22P05 y `text` no lo admite) y medio emoji, un sustituto UTF-16 sin su pareja
 * (22P02). Pasa al pegar texto de un PDF o al cortarse un emoji. Sin esto la persona recibía un 503 en cada intento, también con un enlace
 * nuevo, porque el carácter seguía en su texto (revisión independiente de CBF, hallazgo 5). Se recorre por puntos de código, como `largo`:
 * un sustituto suelto sale como un elemento de longitud 1 entre U+D800 y U+DFFF (así funciona también sin `isWellFormed`, que Safari no
 * tiene antes de 16.4). Un emoji completo sí se guarda.
 */
const guardable = (texto: string) => [...texto].every((c) => c !== "\u0000" && !(c.length === 1 && c >= "\uD800" && c <= "\uDFFF"));

/** Lo que acepta `private.site_intake_link_for`: de 32 a 200 caracteres que Postgres pueda leer. Otra cosa no llega a la base. */
export function tokenDelEnlace(valor: unknown): string | null {
  if (typeof valor !== "string" || !guardable(valor)) return null;
  const n = largo(valor);
  return n >= 32 && n <= 200 ? valor : null;
}

export type EstadoDelEnlace = "invalid" | "used" | "expired" | "unavailable";

/** Lo que ve quien abre un enlace que no sirve. Nunca dice de qué orden ni de quién es. */
export const ESTADOS_DEL_ENLACE: Record<EstadoDelEnlace, { titulo: string; texto: string; boton: string; status: number }> = {
  invalid: {
    titulo: "Este enlace no es válido",
    texto: "Revisa que lo hayas abierto completo, tal como te llegó. Si sigue sin abrir, pide uno nuevo desde Mi sitio en Homepty.",
    boton: "Pedir un enlace nuevo",
    status: 404,
  },
  used: {
    titulo: "Este enlace ya se usó",
    texto: "Ya recibimos el formulario de tu sitio con este enlace, o tu sitio ya pasó este paso. En Mi sitio ves en qué va y, si hace falta, pides un enlace nuevo.",
    boton: "Ir a Mi sitio",
    status: 409,
  },
  expired: {
    titulo: "Este enlace venció",
    texto: "Los enlaces del formulario duran 14 días. Pide uno nuevo desde Mi sitio en Homepty y retoma desde ahí.",
    boton: "Pedir un enlace nuevo",
    status: 410,
  },
  unavailable: {
    titulo: "No pudimos abrir tu formulario",
    texto: "Tuvimos un problema de nuestro lado. Intenta de nuevo en unos minutos; si sigue igual, pide un enlace nuevo desde Mi sitio en Homepty.",
    boton: "Ir a Mi sitio",
    status: 503,
  },
};

export function esEstadoDelEnlace(valor: unknown): valor is Exclude<EstadoDelEnlace, "unavailable"> {
  return valor === "invalid" || valor === "used" || valor === "expired";
}

/**
 * Lo que se dice si la base no responde con el formulario ya abierto (al enviar o al subir un archivo; `link` sigue siendo `unavailable`).
 * Lo escrito sigue en pantalla, así que sólo se reintenta. Nunca el texto de la página («No pudimos abrir tu formulario… pide un enlace
 * nuevo»): pedir otro enlace recarga la página y lo escrito se pierde, porque no hay borrador (revisión independiente de CBF, hallazgo 4).
 */
export const SIN_RESPUESTA_DE_LA_BASE = {
  envio: "No pudimos enviar tu información. Lo que escribiste sigue aquí; inténtalo de nuevo en unos minutos.",
  archivos: "No pudimos revisar tus archivos. Lo que escribiste sigue aquí; inténtalo de nuevo en unos minutos.",
  subida: "No pudimos preparar la subida del archivo. Lo demás sigue aquí; vuelve a adjuntarlo en unos minutos.",
} as const;

/** Los tipos de proyecto y los tamaños de equipo del asistente de junio (cf05a66, `app/start-project/StartProjectForm.tsx`). */
export const TIPOS_DE_PROYECTO = [
  { value: "luxury-broker", label: "Broker de lujo" },
  { value: "agency", label: "Agencia inmobiliaria" },
  { value: "developer", label: "Desarrollador / constructora" },
  { value: "independent", label: "Asesor independiente" },
  { value: "investment-platform", label: "Plataforma de inversión" },
] as const;

export const TAMANOS_DE_EQUIPO = [
  { value: "solo", label: "Solo yo" },
  { value: "2-5", label: "2 a 5 personas" },
  { value: "6-20", label: "6 a 20 personas" },
  { value: "20+", label: "Más de 20" },
] as const;

/** Lo que `site_intake_open` devuelve para prellenar (`jsonb_strip_nulls`: lo que no hay, no viene). */
export type Prellenado = {
  company_name?: string;
  location?: string;
  services?: unknown;
  visual_reference_slugs?: unknown;
  contact?: { name?: string; email?: string; phone?: string };
};

/** El punto de partida del formulario: lo que ya sabemos de la cuenta y de la orden. Todo se puede cambiar. */
export type DatosIniciales = {
  projectType: string;
  referenceSlugs: string[];
  companyName: string;
  location: string;
  services: string;
  contact: { name: string; email: string; phone: string };
};

const texto = (valor: unknown) => (typeof valor === "string" ? valor.trim() : "");

/**
 * `services` es `usuarios.servicios` (text[]); `visual_reference_slugs` son las referencias que se guardaron en la orden desde
 * `/plantillas`. El tipo de proyecto sale del plan (Asesor → asesor independiente, Agencia → agencia): queda marcado, no fijo.
 */
export function datosIniciales(prellenado: Prellenado, planId: string | null): DatosIniciales {
  const servicios = Array.isArray(prellenado.services)
    ? prellenado.services.filter((s): s is string => typeof s === "string" && s.trim() !== "").map((s) => s.trim()).join(", ")
    : texto(prellenado.services);
  const slugs = Array.isArray(prellenado.visual_reference_slugs)
    ? [...new Set(prellenado.visual_reference_slugs.filter((s): s is string => typeof s === "string" && /^[a-z0-9][a-z0-9-]{0,80}$/.test(s)))]
    : [];
  const contacto = prellenado.contact && typeof prellenado.contact === "object" ? prellenado.contact : {};
  return {
    projectType: planId === "agencia" ? "agency" : planId === "asesor" ? "independent" : "",
    referenceSlugs: slugs.slice(0, MAX_REFERENCIAS),
    companyName: texto(prellenado.company_name),
    location: texto(prellenado.location),
    services: servicios,
    contact: { name: texto(contacto.name), email: texto(contacto.email), phone: texto(contacto.phone) },
  };
}

// ── El formulario: la forma de `p_intake` y las reglas de `site_intake_submit` ─────────────────────────────────────────────────

export const MENSAJES = {
  formulario: "Revisa la información del formulario.",
  project_type: "Elige el tipo de proyecto de la lista.",
  reference_slugs: `Elige hasta ${MAX_REFERENCIAS} referencias del catálogo.`,
  website: "Tu sitio actual puede tener hasta 500 caracteres.",
  instagram: "Tu Instagram puede tener hasta 200 caracteres.",
  logo_path: "Vuelve a subir tu logo.",
  colors: `Elige hasta ${MAX_COLORES} colores en formato #RRGGBB.`,
  reference_urls: `Agrega hasta ${MAX_REFERENCIAS} enlaces que empiecen con https:// (de hasta 500 caracteres cada uno).`,
  reference_paths: `Adjunta hasta ${MAX_REFERENCIAS} archivos de referencia.`,
  files: "Vuelve a adjuntar tus archivos: alguno no se subió bien.",
  company_name: "Escribe el nombre comercial de tu negocio (de 2 a 200 caracteres).",
  location: "La ubicación puede tener hasta 300 caracteres.",
  services: "Los servicios pueden tener hasta 2,000 caracteres.",
  team_size: "Elige el tamaño de tu equipo de la lista.",
  vision: "Cuéntanos tu visión con al menos 20 caracteres (y hasta 6,000).",
  contact_name: "Tu nombre puede tener hasta 200 caracteres.",
  email: "Revisa tu correo: debe verse como nombre@dominio.com.",
  phone: "El teléfono puede tener hasta 40 caracteres.",
  whatsapp: "El WhatsApp puede tener hasta 40 caracteres.",
  availability: "Tu disponibilidad puede tener hasta 1,000 caracteres.",
  caracteres: "Este campo tiene un carácter que no podemos guardar (pasa al pegar texto de un PDF o si un emoji quedó a medias). Vuelve a escribir esa parte.",
} as const;

/** Texto opcional: se recorta; vacío no se manda (la función lo vuelve NULL igual) y más largo que su columna es un error, no un corte. */
function opcional(max: number, mensaje: string) {
  return z
    .string({ error: mensaje })
    .refine(guardable, { error: MENSAJES.caracteres })
    .trim()
    .refine((s) => largo(s) <= max, { error: mensaje })
    .transform((s) => s || undefined)
    .optional();
}

function obligatorio(min: number, max: number, mensaje: string) {
  return z
    .string({ error: mensaje })
    .refine(guardable, { error: MENSAJES.caracteres })
    .trim()
    .refine((s) => largo(s) >= min && largo(s) <= max, { error: mensaje });
}

const ruta = (mensaje: string) => z.string({ error: mensaje }).regex(RUTA_DE_ALGUNA_ORDEN, { error: mensaje });

export const esquemaDelFormulario = z.object(
  {
    project_type: opcional(80, MENSAJES.project_type),
    reference_slugs: z
      .array(z.string({ error: MENSAJES.reference_slugs }).regex(/^[a-z0-9][a-z0-9-]{0,80}$/, { error: MENSAJES.reference_slugs }), {
        error: MENSAJES.reference_slugs,
      })
      .max(MAX_REFERENCIAS, { error: MENSAJES.reference_slugs })
      .default([]),
    brand: z
      .object(
        {
          website: opcional(500, MENSAJES.website),
          instagram: opcional(200, MENSAJES.instagram),
          logo_path: ruta(MENSAJES.logo_path).optional(),
          colors: z
            .array(z.string({ error: MENSAJES.colors }).regex(/^#[0-9A-Fa-f]{6}$/, { error: MENSAJES.colors }), { error: MENSAJES.colors })
            .max(MAX_COLORES, { error: MENSAJES.colors })
            .default([]),
          reference_urls: z
            .array(
              z
                .string({ error: MENSAJES.reference_urls })
                .refine(guardable, { error: MENSAJES.caracteres })
                .refine((u) => u.startsWith("https://") && largo(u) <= 500, { error: MENSAJES.reference_urls }),
              { error: MENSAJES.reference_urls },
            )
            .max(MAX_REFERENCIAS, { error: MENSAJES.reference_urls })
            .default([]),
          reference_paths: z
            .array(ruta(MENSAJES.files), { error: MENSAJES.reference_paths })
            .max(MAX_REFERENCIAS, { error: MENSAJES.reference_paths })
            .default([]),
        },
        { error: MENSAJES.formulario },
      )
      .prefault({}),
    business: z.object(
      {
        company_name: obligatorio(2, 200, MENSAJES.company_name),
        location: opcional(300, MENSAJES.location),
        services: opcional(2000, MENSAJES.services),
        team_size: opcional(40, MENSAJES.team_size),
      },
      { error: MENSAJES.company_name },
    ),
    vision: obligatorio(20, 6000, MENSAJES.vision),
    contact: z
      .object(
        {
          name: opcional(200, MENSAJES.contact_name),
          email: opcional(320, MENSAJES.email).refine((s) => s === undefined || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s), {
            error: MENSAJES.email,
          }),
          phone: opcional(40, MENSAJES.phone),
          whatsapp: opcional(40, MENSAJES.whatsapp),
        },
        { error: MENSAJES.formulario },
      )
      .prefault({}),
    meet: z.object({ availability: opcional(1000, MENSAJES.availability) }, { error: MENSAJES.formulario }).prefault({}),
  },
  { error: MENSAJES.formulario },
);

/** Exactamente lo que se manda como `p_intake`. */
export type FormularioDePersonalizacion = z.output<typeof esquemaDelFormulario>;

/** Lo que el formulario del navegador tiene en pantalla (ver app/personaliza/PersonalizaForm.tsx). */
export type EstadoDelFormulario = {
  tipo: string;
  referencias: string[];
  sitio: string;
  instagram: string;
  logo: { estado: string; ruta?: string } | null;
  colores: string[];
  enlaces: string[];
  archivos: Array<{ estado: string; ruta?: string }>;
  negocio: { company_name: string; location: string; services: string; team_size: string };
  vision: string;
  contacto: { name: string; email: string; phone: string; whatsapp: string };
  disponibilidad: string;
};

/** De la pantalla a `p_intake`: sólo los archivos que terminaron de subir; lo demás, tal como lo escribió la persona. */
export function intakeDelFormulario(e: EstadoDelFormulario) {
  return {
    project_type: e.tipo,
    reference_slugs: e.referencias,
    brand: {
      website: e.sitio,
      instagram: e.instagram,
      ...(e.logo?.estado === "listo" && e.logo.ruta ? { logo_path: e.logo.ruta } : {}),
      colors: e.colores,
      reference_urls: e.enlaces,
      reference_paths: e.archivos.filter((a) => a.estado === "listo" && a.ruta).map((a) => a.ruta as string),
    },
    business: e.negocio,
    vision: e.vision,
    contact: e.contacto,
    meet: { availability: e.disponibilidad },
  };
}

/** El campo de un error: `business.company_name`, `brand.colors`, `vision`… (`formulario` si no es de un campo). */
export function campoDelError(path: ReadonlyArray<PropertyKey>): string {
  const [primero, segundo] = path;
  if (typeof primero !== "string") return "formulario";
  if (["brand", "business", "contact", "meet"].includes(primero)) return typeof segundo === "string" ? `${primero}.${segundo}` : "formulario";
  return primero;
}

export type ErroresPorCampo = Record<string, string>;

export type FormularioLeido =
  | { ok: true; intake: FormularioDePersonalizacion }
  | { ok: false; errores: ErroresPorCampo };

/** Lee y normaliza el formulario con las reglas de `site_intake_submit`; un error por campo, el primero que se encontró. */
export function leerFormulario(valor: unknown): FormularioLeido {
  const r = esquemaDelFormulario.safeParse(valor);
  if (r.success) return { ok: true, intake: r.data };
  const errores: ErroresPorCampo = {};
  for (const issue of r.error.issues) {
    const campo = campoDelError(issue.path);
    errores[campo] ??= issue.message;
  }
  return { ok: false, errores };
}

/** Los errores que devuelve `site_intake_submit` (además de los del enlace), con el campo del formulario al que tocan. */
export const CAMPO_DEL_ERROR_DE_LA_BASE: Record<string, { campo: string; mensaje: string }> = {
  invalid_payload: { campo: "formulario", mensaje: MENSAJES.formulario },
  company_name: { campo: "business.company_name", mensaje: MENSAJES.company_name },
  vision: { campo: "vision", mensaje: MENSAJES.vision },
  colors: { campo: "brand.colors", mensaje: MENSAJES.colors },
  reference_urls: { campo: "brand.reference_urls", mensaje: MENSAJES.reference_urls },
  reference_slugs: { campo: "reference_slugs", mensaje: MENSAJES.reference_slugs },
  reference_paths: { campo: "brand.reference_paths", mensaje: MENSAJES.reference_paths },
  files: { campo: "brand.reference_paths", mensaje: MENSAJES.files },
};

/** Todas las rutas de archivos del formulario (el logo y las referencias). */
export function rutasDelFormulario(intake: FormularioDePersonalizacion): string[] {
  return [...(intake.brand.logo_path ? [intake.brand.logo_path] : []), ...intake.brand.reference_paths];
}

/** ¿Es de ESTA orden? Lo mismo que `^<orden>/[A-Za-z0-9._-]{1,200}$` de `site_intake_submit`. */
export function esRutaDeLaOrden(valor: unknown, orderId: string): valor is string {
  if (typeof valor !== "string" || !UUID.test(orderId)) return false;
  return valor.startsWith(`${orderId}/`) && /^[A-Za-z0-9._-]{1,200}$/.test(valor.slice(orderId.length + 1));
}

// ── Los archivos: logo y referencias ──────────────────────────────────────────────────────────────────────────────────────────

/** `<orden>/<uuid>-<nombre>`: única (nunca sobrescribe) y dentro de la forma que acepta `site_intake_submit`. */
export function rutaDelArchivo(orderId: string, nombre: string, uuid: string): string {
  if (!UUID.test(orderId)) throw new Error("orden inválida");
  if (!UUID.test(uuid)) throw new Error("uuid inválido");
  return `${orderId}/${uuid}-${nombreSeguro(nombre)}`;
}

export type PedidoDeArchivo =
  | { ok: true; nombre: string; tipo: (typeof TIPOS_DE_ARCHIVO)[number]; bytes: number }
  | { ok: false; status: 400 | 413 | 415; error: string };

/** `{ file_name, content_type, size }` del navegador. Un tipo o un tamaño que el bucket no admite no se firma. */
export function leerPedidoDeArchivo(valor: unknown): PedidoDeArchivo {
  const datos = (valor && typeof valor === "object" ? valor : {}) as Record<string, unknown>;
  const nombre = typeof datos.file_name === "string" ? datos.file_name.trim() : "";
  if (!nombre || nombre.length > 255) return { ok: false, status: 400, error: "Falta el nombre del archivo." };
  const bytes = datos.size;
  if (typeof bytes !== "number" || !Number.isInteger(bytes) || bytes <= 0) {
    return { ok: false, status: 400, error: "No pudimos leer el tamaño del archivo." };
  }
  if (bytes > MAX_BYTES_POR_ARCHIVO) return { ok: false, status: 413, error: "Cada archivo puede pesar hasta 10 MB." };
  const declarado = typeof datos.content_type === "string" ? datos.content_type.toLowerCase().split(";")[0].trim() : "";
  const extension = nombre.includes(".") ? nombre.split(".").pop()!.toLowerCase() : "";
  const tipo = (TIPOS_DE_ARCHIVO as readonly string[]).includes(declarado)
    ? (declarado as (typeof TIPOS_DE_ARCHIVO)[number])
    : !declarado || declarado === "application/octet-stream"
      ? TIPO_POR_EXTENSION[extension]
      : undefined;
  if (!tipo) return { ok: false, status: 415, error: "Sube una imagen (PNG, JPG, WebP, SVG o GIF) o un PDF." };
  return { ok: true, nombre, tipo, bytes };
}
