// Fichier protégé : les seuils sont des critères de la porte de qualité, pas des préférences de l'agent.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import comments from '@eslint-community/eslint-plugin-eslint-comments/configs';
import security from 'eslint-plugin-security';

// Principe « zéro commentaire » (project.config.json → principles.noComments), signalé dans l'éditeur. Le juge reste
// le contrôle no-comments de S-DAL ; retirer cette règle si le projet désactive le principe. Seules les directives
// lues par un outil sont admises.
const DIRECTIVE = /^\s*(?:eslint(?:-disable|-enable)?(?:-line|-next-line)?|globals?|exported)\b|^\s*@ts-|^\s*\/\s*<reference\b|^\s*(?:prettier-ignore|(?:istanbul|c8|v8) ignore)|^\s*[#@]__PURE__|^\s*SPDX-|^\s*(?:SPEC-\d{4,}\/CA-\d+[\s,;]*)+$/;
const noComments = {
  meta: { type: 'suggestion', schema: [], messages: { comment: 'Commentaire interdit : renommer, extraire une fonction ou écrire un test ; le pourquoi va dans la spec.' } },
  create(context) {
    return {
      Program() {
        for (const c of context.sourceCode.getAllComments()) {
          if (c.type !== 'Shebang' && !DIRECTIVE.test(c.value)) context.report({ loc: c.loc, messageId: 'comment' });
        }
      },
    };
  },
};

export default tseslint.config(
  { ignores: ['dist/**', 'build/**', 'coverage/**', 'node_modules/**', '*.config.*', '.claude/**', 'checks/**', 'scripts/**', 'tools/**', 'presets/**'] },
  { linterOptions: { reportUnusedDisableDirectives: 'error' } },
  js.configs.recommended,
  ...tseslint.configs.strict,
  comments.recommended,
  security.configs.recommended,
  {
    plugins: { 's-dal': { rules: { 'no-comments': noComments } } },
    rules: {
      's-dal/no-comments': 'error',
      // Structure : ce que les tests ne voient pas (docs/architecture.md).
      complexity: ['error', 10],
      'max-depth': ['error', 3],
      'max-lines-per-function': ['error', { max: 60, skipBlankLines: true, skipComments: true }],
      'max-params': ['error', 4],
      'max-lines': ['error', { max: 300, skipBlankLines: true, skipComments: true }],
      'max-nested-callbacks': ['error', 3],
      'id-length': ['error', { min: 2, exceptions: ['i', 'j', 'x', 'y', '_'] }],
      'no-duplicate-imports': 'error',
      eqeqeq: ['error', 'always'],
      'prefer-const': 'error',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': 'allow-with-description', minimumDescriptionLength: 10 }],
      // Toute désactivation de règle doit être justifiée par écrit : « // eslint-disable-next-line x -- raison ».
      '@eslint-community/eslint-comments/require-description': ['error', { ignore: [] }],
      '@eslint-community/eslint-comments/no-unlimited-disable': 'error',
    },
  },
  {
    files: ['**/*.test.ts', '**/*.spec.ts'],
    rules: { 'max-lines-per-function': 'off', 'max-nested-callbacks': ['error', 4] },
  },
  {
    files: ['src/presentation/**', 'src/features/*/presentation/**', 'src/main.ts'],
    rules: { 'no-console': 'off' },
  },
);
