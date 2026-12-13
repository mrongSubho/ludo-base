// Flat ESLint config — Next 16 removed `next lint`; this is the honest lint
// gate across the `@3077/*` monorepo (`packages/*`, `apps/web`, `apps/mobile`, `scripts`).
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
    {
        ignores: [
            '**/.next/**',
            '**/.open-next/**',
            '**/.turbo/**',
            '**/.expo/**',
            '**/node_modules/**',
            '**/dist/**',
            'contracts/**',
            'supabase/functions/**',
            '.agent/**',
            '.agents/**',
            '.opencode/**',
            '.planning/**',
            '.workbuddy-ai/**',
            '.playwright-cli/**',
            '.impeccable/**',
            '**/.wrangler/**',
            'research/**',
            'docs/**',
            '**/public/**',
            'coverage/**',
            'run_migration.js',
            'apps/web/src/cloudflare-env.d.ts',
            'apps/web/next-env.d.ts',
            'apps/mobile/metro.config.js',
        ],
    },
    ...tseslint.configs.recommended,
    {
        plugins: {
            'react-hooks': reactHooks,
        },
        rules: {
            'react-hooks/rules-of-hooks': 'error',
            'react-hooks/exhaustive-deps': 'warn',
        },
    },
    {
        rules: {
            'no-unused-vars': 'off',
            '@typescript-eslint/no-unused-vars': [
                'error',
                {
                    argsIgnorePattern: '^_',
                    varsIgnorePattern: '^_',
                    caughtErrorsIgnorePattern: '^_',
                    ignoreRestSiblings: true,
                },
            ],
            '@typescript-eslint/no-explicit-any': 'error',
            'no-console': 'off',
            'no-empty': ['error', { allowEmptyCatch: true }],
            'no-constant-condition': ['error', { checkLoops: false }],
            'prefer-const': 'error',
            eqeqeq: ['error', 'smart'],
        },
    },
    {
        files: [
            'packages/engine/**/*.{ts,tsx}',
            'packages/design-tokens/**/*.{ts,tsx}',
            'packages/protocol/**/*.{ts,tsx}',
            'packages/web3/**/*.{ts,tsx}',
            'packages/client/**/*.{ts,tsx}',
            'apps/mobile/**/*.{ts,tsx}',
            'apps/web/app/components/**/*.{ts,tsx}',
            'apps/web/hooks/**/*.{ts,tsx}',
        ],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            group: ['@3077/server', '@3077/server/*'],
                            message:
                                '@3077/server contains authority DB/signer modules and must never be imported into client packages, mobile, or UI components/hooks.',
                        },
                    ],
                },
            ],
        },
    },
);
