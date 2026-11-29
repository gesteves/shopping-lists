import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  {
    // UI copy lives in the dictionary (src/copy, #66). These rules find
    // text in JSX, and text in the props that show text.
    files: ["src/app/**/*.tsx", "src/client/**/*.tsx", "src/mcp-app/**/*.tsx"],
    rules: {
      "react/jsx-no-literals": [
        "error",
        { noStrings: false, ignoreProps: true },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "JSXAttribute[name.name=/^(label|placeholder|hint|title|alt|aria-label|confirmLabel)$/] > Literal",
          message: "Put UI text in the dictionary (src/copy).",
        },
        {
          // The same text in braces: label={"Save"}, or a template
          // literal with words in it. A child {"Save"} is text too.
          selector:
            "JSXAttribute[name.name=/^(label|placeholder|hint|title|alt|aria-label|confirmLabel)$/] > JSXExpressionContainer > :matches(Literal[value=/[A-Za-z]/], TemplateLiteral:has(TemplateElement[value.raw=/[A-Za-z]/]))",
          message: "Put UI text in the dictionary (src/copy).",
        },
        {
          selector:
            ":matches(JSXElement, JSXFragment) > JSXExpressionContainer > :matches(Literal[value=/[A-Za-z]/], TemplateLiteral:has(TemplateElement[value.raw=/[A-Za-z]/]))",
          message: "Put UI text in the dictionary (src/copy).",
        },
        {
          // A Web Awesome element sets its own attributes when it upgrades,
          // before React hydrates it. Thus React must not compare them.
          selector:
            "JSXOpeningElement[name.name=/^wa-/]:not(:has(JSXAttribute[name.name='suppressHydrationWarning']))",
          message:
            "Give each wa-* element suppressHydrationWarning: it sets its own attributes before hydration.",
        },
      ],
    },
  },
  {
    // The server writes each line through src/server/log.ts (#147): one
    // format, one level rule, and no personal data.
    files: [
      "src/server/**/*.ts",
      "src/lib/**/*.ts",
      "src/app/api/**/*.ts",
      "src/instrumentation*.ts",
    ],
    ignores: ["src/server/log.ts", "**/*.test.ts"],
    rules: { "no-console": "error" },
  },
  {
    // Each spec gets `test` from e2e/fixtures.ts: it starts the server of
    // the worker and sets `baseURL` (#174).
    files: ["e2e/**/*.spec.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@playwright/test",
              message: "Import test and expect from ./fixtures.",
            },
          ],
        },
      ],
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "playwright-report/**",
    "test-results/**",
    // The service worker build output (scripts/build-sw.mjs).
    "public/sw.js",
    // The MCP Apps view build output (scripts/build-mcp-app.mjs).
    "src/server/mcp/generated/**",
    // Agent files and old worktree copies of the repository.
    ".claude/**",
  ]),
]);

export default eslintConfig;
