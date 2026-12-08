// The panel's CSS, from Orca's --orca-* theme variables; state colours are mid-tones that read on both themes.
import { typeVars } from './tokens'

// Every text size is a token from tokens.ts (Orca's component sizes), never a number here.
export const STYLE = `
:root { ${typeVars()} color-scheme: light dark; --you: #e5484d; --blocked: #f08c00; --running: #3b82f6; --waiting: #9ca3af; --idle: #9ca3af; --done: #30a46c; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--orca-background); color: var(--orca-foreground); font-family: var(--orca-font-sans, system-ui, sans-serif); font-size: var(--mv-body); font-weight: var(--mv-body-weight); line-height: var(--mv-body-line); }
#app { padding: 10px 12px 16px; }
.top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
h1 { margin: 0; font-size: var(--mv-title); font-weight: var(--mv-title-weight); line-height: var(--mv-title-line); }
.counts { display: flex; gap: 8px; align-items: center; color: var(--orca-muted-foreground); font-size: var(--mv-secondary); font-weight: var(--mv-secondary-weight); line-height: var(--mv-secondary-line); margin: 4px 0 8px; flex-wrap: wrap; }
.count-you { color: var(--you); font-weight: 600; }
.count-blocked { color: var(--blocked); font-weight: 600; }
.controls { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
select, button { font: inherit; color: inherit; background: var(--orca-secondary); border: 1px solid var(--orca-border); border-radius: 6px; height: var(--mv-control-h); padding: 0 10px; }
button { cursor: pointer; }
button:hover { background: var(--orca-accent); }
label.toggle { display: inline-flex; gap: 4px; align-items: center; color: var(--orca-muted-foreground); }
.tabs { display: flex; gap: 2px; margin-left: auto; }
.tabs button { border-radius: 6px; background: transparent; }
.tabs button[aria-selected="true"] { background: var(--orca-accent); color: var(--orca-accent-foreground); }
.graph { display: block; overflow: visible; margin-top: 2px; }
.defs { position: absolute; }
/* Lanes as cards, like the PR Reviews panel: border, radius, card background, a ghost caret button. */
.lanes { display: flex; flex-direction: column; gap: 8px; }
.lane-card { border: 1px solid var(--orca-border); border-radius: var(--orca-radius, 8px); background: var(--orca-card); padding: 8px 10px; }
.lane-top { display: flex; gap: 4px; align-items: flex-start; }
.icon-btn { display: inline-flex; align-items: center; justify-content: center; width: var(--mv-control-h); height: var(--mv-control-h); padding: 0; border: 0; background: transparent; border-radius: 6px; color: var(--orca-muted-foreground); flex: none; }
.icon-btn:hover { background: var(--orca-accent); color: var(--orca-foreground); }
.icon-btn:focus-visible { outline: 2px solid var(--orca-ring); outline-offset: 1px; }
.caret path { fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.lane-text { min-width: 0; flex: 1; cursor: pointer; outline: none; padding-top: 6px; }
.lane-text:focus-visible { outline: 2px solid var(--orca-ring); border-radius: 4px; }
.lane-title { font-size: var(--mv-body); font-weight: var(--mv-body-weight); line-height: var(--mv-body-line); }
.lane-title b { font-size: var(--mv-heading); font-weight: var(--mv-heading-weight); line-height: var(--mv-heading-line); margin-right: 2px; }
.lane-text:hover .lane-title .lane-name { text-decoration: underline; text-underline-offset: 2px; }
.lane-meta { font-size: var(--mv-secondary); font-weight: var(--mv-secondary-weight); line-height: var(--mv-secondary-line); color: var(--orca-muted-foreground); margin-top: 2px; }
.lane-summary { font-size: var(--mv-small); font-weight: var(--mv-small-weight); line-height: var(--mv-small-line); color: var(--orca-muted-foreground); margin-top: 2px; }
.lane-title .dot { margin-right: 6px; }
.state.you, .ring.you { fill: var(--you); stroke: var(--you); }
.state.blocked, .ring.blocked { fill: var(--blocked); stroke: var(--blocked); }
.state.running, .ring.running { fill: var(--running); stroke: var(--running); }
.state.waiting, .ring.waiting { fill: var(--waiting); stroke: var(--waiting); }
.state.done, .ring.done { fill: var(--done); stroke: var(--done); }
.count { font-size: var(--mv-badge); font-weight: var(--mv-badge-weight); line-height: var(--mv-badge-line); color: var(--orca-muted-foreground); background: var(--orca-muted); border: 1px solid var(--orca-border); border-radius: 999px; padding: 0 6px; margin-left: 6px; white-space: nowrap; }
.count-running { color: var(--running); font-weight: 600; }
.more-lanes { margin-top: 8px; width: 100%; }
select.window { width: auto; }
.ring { fill: none !important; stroke-width: 2.5; }
.spine { fill: none; stroke: var(--orca-border); stroke-width: 1; stroke-dasharray: 1 3; }
.edge path { fill: none; stroke: var(--orca-muted-foreground); stroke-width: 1.4; opacity: .75; }
.edge.recent path { stroke: var(--running); opacity: 1; }
.edge.waiting path { stroke: var(--blocked); stroke-dasharray: 4 3; opacity: 1; }
.edge .pulse { fill: var(--running); }
.edge .wait { font-size: var(--mv-small); font-weight: var(--mv-small-weight); line-height: var(--mv-small-line); fill: var(--blocked); text-anchor: middle; }
.arrow path { fill: var(--orca-muted-foreground); }
.arrow.recent path { fill: var(--running); }
.arrow.waiting path { fill: var(--blocked); }
.node text { text-anchor: middle; pointer-events: none; }
.node .l1 { font-size: var(--mv-label); font-weight: var(--mv-label-weight); line-height: var(--mv-label-line); fill: var(--orca-foreground); }
.node .l1.stage { font-size: var(--mv-small); font-weight: var(--mv-small-weight); line-height: var(--mv-small-line); fill: var(--orca-muted-foreground); }
.node .l2 { font-size: var(--mv-small); font-weight: var(--mv-small-weight); line-height: var(--mv-small-line); fill: var(--orca-muted-foreground); }
.node[data-chat] { cursor: pointer; outline: none; }
.node[data-chat]:hover .body, .node[data-chat]:focus .body { stroke-width: 3; }
.node .body { stroke-width: 2; fill: var(--orca-muted); stroke: var(--orca-muted-foreground); }
.node.worker .body { stroke-dasharray: 2 2; }
.node.origin .body { stroke-width: 1.5; }
/* The folded chats: one dot per chat in its bot's colour (a worker hollow); the whole marker opens them. */
.node.more { cursor: pointer; outline: none; }
.node.more .hit { fill: transparent; }
.node.more:hover .hit, .node.more:focus-visible .hit { fill: var(--orca-accent); opacity: .45; }
.node.more:focus-visible .hit { stroke: var(--orca-ring); stroke-width: 1.5; }
.fold-dot { fill: var(--orca-muted-foreground); stroke: none; }
.fold-dot[class*=" c"] { fill: var(--bot); }
.fold-dot.worker { fill: none !important; stroke: var(--bot, var(--orca-muted-foreground)); stroke-width: 1.5; }
.node[data-pr] { cursor: pointer; }
.dot-stage.done { fill: var(--done); }
.dot-stage.todo { fill: none; stroke: var(--orca-muted-foreground); stroke-width: 1.2; }
.pill { stroke-width: 0; }
.pill.plain { fill: var(--orca-muted); stroke: var(--orca-border); stroke-width: 1; }
.pill.blocked { fill: var(--blocked); }
.pill.done { fill: var(--done); }
.pill-text { font-size: var(--mv-badge); font-weight: var(--mv-badge-weight); line-height: var(--mv-badge-line); fill: var(--orca-foreground); }
.pill-text.blocked { fill: #1f2328; }
.pill-text.done { fill: #fff; }
/* Bot colours stay clear of the state colours (red, amber, blue, green, gray). */
.c0 { --bot: #8b5cf6; } .c1 { --bot: #14b8a6; } .c2 { --bot: #ec4899; } .c3 { --bot: #b8860b; }
.c4 { --bot: #d946ef; } .c5 { --bot: #0891b2; } .c6 { --bot: #a0522d; } .c7 { --bot: #6366f1; }
.node .body[class*=" c"] { stroke: var(--bot); fill: color-mix(in srgb, var(--bot) 35%, var(--orca-card, transparent)); }
.dot[class*=" c"] { background: var(--bot); }
.idle { color: var(--orca-muted-foreground); font-size: var(--mv-small); font-weight: var(--mv-small-weight); line-height: var(--mv-small-line); margin-top: 4px; }
.dot.you { background: var(--you); } .dot.blocked { background: var(--blocked); } .dot.running { background: var(--running); } .dot.waiting { background: var(--waiting); } .dot.done { background: var(--done); } .dot.idle { background: transparent; box-shadow: inset 0 0 0 1.5px var(--idle); }
.legend { display: flex; gap: 10px; flex-wrap: wrap; color: var(--orca-muted-foreground); font-size: var(--mv-small); font-weight: var(--mv-small-weight); line-height: var(--mv-small-line); margin-top: 6px; }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; vertical-align: middle; margin-right: 4px; }
#card { position: fixed; z-index: 5; max-width: 240px; padding: 8px; border-radius: var(--orca-radius, 8px); background: var(--orca-popover); color: var(--orca-popover-foreground); border: 1px solid var(--orca-border); box-shadow: 0 4px 16px rgba(0,0,0,.2); pointer-events: none; }
#card[hidden] { display: none; }
.card-title { margin: 2px 0 4px; }
.card-why { color: var(--you); margin-top: 4px; }
.steps { display: inline-flex; gap: 2px; margin-right: 6px; }
.step { width: 16px; height: 16px; border-radius: 3px; font-size: var(--mv-small); font-weight: var(--mv-small-weight); line-height: var(--mv-small-line); display: inline-flex; align-items: center; justify-content: center; background: var(--orca-muted); color: var(--orca-muted-foreground); }
.step.done { background: var(--done); color: #fff; }
.step.active { background: var(--running); color: #fff; }
.step.blocked { background: var(--you); color: #fff; }
.muted { color: var(--orca-muted-foreground); }
.small { font-size: var(--mv-small); font-weight: var(--mv-small-weight); line-height: var(--mv-small-line); margin-top: 4px; }
.row { padding: 6px 0; border-bottom: 1px solid var(--orca-border); }
.row-main { cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row-sub { display: flex; align-items: center; gap: 6px; margin-top: 3px; flex-wrap: wrap; }
.row-actions { display: flex; gap: 4px; margin-top: 4px; }
.why { color: var(--you); }
button.link { font-size: var(--mv-small); font-weight: var(--mv-small-weight); line-height: var(--mv-small-line); height: 24px; padding: 0 8px; }
.note { margin-top: 6px; font-size: var(--mv-small); font-weight: var(--mv-small-weight); line-height: var(--mv-small-line); }
.note.danger, .error { color: var(--you); }
.error { margin: 6px 0; }
.empty { padding: 16px 0; text-align: center; }
`
