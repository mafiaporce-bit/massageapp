/** @type {import('tailwindcss').Config} */
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: ['class'],
  theme: {
    extend: {
      colors: {
        bg: v('bg'), surface: v('surface'), raised: v('raised'), line: v('line'),
        ink: v('ink'), muted: v('muted'), brand: v('brand'), 'brand-ink': v('brand-ink'), 'brand-soft': v('brand-soft'),
        accent: v('accent'), deep: v('deep'), 'deep-ink': v('deep-ink'),
        ok: v('ok'), warn: v('warn'), danger: v('danger'), info: v('info'),
      },
      fontFamily: {
        sans: ['"Manrope Variable"', 'system-ui', 'sans-serif'],
        display: ['"Newsreader Variable"', 'Georgia', 'serif'],
        wordmark: ['"Cormorant Garamond"', 'Georgia', 'serif'],
      },
      borderRadius: { xl: '0.9rem', '2xl': '1.35rem', '3xl': '1.75rem' },
      boxShadow: { card: '0 1px 2px rgb(40 50 40 / 0.04), 0 10px 30px -18px rgb(40 50 40 / 0.28)' },
      keyframes: {
        rise: { from: { opacity: '0', transform: 'translateY(6px)' }, to: { opacity: '1', transform: 'none' } },
        fade: { from: { opacity: '0' }, to: { opacity: '1' } },
      },
      animation: { rise: 'rise .28s ease-out both', fade: 'fade .2s ease-out both' },
    },
  },
  plugins: [],
}
