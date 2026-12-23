/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    // Hardening 23/12/26 : l'app n'utilise nulle part le composant <Image />
    // de next/image (vérifié — seul un <img> natif est utilisé, cf.
    // TQLogo.tsx). La route /_next/image reste pourtant active par défaut et
    // joignable par n'importe qui, alors qu'elle n'apporte aucun bénéfice
    // ici. Plusieurs CVE critiques ont touché l'optimiseur d'image Next.js
    // en 2026 (RCE non authentifiée via AVIF/SVG, GHSA-2xp9-vwfh-vxw4 et
    // GHSA-2464-fhr4-w9xw) ; Next 14.2.x n'a pas reçu de patch (seules les
    // branches 15.x/16.x ont été corrigées). Vercel a mitigé l'AVIF au
    // niveau plateforme pour les apps hébergées chez eux, mais pas le reste.
    // On désactive donc complètement l'optimiseur : impact fonctionnel nul
    // (remotePatterns n'était utile qu'à <Image />) et ferme la surface
    // d'attaque sans attendre une migration Next 15.
    unoptimized: true,
  },
};

module.exports = nextConfig;
