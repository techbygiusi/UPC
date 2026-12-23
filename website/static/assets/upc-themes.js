// The nine themes of UPC for the website: name, look, fonts, effect and the colours of the portal.
// Used by the start page (terminal command `theme`) and by the Design page. Values as in the portal.
window.UPC_THEMES = [
  { id: 'neon', name: 'Neon', mood: 'Hacker look: near black, neon green, square corners.', fonts: 'Chakra Petch, IBM Plex Sans, JetBrains Mono', fx: 'glitch', fxName: 'Glitch', fxText: 'Stripes shift, colours split for a moment.', corners: 0,
    c: { bg: '#070909', surface: '#0d1011', line: '#222a2c', heading: '#f0f5ee', text: '#c3cdc9', soft: '#8b9895', accent: '#c5ff3a', ok: '#c5ff3a', warn: '#ffe500', danger: '#ff2d95' }, mono: '"JetBrains Mono", ui-monospace, monospace' },
  { id: 'clear', name: 'Clear', mood: 'Light and calm: pastel colours, soft corners.', fonts: 'Figtree', fx: 'bloom', fxName: 'Bloom', fxText: 'Windows grow in softly, a ring spreads around switches.', corners: 12,
    c: { bg: '#f5f4fb', surface: '#ffffff', line: '#e4e2f0', heading: '#2b2947', text: '#46445f', soft: '#686583', accent: '#504a9e', ok: '#1f684b', warn: '#875200', danger: '#a5344e' }, mono: 'ui-monospace, monospace' },
  { id: 'northern-light', name: 'Northern Light', mood: 'Polar night: night blue, pastel light blue, round shapes.', fonts: 'Lexend', fx: 'aurora', fxName: 'Aurora', fxText: 'Content rises softly and glows for a moment.', corners: 18,
    c: { bg: '#0d1120', surface: '#161b30', line: '#2a3150', heading: '#eef5ff', text: '#c6cfe4', soft: '#8f9bbd', accent: '#a8d2ff', ok: '#7ee0b0', warn: '#f4c56a', danger: '#ff8fa3' }, mono: 'ui-monospace, monospace' },
  { id: 'crimson', name: 'Crimson', mood: 'Dark grey with pastel red and strong frames.', fonts: 'Space Mono, Inter', fx: 'pulse', fxName: 'Pulse', fxText: 'Windows open with a short heartbeat, switches pulse twice.', corners: 14,
    c: { bg: '#121214', surface: '#1a1a1c', line: '#3a3a3f', heading: '#f5f3f3', text: '#cfcccd', soft: '#a09da1', accent: '#e08088', ok: '#7cc7ac', warn: '#e9c27a', danger: '#ff5468' }, mono: 'ui-monospace, monospace' },
  { id: 'blueprint', name: 'Blueprint', mood: 'Technical drawing: white lines on blue.', fonts: 'Barlow Condensed, Barlow, Share Tech Mono', fx: 'draw', fxName: 'Sketch', fxText: 'The frame appears first, then the content.', corners: 0,
    c: { bg: '#0b3a82', surface: '#0f438f', line: '#5b8ace', heading: '#ffffff', text: '#dce9fb', soft: '#b3cdf0', accent: '#ffffff', ok: '#93efb4', warn: '#ffd84a', danger: '#ffb3a6' }, mono: 'ui-monospace, monospace' },
  { id: 'newsprint', name: 'Newsprint', mood: 'Printed page: serifs, rules instead of boxes.', fonts: 'Newsreader, Source Sans 3', fx: 'press', fxName: 'Press', fxText: 'Content is printed from top to bottom.', corners: 0,
    c: { bg: '#efede6', surface: '#efede6', line: '#c3c7bf', heading: '#14170f', text: '#33382e', soft: '#5c6257', accent: '#14523a', ok: '#1f6b45', warn: '#8a5a00', danger: '#b3261e' }, mono: 'ui-monospace, monospace' },
  { id: 'studio', name: 'Studio', mood: 'Like a hi-fi device: housing grey, signal orange.', fonts: 'Archivo, DM Mono', fx: 'level', fxName: 'Level', fxText: 'Content swings like a VU meter and snaps in.', corners: 6,
    c: { bg: '#c9cbc8', surface: '#dfe0dd', line: '#aeb1ad', heading: '#1a1b1a', text: '#343634', soft: '#535753', accent: '#d63c00', ok: '#1c6136', warn: '#7a5200', danger: '#a3123a' }, mono: 'ui-monospace, monospace' },
  { id: 'deep-sea', name: 'Deep Sea', mood: 'Under water: dark petrol, coral red, soft shapes.', fonts: 'Barlow, DM Mono', fx: 'wave', fxName: 'Wave', fxText: 'A soft wave reveals content from below.', corners: 14,
    c: { bg: '#06191d', surface: '#0b252a', line: '#17404a', heading: '#e9fbf8', text: '#bfe1dd', soft: '#7fa9a6', accent: '#ff8f78', ok: '#5fe0c0', warn: '#ffd27a', danger: '#ff5f7e' }, mono: 'ui-monospace, monospace' },
  { id: 'phosphor', name: 'Phosphor', mood: 'Green tube screen: phosphor green, scanlines, terminal.', fonts: 'Roboto Condensed, Share Tech Mono', fx: 'tube', fxName: 'Tube', fxText: 'Content switches on like an old screen.', corners: 0,
    c: { bg: '#060b04', surface: '#0b1608', line: '#22461b', heading: '#52f03c', text: '#43d034', soft: '#2f9126', accent: '#52f03c', ok: '#9cf06a', warn: '#ffc94a', danger: '#ff6a4a' }, mono: 'ui-monospace, monospace' }
];
