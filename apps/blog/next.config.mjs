export default {
  images: {
    // No optimizer on Workers yet (see docs/design-doc/20261124_cloudflare_migration).
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "blog-images.dan-dev.me",
      },
    ],
  },
};
