import { cva, type VariantProps } from 'class-variance-authority'

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg:not([class*=\'size-\'])]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default:
          'bg-aruna-royal bg-linear-to-b from-white/12 to-transparent text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_1px_3px_rgba(8,33,108,0.35)] hover:bg-aruna-navy disabled:bg-slate-200 disabled:bg-none disabled:text-slate-600 disabled:opacity-100 disabled:shadow-[inset_0_0_0_1px_rgba(100,116,139,0.25)] aria-disabled:bg-slate-200 aria-disabled:bg-none aria-disabled:text-slate-600 aria-disabled:shadow-[inset_0_0_0_1px_rgba(100,116,139,0.25)] dark:hover:bg-aruna-tagline dark:disabled:bg-white/[0.07] dark:disabled:text-slate-400 dark:disabled:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)] dark:aria-disabled:bg-white/[0.07] dark:aria-disabled:text-slate-400 dark:aria-disabled:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)]',
        solid:
          'bg-aruna-navy text-white shadow-sm hover:bg-aruna-navy/90 dark:bg-white dark:text-aruna-navy dark:hover:bg-white/90',
        destructive:
          'bg-destructive text-destructive-foreground hover:bg-destructive/90',
        outline:
          'border border-border bg-card text-foreground shadow-[var(--control-shadow)] hover:border-aruna-sky/40 hover:bg-accent hover:text-accent-foreground',
        secondary:
          'border border-border bg-secondary text-secondary-foreground shadow-sm hover:bg-accent hover:text-accent-foreground',
        ghost: 'hover:bg-accent hover:text-accent-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
        subtle:
          'bg-muted/70 text-foreground/80 hover:bg-muted hover:text-foreground',
      },
      size: {
        default: 'h-9 px-4 py-2',
        sm: 'h-8 rounded-md px-3 text-xs',
        lg: 'h-11 rounded-lg px-6 text-base',
        xl: 'h-12 rounded-lg px-8 text-base',
        icon: 'h-9 w-9',
        'icon-sm': 'size-8',
      },
    },
    // An icon alone needs no box in a row of a list; page and section actions give it one (main.css).
    compoundVariants: [
      { variant: 'outline', size: ['icon', 'icon-sm'], class: 'icon-quiet border-transparent bg-transparent text-muted-foreground shadow-none hover:text-foreground' },
    ],
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

export type ButtonVariants = VariantProps<typeof buttonVariants>
