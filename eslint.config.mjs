import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import boundaries from 'eslint-plugin-boundaries';

const noComments = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (comment.type === 'Shebang') continue;
          context.report({ loc: comment.loc, message: 'Comments are not allowed. Use clear names instead.' });
        }
      },
    };
  },
};

const brandedIdMessage = 'Brand an ID only with its constructor from core/shared/ids.';

const noBrandedIdCast = [
  {
    selector: ':matches(TSAsExpression, TSTypeAssertion) > TSTypeReference.typeAnnotation[typeName.name=/Id$/]',
    message: brandedIdMessage,
  },
  {
    selector: ':matches(TSAsExpression, TSTypeAssertion) > .typeAnnotation TSTypeReference[typeName.name=/Id$/]',
    message: brandedIdMessage,
  },
];

const pureSyntax = [
  { selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']", message: 'Pass time as a parameter.' },
  { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: 'Pass time as a parameter.' },
  { selector: "MemberExpression[object.name='Math'][property.name='random']", message: 'Pass randomness/IDs as a parameter.' },
];

const noThrow = { selector: 'ThrowStatement', message: 'Return Result for expected errors; use assertNever from core/shared.' };

export default defineConfig(
  { ignores: ['dist/**', 'node_modules/**', 'coverage/**', 'drizzle/**'] },
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['*.config.ts', '*.config.mts', '*.config.mjs'], defaultProject: 'tsconfig.json' },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      local: { rules: { 'no-comments': noComments } },
      boundaries,
    },
    settings: {
      'import/resolver': { node: { extensions: ['.ts', '.js', '.mjs'] } },
      'boundaries/elements': [
        { type: 'core', pattern: 'src/core/**' },
        { type: 'feature', pattern: 'src/features/*', capture: ['feature'] },
        { type: 'testing', pattern: 'src/testing/**' },
        { type: 'app', pattern: 'src' },
      ],
      'boundaries/files': [{ pattern: 'src/**/*.spec.ts', category: 'test' }],
    },
    rules: {
      'local/no-comments': 'error',
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          policies: [
            { from: { file: { categories: 'test' } }, allow: { to: { element: { types: ['core', 'feature', 'testing', 'app'] } } } },
            { from: { element: { type: 'core' } }, allow: { to: { element: { type: 'core' } } } },
            {
              from: { element: { type: 'feature' } },
              allow: {
                to: [
                  { element: { type: 'core' } },
                  { element: { type: 'feature', captured: { feature: '{{ from.element.captured.feature }}' } } },
                ],
              },
            },
            { from: { element: { type: 'testing' } }, allow: { to: { element: { type: 'core' } } } },
            { from: { element: { type: 'app' } }, allow: { to: { element: { types: ['core', 'feature'] } } } },
          ],
        },
      ],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports', fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-extraneous-class': 'off',
      'no-restricted-syntax': ['error', ...noBrandedIdCast],
    },
  },
  {
    files: ['src/**/*.core.ts', 'src/core/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@nestjs/*', 'bullmq', 'ioredis', 'drizzle-orm', 'drizzle-orm/*', 'pg', '@openai/agents', '@openai/agents-*', 'node:*', 'fs', 'http', 'https'], message: 'Core must be pure: no I/O or framework imports.' },
          ],
        },
      ],
      'no-restricted-syntax': ['error', ...pureSyntax, ...noBrandedIdCast],
    },
  },
  {
    files: ['src/**/*.core.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...pureSyntax, noThrow, ...noBrandedIdCast],
    },
  },
  {
    files: ['src/core/shared/ids.ts'],
    rules: { 'no-restricted-syntax': ['error', ...pureSyntax] },
  },
  { files: ['**/*.mjs'], extends: [tseslint.configs.disableTypeChecked] },
);
