# Sidebar

The Sidebar (`.with-sidebar`) is the primitive for a two-column layout — a sidebar and a main
content area — that share a row while there's room, and wrap to stacked rows once there isn't,
with no media query deciding the break point.

## The problem

A sidebar-plus-content layout is usually built with a breakpoint: above some viewport width the
two columns sit side by side, below it they stack. That breakpoint is a guess about the
*viewport*, but what actually determines whether the layout works is the *content area's*
available width — the same viewport can be too narrow when the sidebar is wide, or plenty wide
when it's narrow. The Sidebar solves this with flexbox sizing instead of a media query: the
content column is given a `min-inline-size` percentage of its own flex container, and a flex-basis
trick (`flex-grow: 999`) that makes it claim all leftover space whenever there is any. The moment
the container can't satisfy that minimum alongside the sidebar's basis, flex-wrap drops the
content onto its own row — a wrap driven by available space, not a hardcoded viewport number.

## Canonical CSS

```css
/* ---- The Sidebar: intrinsic sidebar+content, no media queries ---- */
.with-sidebar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space, 1rem);
}
.with-sidebar > :first-child {
  flex-basis: var(--sidebar-width, 20rem);
  flex-grow: 1;
}
.with-sidebar > :last-child {
  flex-basis: 0;
  flex-grow: 999;
  min-inline-size: var(--content-min, 50%);
}
```

## API

- Order is fixed, not a naming convention: the rule targets `:first-child` and `:last-child`
  specifically, and the two are not interchangeable. The **first child is the sidebar** — set
  `--sidebar-width` on the `.with-sidebar` element to tune its ideal `flex-basis`. The **last
  child is the main content** — it ignores `--sidebar-width` entirely and instead grows
  aggressively (`flex-grow: 999`) to claim whatever room is left.
- `--sidebar-width` — read only by the first child; it has no effect on the last child. The CSS
  fallback is `20rem`, used only if no `--sidebar-width` is in scope; there's no `:root` value for
  it in `every-layout.css`, so `20rem` is also the effective default unless you set it.
- `--content-min` — read only by the last child. It's the percentage of the flex container's width
  below which the content column refuses to shrink further and is forced onto its own row instead
  (this is what drives the no-media-query collapse). The CSS fallback and effective default are
  both `50%` (no `:root` override ships for it either).
- `--space` — the `gap` between the two children, in both axes once wrapped. The `gap: var(--space,
  1rem)` fallback of `1rem` only applies if `--space` is out of scope entirely; `every-layout.css`'s
  `:root` sets `--space: var(--s1)` (`1.5rem`), which inherits down to every `.with-sidebar`, so the
  effective default gap is `1.5rem`.
- To put the sidebar on the visual right while keeping it the DOM-first child (so it still reads
  `--sidebar-width`), reach for CSS `order` or `flex-direction: row-reverse` on `.with-sidebar`.
  Moving the sidebar to be the *last* child instead does not achieve this — that position runs the
  growing "content" role (`flex-grow: 999`, `--content-min`), not the sidebar role.
- **Collapse direction (which column ends up on top).** When the layout wraps to a stack, the two
  rows stack in *source order*: the DOM-first child (the **sidebar**) sits on top, the content
  below it. This is usually right for a nav-rail app shell, but it means a wide sidebar can push the
  main content below the fold on narrow screens. To make the **content lead when stacked** while
  keeping the columns side-by-side (sidebar left) at full width, set `flex-wrap: wrap-reverse` on
  `.with-sidebar`: `wrap-reverse` stacks wrapped lines *upward*, so the content row rises above the
  sidebar once it wraps, without changing the horizontal order in the un-wrapped state. (`wrap-reverse`
  also flips the container's cross-start edge, so any explicit `align-items`/`align-self` value
  inverts — harmless under the default `stretch`, but set alignment with that in mind.) Do **not**
  reorder the children to fix this — swapping first/last swaps the sidebar and content *roles*
  (`flex-basis`/`flex-grow`), not just their stacking position.

## When to reach for it

App shells (nav rail plus workspace), settings pages (label column plus form), and media-object
style rows (an avatar or icon plus a text block) — anywhere one column has a natural, roughly
fixed width and the other should flexibly fill whatever room is left, wrapping only when there
genuinely isn't enough of it.

## Pitfalls

- The wrap point is tuned via `--content-min`, a percentage of the container's own width, not a
  viewport-width breakpoint. Resist the urge to reach for a media query to "fix" the wrap
  threshold — adjust `--content-min` (or `--sidebar-width`) instead, and it keeps responding
  correctly however the Sidebar is nested or resized.
- `.with-sidebar` only looks at `:first-child` and `:last-child`, so it expects exactly two direct
  children. A third direct child gets no sizing rules of its own and will not participate in the
  sidebar/content split as intended — wrap extra content inside one of the two children instead of
  adding a third sibling.
- When it collapses, the sidebar stacks *above* the content by default (wrapped lines follow source
  order). If the design needs the main content on top when stacked, use `flex-wrap: wrap-reverse`
  rather than reordering the children — see the collapse-direction note under **API**.
- `.with-sidebar` is a layout container, so the measure axiom (which caps only text elements — `p`,
  headings, `blockquote`, `figcaption`) never clips it; text *inside* either column still caps at
  the measure via those text elements or a wrapping `.center`.

## Example

```html
<div class="with-sidebar" style="--sidebar-width: 20rem; --content-min: 50%">
  <aside class="box">Sidebar navigation</aside>
  <main class="box">Main content, which claims the remaining space or wraps below.</main>
</div>
```
