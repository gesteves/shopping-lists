import type { MetadataRoute } from "next";
import { copy } from "@/copy";

// The web app manifest. Make the icons again from assets/icon.svg if it
// changes: rsvg-convert -w <size> -h <size> assets/icon.svg -o <file>. The
// artwork stays in the maskable safe zone, thus one source makes both kinds.
// src/app/favicon.ico has the 16, 32, and 48 px PNGs of the same source:
// magick 16.png 32.png 48.png src/app/favicon.ico.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: copy.app.name,
    description: copy.app.manifestDescription,
    short_name: copy.app.shortName,
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    // A manifest has one color only. The layout sets a theme color for each
    // scheme. These are the light canvas colors (globals.css).
    background_color: "#f2f5f0",
    theme_color: "#f2f5f0",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icon-maskable-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
