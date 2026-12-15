import type { NextConfig } from "next";

const config: NextConfig = {
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Keeps Next.js from picking up lockfiles in parent folders.
  turbopack: { root: import.meta.dirname },
};

export default config;
