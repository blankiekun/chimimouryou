module.exports = {
  plugins: ['prettier-plugin-tailwindcss', 'prettier-plugin-svelte'],
  singleQuote: true,
  trailingComma: 'none',
  printWidth: 100,
  // Tailwind 4 reads the theme from the stylesheet (it loads tailwind.config.cjs through @config)
  tailwindStylesheet: './apps/web/src/tailwind.css'
};
