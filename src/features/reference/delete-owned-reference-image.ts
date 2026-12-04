import { getSupabaseBrowserClient } from "../../lib/supabase/browser";

export async function deleteOwnedReferenceImage(
  ownerId: string,
  bucketId: "capture-photos" | "personal-references",
  name: string,
) {
  const client = getSupabaseBrowserClient();
  const session = (await client?.auth.getSession())?.data.session;
  if (!client || session?.user.id !== ownerId) throw new Error("Reference image account changed");

  const authorize = `Bearer ${session.access_token}`;
  const storage = client.storage.from(bucketId);
  const path = `${ownerId}/${name}`;
  const { data: original, error: infoError } = await storage.info(path);
  if (!original?.id) {
    if (infoError?.statusCode === "404") return;
    throw infoError ?? new Error("Reference image identity unavailable");
  }

  const params = { p_bucket: bucketId, p_name: name, p_object_id: original.id };
  const { error: prepareError } = await client.rpc("prepare_reference_deletion", params)
    .setHeader("Authorization", authorize);
  // A pre-catalog database has no published entries to withdraw.
  if (prepareError && prepareError.code !== "PGRST202") throw prepareError;

  const { error } = await storage.remove([path]);
  if (error) {
    // A failed response can arrive after Storage has already deleted the original.
    const { data: current, error: checkError } = await storage.info(path);
    if (checkError ? checkError.statusCode !== "404" : !current || current.id === original.id) {
      throw error;
    }
  }

  // Read access already depends on the live Storage object. Cleanup only removes stale database rows.
  await client.rpc("reconcile_deleted_reference", params)
    .setHeader("Authorization", authorize);
}
