const js = require("@eslint/js");
const globals = require("globals");

module.exports = [
  { ignores: ["dist/", "flatpak/", "node_modules/"] },
  js.configs.recommended,
  {
    files: ["**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: { ...globals.node },
    },
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }],
    },
  },
  {
    files: ["**/*.mjs"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: { ...globals.node } },
  },
  {
    // Preloads, the observer and e2e page.evaluate() callbacks run in the page.
    files: ["src/controller/*preload.js", "src/controller/client-injector.js", "public/**/*.js", "e2e/**/*.js"],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
];
