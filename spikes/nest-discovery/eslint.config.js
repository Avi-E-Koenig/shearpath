import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/node_modules/', '**/dist/', '**/.turbo/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // ADR 0017: packages stay framework-free; NestJS lives only in apps/.
    files: ['packages/**/*.{ts,mts,cts,tsx,js,mjs,cjs}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@nestjs/*'],
              message: 'Packages must not depend on NestJS (ADR 0017). Wire them in from apps/ instead.',
            },
          ],
        },
      ],
    },
  },
);
