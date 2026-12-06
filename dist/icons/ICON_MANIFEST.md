# Icon manifest — Performance Sportive

Audit remediation, 2026-11-21. All derivatives were produced from one authoritative,
read-only source image. No new icon artwork was designed and no existing emblem content
was cropped or recoloured.

## Authoritative source

| Property | Value |
| --- | --- |
| Path (read-only, outside ROOT) | `C:\Users\Admin\Downloads\Emblème tunisien du sport et de l’excellence.png` |
| Working copy | `public/icons/source-official.png` (byte-for-byte copy) |
| Size on disk | 2,330,105 bytes |
| Dimensions | 1254 × 1254 px (square) |
| Pixel format | 24bpp RGB, 96 DPI, opaque |
| SHA-256 | `318F7570295D9C6616714C09C0908C73595A0BE32A074A5551BA2396CD1AE024` |
| MD5 | `105401E53831931D6FC1943C300EA82F` |

The original file in `C:\Users\Admin\Downloads` was not modified. The working copy is
identical to it (same SHA-256).

## Generation method

PowerShell + .NET `System.Drawing` only; no third-party dependencies.

- Source is already square, so each resize maps the full frame 1:1 onto the target
  canvas — aspect ratio and all artwork are preserved, nothing is cropped.
- `InterpolationMode.HighQualityBicubic`, high-quality smoothing/pixel-offset/compositing.
- 24bpp source is written as 32bpp ARGB PNG (fully opaque alpha); colours are unchanged.
- Each derivative below is written twice: under `public/icons/` (archive) and at the
  referenced `public/` root path (served asset). Both copies are byte-identical.

## Derived icons

| File (served path) | Dimensions | Purpose | SHA-256 |
| --- | --- | --- | --- |
| `public/icon-192.png` | 192 × 192 | PWA "any" / legacy favicon reference | `DD3B042864136AE7FC9543B42D38FA62B2D7BE472EE41A0992EFC9E008EE4AAF` |
| `public/icon-512.png` | 512 × 512 | PWA "any" | `742CB28CFB6F32A5C22DB5A042D2D0F8D33D10FB7AC0C80437B4621C8663D193` |
| `public/icon-maskable-512.png` | 512 × 512 | PWA "maskable" | `AC605390DB800CB56B77A8E0D48AA7C559489B8E1F491F88EC84416D02B57227` |
| `public/apple-touch-icon.png` | 180 × 180 | iOS home screen | `A6F9567A1D92C4CA5986B9A3BEDEE599B64C6472036070C1D6944759C2D058C5` |
| `public/favicon-64.png` | 64 × 64 | Browser tab (PNG) | `6ECB91081AAE96CB257B5F609A9A4DFD7F9576C3304181CE4F1D3890EB4512DE` |
| `public/favicon.ico` | 16/32/64 (3 entries) | Browser tab (ICO) | `9157DD2AFBA4B77E296527A77901FB98D0E155531E793BDDDF0DBB12C804B9CD` |

Archived copies in `public/icons/` carry the same hashes as their served counterparts.

### Maskable safe area

Android adaptive icons guarantee visibility only within the central ~66% of the canvas
(the 72dp safe zone of a 108dp icon). The emblem artwork reaches the source edges, so
it was scaled to 66% of 512 px (≈338 px) and centred, with no cropping, on a solid
**neutral near-white `#FDFDFD`** field. That colour was sampled from the source's own
corner pixels (TL `#FEFEFE`, TR `#FEFEFE`, BL `#FDFCFC`, BR `#FCFCFC`), so the padding
blends with the emblem's original off-white background instead of introducing a new
brand colour. Padding is 87 px on each side. Emblem colours are untouched.

### favicon.ico construction

Deterministically assembled (no new dependencies): a standard 6-byte ICONDIR, three
16-byte ICONDIR entries for 16/32/64 px, and embedded PNG image payloads (Vista+ ICO
format). The ICO contains three PNG entries with valid PNG signatures; it was not
visually rendered in this environment.

## Notes / limitations

- The legacy generic `public/icon.svg` is unreferenced by `index.html` or `src/` and
  was left in place rather than deleted; nothing loads it.
- No PDF generation was part of this task; that item is not applicable here.
- Offline behaviour is implemented statically only — it was not runtime-tested.
