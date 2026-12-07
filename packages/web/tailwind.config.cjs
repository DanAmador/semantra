const stock = require('tailwindcss/colors');
const defaultTheme = require('tailwindcss/defaultTheme');
const plugin = require('tailwindcss/plugin');

/* ------------------------------------------------------------------------
 * Paper and ink (#128), in light and dark (#131). The app looks like the
 * grouping prototype (`.scratch/hierarchy/prototypes/grouping-ui`): a paper
 * page, ink text, calm rules, white cards, and ONE signal colour (#e0482a)
 * for focus, selection and the few calls to action. No ember, no teal. Dark
 * is the same calm design inverted: an ink canvas, paper-tinted text, cards a
 * step lighter than the canvas, the same signal lifted a little.
 *
 * The app's class names were written dark-first (`bg-slate-900/80`,
 * `text-slate-300`, `border-white/10`, `bg-violet-500/10`, ...). Rather than
 * touch ~2,000 class names, the scales those names use are remapped here so
 * each keeps its ROLE in both themes:
 * - fills, borders and rings use `colors` (surfaces: 950/900 are the canvas
 *   and card, 800/700 are rules, the low shades are the foreground ink, so
 *   low-alpha tints of them darken paper, or lighten the dark canvas);
 * - text uses `textColor`, a separate table, so every text shade the app uses
 *   passes WCAG AA on the canvas and on cards in both themes (see
 *   `paperTheme.test.ts`);
 * - `white` is the foreground: in a dark-first UI "white/10" means "a little
 *   of the foreground", which on paper is ink/10, the prototype's hover tint.
 *
 * Every remapped shade is a CSS variable (`--color-slate-900` for fills,
 * `--text-slate-300` for text, as `r g b` channels so `/80` alpha still
 * works). The plugin at the bottom writes them under `:root` (light, the
 * paper values) and `:root[data-theme="dark"]`; `<html data-theme>` is set by
 * `src/shared/lib/theme/themeStore.ts` and the inline script in `index.html`.
 * New code should use the semantic tokens (background, card, primary,
 * muted-foreground, border, ring, ...), never these remapped scales.
 * ---------------------------------------------------------------------- */

const PAPER = '#f2efe8';
const CARD = '#fffefa';
const INK = '#16150f';

const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const pick = (ramp, map) => Object.fromEntries(SHADES.map((shade) => [shade, ramp[map[shade]]]));

/* Dark-first 900/950 surfaces become paper and card; 800/700 become rules;
   the low shades turn to ink so low-alpha tints of them darken paper.
   50 stays light: its one use is a light canvas (the ontology editor). */
const slateSurface = {
  50: '#faf9f5',
  100: '#2a2923',
  200: '#3d3a33',
  300: '#57544b',
  400: '#6b675d',
  500: '#8b877c',
  600: '#aaa597',
  700: '#cfcabd',
  800: '#e2ded3',
  900: CARD,
  950: PAPER,
};

/* Text: 50 to 600 run from ink to the lightest grey that still passes AA
   on paper; 700 is a faint separator; 800 to 950 were dark text on light
   chips, which on paper are dark chips (the signal call to action). */
const slateText = {
  50: INK,
  100: '#1f1e19',
  200: '#2a2923',
  300: '#45423a',
  400: '#57544b',
  500: '#625e55',
  600: '#6b675d',
  700: '#6b675d',
  800: CARD,
  900: CARD,
  950: CARD,
};

/* The old accent scale. On paper, accents are ink, as in the prototype:
   pressed and "on" states are an ink tint with ink text; fills sit mid-grey
   so `bg-violet-500 text-white` (text-white is ink) still reads. */
const violetSurface = {
  50: INK,
  100: '#1f1e19',
  200: '#2a2923',
  300: '#3d3a33',
  400: '#57544b',
  500: '#8b877c',
  600: '#a39f93',
  700: '#cfcabd',
  800: '#dcd8cc',
  900: '#ebe8df',
  950: '#f4f1ea',
};
const violetText = {
  50: INK,
  100: INK,
  200: INK,
  300: INK,
  400: '#2a2923',
  500: '#3d3a33',
  600: '#3d3a33',
  700: '#45423a',
  800: '#57544b',
  900: '#57544b',
  950: '#57544b',
};

/* The one signal colour, as a light-to-dark ramp around #e0482a. */
const signal = {
  50: '#fdf0ee',
  100: '#fae2dd',
  200: '#f4c1b7',
  300: '#ee9a8a',
  400: '#e77059',
  500: '#e0482a',
  600: '#c23f25',
  700: '#a5351f',
  800: '#872c1a',
  900: '#6d2415',
  950: '#4c1a0f',
};

/* amber was the warning and call-to-action hue (the ember look). Fills go
   the way of the prototype: its calls to action are black like Share
   (`bg-amber-500 text-slate-950` is ink with paper text), its tints are an
   ink wash. Only warning text (300 to 500) keeps a colour, the deep signal,
   so the signal stays sparing. */
const amberSurface = {
  50: INK,
  100: '#1f1e19',
  200: '#2a2923',
  300: '#3d3a33',
  400: '#2a2923',
  500: INK,
  600: '#a39f93',
  700: '#cfcabd',
  800: '#dcd8cc',
  900: '#ebe8df',
  950: '#f4f1ea',
};
const amberText = {
  50: INK,
  100: INK,
  200: '#2a2923',
  300: signal[700],
  400: signal[700],
  500: signal[600],
  600: signal[700],
  700: signal[800],
  800: signal[900],
  900: signal[950],
  950: signal[950],
};

/* Status hues keep their meaning; their ramps flip so dark-first tints,
   borders and dots land light on paper, and text takes a darker step. */
const INVERT = { 50: 950, 100: 900, 200: 800, 300: 700, 400: 600, 500: 500, 600: 400, 700: 300, 800: 200, 900: 100, 950: 50 };
const TEXT_ON_PAPER = { 50: 950, 100: 900, 200: 900, 300: 800, 400: 700, 500: 700, 600: 800, 700: 800, 800: 900, 900: 950, 950: 950 };
/* Green 700 is 4.4:1 on paper, so green text takes one more step. */
const GREEN_TEXT_ON_PAPER = { ...TEXT_ON_PAPER, 400: 800, 500: 800, 600: 800, 700: 900 };

const status = (ramp) => pick(ramp, INVERT);
const statusText = (ramp, map = TEXT_ON_PAPER) => pick(ramp, map);

/* emerald (success, "Live") was a blue-green; it becomes the prototype's
   plain ok green. cyan (info) was teal-leaning; it becomes sky blue. */
const surfaceScales = {
  slate: slateSurface,
  violet: violetSurface,
  white: INK,
  amber: amberSurface,
  emerald: status(stock.green),
  green: status(stock.green),
  cyan: status(stock.sky),
  sky: status(stock.sky),
  blue: status(stock.blue),
  indigo: status(stock.indigo),
  red: status(stock.red),
  rose: status(stock.rose),
  fuchsia: status(stock.fuchsia),
};

const textScales = {
  slate: slateText,
  violet: violetText,
  white: INK,
  amber: amberText,
  emerald: statusText(stock.green, GREEN_TEXT_ON_PAPER),
  green: statusText(stock.green, GREEN_TEXT_ON_PAPER),
  cyan: statusText(stock.sky),
  sky: statusText(stock.sky),
  blue: statusText(stock.blue),
  indigo: statusText(stock.indigo),
  red: statusText(stock.red),
  rose: statusText(stock.rose),
  fuchsia: statusText(stock.fuchsia),
};

/* ------------------------------------------------------------------------
 * Dark (#131): the same roles, inverted. The canvas is ink (#1a1915), cards
 * are one step lighter (#23221d), rules lighter again, and the low shades
 * are paper, so low-alpha tints lighten the canvas. Text runs from paper
 * down to the darkest grey that still passes AA on a card.
 * ---------------------------------------------------------------------- */

const DARK_CANVAS = '#1a1915';
const DARK_CARD = '#23221d';
const DARK_PAPER = '#f2efe8';

const darkSlateSurface = {
  50: '#201f1b',
  100: '#ece8de',
  200: '#dcd8cc',
  300: '#cfcabd',
  400: '#a39f93',
  500: '#8b877c',
  600: '#6b675d',
  700: '#45423a',
  800: '#34322b',
  900: DARK_CARD,
  950: DARK_CANVAS,
};

/* 800 to 950 were dark text on light chips; in dark those chips are paper
   (the calls to action), so their text is ink. */
const darkSlateText = {
  50: '#f9f8f3',
  100: DARK_PAPER,
  200: '#ece8de',
  300: '#dcd8cc',
  400: '#b9b4a7',
  500: '#a39f93',
  600: '#9a9689',
  700: '#9a9689',
  800: INK,
  900: INK,
  950: INK,
};

/* Accents are paper on the dark canvas; solid fills sit mid-grey so
   `bg-violet-500 text-white` (text-white is paper) still reads. */
const darkVioletSurface = {
  50: '#f9f8f3',
  100: DARK_PAPER,
  200: '#ece8de',
  300: '#dcd8cc',
  400: '#b9b4a7',
  500: '#6b675d',
  600: '#57544b',
  700: '#45423a',
  800: '#3a3831',
  900: '#2c2b25',
  950: '#24231e',
};
const darkVioletText = {
  50: '#f9f8f3',
  100: '#f9f8f3',
  200: '#f9f8f3',
  300: '#f9f8f3',
  400: '#ece8de',
  500: '#dcd8cc',
  600: '#dcd8cc',
  700: '#cfcabd',
  800: '#b9b4a7',
  900: '#b9b4a7',
  950: '#b9b4a7',
};

/* Calls to action are paper with ink text (the inverse of the black Share);
   warning text is the signal, lifted to read on the dark card. */
const darkAmberSurface = {
  50: '#f9f8f3',
  100: DARK_PAPER,
  200: '#ece8de',
  300: '#dcd8cc',
  400: '#e2ded3',
  500: DARK_PAPER,
  600: '#57544b',
  700: '#45423a',
  800: '#3a3831',
  900: '#2c2b25',
  950: '#24231e',
};
const darkAmberText = {
  50: '#f9f8f3',
  100: '#f9f8f3',
  200: '#ece8de',
  300: signal[300],
  400: signal[300],
  500: signal[400],
  600: signal[300],
  700: signal[200],
  800: signal[100],
  900: signal[50],
  950: signal[50],
};

/* Status hues on dark keep the stock ramps (the dark-first class names were
   written for them); text takes a lighter step so it passes AA on a card. */
const SAME = { 50: 50, 100: 100, 200: 200, 300: 300, 400: 400, 500: 500, 600: 600, 700: 700, 800: 800, 900: 900, 950: 950 };
const TEXT_ON_INK = { 50: 50, 100: 100, 200: 200, 300: 300, 400: 400, 500: 400, 600: 400, 700: 300, 800: 200, 900: 100, 950: 50 };
const darkStatus = (ramp) => pick(ramp, SAME);
const darkStatusText = (ramp) => pick(ramp, TEXT_ON_INK);

const darkSurfaceScales = {
  slate: darkSlateSurface,
  violet: darkVioletSurface,
  white: DARK_PAPER,
  amber: darkAmberSurface,
  emerald: darkStatus(stock.green),
  green: darkStatus(stock.green),
  cyan: darkStatus(stock.sky),
  sky: darkStatus(stock.sky),
  blue: darkStatus(stock.blue),
  indigo: darkStatus(stock.indigo),
  red: darkStatus(stock.red),
  rose: darkStatus(stock.rose),
  fuchsia: darkStatus(stock.fuchsia),
};

const darkTextScales = {
  slate: darkSlateText,
  violet: darkVioletText,
  white: DARK_PAPER,
  amber: darkAmberText,
  emerald: darkStatusText(stock.green),
  green: darkStatusText(stock.green),
  cyan: darkStatusText(stock.sky),
  sky: darkStatusText(stock.sky),
  blue: darkStatusText(stock.blue),
  indigo: darkStatusText(stock.indigo),
  red: darkStatusText(stock.red),
  rose: darkStatusText(stock.rose),
  fuchsia: darkStatusText(stock.fuchsia),
};

/**
 * Both themes' tables, by role. `paperTheme.test.ts` computes every contrast
 * ratio from these. Shadows are warm and soft on paper (the prototype's
 * floating cards), plain black on the dark canvas.
 */
const THEMES = {
  light: { surface: surfaceScales, text: textScales, shadowInk: '40 32 18' },
  dark: { surface: darkSurfaceScales, text: darkTextScales, shadowInk: '0 0 0' },
};

/* ------------------------------------------------------------------------
 * CSS variables. Class names resolve to `rgb(var(--color-slate-900) / a)`;
 * the values live under `:root` and `:root[data-theme="dark"]`.
 * ---------------------------------------------------------------------- */

const channels = (hex) => {
  const clean = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16)).join(' ');
};

/** `--color-slate-900` (fills, borders, rings) or `--text-slate-900` (text, caret). */
const varName = (role, scale, shade) => `--${role}-${scale}${shade === undefined ? '' : `-${shade}`}`;

const themeVariables = ({ surface, text, shadowInk }) => {
  const vars = {};
  for (const [role, scales] of [['color', surface], ['text', text]]) {
    for (const [scale, value] of Object.entries(scales)) {
      if (typeof value === 'string') vars[varName(role, scale)] = channels(value);
      else for (const shade of SHADES) vars[varName(role, scale, shade)] = channels(value[shade]);
    }
  }
  vars['--shadow-ink'] = shadowInk;
  return vars;
};

const colorRefs = (role, scales) =>
  Object.fromEntries(
    Object.entries(scales).map(([scale, value]) => [
      scale,
      typeof value === 'string'
        ? `rgb(var(${varName(role, scale)}) / <alpha-value>)`
        : Object.fromEntries(SHADES.map((shade) => [shade, `rgb(var(${varName(role, scale, shade)}) / <alpha-value>)`])),
    ]),
  );

/* ------------------------------------------------------------------------
 * Layers (#245): what sits on top of what has six names and no loose number.
 * `z-content` ... `z-toast` are the classes; `var(--z-toast)` is the same
 * value for inline styles and CSS. Order, low to high: content (the Scene),
 * chrome (toolbars and zones over it), panel (docked and floating Panels),
 * modal (dialogs, sheets), popover (menus and tooltips, which open from
 * inside a dialog), toast (above everything, so a toast fired while a dialog
 * is open stays visible). The stock `z-50` of the primitives equals `modal`
 * until each one moves to its name.
 * ---------------------------------------------------------------------- */
const LAYERS = { content: 0, chrome: 10, panel: 30, modal: 50, popover: 60, toast: 70 };

const themeTokens = plugin(({ addBase }) => {
  addBase({
    ':root': {
      ...themeVariables(THEMES.light),
      ...Object.fromEntries(Object.entries(LAYERS).map(([name, z]) => [`--z-${name}`, String(z)])),
    },
    ':root[data-theme="dark"]': themeVariables(THEMES.dark),
  });
});

const surfaceRefs = colorRefs('color', surfaceScales);
const textRefs = colorRefs('text', textScales);

/** @type {import('tailwindcss').Config} */
module.exports = {
  /* `dark:` variants follow the same attribute as the tokens. */
  darkMode: ['selector', '[data-theme="dark"]'],
  content: ['./index.html', './src/**/*.{ts,tsx,js,jsx}'],
  theme: {
  	/* One text scale (#235), in px so the root-size steps in index.css do not
  	   add a second set of near-equal sizes. Names: 2xs 10, xs 11, caption 12,
  	   sm 13, base 14, lg 18, xl 20, 2xl 24, 3xl 28. `textSizeGuard.test.ts`
  	   fails on a raw `text-[Npx]`; keep `TEXT_SIZES` in
  	   `src/shared/lib/utils.ts` in step with this list. */
  	fontSize: {
  		'2xs': '10px',
  		xs: ['11px', '1rem'],
  		caption: '12px',
  		sm: ['13px', '1.25rem'],
  		base: ['14px', '1.5rem'],
  		lg: ['18px', '1.75rem'],
  		xl: ['20px', '1.75rem'],
  		'2xl': ['24px', '2rem'],
  		'3xl': ['28px', '2.25rem'],
  	},
  	extend: {
  		fontFamily: {
  			sans: ['var(--font-body)'],
  			mono: ['var(--font-mono)'],
  			/* The dataset title's serif (the prototype uses Instrument Serif). No
  			   serif is bundled yet, so a good system serif stands in. */
  			serif: ['"Instrument Serif"', '"Iowan Old Style"', '"Palatino Linotype"', 'Palatino', ...defaultTheme.fontFamily.serif]
  		},
  		colors: {
  			...surfaceRefs,
  			border: 'hsl(var(--border))',
  			input: 'hsl(var(--input))',
  			ring: 'hsl(var(--ring))',
  			/* The signal as a fill or border (`bg-signal`, `border-signal/30`, `bg-signal/10`): the
  			   signal itself, the same value as `ring`. It was only ever under `textColor`, so every
  			   fill, border and tint written with it drew nothing. `text-signal` stays the deeper
  			   text step (see `textColor` below, which wins for text). */
  			signal: 'hsl(var(--ring))',
  			background: 'hsl(var(--background))',
  			foreground: 'hsl(var(--foreground))',
  			primary: {
  				DEFAULT: 'hsl(var(--primary))',
  				foreground: 'hsl(var(--primary-foreground))'
  			},
  			secondary: {
  				DEFAULT: 'hsl(var(--secondary))',
  				foreground: 'hsl(var(--secondary-foreground))'
  			},
  			muted: {
  				DEFAULT: 'hsl(var(--muted))',
  				foreground: 'hsl(var(--muted-foreground))'
  			},
  			accent: {
  				DEFAULT: 'hsl(var(--accent))',
  				foreground: 'hsl(var(--accent-foreground))'
  			},
  			destructive: {
  				DEFAULT: 'hsl(var(--destructive))',
  				foreground: 'hsl(var(--destructive-foreground))'
  			},
  			card: {
  				DEFAULT: 'hsl(var(--card))',
  				foreground: 'hsl(var(--card-foreground))'
  			},
  			/* The --popover/--popover-foreground variables were always defined in
  			   index.css, but never mapped here, so every `bg-popover` /
  			   `text-popover-foreground` class the shadcn primitives emit resolved
  			   to nothing. The block context menu (Rename/Recapture/Move/Delete)
  			   rendered fully transparent over the canvas as a result. */
  			popover: {
  				DEFAULT: 'hsl(var(--popover))',
  				foreground: 'hsl(var(--popover-foreground))'
  			},
  			shiki: {
  				light: 'var(--shiki-light)',
  				'light-bg': 'var(--shiki-light-bg)',
  				dark: 'var(--shiki-dark)',
  				'dark-bg': 'var(--shiki-dark-bg)'
  			}
  		},
  		/* A bare `ring-1` or `ring-2` is the signal at full strength, like `ring-ring`: focus is
  		   always the signal (design.md), never Tailwind's stock blue at 50%. */
  		ringColor: {
  			DEFAULT: 'hsl(var(--ring))'
  		},
  		ringOpacity: {
  			DEFAULT: '1'
  		},
  		/* Text has its own table (see the remaps above), and two roles read differently as text:
  		   `text-signal` is the signal stepped for small text, deeper on paper and lifted on ink
  		   (`text-ring` stays the signal itself, for marks drawn in currentColor), and
  		   `text-destructive` is a red that reads on both themes' cards, apart from the
  		   `bg-destructive` fill. */
  		textColor: {
  			...textRefs,
  			signal: 'hsl(var(--signal-text))',
  			destructive: {
  				DEFAULT: 'hsl(var(--destructive-text))'
  			}
  		},
  		/* The caret is text: `caret-violet-300` must be ink, not a pale fill. */
  		caretColor: textRefs,
  		zIndex: Object.fromEntries(Object.keys(LAYERS).map((name) => [name, `var(--z-${name})`])),
  		borderRadius: {
  			lg: 'var(--radius)',
  			md: 'calc(var(--radius) - 2px)',
  			sm: 'calc(var(--radius) - 4px)'
  		},
  		boxShadow: {
  			sm: `0 1px 2px 0 rgb(var(--shadow-ink) / 0.08)`,
  			DEFAULT: `0 1px 3px 0 rgb(var(--shadow-ink) / 0.1), 0 1px 2px -1px rgb(var(--shadow-ink) / 0.08)`,
  			md: `0 6px 14px -8px rgb(var(--shadow-ink) / 0.3), 0 2px 4px -2px rgb(var(--shadow-ink) / 0.1)`,
  			lg: `0 18px 40px -24px rgb(var(--shadow-ink) / 0.45), 0 2px 6px -3px rgb(var(--shadow-ink) / 0.16)`,
  			xl: `0 24px 50px -24px rgb(var(--shadow-ink) / 0.45), 0 4px 10px -4px rgb(var(--shadow-ink) / 0.16)`,
  			'2xl': `0 32px 64px -28px rgb(var(--shadow-ink) / 0.5), 0 6px 14px -6px rgb(var(--shadow-ink) / 0.18)`
  		},
  		keyframes: {
  			'collapsible-down': {
  				from: {
  					height: '0'
  				},
  				to: {
  					height: 'var(--radix-collapsible-content-height)'
  				}
  			},
  			'collapsible-up': {
  				from: {
  					height: 'var(--radix-collapsible-content-height)'
  				},
  				to: {
  					height: '0'
  				}
  			},
  			'typing-dot-bounce': {
  				'0%,40%': {
  					transform: 'translateY(0)'
  				},
  				'20%': {
  					transform: 'translateY(-0.25rem)'
  				}
  			},
  			'fade-up': {
  				from: {
  					opacity: '0',
  					transform: 'translateY(8px)'
  				},
  				to: {
  					opacity: '1',
  					transform: 'translateY(0)'
  				}
  			}
  		},
  		animation: {
  			'collapsible-down': 'collapsible-down 0.2s ease-out',
  			'collapsible-up': 'collapsible-up 0.2s ease-out',
  			'typing-dot-bounce': 'typing-dot-bounce 1.25s ease-out infinite',
  			'fade-up': 'fade-up 0.5s ease-out both'
  		}
  	}
  },
  /* `tailwindcss-animate` gives shadcn's enter and exit classes (`animate-in`, `fade-in-0`,
     `zoom-in-95`, `slide-in-from-top-2`) their keyframes; without it menus and dialogs opened
     with no motion at all (design.md, Motion; audit D11). Reduced motion keeps only the fade
     (`index.css`). */
  plugins: [themeTokens, require('tailwindcss-animate')]
};

/** Both themes' colour tables, for `paperTheme.test.ts` (Tailwind ignores this key). */
module.exports.semantraThemes = THEMES;

/** The six layers and their values, for `sonner.test.tsx` (Tailwind ignores this key). */
module.exports.semantraLayers = LAYERS;
