# Gemstones and settings

Artefax includes 92 optical presets, 16 cuts and 9 metal finishes. They are editable design choices. A camera scan cannot certify a mineral, treatment, origin, metal purity or carat weight.

## Edit a stone

1. Open the solitaire sample and select the center stone. Use **Zoom to stone** or double-tap a detail. Drag to orbit and pinch to zoom.
2. In **Materials**, choose a gemstone, cut and girdle width in millimeters. Width runs across the local X axis. Each cut supplies a default length-to-width ratio. A round brilliant uses 57 facets, excluding the girdle, and a pointed culet.
3. On a scan, use **Setting → Add a stone** and tap the metal where the stone belongs. The initial orientation follows the surface normal. Move it, rotate in 15° steps or adjust its height in 0.15 mm steps. Inspect it from above and from the side.
4. **Recess seat in scan** indents the nearby mesh under the pavilion. This is an approximate seat. Check clearance around claws and thin walls. Turn it off or remove the stone to restore the original positions in the browser. Save an untouched copy before transferring to another application.
5. Export GLB to keep the stone and metal objects separate. Artefax edits in millimeters and writes a 0.001 scale on the glTF root for meters. The web shader is replaced by portable physical materials. Appearance depends on the receiving renderer and lighting.

## Optical and modeling limits

- A single representative refractive index approximates each material. Swatches are art-directed. Birefringence, inclusions, opal play-of-color and color change are not spectral simulations.
- Fancy outlines and proportions are design approximations. The interactive shader uses convex internal optics for curved fancy cuts. Sphere and cabochon use standard physical shading.
- The sample's setting follows edits to its center stone. Scanned settings retain the measured geometry unless the user explicitly edits a seat. Check all dimensions independently before making a physical piece.

## Sources and extensions

See [the preset definitions](../src/gems.js) and [cut construction](../src/gems-geometry.js). The optical presets use representative values informed by [GemSelect's refractive index chart](https://www.gemselect.com/gem-info/refractive-index.php), [Gemdat](https://www.gemdat.org/) and [GIA's Gem Encyclopedia](https://www.gia.edu/gem-encyclopedia). The brilliant follows [GIA's description of a round brilliant](https://4cs.gia.edu/en-us/diamond-cut/).

Add a family, scalar index, sRGB swatch, unique English name and optional finish to the catalog. Keep existing IDs stable so saved scans remain editable. Run `npm test` before publishing changes.
