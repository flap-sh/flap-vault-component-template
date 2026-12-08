import { fileURLToPath } from "node:url";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async redirects() {
    return [{ source: "/flap-taipei-drive", destination: "/flap-streets", permanent: true }];
  },
  webpack(config, { dev }) {
    const useLocalCanary = dev && process.env.FLAP_PREVIEW_INSTALLED_RUNTIME === "1";
    const canaryAliases = useLocalCanary ? {
      "@/src/sdk$": fileURLToPath(import.meta.resolve("@flapsdk/vault-runtime/sdk")),
      "@/src/ui$": fileURLToPath(import.meta.resolve("@flapsdk/vault-runtime/ui")),
    } : {};
    config.resolve.alias = {
      ...config.resolve.alias,
      ...canaryAliases,
      "@react-native-async-storage/async-storage": false,
      "pino-pretty": false,
    };
    config.module.rules.push({
      test: /\.(mp3|wav|ogg|m4a|aac)$/i,
      type: "asset/resource",
      generator: {
        filename: "static/media/[name].[contenthash][ext]",
      },
    });
    config.module.rules.push({
      test: /\.(glsl|vert|frag)$/i,
      type: "asset/source",
    });
    config.module.rules.push({
      test: /\.(glb|gltf|bin|ktx2|basis|hdr|exr|ttf|otf|woff2?|wasm)$/i,
      type: "asset/resource",
      generator: {
        filename: "static/media/[name].[contenthash][ext]",
      },
    });
    return config;
  },
  images: {
    dangerouslyAllowSVG: true,
    contentDispositionType: "attachment",
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**",
      },
    ],
  },
};

export default nextConfig;
