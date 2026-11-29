import { isShareToken } from "@/features/sharing/share-token";
import { getSupabaseServerClient } from "@/lib/supabase/server";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};

function empty(status: number) {
  return new Response(null, { status, headers });
}

export async function GET(request: Request, { params }: RouteContext<"/api/share/[token]">) {
  const { token } = await params;
  if (!isShareToken(token)) return empty(404);

  try {
    const client = getSupabaseServerClient();
    if (!client) return empty(503);

    const lookup = () => client.rpc("resolve_capture_photo_share", { p_token: token }).abortSignal(request.signal);
    const { data: path, error } = await lookup();
    if (error) return empty(503);
    if (typeof path !== "string" || path.length === 0) return empty(404);

    const { data: photo, error: downloadError } = await client.storage
      .from("capture-photos")
      .download(path, {}, { cache: "no-store", signal: request.signal });
    if (downloadError || !photo) return empty(404);

    // A revocation or delete during the download must not publish those bytes.
    const { data: currentPath, error: recheckError } = await lookup();
    if (recheckError) return empty(503);
    if (currentPath !== path) return empty(404);

    return new Response(photo, {
      headers: {
        ...headers,
        "Content-Type": "image/jpeg",
        "Content-Disposition": 'inline; filename="chal-kak-photo.jpg"',
      },
    });
  } catch {
    return empty(503);
  }
}
