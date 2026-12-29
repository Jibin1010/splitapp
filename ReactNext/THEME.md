# SplitLedger Design System & Color Theme Specification

> **Official Design Token Architecture** for SplitLedger across Web (`ReactNext`) and Mobile (`flutter/splitapp`).

---

## 1. Web Application (`ReactNext`) — Modern Clean "Pastel & Alabaster"

The web app follows an **Alabaster Canvas** with **Jet-Black High-Contrast Controls**, soft **Pastel Feature Squircles**, and **Botanical Illustrations**.

### 🏛️ Base Canvas & Surfaces
| Token / Element | Hex Code | Visual Role | Tailwind Utility |
| :--- | :--- | :--- | :--- |
| **Canvas Background** | `#F1F2F5` | Off-white / soft alabaster page backdrop | `bg-[#F1F2F5]` |
| **Cards & Modals** | `#FFFFFF` | Pure white elevated surfaces with soft shadows | `bg-white` |
| **Primary Controls** | `#18181B` / `#09090B` | Deep jet-black (Zinc-900 / 950) for buttons and active items | `bg-zinc-900 text-white` |
| **Card Borders** | `#E2E4EA` | Subtle card outlines and divider lines | `border-slate-200` |
| **Empty State Borders** | `#DCE7FA` | Soft dashed blue-gray borders for dropzones | `border-[#DCE7FA]` |
| **Primary Typography** | `#09090B` | High-contrast readable primary text & headings | `text-slate-900` |
| **Muted & Helper Text** | `#647087` | Slate grey for secondary captions and subtitles | `text-slate-500` |

---

### 🎨 Sidebar Pastel Squircle Navigation System
Each navigation feature has its own distinct pastel squircle container ($40 \times 40\text{px}$, `rounded-[14px]`):

| Section | Squircle Background | Icon Color | Visual Meaning |
| :--- | :--- | :--- | :--- |
| **Overview (Active)** | `#18181B` | `#FFFFFF` | Jet-black high-contrast active pill |
| **New Split** | `#EAF2FE` | `#2563EB` | Soft Sky Blue — creation & new documents |
| **Bills** | `#FEF3E2` | `#EA580C` | Warm Peach — receipts, bills & records |
| **AI Vision & Bills** | `#F3E8FF` | `#9333EA` | Lavender — AI multimodal scanning |
| **AI Badge Pill** | `#4F46E5` | `#FFFFFF` | Vibrant Electric Indigo tag |
| **Participants & Split** | `#E6F8EF` | `#10B981` | Soft Mint — people, avatars & groups |
| **History** | `#E0F2FE` | `#0284C7` | Ice Cyan — past timelines & revisions |
| **Profile** | `#EEF2FF` | `#4F46E5` | Periwinkle — identity & user accounts |
| **Settings** | `#F5F3FF` | `#7C3AED` | Soft Violet — preferences & currencies |
| **Log Out** | `#FFF1F2` | `#E11D48` | Rose Mist — destructive / session end |

---

### 📊 Dashboard Financial Stats 4-Colorway System
The Overview displays 4 distinct pastel colorways for financial stats:

| Metric Card | Background | Border | Primary Text | Semantic Role |
| :--- | :--- | :--- | :--- | :--- |
| **Bill Total & You** | `#E0EDFF` | `#C7DDFE` | `#1E3A8A` | Sky Blue — overall expense volume |
| **Participants & People** | `#FEF3C7` | `#FDE68A` | `#78350F` | Honey Amber — group headcount |
| **Products & Quantities** | `#EDE9FE` | `#DDD6FE` | `#4C1D95` | Soft Lilac — extracted items count |
| **Unassigned / Completed** | `#FFEDD5` | `#FED7AA` | `#9A3412` | Warm Peach — settlement balance |

---

### 🎛️ Interactive Custom Steppers (`PastelPercentStepper` / `Edit.png`)
The precision percentage stepper used for GST & adjustment shares:

| Element | Color / Token | Styling Details |
| :--- | :--- | :--- |
| **Outer Capsule** | `#FFFFFF` | `rounded-2xl border-[1.5px] border-[#C7D2FE] ring-2 ring-[#8B5CF6]/20 shadow-[0_2px_10px_-2px_rgba(139,92,246,0.18)]` |
| **Left Squircle Badge** | `#F6F4FE` → `#ECE7FE` | `rounded-xl border border-white/80 shadow-[0_2px_6px_rgba(139,92,246,0.12)]` with `%` in `#5C3DF5` |
| **Input Display** | `#FFFFFF` | `rounded-lg text-slate-900 font-black caret-[#5C3DF5]` with muted `%` suffix (`#8E9AA8`) |
| **Stepper Buttons** | `#F0EDFD` | `rounded-[5px] border border-indigo-100/60 text-[#3E279A] hover:bg-[#E5E0FD]` |

---

### 🚦 Semantic Status Signals
- **Settled / Verified / Balanced**: `#10B981` (Emerald Green) — fully settled bills, phone verification shields, zero-balance transfers.
- **Attention / Head Payers / Warnings**: `#F59E0B` (Honey Amber) — head payer crowns, unbalanced payment alert banners.
- **Danger / Destructive / Discrepancy**: `#EF4444` (Coral Red) — delete confirmation dialogs, overpaid/underpaid warnings.

---

## 2. Mobile App (`flutter/splitapp`) — Tubik Obsidian Dark Theme

The Flutter mobile application uses an OLED-optimized **Tubik Dark Palette** with high-contrast neon accents:

| Token | Hex Code | Visual Role |
| :--- | :--- | :--- |
| **Background Canvas** | `#101314` | Deep matte charcoal/obsidian background |
| **Card Surface** | `#181D1C` | Sleek dark card containers with `#2C3431` micro-borders |
| **Elevated Surface** | `#222826` | Nested modal layers and elevated cards |
| **Canvas Frame** | `#D4DEC8` | Soft sage presentation canvas frame |
| **Electric Iris** | `#6355F6` | Primary action CTA buttons & active gradients |
| **Coral Orange** | `#FF6E53` | Secondary lively highlights & energetic accents |
| **Honey Yellow** | `#F5C443` | Head Payer indicators & floating action buttons (FAB) |
| **Mint Sage** | `#C2DFC8` / `#34D399` | Payment settled indicators & verified checkmarks |
| **Ice Cyan** | `#9BE7FF` | AI scanning chips & intelligence pills |

---

## 3. Typography Hierarchy (Both Platforms)

- **Primary Font Family**: **Plus Jakarta Sans** (sans-serif)
- **Monospace / Numerical Font**: **Geist Mono** / **Roboto Mono** / `font-mono` (for tabular financial numbers & currency values)
- **Weights Used**:
  - `400` (Regular): Secondary text, explanatory descriptions, table sub-labels.
  - `500` (Medium): Category tags, badge text, navigation items.
  - `600` (SemiBold): Card headers, input labels, participant names.
  - `700` (Bold): Section titles, modal headers, button text.
  - `800` / `900` (ExtraBold / Black): Financial totals (`₹xx.xx`), key metric stat digits.

---

## 4. Radii & Elevation Principles

- **Pills / Capsules**: `rounded-full` (48px+) — Action pills, search bars, tag badges.
- **Squircles**: `rounded-[14px]` to `rounded-2xl` (14px–16px) — Navigation icon containers, feature cards, stepper capsules.
- **Cards & Dialogs**: `rounded-2xl` to `rounded-3xl` (16px–24px) — Modal sheets, dashboard cards, summary panels.
- **Micro Shadows**: `shadow-2xs` / `shadow-xs` — Soft diffused ambient shadows without harsh outlines.
