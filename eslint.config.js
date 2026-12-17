import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// Principle 3.1: user content is never injected as raw HTML.
const NO_RAW_HTML = [
  {
    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
    message: 'Raw HTML is forbidden (Principle 3.1).',
  },
  {
    selector: "MemberExpression[property.name='innerHTML']",
    message: 'Raw HTML is forbidden (Principle 3.1).',
  },
];

// Principle 1 rule 15 and Principle 3.3: SQL only lives in packages/db.
// A keyword then a word, `*` or `(`: "DELETE /v1/me" is a route, not SQL.
const SQL_START = '/^ *(SELECT|INSERT|UPDATE|DELETE|WITH|REPLACE|PRAGMA) +[a-z*(]/i';
const NO_SQL_OUTSIDE_DB = [
  { selector: `Literal[value=${SQL_START}]`, message: 'SQL belongs in packages/db (Principle 1, rule 15).' },
  {
    selector: `TemplateLiteral > TemplateElement[value.raw=${SQL_START}]`,
    message: 'SQL belongs in packages/db (Principle 1, rule 15).',
  },
  {
    selector: "CallExpression[callee.property.name='prepare']",
    message: 'D1 is only reached through packages/db (Principle 1, rule 15).',
  },
];

// ...and only as static text with `?` placeholders.
const NO_SQL_WITH_VALUES = [
  {
    selector: "Property[key.name='sql'] > TemplateLiteral[expressions.length>0]",
    message: 'Build SQL with ? placeholders, never with values in the text (Principle 3.3).',
  },
];

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/.astro/**', '**/.wrangler/**', '**/coverage/**', 'apps/admin/public/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Node scripts run by Pol or by the Actions.
    files: ['scripts/**/*.mjs'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly', URL: 'readonly' } },
  },
  {
    // Classic browser scripts: the theme before the panel paints, and the page Google's window returns to.
    files: ['apps/admin/panel/public/**/*.js'],
    languageOptions: { sourceType: 'script', globals: { window: 'readonly', document: 'readonly', localStorage: 'readonly', location: 'readonly', history: 'readonly', URLSearchParams: 'readonly' } },
    rules: { 'no-empty': ['error', { allowEmptyCatch: true }], '@typescript-eslint/no-unused-vars': ['error', { caughtErrors: 'none' }] },
  },
  { rules: { 'no-restricted-syntax': ['error', ...NO_RAW_HTML] } },
  {
    files: [
      'apps/*/src/**/*.ts',
      'apps/*/worker/**/*.ts',
      'apps/*/panel/**/*.{ts,tsx}',
      'packages/ui/**/*.{ts,tsx}',
      'packages/data/**/*.ts',
    ],
    // Screen texts such as "Select Coffee 1" look like SQL to the rule below.
    ignores: ['apps/*/panel/test/**'],
    rules: { 'no-restricted-syntax': ['error', ...NO_RAW_HTML, ...NO_SQL_OUTSIDE_DB] },
  },
  {
    files: ['packages/db/src/**/*.ts'],
    ignores: ['packages/db/src/testing.ts'],
    rules: { 'no-restricted-syntax': ['error', ...NO_RAW_HTML, ...NO_SQL_WITH_VALUES] },
  },
);
