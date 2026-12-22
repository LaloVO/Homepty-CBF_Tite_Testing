import { NextResponse } from "next/server";
import { hasInternalCredential } from "@/lib/internal-auth";
import { BUCKET_DEL_FORMULARIO, esRutaDeLaOrden } from "@/lib/personaliza";
import { cuentaDelSitioEliminada } from "@/lib/site-owner";
import { supabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/** Lo que dura cada enlace a un archivo del formulario: lo justo para que el factory lo descargue. */
const SEGUNDOS_DE_CADA_ENLACE = 60 * 60;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ orderId: string }> },
) {
  if (!hasInternalCredential(request, "CBF_FACTORY_READ_KEY")) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const { orderId } = await params;
  // Hay dos llaves entre site_orders y project_intakes (site_orders.project_intake_id y project_intakes.site_order_id): sin decir cuál,
  // PostgREST responde PGRST201 y esta ruta daba 500 a toda orden. El intake de la orden es el que ella apunta (lo fijan la Suite y
  // site_intake_submit), así que se embebe por site_orders_project_intake_fkey.
  const { data: order, error } = await supabase
    .from("site_orders")
    .select(`
      id, purchaser_user_id, subject_type, subject_id, requested_organization_name,
      required_plan_id, amount_mxn_cents, currency, visual_reference_slugs,
      payment_status, fulfillment_status, factory_slug, created_at,
      site_setup_offers (id, version, price_mxn_cents),
      project_intakes!site_orders_project_intake_fkey (
        id, project_type, company_name, website, instagram, logo_url, brand_colors,
        reference_urls, business_info, vision_brief, source, created_at
      )
    `)
    .eq("id", orderId)
    .maybeSingle();

  if (error) return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  if (!order) return NextResponse.json({ ok: false, error: "order_not_found" }, { status: 404 });
  // HPY-216 (lo que alguien borró deja de usarse): la orden de una cuenta en eliminación responde como una que no existe, antes de decir
  // nada más de ella: ni su intake (contacto, visión, marca) ni enlaces a los archivos privados de su formulario. La Suite ya cierra su
  // enlace del formulario, y su sitio tampoco se sirve. Si la base no lo puede decir, no se entrega (falla cerrado, como sitioDeCuentaViva).
  let eliminada: boolean;
  try {
    eliminada = await cuentaDelSitioEliminada(order.purchaser_user_id);
  } catch (errorDeLaCuenta) {
    console.error("[CBF/factory] No se pudo saber si la cuenta de la orden está en eliminación:", (errorDeLaCuenta as Error).message);
    return NextResponse.json({ ok: false, error: "account_status_unavailable" }, { status: 503 });
  }
  if (eliminada) return NextResponse.json({ ok: false, error: "order_not_found" }, { status: 404 });
  if (!["paid", "comped"].includes(order.payment_status)) {
    return NextResponse.json({ ok: false, error: "order_not_paid" }, { status: 409 });
  }
  const intake = order.project_intakes as unknown as { logo_url: string | null; reference_urls: unknown } | null;
  if (!intake || !["ready_for_factory", "designing"].includes(order.fulfillment_status)) {
    return NextResponse.json({ ok: false, error: "order_not_ready_for_factory" }, { status: 409 });
  }

  // HPY-224: el formulario de sites.homepty.com/personaliza guarda el logo y los archivos de referencia como rutas del bucket privado
  // site-intake-assets (`<orden>/<archivo>`), no como URL. El factory recibe un enlace firmado de cada uno, y sólo de los de ESTA orden.
  const referencias = Array.isArray(intake.reference_urls) ? intake.reference_urls : [];
  const archivos = [
    ...(esRutaDeLaOrden(intake.logo_url, order.id) ? [{ path: intake.logo_url, kind: "logo" as const }] : []),
    ...referencias.filter((ruta): ruta is string => esRutaDeLaOrden(ruta, order.id)).map((path) => ({ path, kind: "reference" as const })),
  ];
  let intake_files: Array<{ path: string; kind: "logo" | "reference"; signed_url: string; expires_in: number }> = [];
  if (archivos.length > 0) {
    const { data: firmados, error: errorAlFirmar } = await supabase.storage
      .from(BUCKET_DEL_FORMULARIO)
      .createSignedUrls(archivos.map((a) => a.path), SEGUNDOS_DE_CADA_ENLACE);
    const porRuta = new Map((firmados ?? []).filter((f) => f.signedUrl && !f.error).map((f) => [f.path, f.signedUrl]));
    if (errorAlFirmar || archivos.some((a) => !porRuta.has(a.path))) {
      console.error("[CBF/factory] No se pudieron firmar los archivos del formulario de la orden");
      return NextResponse.json({ ok: false, error: "intake_files_unavailable" }, { status: 503 });
    }
    intake_files = archivos.map((a) => ({ ...a, signed_url: porRuta.get(a.path) as string, expires_in: SEGUNDOS_DE_CADA_ENLACE }));
  }

  return NextResponse.json({
    schema_version: "1.0",
    order: {
      id: order.id,
      purchaser_user_id: order.purchaser_user_id,
      subject: { type: order.subject_type, id: order.subject_id },
      requested_organization_name: order.requested_organization_name,
      required_plan_id: order.required_plan_id,
      visual_reference_slugs: order.visual_reference_slugs ?? [],
      payment_status: order.payment_status,
      fulfillment_status: order.fulfillment_status,
      factory_slug: order.factory_slug,
      created_at: order.created_at,
    },
    intake,
    intake_files,
    offer: order.site_setup_offers,
    provenance: {
      source: "homepty_new",
      imported_via: "homepty-cbf",
      references_are_inspiration_only: true,
      code_reuse_allowed: false,
    },
  });
}
