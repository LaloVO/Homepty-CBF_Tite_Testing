import { NextRequest, NextResponse } from "next/server";
import { authMiddleware, getInventoryUserIds } from "@/lib/auth";
import { leerIdPropiedad, resolverOperacionDelLead, tipoPropiedadDeTexto } from "@/lib/lead-operation";
import { columnasDelAviso, consentimientoDeUnLead, cuerpoDeCaptacionDesdeLead, leerConsentimiento, textoDelConsentimiento } from "@/lib/seller-inquiry";
import { MENSAJE_DEL_TOPE, registrarCaptacionDelSitio } from "@/lib/seller-inquiry-server";
import { apuntaARutaDeSitio, leerDocumentosDelLead, referenciaDelArchivo, referenciasDeDocumentos } from "@/lib/site-files";
import { verificarArchivosSubidos } from "@/lib/site-files-server";
import { supabase, supabaseUrl } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/**
 * POST /api/cbf/leads
 * Registra un lead calificado de 6 pasos procedente del sitio satélite.
 *
 * HPY-195 (DISENO D7): con `lead_kind: "seller"` ya no crea una `solicitudes`. El propietario va a
 * `/requests/vendedores` (decisión del owner del 2026-10-13: no se unen bandejas) por la misma función
 * que `POST /api/cbf/seller-inquiries`, con la misma forma de respuesta que antes, para que el formulario
 * publicado del shell de sitios no se rompa. El aviso al asesor lo da la base al registrar la captación.
 *
 * Tope por sitio (HPY-195, DISENO D7): la base rechaza la solicitud número 11 de un sitio en una hora (o
 * la 51 en un día) con `PT429`; aquí se responde 429.
 *
 * HPY-195 (IMPL-CBF-2; owner, entrada 111): el lead de compra o renta trae en el mismo POST el aviso de privacidad y el consentimiento
 * expreso de Homepty.com y, opcionales, los canales por los que autoriza que el asesor del sitio le escriba (`consentimiento`, como la
 * captación; el shell manda su casilla como `consent.version`). CBF lo valida (si no es un sí a un aviso conocido, 400 y nada se escribe) y la
 * base guarda el recibo en el lead con la hora de CBF. El lead, sus documentos y las autorizaciones de su formulario se escriben en UNA
 * llamada (`cbf_registrar_lead`): o queda todo o nada, sin borrados de compensación.
 * Headers requeridos:
 * - Authorization: Bearer <cbf_api_key>
 */
export async function POST(request: NextRequest) {
  // 1. Autenticar la solicitud utilizando el middleware por API Key del satélite
  const authResult = await authMiddleware(request);
  if (authResult instanceof NextResponse) {
    return authResult; // Retorna error de autenticación 401
  }

  const { userId, siteId, organizationId } = authResult;

  try {
    const body = await request.json();

    const {
      is_demo,
      lead_kind,
      nombre_completo,
      email,
      telefono,
      tipo_operacion,
      tipo_propiedad, // string (e.g. "casa", "departamento")
      num_habitaciones,
      num_banos,
      num_estacionamientos,
      metros_cuadrados_max,
      estados_deseados,
      ciudades_deseadas,
      zonas_especificas,
      estilo_vida_descripcion,
      presupuesto_min,
      presupuesto_max,
      metodo_pago,
      tiene_precalificacion_crediticia,
      institucion_crediticia,
      uso_destino,
      detalles_uso,
      documentos_disponibles,
      documentos_urls, // sitios anteriores: URLs que el propio sitio subió a Storage
      documentos, // { <documento>: <ruta> } subidos con permiso de CBF (POST /api/cbf/uploads)
      cita_virtual_solicitada,
      cita_virtual_fecha_hora,
      // consentimiento { aviso_version, acepta_aviso, canales } (los sitios) o consent { version } (el shell): ver consentimientoDeUnLead.
      id_propiedad, // HPY-205: la propiedad o unidad seleccionada, si el lead nace de una ficha
    } = body;

    // Validar campos básicos indispensables
    if (!nombre_completo || !email || !telefono) {
      return NextResponse.json(
        { error: "Faltan datos personales obligatorios (nombre_completo, email, telefono)" },
        { status: 400 }
      );
    }

    if (lead_kind === "seller") {
      // HPY-205: una captación no nace de una ficha publicada (se conserva la respuesta de antes).
      const idPropiedadSeller = leerIdPropiedad(id_propiedad);
      if (idPropiedadSeller === null) {
        return NextResponse.json({ error: "id_propiedad inválido" }, { status: 400 });
      }
      if (idPropiedadSeller !== undefined) {
        return NextResponse.json(
          { error: "La captación de propietarios no se liga a una ficha publicada" },
          { status: 400 }
        );
      }
      // Una captación avisa al asesor y despierta a su agente: no hay captación «de demostración».
      if (is_demo) {
        return NextResponse.json({ error: "Una captación de propietario no se registra como demostración" }, { status: 400 });
      }
      // Los documentos de un propietario se suben con permiso de CBF para la captación (`seller_document`) y se
      // registran en `POST /api/cbf/seller-inquiries`; uno de lead (`documentos-leads`) no se puede ligar a ella.
      const conDocumentos = [documentos, documentos_urls].some(
        (valor) => valor && typeof valor === "object" && Object.keys(valor).length > 0
      );
      if (conDocumentos) {
        return NextResponse.json(
          { error: "Los documentos de una captación se suben para la captación y se envían a POST /api/cbf/seller-inquiries" },
          { status: 400 }
        );
      }
      const registrada = await registrarCaptacionDelSitio(
        cuerpoDeCaptacionDesdeLead(body, tipoPropiedadDeTexto(tipo_propiedad)),
        { userId, siteId, organizationId }
      );
      if (!registrada.ok) {
        return NextResponse.json({ error: registrada.error }, { status: registrada.status });
      }
      return NextResponse.json(
        {
          success: true,
          message: "Captación de propietario registrada",
          data: {
            id: registrada.id,
            nombre_contacto: registrada.fila.nombre_completo,
            correo_contacto: registrada.fila.email,
          },
        },
        { status: 201 }
      );
    }

    // El aviso y el consentimiento del embudo, en el mismo POST: si vienen y no son un sí a un aviso conocido, nada se escribe.
    const consentimiento = leerConsentimiento(consentimientoDeUnLead(body));
    if (!consentimiento.ok) {
      return NextResponse.json({ error: consentimiento.error }, { status: 400 });
    }
    const ahora = new Date();

    // Documentos subidos con permiso de CBF: sólo rutas emitidas para ESTE sitio y que ya existan.
    const documentosSubidos = leerDocumentosDelLead(documentos, siteId);
    if (!documentosSubidos.ok) {
      return NextResponse.json({ error: documentosSubidos.error }, { status: 400 });
    }
    if (documentosSubidos.documentos.length) {
      const verificados = await verificarArchivosSubidos("documentos-leads", documentosSubidos.documentos.map((d) => d.ruta));
      if (!verificados.ok) return NextResponse.json({ error: verificados.error }, { status: verificados.status });
    }
    if (documentos_urls && typeof documentos_urls === "object" && Object.values(documentos_urls).some((url) => apuntaARutaDeSitio(url, supabaseUrl))) {
      return NextResponse.json({ error: "Los archivos subidos con permiso de CBF se registran en documentos, no en documentos_urls" }, { status: 400 });
    }

    // HPY-205 — La referencia del inmueble viaja al CRM. Sólo vale una propiedad del inventario
    // de ESTE sitio (mismo alcance que GET /api/cbf/properties): un sitio no puede ligar su lead
    // a la ficha de otro. La captación de propietarios es otro flujo: no nace de una ficha.
    const idPropiedad = leerIdPropiedad(id_propiedad);
    if (idPropiedad === null) {
      return NextResponse.json({ error: "id_propiedad inválido" }, { status: 400 });
    }
    let propiedad: { id: number; id_tipo_accion: number | null } | null = null;
    if (idPropiedad !== undefined) {
      const { data, error } = await supabase
        .from("propiedades")
        .select("id, id_tipo_accion")
        .eq("id", idPropiedad)
        .in("id_usuario", await getInventoryUserIds(authResult))
        .neq("status", "eliminado")
        .maybeSingle();
      if (error) {
        return NextResponse.json({ error: "No se pudo verificar la propiedad" }, { status: 503 });
      }
      if (!data) {
        return NextResponse.json({ error: "Propiedad no encontrada en el inventario de este sitio" }, { status: 404 });
      }
      propiedad = data;
      // `solicitudes.id_accion_propiedad` tiene FK a `accionespropiedades`; `propiedades.id_tipo_accion`
      // no. Una operación fuera del catálogo queda desconocida en vez de tumbar el insert y perder el lead.
      if (data.id_tipo_accion != null) {
        const { data: enCatalogo, error: catalogoError } = await supabase
          .from("accionespropiedades")
          .select("id_accion_propiedad")
          .eq("id_accion_propiedad", data.id_tipo_accion)
          .maybeSingle();
        if (catalogoError) {
          return NextResponse.json({ error: "No se pudo verificar la operación de la propiedad" }, { status: 503 });
        }
        if (!enCatalogo) propiedad = { ...data, id_tipo_accion: null };
      }
    }

    // 2. Tres datos que no se mezclan, cada uno en su columna: la unidad seleccionada
    // (`id_propiedad`), la operación que esa unidad publica al momento del lead
    // (`id_accion_propiedad`, sin colapsar Aportación ni Inversión a compra) y la intención que
    // declaró el interesado (`site_intent`, y su proyección al enum legacy `tipo_operacion`). La
    // Suite los muestra desde esas columnas. Ver lib/lead-operation.ts.
    const operacion = resolverOperacionDelLead({
      leadKind: lead_kind,
      propiedad,
      tipoOperacionDelFormulario: tipo_operacion,
    });
    const mappedTipoOperacion = operacion.tipoOperacionLegacy;
    const siteIntent = operacion.siteIntent;

    // 3. Mapear tipo_propiedad string a tipo_propiedad_id (número); Casa por defecto en un lead de compra o renta.
    const tipoPropiedadId = tipoPropiedadDeTexto(tipo_propiedad) ?? 1;

    // 4. Buscar y mapear el ID del Estado y de la Ciudad en la base de datos
    let finalEstadoId = 7; // CDMX por defecto
    let finalCiudadId = 19; // CDMX por defecto

    const selectedStateName = Array.isArray(estados_deseados) && estados_deseados.length > 0 
      ? estados_deseados[0] 
      : null;
    const selectedCityName = Array.isArray(ciudades_deseadas) && ciudades_deseadas.length > 0
      ? ciudades_deseadas[0]
      : null;

    if (selectedStateName) {
      // Buscar en tabla de estados en Supabase
      const { data: estadoData } = await supabase
        .from("estados")
        .select("id_estado")
        .ilike("nombre_estado", selectedStateName)
        .maybeSingle();
      if (estadoData) {
        finalEstadoId = estadoData.id_estado;
      }
    }

    if (selectedCityName) {
      // Buscar en tabla de ciudades en cascada para el estado resuelto
      const { data: ciudadData } = await supabase
        .from("ciudades")
        .select("id_ciudad")
        .eq("id_estado", finalEstadoId)
        .ilike("nombre_ciudad", selectedCityName)
        .maybeSingle();
      if (ciudadData) {
        finalCiudadId = ciudadData.id_ciudad;
      } else {
        // Buscar de forma general en ciudades si no coincidió por estado
        const { data: anyCiudad } = await supabase
          .from("ciudades")
          .select("id_ciudad, id_estado")
          .ilike("nombre_ciudad", selectedCityName)
          .limit(1)
          .maybeSingle();
        if (anyCiudad) {
          finalCiudadId = anyCiudad.id_ciudad;
          if (!selectedStateName) {
            finalEstadoId = anyCiudad.id_estado;
          }
        }
      }
    }

    // Si no se pudo mapear una ubicación de la solicitud, resolvemos los valores por defecto del perfil del asesor
    if (!selectedStateName) {
      const { data: userProfile } = await supabase
        .from("usuarios")
        .select("id_estado, id_ciudad")
        .eq("id", userId)
        .maybeSingle();
      
      if (userProfile?.id_estado) finalEstadoId = userProfile.id_estado;
      if (userProfile?.id_ciudad) finalCiudadId = userProfile.id_ciudad;
    }

    // 5. Formatear y compilar detalles_adicionales de forma enriquecida
    const metodosPagoStr = Array.isArray(metodo_pago) ? metodo_pago.join(", ") : metodo_pago || "No especificado";
    const docsStr = Array.isArray(documentos_disponibles) ? documentos_disponibles.join(", ") : "Ninguno seleccionado";
    const precalifStr = tiene_precalificacion_crediticia ? `Sí (${institucion_crediticia || "No especificada"})` : "No";

    let citaVirtualStr = "No solicitada";
    if (cita_virtual_solicitada && cita_virtual_fecha_hora) {
      citaVirtualStr = `Solicitada para el día/hora: ${cita_virtual_fecha_hora}`;
    }

    // Mapear URLs de documentos para mostrarlas como enlaces individuales. Las de los sitios
    // anteriores llegan tal cual; las subidas con permiso de CBF se guardan como referencia al objeto
    // (la Suite firma el enlace al abrirlo; ver lib/site-files.ts).
    const enlacesDocumentos: Record<string, unknown> = {
      ...(documentos_urls && typeof documentos_urls === "object" ? documentos_urls : {}),
      ...Object.fromEntries(
        documentosSubidos.documentos.map((d) => [d.clave, referenciaDelArchivo(supabaseUrl, "documentos-leads", d.ruta)])
      ),
    };
    let docsUrlsStr = "Ninguno cargado en expediente";
    const entries = Object.entries(enlacesDocumentos);
    if (entries.length > 0) {
      const labelsMap: Record<string, string> = {
        identificacion: "Identificación Oficial (INE)",
        comprobante_ingresos: "Comprobante de Ingresos",
        estados_cuenta: "Estados de Cuenta",
        comprobante_domicilio: "Comprobante de Domicilio",
        carta_recomendacion: "Carta de Recomendación Bancaria",
        otros: "Otros Documentos"
      };
      docsUrlsStr = entries
        .map(([key, url]) => `• ${labelsMap[key] || key}: ${url}`)
        .join("\n");
    }

    // Registro de consentimiento (evidencia LFPDPPP): lo guarda la base en sus columnas; aquí, lo que lee el asesor, con la hora de CBF.
    const consentStr = textoDelConsentimiento(consentimiento.consentimiento, ahora);

    const demoPrefix = is_demo ? "[DEMO] " : "";
    const detallesAdicionalesText = `${demoPrefix}[Embudo de 6 Pasos - Sitio Satélite]
USO Y DESTINO:
• Uso principal: ${uso_destino || "No especificado"}
• Detalles del uso: ${detalles_uso || "Ninguno"}

FINANCIAMIENTO:
• Métodos de pago preferidos: ${metodosPagoStr}
• Precalificación hipotecaria: ${precalifStr}

CITA VIRTUAL:
• Cita virtual: ${citaVirtualStr}

EXPEDIENTE DISPONIBLE (CLIENTE):
• Documentación lista: ${docsStr}

ENLACES A DOCUMENTOS (CARGADOS EN STORAGE):
${docsUrlsStr}

CONSENTIMIENTO:
• ${consentStr}`;

    // 6. El lead, sus documentos y las autorizaciones de su formulario, en una llamada (`cbf_registrar_lead`). El estado (`nueva`) y el tipo
    // de solicitante (`lead`) los pone la base.
    const correoContacto = email.toLowerCase().trim();
    const { data: leadId, error: insertError } = await supabase.rpc("cbf_registrar_lead", {
      p_solicitud: {
        usuario_id: userId,
        nombre_contacto: nombre_completo,
        correo_contacto: correoContacto,
        telefono_contacto: telefono,
        tipo_operacion: mappedTipoOperacion,
        id_accion_propiedad: operacion.idAccionPropiedad,
        id_propiedad: propiedad?.id ?? null,
        tipo_propiedad_id: tipoPropiedadId,
        habitaciones: num_habitaciones ? parseInt(num_habitaciones) : null,
        banos: num_banos != null ? Math.round(parseFloat(num_banos)) : null,
        estacionamientos: num_estacionamientos ? parseInt(num_estacionamientos) : null,
        metros_cuadrados: metros_cuadrados_max ? Math.round(parseFloat(metros_cuadrados_max)) : null,
        id_estado: finalEstadoId,
        id_ciudad: finalCiudadId,
        zona: zonas_especificas || null,
        comentarios: estilo_vida_descripcion || "Solicitud de búsqueda inteligente de 6 pasos.",
        detalles_adicionales: detallesAdicionalesText,
        presupuesto_min: presupuesto_min ? Math.round(parseFloat(String(presupuesto_min).replace(/,/g, ""))) : 0,
        presupuesto_max: presupuesto_max ? Math.round(parseFloat(String(presupuesto_max).replace(/,/g, ""))) : 0,
        organization_id: organizationId,
        source_site_id: siteId,
        site_intent: siteIntent,
        origen: "cbf_satellite_funnel",
        ...columnasDelAviso(consentimiento.consentimiento, ahora),
      },
      // HPY-216 — la referencia de cada documento de este sitio (la tabla que el estatuto de borrado de la Suite extrae del día 30 al 90 y
      // purga el día 90). Ver lib/site-files.ts.
      p_documentos: referenciasDeDocumentos(supabaseUrl, siteId, documentosSubidos.documentos)
        .map(({ tipo_documento, file_url }) => ({ tipo_documento, file_url })),
    });

    if (insertError?.code === "PT429") {
      return NextResponse.json({ error: MENSAJE_DEL_TOPE }, { status: 429 });
    }
    if (insertError || leadId === null || leadId === undefined) {
      console.error("Error registrando solicitud de lead — code:", insertError?.code);
      return NextResponse.json({ error: "No fue posible registrar la solicitud: vuelve a enviarla" }, { status: 500 });
    }

    // 7. Insertar notificación para alertas en tiempo real en el CRM (omitir en modo demo)
    if (is_demo) {
      return NextResponse.json(
        { success: true, message: "Lead demo registrado (sin notificación al asesor)", data: { id: leadId } },
        { status: 201 }
      );
    }

    const { error: notifError } = await supabase
      .from("notifications")
      .insert({
        user_id: userId,
        type: "nueva_solicitud",
        title: "Búsqueda Inteligente Recibida",
        body: `${nombre_completo} completó el embudo calificado de 6 pasos en tu sitio satélite.`,
        // `notifications.entity_id` es uuid y el id de una solicitud es un número: con él la notificación no se guardaba nunca
        // (0 avisos de los leads de sitio en producción, 2026-12-08). La campana lleva `solicitud` a /requests sin id; el id va en metadata.
        entity_type: "solicitud",
        metadata: {
          solicitud_id: leadId,
          tipo_operacion: mappedTipoOperacion,
          id_accion_propiedad: operacion.idAccionPropiedad,
          id_propiedad: propiedad?.id ?? null,
          operacion_publicada: operacion.idAccionPublicada,
          intencion_declarada: operacion.intencionDeclarada,
          source: "cbf_satellite_funnel",
          source_site_id: siteId,
          organization_id: organizationId,
          site_intent: siteIntent,
        },
        read: false,
      });

    if (notifError) {
      console.warn("Error al inyectar notificación en CRM (no-bloqueante):", notifError);
    }

    return NextResponse.json(
      {
        success: true,
        message: "Lead calificado registrado exitosamente en el CRM",
        data: {
          id: leadId,
          nombre_contacto: nombre_completo,
          correo_contacto: correoContacto,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Error inesperado en route de leads:", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
