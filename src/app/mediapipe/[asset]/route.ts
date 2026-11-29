import { readFile } from "node:fs/promises";
import { join } from "node:path";

const runtimeAsset = /^vision_wasm_(?:nosimd_|module_)?internal\.(?:js|wasm)$/;

export async function GET(_request: Request, { params }: RouteContext<"/mediapipe/[asset]">) {
  const { asset } = await params;
  if (!runtimeAsset.test(asset)) return new Response(null, { status: 404 });

  const bytes = await readFile(join(process.cwd(), "node_modules/@mediapipe/tasks-vision/wasm", asset));
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": asset.endsWith(".wasm") ? "application/wasm" : "text/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
}
