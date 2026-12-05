/* GameUI Studio — industrial ESLint flat config */
import eslint from '@typescript-eslint/eslint-plugin';
import parser from '@typescript-eslint/parser';

export default [
  {
    files: ['src/**/*.ts', 'tests/**/*.ts', 'bin/**/*.ts', 'scripts/**/*.ts'],
    languageOptions: {
      parser,
      parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
    },
    plugins: { '@typescript-eslint': eslint },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        // rest 解构丢弃字段的标准配法（投影层摘除实体权威键用）
        ignoreRestSiblings: true,
      }],
      '@typescript-eslint/consistent-type-imports': 'warn',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'no-var': 'error',
      'prefer-const': 'error',
      'eqeqeq': ['error', 'smart'],
      'no-throw-literal': 'error',
    },
  },
  {
    files: ['vite.config.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // 脚本本身就是给人看输出的
    files: ['scripts/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  { ignores: ['node_modules/**', 'dist/**'] },
];
