import stylistic from '@stylistic/eslint-plugin';
import tsParser from '@typescript-eslint/parser';

const typescript = '{bin,src,scripts,test}/**/*.ts';
const javascript = '{bin,src,scripts,test}/**/*.js';

export default [
  {ignores: ['dist/**', 'tmp/**']},
  {
    files: [typescript, javascript, 'eslint.config.mjs'],
    plugins: {'@stylistic': stylistic},
    rules: {
      curly: ['error', 'all'],
      '@stylistic/brace-style': ['error', '1tbs', {allowSingleLine: false}],
      '@stylistic/indent': ['error', 2, {SwitchCase: 1}],
      '@stylistic/no-trailing-spaces': 'error',
      '@stylistic/max-statements-per-line': ['error', {max: 1}]
    }
  },
  {
    files: [typescript],
    languageOptions: {parser: tsParser}
  },
  {
    files: [javascript],
    languageOptions: {sourceType: 'commonjs'}
  }
];
