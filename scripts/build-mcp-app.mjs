// Writes src/server/mcp/generated/view-html.ts (#204): the list view for
// MCP Apps, as one HTML page. The host shows it in a sandboxed frame, thus
// the script and the styles are in the page: the frame loads no file.
// esbuild bundles src/mcp-app/main.tsx and its CSS. The server imports the
// page as a string, thus the standalone build needs no other file.
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { build } from "esbuild";

const OUT = "src/server/mcp/generated/view-html.ts";

// The MCP SDK imports zod as a namespace, thus esbuild keeps all the zod
// locales (more than 250 KiB). The view uses only the English messages:
// each other locale becomes an empty stub.
const onlyEnglishZod = {
  name: "only-english-zod",
  setup(b) {
    b.onLoad(
      { filter: /[\\/]zod[\\/]v4[\\/]locales[\\/][^\\/]+\.js$/ },
      (args) => {
        const file = basename(args.path);
        if (file === "en.js" || file === "index.js") return undefined;
        return {
          contents: "export default function () { return {}; }",
          loader: "js",
        };
      },
    );
  },
};

const result = await build({
  plugins: [onlyEnglishZod],
  entryPoints: ["src/mcp-app/main.tsx"],
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  // No source map: it shows the source to everyone.
  sourcemap: false,
  legalComments: "none",
  define: { "process.env.NODE_ENV": '"production"' },
  outdir: "out",
  write: false,
  logLevel: "warning",
});

const file = (ext) => {
  const found = result.outputFiles.find((f) => f.path.endsWith(ext));
  if (!found) throw new Error(`esbuild gave no ${ext} file`);
  return found.text;
};
// The color-scheme tag stops an opaque backdrop behind the frame on the
// first paint (transparent theming). The text must not close its own
// element.
const js = file(".js").replaceAll("</script", "<\\/script");
const css = file(".css").replaceAll("</style", "<\\/style");

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<script>${js}</script>
</body>
</html>
`;

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(
  OUT,
  `// Made by scripts/build-mcp-app.mjs. Do not edit.\nexport const VIEW_HTML = ${JSON.stringify(html)};\n`,
);
console.log(`Wrote ${OUT} (${Math.round(html.length / 1024)} KiB)`);
