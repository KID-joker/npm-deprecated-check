import antfu from '@antfu/eslint-config'

export default antfu({
  ignores: [
    'docs/superpowers/**',
  ],
  rules: {
    'test/no-import-node-test': 'off',
  },
}, {
  // Skill interface metadata uses quoted strings across agent clients.
  files: ['skills/**/agents/openai.yaml'],
  rules: {
    'yaml/plain-scalar': 'off',
    'yaml/quotes': 'off',
  },
})
