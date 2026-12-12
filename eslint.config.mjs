// Minimal ESLint flat config: only rules that catch real bugs (dead code, duplicate keys, unreachable code, empty catch swallowing).
// No style rules on purpose. Used by `desloppify scan` and runnable with `npx eslint .`.
const bugRules = {
    'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
    'no-dupe-keys': 'error', 'no-dupe-else-if': 'error', 'no-duplicate-case': 'error', 'no-unreachable': 'error',
    'no-self-assign': 'error', 'no-redeclare': 'error', 'no-unsafe-finally': 'error', 'no-const-assign': 'error',
    'no-empty': ['warn', { allowEmptyCatch: true }], 'no-useless-catch': 'warn',
};
export default [
    { ignores: ['node_modules/**', 'dist/**', 'js/p/**', 'js/vendor/**', 'css/**', 'blog/**', '.desloppify/**'] },
    // Browser scripts loaded with <script> tags (classic scripts, share globals)
    { files: ['js/**/*.js', 'admin-tools/**/*.js', 'sw.js'], languageOptions: { ecmaVersion: 2023, sourceType: 'script' }, rules: bugRules },
    // Cloudflare Pages Functions, build scripts and tests (ES modules)
    { files: ['functions/**/*.js', 'scripts/**/*.mjs', 'tests/**/*.mjs', 'seed-blog.js', 'eslint.config.mjs'], languageOptions: { ecmaVersion: 2023, sourceType: 'module' }, rules: bugRules },
];
