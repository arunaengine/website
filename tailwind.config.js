/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{vue,ts,tsx}'],
  theme: {
    container: {
      center: true,
      padding: '2rem',
      screens: { '2xl': '1400px' },
    },
    extend: {
      colors: {
        border: {
          DEFAULT: 'hsl(var(--border))',
          subtle: 'hsl(var(--border-subtle))',
        },
        status: Object.fromEntries(
          ['ok', 'running', 'warn', 'failed'].map((name) => [
            name,
            { DEFAULT: `hsl(var(--status-${name}))`, ground: `var(--status-${name}-ground)`, edge: `var(--status-${name}-edge)` },
          ]),
        ),
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        field: 'hsl(var(--field))',
        /* The icon of a thing, its tile and the edge, and the same for a quiet chip (main.css). */
        tone: { neutral: { DEFAULT: 'var(--tone-neutral)', ground: 'var(--tone-neutral-ground)', edge: 'var(--tone-neutral-edge)' }, quiet: { DEFAULT: 'var(--tone-quiet)', ground: 'var(--tone-quiet-ground)', edge: 'var(--tone-quiet-edge)' } },
        graph: { DEFAULT: 'var(--graph)', line: 'var(--graph-line)' },
        mark: Object.fromEntries(['royal', 'aqua', 'indigo', 'navy', 'sky', 'idle', 'track', 'ok', 'warn', 'failed'].map((name) => [name, `var(--mark-${name})`])),
        chosen: { DEFAULT: 'var(--chosen)', edge: 'var(--chosen-edge)' },
        guide: { DEFAULT: 'var(--guide)', edge: 'var(--guide-edge)' },
        control: 'var(--control)',
        /* Official brand palette — exact hexes from color-palette.png */
        aruna: {
          navy: '#08216C',
          tagline: '#4E86D7',
          aqua: '#55C4DE',
          sky: '#24A9E6',
          royal: '#335DC6',
          indigo: '#363EC9',
        },
      },
      fontFamily: {
        sans: [
          'Inter',
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'Roboto',
          'sans-serif',
        ],
        display: [
          'Space Grotesk',
          'Inter',
          'ui-sans-serif',
          'system-ui',
          'sans-serif',
        ],
        mono: [
          'JetBrains Mono',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'monospace',
        ],
      },
      // Containers 12 (xl), controls 8 (lg), smaller parts below them.
      borderRadius: {
        xl: 'var(--radius-container)',
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      backgroundImage: {
        'aruna-hero':
          'linear-gradient(140deg, #08216C 0%, #335DC6 55%, #24A9E6 100%)',
        'aruna-gradient': 'linear-gradient(90deg, #335DC6 0%, #24A9E6 100%)',
      },
      keyframes: {
        'accordion-down': {
          from: { height: '0' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0' },
        },
        'fade-in': { from: { opacity: 0 }, to: { opacity: 1 } },
        'slide-up': {
          from: { opacity: 0, transform: 'translateY(12px)' },
          to: { opacity: 1, transform: 'translateY(0)' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-1000px 0' },
          '100%': { backgroundPosition: '1000px 0' },
        },
        pulseglow: {
          '0%, 100%': { boxShadow: '0 0 0 0 rgba(87, 197, 222, 0.45)' },
          '50%': { boxShadow: '0 0 0 10px rgba(87, 197, 222, 0)' },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
        'fade-in': 'fade-in 0.4s ease-out',
        'slide-up': 'slide-up 0.4s ease-out',
        shimmer: 'shimmer 2.5s linear infinite',
        pulseglow: 'pulseglow 2s ease-out infinite',
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
}
