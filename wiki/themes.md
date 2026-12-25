# Themes

UPC comes with nine themes. Each one has its own colours, fonts, corners, bar shape, background and effect. The layout stays the same in every theme: menus, pages and buttons are where you know them. If none of them fits, build your own theme in the editor and share it as a file.

See all of them on the website: [Design your Ultimate Private Cloud](https://upc.techbygiusi.com/design.html).

![The theme picker in the settings with the nine themes and the tile Custom theme](../website/static/design/picker.webp)

## The nine themes

| Theme | Look | Fonts | Effect |
| --- | --- | --- | --- |
| Neon | Hacker look: near black, neon green, square corners. The start theme of every new UPC. | Chakra Petch, IBM Plex Sans, JetBrains Mono | Glitch |
| Clear | Light and calm: pastel colours, soft corners. | Figtree | Bloom |
| Northern Light | Polar night: night blue, pastel light blue, round shapes. | Lexend | Aurora |
| Crimson | Dark grey with pastel red and strong frames. | Space Mono, Inter | Pulse |
| Blueprint | Technical drawing: white lines on blue. | Barlow Condensed, Barlow, Share Tech Mono | Sketch |
| Newsprint | Printed page: serifs, rules instead of boxes. | Newsreader, Source Sans 3 | Press |
| Studio | Like a hi-fi device: housing grey, signal orange. | Archivo, DM Mono | Level |
| Deep Sea | Under water: dark petrol, coral red, soft shapes. | Barlow, DM Mono | Wave |
| Phosphor | Green tube screen: phosphor green, scanlines, terminal. | Roboto Condensed, Share Tech Mono | Tube |

All fonts ship with UPC and load from your own server, nothing is fetched from outside.

![The dashboard in the theme Crimson](../website/static/design/crimson-dashboard.webp)

## Who picks the theme

It depends on the usage mode.

- **Only for me:** you pick the theme under Settings · Appearance & language · Theme. It applies at once and follows you to every device.
- **Share with friends:** the administrator picks the default theme in the admin mode under Portal settings · Theme, a custom theme included. It applies to everyone who has not picked their own. Each user can choose a theme under Settings · Appearance & language · Theme; their choice wins over the default. **Use default** follows the default again. The administrator account always uses the default theme.

Every e-mail from UPC uses the theme of its recipient. The sign-in page uses the default theme.

## Effects

Every theme has its own effect: the short motion when windows, menus and switches react. Neon glitches, Crimson pulses like a heartbeat, Phosphor switches on like an old screen.

![The twelve effects in the theme editor](../website/static/design/editor-effect.webp)

Do you prefer calm? Switch off Effect under Settings · Appearance & language. UPC then uses soft fades only. If your system asks for reduced motion, UPC follows it.

## App logos

In Clear, Northern Light, Crimson and Deep Sea the app tiles show the real logo of each app; the other themes show the monogram. A logo with its own background fills the whole tile, a logo without one sits centred on the tile. Apps without a logo keep the monogram. In your own theme the switch **App logos** decides.

## Build your own theme

Click the tile **Custom theme** in the theme picker. The editor opens over the whole page, and the whole portal shows your theme while you change it.

![The theme editor with the custom theme My Crimson](../website/static/design/editor.webp)

| Part | What you set |
| --- | --- |
| Name and base | A name and the theme to start from. The editor copies all values of that theme. |
| Colours | Page, card, sidebar & menu, line, text, accent, OK, warning and error. UPC keeps text readable and derives every other shade from these nine. *Sidebar & menu* colours the sidebar, the account button and the account menu, so they can stand out from the cards (for example a dark sidebar beside light cards); by default it is the card colour. Page and card may differ in brightness, for example a dark page with light cards: the text then adapts on each of the two, so it stays readable everywhere. |
| Fonts | One font each for headings, text and numbers, from the fonts that ship with UPC. |
| Corners | Rounding of cards and of buttons and fields, from 0 (square like Neon) to 24 px. |
| Bars | Shape of the segments in every bar: squares, dots, lines, diamonds, centre line or solid. Solid has a switch **Rounded** for bars with round ends. |
| Background | A subtle pattern on the page colour: plain, noise, paper, grid, scanlines or dots. |
| Background strength | How strong the pattern is, from 0 % (off) to 200 %. 100 % is the pattern as designed. |
| Pattern spacing | Only for dots and grid: how far apart the dots or lines are, from 50 % to 300 % (100 % = 14 px dots, 24 px grid). |
| Effect | One of the effects of the themes, or Focus or Fade. |
| App logos | Real app logos on the app tiles instead of the monogram. |

**Save** keeps the theme and takes you back to the settings. **Cancel** brings the previous theme back. There is one custom theme per account; with "Share with friends" the administrator also has one for the default theme of the portal.

**Delete theme** at the bottom right of the editor removes a saved custom theme. UPC asks once in the same place (Cancel or Delete). If the custom theme was active, Neon takes over; an active built-in theme stays. The tile then shows **+ New** again. Export the theme first if you may want it back.

## Export and import

A theme travels as a small file named `<name>.upc-theme.json`.

- **Export:** in the editor click Export. Your browser downloads the file.
- **Import:** open Custom theme, click Import and pick a file. The editor shows the theme at once; Save keeps it.

A theme file holds only values, no code and no pictures. UPC checks every value on import: unknown fonts, bars, backgrounds, effects and colours that are not `#rrggbb` fall back to the values of Neon, and files over 20 KB are refused.

```json
{
  "upcTheme": 1,
  "name": "My Crimson",
  "base": "crimson",
  "colors": {
    "bg": "#121214", "surface": "#1a1a1c", "chrome": "#1a1a1c", "line": "#3a3a3f", "text": "#cfcccd",
    "accent": "#e08088", "ok": "#7cc7ac", "warn": "#e9c27a", "danger": "#ff5468"
  },
  "fonts": { "heading": "Space Mono", "text": "Inter", "numbers": "Inter" },
  "radius": 14,
  "buttonRadius": 12,
  "bars": "squares",
  "background": "plain",
  "backgroundStrength": 100,
  "backgroundSpacing": 100,
  "effect": "pulse"
}
```

| Field | Values |
| --- | --- |
| `name` | Up to 40 characters. |
| `base` | `neon`, `klar`, `nordlicht`, `crimson`, `blaupause`, `zeitung`, `studio`, `tiefsee` or `phosphor`. |
| `colors` | `bg`, `surface`, `chrome` (sidebar & menu, optional: missing means the card colour), `line`, `text`, `accent`, `ok`, `warn`, `danger` as `#rrggbb`. |
| `fonts` | `heading`, `text`, `numbers`: Chakra Petch, IBM Plex Sans, JetBrains Mono, Archivo, Barlow, Barlow Condensed, DM Mono, Figtree, Inter, Lexend, Newsreader, Roboto Condensed, Share Tech Mono, Source Sans 3 or Space Mono. |
| `radius`, `buttonRadius` | 0 to 24. |
| `bars` | `squares`, `dots`, `lines`, `diamonds`, `center`, `solid` or `solid-round`. |
| `background` | `plain`, `noise`, `paper`, `grid`, `scanlines` or `dots`. |
| `backgroundStrength` | 0 to 200 (per cent). Missing means 100. |
| `backgroundSpacing` | 50 to 300 (per cent), used by `dots` and `grid`. Missing means 100. |
| `effect` | `glitch`, `bloom`, `aurora`, `type`, `draw`, `press`, `level`, `wave`, `tube`, `focus`, `pulse` or `fade`. |

Try it with the sample file [My Crimson](../website/static/themes/my-crimson.upc-theme.json): Crimson as a theme file, ready to change.
