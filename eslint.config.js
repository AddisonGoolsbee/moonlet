import globals from 'globals';

export default [
  { ignores: ['build/**', 'node_modules/**'] },
  { files: ['public/**/*.js'], languageOptions: { globals: globals.browser } },
  { files: ['server.js', 'rooms.js', 'run.js', 'server/**/*.js', 'sim/**/*.js', 'brain.js'], languageOptions: { globals: globals.nodeBuiltin } },
  { rules: { 'no-undef': 'error', 'no-const-assign': 'error', 'no-import-assign': 'error' } },
];
