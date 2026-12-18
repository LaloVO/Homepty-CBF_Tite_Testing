import { supabase, UserSite, ProjectIntake } from "./supabase";
import { APPROVAL_GATE, PUBLIC_STATUS, SELECT_PROPIEDAD_PUBLICA } from "./property-publication";
import { sitioDeCuentaViva } from "./site-owner";

export async function createProjectIntake(
  payload: Omit<ProjectIntake, "id" | "created_at">,
  rawBody: Record<string, unknown>
): Promise<string> {
  const { data, error } = await supabase
    .from("project_intakes")
    .insert({ ...payload, raw_payload: rawBody })
    .select("id")
    .single();

  if (error) throw new Error("Error al guardar el intake: " + error.message);
  return data.id;
}

/**
 * Obtiene la configuración del sitio por dominio
 * @param domain - Dominio del sitio (puede ser custom_domain o subdomain)
 * @returns Configuración del sitio o null si no existe
 */
export async function getSiteByDomain(domain: string) {
  try {
    // Intentar encontrar por custom_domain primero
    let { data, error } = await supabase
      .from("user_sites")
      .select("*")
      .eq("custom_domain", domain)
      .eq("is_active", true)
      .single();

    // Si no se encuentra, intentar por subdomain
    if (error && error.code === "PGRST116") {
      // Extraer subdomain si el dominio incluye .homepty.com
      const subdomain = domain.replace(".homepty.com", "");
      
      const subdomainResult = await supabase
        .from("user_sites")
        .select("*")
        .eq("subdomain", subdomain)
        .eq("is_active", true)
        .single();

      data = subdomainResult.data;
      error = subdomainResult.error;
    }

    if (error || !data) {
      console.error("Sitio no encontrado para dominio:", domain);
      return null;
    }

    const siteConfig = data as UserSite;

    // HPY-216: el sitio de una cuenta eliminada no se pinta; la página dice lo mismo que de un dominio que no existe.
    if (!(await sitioDeCuentaViva(siteConfig.user_id_supabase))) {
      console.error("Sitio no encontrado para dominio:", domain);
      return null;
    }

    // Retornar configuración en el formato esperado por el PageRenderer
    return {
      domain,
      userId: siteConfig.user_id_supabase,
      config: {
        theme: {
          primary_color: siteConfig.theme_config.primaryColor,
          secondary_color: siteConfig.theme_config.secondaryColor,
          font_family: siteConfig.theme_config.fontFamily,
          logo: siteConfig.theme_config.logo,
          banner: siteConfig.theme_config.banner,
        },
        seo: {
          title: siteConfig.seo_config.title || siteConfig.site_name,
          description: siteConfig.seo_config.description || "",
          keywords: siteConfig.seo_config.keywords || [],
        },
        // Configuración por defecto de páginas
        // Esto puede ser customizable en el futuro desde la tabla user_sites
        pages: [
          {
            route: "/",
            title: "Inicio",
            slots: [
              {
                slot_name: "hero",
                component_id: "HeroSearchV1",
                props: {
                  title: siteConfig.site_name,
                },
              },
              {
                slot_name: "grid",
                component_id: "PropertyGridV2",
                props: {
                  title: "Propiedades Destacadas",
                },
              },
            ],
          },
          {
            route: "/propiedad/[id]",
            title: "Detalle de Propiedad",
            slots: [
              {
                slot_name: "details",
                component_id: "PropertyDetailsV3",
                props: {},
              },
              {
                slot_name: "form",
                component_id: "LeadCaptureFormV2",
                props: {},
              },
            ],
          },
        ],
      },
    };
  } catch (error) {
    console.error("Error al obtener configuración del sitio:", error);
    return null;
  }
}

/**
 * Obtiene las propiedades del usuario propietario del sitio
 * @param userId - ID del usuario
 * @param limit - Límite de resultados
 * @returns Lista de propiedades con imágenes
 */
export async function getPropertiesByUser(userId: string, limit: number = 50) {
  try {
    // Entrada 91: esta lista se pinta en el sitio público del asesor. Sólo lo publicado y con la proyección pública,
    // como `/api/cbf/properties`: un borrador o una pausada nunca salen al público.
    const { data, error } = await supabase
      .from("propiedades")
      .select(SELECT_PROPIEDAD_PUBLICA)
      .eq("id_usuario", userId)
      .eq("is_unit", false) // Solo propiedades principales, no unidades
      .is("parent_id", null) // Una unidad es la que tiene desarrollo (entradas 177 y 178), aunque su `is_unit` no lo diga
      .eq("status", PUBLIC_STATUS)
      .or(APPROVAL_GATE)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      console.error("Error al obtener propiedades:", error);
      return [];
    }

    return data || [];
  } catch (error) {
    console.error("Error inesperado al obtener propiedades:", error);
    return [];
  }
}

/**
 * Obtiene una propiedad específica por ID
 * @param propertyId - ID de la propiedad
 * @param userId - ID del usuario (para verificar permisos)
 * @returns Propiedad con imágenes y amenidades
 */
export async function getPropertyById(propertyId: number, userId: string) {
  try {
    const { data, error } = await supabase
      .from("propiedades")
      .select(SELECT_PROPIEDAD_PUBLICA)
      .eq("id", propertyId)
      .eq("id_usuario", userId)
      .eq("status", PUBLIC_STATUS)
      .or(APPROVAL_GATE)
      .single();

    if (error) {
      console.error("Error al obtener propiedad:", error);
      return null;
    }

    return data;
  } catch (error) {
    console.error("Error inesperado al obtener propiedad:", error);
    return null;
  }
}
