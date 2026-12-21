/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Cairo', 'system-ui', 'sans-serif'],
      },
      colors: {
        // Lightened slate text shades: the stock slate-500 (#64748b) and
        // slate-600 (#475569) fall below WCAG AA 4.5:1 for small text on
        // the dark surfaces below (3.3-4.0:1). These keep the hierarchy
        // while reaching at least 4.7:1 on dark-800 and more on darker.
        slate: {
          500: '#8494ab',
          600: '#7d8ea6',
        },
        dark: {
          950: '#0a0f1a',
          900: '#0f1626',
          800: '#1a2333',
          700: '#26324a',
          600: '#3a4a66',
        },
      },
    },
  },
  plugins: [],
};
