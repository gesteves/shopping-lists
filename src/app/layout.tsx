import type { Metadata, Viewport } from "next";
import { copy, locale } from "@/copy";
import "./globals.css";
import { HydrationMarker } from "./hydrated";
import { WebAwesome } from "./web-awesome";

export const metadata: Metadata = {
  title: copy.app.name,
  description: copy.app.description,
  // The app is private: search engines must not index or follow it (#83).
  robots: { index: false, follow: false },
  // Open as a standalone app from the iOS Home Screen. The installed app
  // does not use theme-color for the status bar. "black-translucent" makes
  // the bar transparent: the header (with the safe-area inset) shows under
  // it, thus the bar has the color of the page in both schemes. The text of
  // the bar is always white (owner's choice: hard to read on the light
  // theme). iOS reads this when the app is added to the Home Screen.
  appleWebApp: {
    capable: true,
    title: copy.app.shortName,
    statusBarStyle: "black-translucent",
  },
};

// The server-rendered <head> must have the color scheme: never set it with
// JavaScript. The theme colors are the canvas colors in globals.css.
export const viewport: Viewport = {
  colorScheme: "light dark",
  // Use the full screen. The shell adds the safe-area insets.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f2f5f0" },
    { media: "(prefers-color-scheme: dark)", color: "#0f1a14" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang={locale} className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-canvas text-ink">
        <WebAwesome />
        {children}
        <HydrationMarker />
      </body>
    </html>
  );
}
