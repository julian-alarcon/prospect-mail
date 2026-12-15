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
    // Preloads and the observer run inside the Outlook page.
    files: ["src/controller/*preload.js", "src/controller/client-injector.js", "public/**/*.js"],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
];
