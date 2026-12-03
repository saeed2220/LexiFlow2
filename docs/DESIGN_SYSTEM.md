# LexiFlow2 — Design System (`Warm Paper & Ink`)

## Visual Identity
LexiFlow2 uses the **Warm Paper & Ink** light-only design system derived from the Stitch design exports: calm warm parchment backgrounds, crisp ivory cards, espresso-brown typography, and soft terracotta/caramel accents.

## Centralized Design Tokens (`src/styles/tokens.css` -> `src/index.css` `@theme`)
All components consume semantic Tailwind `@theme` utilities mapped directly to `--lf-*` CSS custom properties:

| Role | CSS Variable | Tailwind Class Token | Hex |
| --- | --- | --- | --- |
| Background | `--lf-bg` / `--lf-bg-warm` | `bg-cream` / `bg-cream-warm` | `#F8F4EC` / `#FDF9F1` |
| Primary Surface | `--lf-surface` | `bg-ivory` | `#FFFCF6` |
| Low / Secondary Surface | `--lf-surface-low` / `--lf-surface-secondary` | `bg-surface-low` / `bg-beige` | `#F7F3EB` / `#F0E8DA` |
| Primary Brown | `--lf-primary` | `bg-primary-brown` / `text-primary-brown` | `#654936` |
| Deep Brown | `--lf-deep-brown` | `text-deep-brown` | `#493326` |
| Medium Brown | `--lf-medium-brown` | `text-medium-brown` | `#87684F` |
| Caramel | `--lf-caramel` | `bg-caramel` / `text-caramel` | `#B98555` |
| Terracotta | `--lf-terracotta` | `text-terracotta` | `#B86F50` |
| Border | `--lf-border` | `border-warm-border` | `#E5D9C8` |
| Primary / Secondary Text | `--lf-text-primary` / `--lf-text-secondary` | `text-ink-primary` / `text-ink-secondary` | `#342A23` / `#827365` |
| Semantic Status | `--lf-success` / `--lf-warning` / `--lf-error` | `text-semantic-success` / `text-semantic-warning` / `text-semantic-error` | `#66816A` / `#C18A48` / `#B65F50` |

## Typography
- **Persian UI:** `Vazirmatn` (`font-sans`, default body font)
- **English Learning Content:** `Inter` (`font-en` / `<LtrText>`)
- **IPA & Tabular Numbers:** `JetBrains Mono` (`font-mono`, `tabular-nums`)

## RTL & Bidirectional Isolation Strategy
- Root `<html>` sets `lang="fa" dir="rtl"`.
- Layout spacing, borders, and alignment use CSS logical properties (`ps-*`, `pe-*`, `start-*`, `end-*`, `border-e`, `text-start`).
- Embedded English phrases, email inputs, CEFR levels, IPA strings, and product names inside Persian sentences are isolated using `dir="ltr"` and `unicode-bidi: isolate` (via `<LtrText>` or `Input` with `ltr`).

## Responsive Shells
- **Blank Shell (`BlankLayout`):** Compact `h-16` header on mobile (`< md`); centered `max-w-md` ivory card on desktop (`>= md`).
- **Workspace Shell (`DashboardShellLayout`):** Persistent RTL right sidebar (`w-72`) + sticky header on desktop (`>= lg`); compact header + fixed bottom tab navigation on mobile (`< lg`).
