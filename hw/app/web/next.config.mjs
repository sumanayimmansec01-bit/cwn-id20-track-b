// pg และ sharp เป็น native/Node package ใช้จาก node_modules ตรง ๆ ไม่ bundle
const nextConfig = {
  serverExternalPackages: ['pg', 'sharp'],
  poweredByHeader: false,
};

export default nextConfig;
