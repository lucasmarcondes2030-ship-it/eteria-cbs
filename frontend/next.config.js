/** @type {import('next').NextConfig} */
const nextConfig = {
  // Exportado como site estático e servido pelo FastAPI na mesma origem da API.
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  // Em desenvolvimento, o Next encaminha /api para o FastAPI local.
  ...(process.env.NODE_ENV === "development" && {
    async rewrites() {
      return [
        { source: "/api/:path*", destination: "http://localhost:10000/api/:path*" },
        { source: "/health", destination: "http://localhost:10000/health" },
      ];
    },
  }),
};

module.exports = nextConfig;
