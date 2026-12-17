import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'dist.next', 'dist-electron', 'android', 'src.backup_*', 'release', 'playwright-report', 'test-results']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-empty': ['warn', { allowEmptyCatch: true }],
      // HMR/Fast-Refresh uniquement : nos modules partagent composants + helpers/constantes
      // volontairement (i18n, App, NicknameFormatter…) → warn, pas bloquant.
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      // Règle React 19 : nos appels impurs (Date.now/Math.random) sont dans des handlers
      // d'événements, pas dans le render → warn, pas bloquant.
      'react-hooks/purity': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
    },
  },
  {
    // Ces modules mélangent volontairement composants et helpers/constantes (i18n, formatage
    // des pseudos, détection d'image partagée avec ChatMessageLog) ; seul le Fast Refresh en
    // développement est concerné (rechargement complet du module).
    files: ['src/i18n/index.tsx', 'src/utils/NicknameFormatter.tsx', 'src/components/FileTransferCard.tsx'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
  {
    files: ['server/**/*.js', 'tests/**/*.js'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      'no-undef': 'error',
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
    },
  },
])
