// The panel's CSS, from Orca's --orca-* theme variables; state colours are mid-tones that read on both themes.
export const STYLE = `
:root { color-scheme: light dark; --you: #e5484d; --blocked: #f08c00; --running: #3b82f6; --waiting: #9ca3af; --done: #30a46c; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--orca-background); color: var(--orca-foreground); font: 12px/1.4 var(--orca-font-sans, system-ui, sans-serif); }
#app { padding: 10px 12px 16px; }
.top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
h1 { font-size: 14px; margin: 0; font-weight: 600; }
.counts { display: flex; gap: 8px; align-items: center; color: var(--orca-muted-foreground); font-size: 11px; margin: 4px 0 8px; flex-wrap: wrap; }
.count-you { color: var(--you); font-weight: 600; }
.count-blocked { color: var(--blocked); font-weight: 600; }
.controls { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
select, button { font: inherit; color: inherit; background: var(--orca-secondary); border: 1px solid var(--orca-border); border-radius: 6px; padding: 2px 6px; }
button { cursor: pointer; }
button:hover { background: var(--orca-accent); }
label.toggle { display: inline-flex; gap: 4px; align-items: center; color: var(--orca-muted-foreground); }
.tabs { display: flex; gap: 2px; margin-left: auto; }
.tabs button { border-radius: 6px; background: transparent; }
.tabs button[aria-selected="true"] { background: var(--orca-accent); color: var(--orca-accent-foreground); }
.graph { display: block; overflow: visible; }
.edge path { fill: none; stroke: var(--orca-border); stroke-width: 1.5; }
.edge.recent path { stroke: var(--running); }
.edge.waiting path { stroke: var(--blocked); stroke-dasharray: 4 3; }
.edge .pulse { fill: var(--running); }
.edge .wait { font-size: 9px; fill: var(--blocked); text-anchor: middle; }
.node circle { fill: var(--orca-card); stroke: var(--orca-muted-foreground); stroke-width: 1.5; }
.node.bot { cursor: pointer; }
.node.worker circle { fill: var(--orca-muted); stroke-dasharray: 2 2; }
.node.quiet { opacity: 0.45; }
.node .initials { font-size: 11px; font-weight: 600; text-anchor: middle; fill: var(--orca-foreground); }
.node .name { font-size: 10px; text-anchor: middle; fill: var(--orca-muted-foreground); }
.node .more { font-size: 9px; fill: var(--orca-muted-foreground); }
.chip { cursor: pointer; outline: none; }
.chip rect, .chip circle { stroke: none; }
.chip text { font-size: 9px; font-weight: 600; text-anchor: middle; fill: #fff; pointer-events: none; }
.chip:focus rect, .chip:hover rect, .chip:focus circle, .chip:hover circle { stroke: var(--orca-ring); stroke-width: 2; }
.chip.you rect, .chip.you circle, .dot.you { fill: var(--you); background: var(--you); }
.chip.blocked rect, .chip.blocked circle, .dot.blocked { fill: var(--blocked); background: var(--blocked); }
.chip.running rect, .chip.running circle, .dot.running { fill: var(--running); background: var(--running); }
.chip.waiting rect, .chip.waiting circle, .dot.waiting { fill: var(--waiting); background: var(--waiting); }
.chip.done rect, .chip.done circle, .dot.done { fill: var(--done); background: var(--done); }
.chip .you-dot { fill: var(--you); stroke: var(--orca-background); stroke-width: 1.5; }
.legend { display: flex; gap: 10px; flex-wrap: wrap; color: var(--orca-muted-foreground); font-size: 10px; margin-top: 6px; }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; vertical-align: middle; margin-right: 4px; }
#card { position: fixed; z-index: 5; max-width: 240px; padding: 8px; border-radius: var(--orca-radius, 8px); background: var(--orca-popover); color: var(--orca-popover-foreground); border: 1px solid var(--orca-border); box-shadow: 0 4px 16px rgba(0,0,0,.2); pointer-events: none; }
#card[hidden] { display: none; }
.card-title { margin: 2px 0 4px; }
.card-why { color: var(--you); margin-top: 4px; }
.steps { display: inline-flex; gap: 2px; margin-right: 6px; }
.step { width: 14px; height: 14px; border-radius: 3px; font-size: 9px; display: inline-flex; align-items: center; justify-content: center; background: var(--orca-muted); color: var(--orca-muted-foreground); }
.step.done { background: var(--done); color: #fff; }
.step.active { background: var(--running); color: #fff; }
.step.blocked { background: var(--you); color: #fff; }
.muted { color: var(--orca-muted-foreground); }
.small { font-size: 10px; margin-top: 4px; }
.row { padding: 6px 0; border-bottom: 1px solid var(--orca-border); }
.row-main { cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row-sub { display: flex; align-items: center; gap: 6px; margin-top: 3px; flex-wrap: wrap; }
.row-actions { display: flex; gap: 4px; margin-top: 4px; }
.why { color: var(--you); }
button.link { font-size: 11px; padding: 1px 6px; }
.note { margin-top: 6px; font-size: 11px; }
.note.danger, .error { color: var(--you); }
.error { margin: 6px 0; }
.empty { padding: 16px 0; text-align: center; }
`
