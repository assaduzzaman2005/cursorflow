/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          950: '#0B0C0F',
          900: '#101217',
          850: '#13151A',
          800: '#181B22',
          750: '#1B1E26',
          700: '#232731',
          600: '#2E3340',
        },
        accent: {
          DEFAULT: '#3B82F6',
          soft: '#60A5FA',
          amber: '#F59E0B',
        },
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI Variable', 'Segoe UI', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Cascadia Mono', 'Consolas', 'monospace'],
      },
      boxShadow: {
        panel: '0 12px 40px rgba(0,0,0,0.45)',
        pop: '0 8px 28px rgba(0,0,0,0.5)',
      },
    },
  },
  plugins: [],
};
