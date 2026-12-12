import type { Config } from "tailwindcss";
import plugin from "tailwindcss/plugin";

/**
 * The Calendar's sources. Their classes are not in the stylesheet every page loads: the Calendar
 * builds its own (components/calendar/calendar.css, tailwind.calendar.config.ts), which loads with
 * it and holds only the classes this one lacks (scripts/lib/drop-landing-rules.mjs).
 */
export const CALENDAR_SOURCES: string = "./src/components/calendar/**/*.{ts,tsx}";

export default {
  darkMode: ["class"],
  content: [
    "./pages/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./app/**/*.{ts,tsx}",
    "./src/**/*.{ts,tsx}",
    `!${CALENDAR_SOURCES}`,
  ],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      /**
       * The smallest tier holds a 12px floor.
       *
       * The appearance default sets the document root to 14px, and Tailwind's
       * rem scale assumes 16 — so every size in the app renders at 87.5% of its
       * nominal value and `text-xs` lands at 10.5px. Lighthouse measured 44.85%
       * of the landing page's text as illegible, and 228 elements use this
       * class, so that is not a corner of the design: it is most of the small
       * print in the product, below the size at which small print is readable.
       *
       * `max()` rather than a fixed 12px, because the point of the setting is
       * that it scales. At a 16px root this is exactly 12px as before; at 18px
       * it grows to 13.5px; at the 12px minimum the floor holds instead of
       * dropping to 9px. Only the illegible direction is clamped.
       */
      fontSize: {
        xs: ['max(12px, 0.75rem)', { lineHeight: 'max(16px, 1rem)' }],
        // 13px at the default 14px root. Tailwind's 0.875rem is 12.25px there: the small print and the
        // ordinary labels were one size, and both smaller than drawn.
        sm: ['max(12px, calc(13rem / 14))', { lineHeight: 'max(16px, calc(18rem / 14))' }],
      },
      /**
       * The stacking order of everything fixed or portalled over the app, lowest first. One scale,
       * named by role, so a new surface picks a role instead of a number.
       *
       * Below these sit the page's own layers and the app's fixed chrome (the header, z-50), and the
       * sign-in steps' full-screen dialogs (z-50), which the connection strip must stay above.
       *
       * - loader / outage: full-screen surfaces that hold the app while something is wrong. The
       *   outage page outranks a loader, since it says why the loading will not finish.
       * - banner: the connection, deploy and agent-update strips. Above loaders and outages,
       *   because the strip is what explains them.
       * - overlay: what the person opened: the navigation drawer, sheets, dialogs, popovers,
       *   tooltips and menus. Above banners: a strip painted over an open drawer or a tooltip hid
       *   the very thing just tapped (the phone's top-bar tooltip and drawer, 2026-12).
       * - alert: a ringing call. Time-limited and answerable, so above anything open.
       */
      zIndex: {
        loader: '100',
        outage: '105',
        banner: '110',
        overlay: '120',
        alert: '130',
      },
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        "control-border": "hsl(var(--control-border))",
        calendar: {
          violet: "hsl(var(--calendar-violet))",
          sky: "hsl(var(--calendar-sky))",
          emerald: "hsl(var(--calendar-emerald))",
          amber: "hsl(var(--calendar-amber))",
          rose: "hsl(var(--calendar-rose))",
          teal: "hsl(var(--calendar-teal))",
          orange: "hsl(var(--calendar-orange))",
          indigo: "hsl(var(--calendar-indigo))",
          wash: {
            violet: "hsl(var(--calendar-wash-violet))",
            sky: "hsl(var(--calendar-wash-sky))",
            emerald: "hsl(var(--calendar-wash-emerald))",
            amber: "hsl(var(--calendar-wash-amber))",
            rose: "hsl(var(--calendar-wash-rose))",
            teal: "hsl(var(--calendar-wash-teal))",
            orange: "hsl(var(--calendar-wash-orange))",
            indigo: "hsl(var(--calendar-wash-indigo))",
          },
        },
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
          // For destructive TEXT on a normal background. `DEFAULT` is a
          // surface colour and is too dark to read as body text in dark mode.
          emphasis: "hsl(var(--destructive-emphasis))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        /* The Radix popper surface. index.css defines --popover and
           --popover-foreground, but this key was missing — so `.bg-popover`
           was never generated and every ui/ primitive asking for it
           (popover, tooltip, dropdown-menu, select, context-menu) rendered
           TRANSPARENT. Twenty-odd surfaces were patched one at a time with a
           local bg-card/bg-surface override; the rest, including the message
           context menu on every chat bubble, showed the page through them. */
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        /* Same omission as popover, in the shadcn sidebar primitive: it
           references bg-sidebar / bg-sidebar-accent / border-sidebar-border,
           none of which resolved, so SidebarMenuButton's hover, active and
           data-[active=true] rules produced no CSS at all. index.css aliases
           these onto the palette. */
        sidebar: {
          DEFAULT: "hsl(var(--sidebar))",
          foreground: "hsl(var(--sidebar-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
        /* Elevated surface: menus, popovers, hover and selected rows. The app
           had ~10 near-identical hexes doing this job; they collapse here. */
        surface: {
          DEFAULT: "hsl(var(--surface))",
          foreground: "hsl(var(--surface-foreground))",
        },
        /* The lighter brand tone, for accent text and icons on a dark surface.
           Distinct from `primary`, which is a button FILL and must carry
           primary-foreground text at AA. */
        "primary-accent": "hsl(var(--primary-accent))",
        /* Links and read ticks: a palette's second colour where it has one, else the accent. */
        link: "hsl(var(--link))",
        success: {
          DEFAULT: "hsl(var(--success))",
          foreground: "hsl(var(--success-foreground))",
          // For success TEXT. DEFAULT is a surface colour: white sits on it,
          // which pins its lightness, and as text it was 3.54:1 on its own
          // bg-success/20 tint -- the "Active" badge.
          emphasis: "hsl(var(--success-emphasis))",
          "emphasis-hover": "hsl(var(--success-emphasis-hover))",
        },
        warning: {
          DEFAULT: "hsl(var(--warning))",
          foreground: "hsl(var(--warning-foreground))",
          // Same reasoning as success.emphasis above.
          emphasis: "hsl(var(--warning-emphasis))",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "fade-in": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        "fade-out": {
          "0%": { opacity: "1" },
          "100%": { opacity: "0" },
        },
        "slide-in": {
          "0%": { transform: "translateX(100%)" },
          "100%": { transform: "translateX(0)" },
        },
        "slide-out": {
          "0%": { transform: "translateX(0)" },
          "100%": { transform: "translateX(100%)" },
        },
        "notch-in": {
          "0%": { transform: "translateY(100%)", opacity: "0" },
          "100%": { transform: "translateY(0)", opacity: "1" },
        },
        "notch-out": {
          "0%": { transform: "translateY(0)", opacity: "1" },
          "100%": { transform: "translateY(100%)", opacity: "0" },
        },
        "shake": {
          "0%, 100%": { transform: "translateX(0)" },
          "10%, 30%, 50%, 70%, 90%": { transform: "translateX(-4px)" },
          "20%, 40%, 60%, 80%": { transform: "translateX(4px)" },
        },
        // A seen-by row (components/chat/seen-by) opening into its place: its height and the margins that
        // tuck it into the gaps grow together from nothing, so the messages below slide rather than jump.
        "seen-by-in": {
          "0%": { height: "0", marginTop: "-14px", marginBottom: "0", opacity: "0" },
          "100%": { height: "44px", marginTop: "-10px", marginBottom: "-10px", opacity: "1" },
        },
        // A ring that swells outward and dissolves — the visual grammar of a
        // ringing phone. Deliberately slower and softer than animate-ping.
        "ring-pulse": {
          "0%": { transform: "scale(1)", opacity: "0.7" },
          "70%": { transform: "scale(1.4)", opacity: "0" },
          "100%": { transform: "scale(1.4)", opacity: "0" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        // `forwards`: an entrance animation must HOLD its end state. The rule this
        // replaced had it; without it a finished fade reverts to the underlying
        // style, so a list that mounts after the page settles can be observed
        // part-way through — which is how the a11y scan started reading white
        // text at partial opacity as a #34353f contrast failure.
        "fade-in": "fade-in 0.3s ease-out forwards",
        // The notch of the new-messages pill; `forwards` holds the end state, as above.
        "notch-in": "notch-in 0.22s cubic-bezier(0.2, 0.8, 0.2, 1) forwards",
        "notch-out": "notch-out 0.16s ease-in forwards",
        "fade-out": "fade-out 0.3s ease-out",
        "slide-in": "slide-in 0.3s ease-out",
        "slide-out": "slide-out 0.3s ease-out",
        "shake": "shake 0.5s ease-in-out",
        "ring-pulse": "ring-pulse 2.4s ease-out infinite",
        "seen-by-in": "seen-by-in 0.18s ease-out both",
      },
      fontFamily: {
        /* The faces follow the look (src/styles/type.css): the platform's own, or Inter under Celestial glass. */
        sans: ["var(--font-sans)"],
        body: ["var(--font-body)"],
        mono: ["var(--font-mono)"],
      },
      typography: {
        DEFAULT: {
          css: {
            color: 'hsl(var(--foreground))',
            a: {
              color: 'hsl(var(--link))',
              '&:hover': {
                color: 'hsl(var(--link))',
              },
            },
            // List markers were left at Typography's default, gray-300, which
            // measures 1.47:1 against the light theme's white page — a bullet
            // nobody can see. The rest of the prose colours were tokenised and
            // these were missed, so the defect only existed in light mode.
            //
            // axe does not evaluate ::marker pseudo-elements, so the
            // accessibility suite passed over it in both schemes; it took
            // measuring the computed marker colour to find.
            //
            // muted-foreground is the right token rather than foreground: a
            // marker is structure, not content, and should read as secondary
            // without disappearing. It is defined per-theme, so one value
            // serves both — hence the same assignment for the invert variant,
            // which otherwise falls back to its own gray default.
            '--tw-prose-bullets': 'hsl(var(--muted-foreground))',
            '--tw-prose-counters': 'hsl(var(--muted-foreground))',
            '--tw-prose-invert-bullets': 'hsl(var(--muted-foreground))',
            '--tw-prose-invert-counters': 'hsl(var(--muted-foreground))',
          },
        },
      },
    },
  },
  plugins: [
    require("tailwindcss-animate"),
    require("@tailwindcss/typography"),
    // `coarse:` is a touch screen's: its targets are held to --touch-target (index.css), a mouse's are not.
    plugin(({ addVariant }) => { addVariant("coarse", "@media (pointer: coarse)"); }),
  ],
} satisfies Config;