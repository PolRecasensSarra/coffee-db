import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/.astro/**', '**/.wrangler/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Principle 3.1: user content is never injected as raw HTML.
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'Raw HTML is forbidden (Principle 3.1).',
        },
        {
          selector: "MemberExpression[property.name='innerHTML']",
          message: 'Raw HTML is forbidden (Principle 3.1).',
        },
      ],
    },
  },
);
