import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image (frontend-next/Dockerfile).
  // Docker needs standalone; Vercel uses its own builder.
  output: process.env.VERCEL ? undefined : "standalone",
};

export default nextConfig;
