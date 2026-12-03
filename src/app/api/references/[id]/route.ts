import { getSupabaseServerClient } from "@/lib/supabase/server";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const privateBuckets = new Set(["capture-photos", "personal-references"]);
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};

async function imageResponse(request: Request, { params }: RouteContext<"/api/references/[id]">) {
  const { id } = await params;
  const revision = new URL(request.url).searchParams.get("revision");
  const empty = (status: number) => new Response(null, { status, headers });
  if (!uuid.test(id) || !revision || !uuid.test(revision)) return empty(404);

  const client = getSupabaseServerClient();
  if (!client) return empty(503);

  try {
    const lookup = () => client.rpc("resolve_public_reference_image", { p_id: id, p_revision: revision })
      .abortSignal(request.signal)
      .maybeSingle<{ bucket_id: string; object_name: string; storage_object_id: string }>();
    const { data: location, error } = await lookup();
    if (error) return empty(503);
    if (!location || !privateBuckets.has(location.bucket_id)) return empty(404);
    if (request.method === "HEAD") return empty(200);

    const { data: bytes, error: downloadError } = await client.storage.from(location.bucket_id)
      .download(location.object_name, {}, { cache: "no-store", signal: request.signal });
    if (downloadError || !bytes) return empty(downloadError?.statusCode === "404" ? 404 : 503);
    if (bytes.type !== "image/jpeg" || bytes.size < 3) return empty(404);
    const signature = new Uint8Array(await bytes.slice(0, 3).arrayBuffer());
    if (signature[0] !== 0xff || signature[1] !== 0xd8 || signature[2] !== 0xff) return empty(404);

    const { data: current, error: recheckError } = await lookup();
    if (recheckError) return empty(503);
    if (current?.storage_object_id !== location.storage_object_id
      || current.bucket_id !== location.bucket_id || current.object_name !== location.object_name) return empty(404);
    return new Response(bytes, { headers: { ...headers, "Content-Type": "image/jpeg" } });
  } catch {
    return empty(503);
  }
}

export { imageResponse as GET, imageResponse as HEAD };
