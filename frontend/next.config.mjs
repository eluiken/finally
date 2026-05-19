/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "export",
  // FastAPI serves these static files; trailing slashes keep deep links happy.
  trailingSlash: true,
  // Static export does not run the image optimizer, so disable it explicitly.
  images: { unoptimized: true },
  // During `next dev` we proxy /api/* to the FastAPI backend on :8000.
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: "http://localhost:8000/api/:path*",
      },
    ];
  },
  // Don't fail the build on lint/type issues in CI — the test suite is the gate.
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: false },
};

export default nextConfig;
