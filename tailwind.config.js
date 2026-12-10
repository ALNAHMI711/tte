/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Cairo', 'system-ui', 'sans-serif'],
      },
      colors: {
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
