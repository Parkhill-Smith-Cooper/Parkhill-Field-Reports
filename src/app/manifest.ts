import type { MetadataRoute } from "next";

/**
 * Web app manifest, so CA Field Reports can be added to a phone's home
 * screen. Installing matters on iPhones: Safari is far less likely to evict
 * the on-device photo store of an installed web app.
 *
 * Served without a session (excluded in src/proxy.ts): browsers fetch the
 * manifest without cookies, and it contains nothing sensitive.
 *
 * The icons are placeholders until an official square Parkhill asset exists.
 * PNGs are listed because Android needs 192/512 PNGs (and a maskable one,
 * drawn inside the safe circle) to offer installation; the SVG stays for
 * browsers that prefer it. iOS ignores the manifest's icons and uses the
 * apple-touch-icon set in the CA layout's metadata.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Parkhill Field Reports",
    short_name: "Field Reports",
    description: "Construction administration field observations and reports.",
    // A stable identity, so a later start_url change is not a different app.
    id: "/field-reports",
    start_url: "/field-reports",
    scope: "/",
    display: "standalone",
    // Phones held either way, tablets on a stand, laptops: never lock it.
    orientation: "any",
    background_color: "#ffffff",
    theme_color: "#C8102E",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/ca-app-icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };
}
