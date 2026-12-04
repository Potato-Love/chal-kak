import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  ...(process.env.CHALKAK_DEV_ORIGIN ? {
    allowedDevOrigins: [process.env.CHALKAK_DEV_ORIGIN],
    devIndicators: false,
  } : {}),
  cacheComponents: true,
  partialPrefetching: true,
  serverExternalPackages: ["playwright-core"],
  outputFileTracingIncludes: {
    "/mediapipe/*": ["./node_modules/@mediapipe/tasks-vision/wasm/*"],
    "/api/references/validate-publication": [
      "./node_modules/playwright-core/**/*",
      "./src/lib/mediapipe/publication-browser.mjs",
      "./src/lib/mediapipe/face-region.mjs",
      "./node_modules/@mediapipe/tasks-vision/vision_bundle.mjs",
      "./node_modules/@mediapipe/tasks-vision/wasm/*",
      "./public/models/pose_landmarker_full.task",
      "./public/models/face_landmarker.task",
    ],
  },
  async headers() {
    return [{
      source: "/share/:token",
      headers: [
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
      ],
    }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
