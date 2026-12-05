import { createClient } from "@supabase/supabase-js";
import { readFaceSample } from "../../../../features/orientation/face-analysis";
import { validateAdaptiveReference } from "../../../../features/reference/adaptive-reference";
import { detectPublicationImage, InvalidPublicationImage } from "../../../../lib/mediapipe/publication-image-pose";
import { getSupabaseServerClient } from "../../../../lib/supabase/server";

export const maxDuration = 30;

const filename = /^[0-9]{13}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/;
const headers = { "Cache-Control": "private, no-store" };

function reply(status: number, code: string, message?: string) {
  return Response.json({ ok: status === 200, code, message }, { status, headers });
}

export async function POST(request: Request) {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return reply(401, "sign_in_required");

  const params = new URL(request.url).searchParams;
  const action = params.get("action") ?? "validate";
  if (action !== "validate" && action !== "publish" && action !== "withdraw" && action !== "status") {
    return reply(400, "invalid_action");
  }
  const source = params.get("source");
  const name = params.get("name");
  if (source !== "capture" && source !== "import") return reply(400, "invalid_source");
  const prefix = source === "capture" ? "photo-" : "reference-";
  if (!name?.startsWith(prefix) || !filename.test(name.slice(prefix.length))) return reply(400, "invalid_source");

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key?.startsWith("sb_publishable_")) return reply(503, "validation_unavailable");
  if (action !== "validate" && (
    process.env.NEXT_PUBLIC_CHALKAK_DEV_PUBLICATION !== "1"
    || process.env.CHALKAK_DEV_PUBLICATION_PROJECT_URL?.trim() !== url
  )) return reply(403, "publication_disabled");
  const publisher = action === "publish" ? getSupabaseServerClient() : undefined;
  if (action === "publish" && !publisher) return reply(503, "publication_unavailable");

  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]);
  try {
    // Use the member's session and the same owner-only Storage policies as the photo library.
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: {
        headers: { Authorization: `Bearer ${token}` },
        fetch: (input, init) => fetch(input, { ...init, signal }),
      },
    });
    const { data: { user }, error: authError } = await client.auth.getUser(token);
    if (authError?.status && authError.status >= 500) return reply(503, "validation_unavailable");
    if (authError || !user) return reply(401, "sign_in_required");

    const bucketId = source === "capture" ? "capture-photos" : "personal-references";
    if (action === "status" || action === "withdraw") {
      const rpc = action === "status" ? "get_owned_reference_publication" : "withdraw_owned_reference";
      const { data, error } = await client.rpc(rpc, { p_bucket: bucketId, p_name: name }).abortSignal(signal);
      if (error) return reply(503, "publication_unavailable");
      return Response.json({ ok: true, published: action === "status" && data === true }, { headers });
    }

    const limit = source === "capture" ? 10 * 1024 * 1024 : 3 * 1024 * 1024;
    const bucket = client.storage.from(bucketId);
    const path = `${user.id}/${name}`;
    const { data: original, error: infoError } = await bucket.info(path);
    if (!original) return reply(isMissing(infoError?.statusCode) ? 404 : 503, "original_unavailable");
    if (!original.id || !original.version || !original.size || original.size > limit || original.contentType !== "image/jpeg") {
      return reply(422, "invalid_image");
    }
    let expectedGeneration: number | undefined;
    if (publisher) {
      const { data, error } = await publisher.rpc("get_reference_withdrawal_generation", {
        p_owner: user.id,
        p_object_id: original.id,
      }).abortSignal(signal);
      if (error || typeof data !== "number" || !Number.isSafeInteger(data) || data < 0) {
        return reply(503, "publication_unavailable");
      }
      expectedGeneration = data;
    }

    const { data: blob, error: downloadError } = await bucket.download(path, { versionId: original.version }, { cache: "no-store", signal });
    if (!blob) return reply(isMissing(downloadError?.statusCode) ? 404 : 503, "original_unavailable");
    if (blob.size !== original.size || blob.type !== "image/jpeg") return reply(409, "original_changed");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return reply(422, "invalid_image");

    const { width, height, landmarks, worldLandmarks, faceLandmarks, faceBlendshapes } =
      await detectPublicationImage(bytes, signal);
    const frame = { width, height };
    const count = faceLandmarks.length;
    const sample = count === 1 ? readFaceSample(faceLandmarks[0], faceBlendshapes[0], frame) : undefined;
    const result = validateAdaptiveReference(original.id, "publication-adaptive-2", frame, landmarks, worldLandmarks, { count, sample });
    if (!result.ok) return reply(422, result.reason, result.message);

    const { data: current, error: recheckError } = await bucket.info(path);
    if (recheckError && !isMissing(recheckError.statusCode)) return reply(503, "original_unavailable");
    if (current?.id !== original.id || current.version !== original.version || current.etag !== original.etag) {
      return reply(409, "original_changed");
    }
    if (publisher) {
      const { data, error } = await publisher.rpc("publish_validated_reference", {
        p_owner: user.id,
        p_bucket: bucketId,
        p_name: name,
        p_object_id: original.id,
        p_version: original.version,
        p_expected_generation: expectedGeneration,
      }).abortSignal(signal);
      if (error?.code === "40001" || error?.code === "P0002") return reply(409, "original_changed");
      if (error || typeof data !== "string") return reply(503, "publication_unavailable");
      return Response.json({ ok: true, published: true }, { headers });
    }
    return reply(200, "validated");
  } catch (error) {
    if (error instanceof InvalidPublicationImage) return reply(422, "invalid_image");
    return reply(503, "validation_unavailable");
  }
}

function isMissing(status?: string) {
  return status === "400" || status === "403" || status === "404";
}
