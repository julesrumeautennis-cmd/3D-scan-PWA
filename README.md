# Artefax Jewelry Studio

[Open the progressive web app](https://3d-scan-pwa.vercel.app) · [Print the calibration card](public/capture-card.pdf) · [Gemstone guide](docs/gemstones.md) · [Blender setup](blender/README.md)

Capture a piece from a phone camera or an orbit video. Inspect the resulting triangle mesh, adjust the metal, seat individual gems and export GLB. The capture, reconstruction, library and viewer run locally. Blender and OpenAI supervision are optional.

## Start a scan

1. In Safari on iPhone, choose **Share → Add to Home Screen**. On Android, use **Install app** in Chrome. A recent browser with WebGL 2 is required. Open the site once while online to cache it.
2. Use soft light, keep the piece still and fill the center of the square frame. Avoid moving shadows and clipped edges. A flat ring should lie with its opening facing up.
3. Choose **New scan → Use camera** or **Import video**. You can also try a synthetic scan of the sample ring. Wait for green focus, distance, light and motion indicators. Follow the two rings of dots at a low and high angle.
4. In **Details**, check the scale, reference views and mesh. Compare the raw shading with the polished result. Review each proposed stone. Use **Setting** to position, turn, raise or remove it.
5. Use the save icon to keep a copy in this browser. **Export** downloads a GLB with separate components. **Library → Import Artefax GLB** opens an exported studio mesh. The GLB alone does not include reference photos.

## Choose a reconstruction method

| Capture | Practical setup | Output and limitations |
| --- | --- | --- |
| Calibrated | Print the card in color on matte paper at 100%. Adjacent marker centers must be 28 mm apart. Keep the four dots visible and use pieces up to about 26 mm across. | Multi-view visual hull. The card supplies per-view poses and metric scale. Reflective edges and blue stones can be lost against the card. |
| Freehand | Plain contrasting surface. Enter the measured outer width in capture options. Import a constant-speed 360° orbit at about 45° or two equal orbits at 33° and 62°. | The camera angles are estimated from timing and the ring opening. A partial orbit, camera roll, a moving piece or strong shadows may distort the result. |
| Decorated band | Plain light background, one complete orbit and a few overhead views. Keep the inner wall and front ornament sharp. | When enough profiles agree, the app offers a circular fit. It estimates the aperture, band height and repeat count, unwraps a representative motif and repeats it. Choose 0 for a plain band or 6–24 repeats to correct the count. Relief depth comes from contrast and can be adjusted. Disable this mode for non-repeating designs. |

Without a measured dimension, 21 mm is an arbitrary working width. The scan is intended for visualization. Neither grid spacing nor contour overlap certifies dimensional accuracy. Hidden cavities, gem facets, inscriptions and undercuts may not be recovered. A fitted stone is a design suggestion. Check the actual piece and obtain calibrated measurements before fabrication.

## How the pipeline works

- Capture samples a live camera stream or decodes video frames in the browser. Card mode bins measured azimuth and elevation. The fallback guide estimates progress by time.
- Reconstruction separates foreground, computes signed silhouette distances and intersects the views on a voxel grid. Surface Nets extracts a mesh. Consistent contrast from visible views becomes optional vertex color. The wide-band branch fits a profile and compares angular frequencies along the rim with repeated patterns in oblique views.
- Finishing adjusts normals while keeping the measured vertices. Circular band shading is applied only when the inner envelope is consistent. The optional socket tool deforms a local patch and retains its original positions for reversal.
- The setting estimator checks for an isolated raised crown. Astra can review selected frames and return a constrained plan with recapture advice, a metal and candidate stones. Only sufficiently confident projected surface hits can become gem meshes after approval. On repeated bands, individual locations require manual placement. **Details → Review with Astra 6.3** compares the current render to source views.
- The [Blender companion](blender/README.md) renders a PNG in Cycles and returns a scene, a polished GLB and a validation report. Vercel hosts the PWA and the authenticated supervisor. The paired workstation supplies Blender compute.

This is an independent implementation using geometric reconstruction. It does not call KIRI, train a Gaussian splat, or require a GPU service.

## Development

Use Node 24 or newer, npm and Python 3. Install the browser for automated checks.

```sh
npm ci
npm test
npm run build
npx playwright install chromium
PORT=4719 npm run dev
```

Open http://127.0.0.1:4719 in a browser. Restart the server after source changes. From a second terminal, run the integration checks.

```sh
npm run e2e
node tests/capture.browser.mjs
python3 -m unittest discover -s blender -v
ARTEFAX_TEST_BLENDER=1 python3 -m unittest discover -s blender -v
node tools/test-bridge.mjs
```

The final two checks require local Blender. The camera tests use a synthetic stream and real browser video encoding and decoding. Use a physical phone to validate autofocus and lighting for your hardware.

## Production and privacy

Set the build command to `npm run build` and output to `dist` on Vercel. The server endpoint uses the OpenAI Responses API with model `gpt-6.3-astra`. Set production secrets only on the server. For development create an ignored `.env.local` from `.env.example`. A separate ignored `.env.openai.local` may contain just the API key.

- `OPENAI_API_KEY` belongs on the server. Never use it as a browser pass.
- `ARTEFAX_ACCESS_TOKEN` is a separate high-entropy studio pass of at least 24 characters. Generate it with `openssl rand -hex 32`. Use the same pass on the Vercel project and your private desktop. Anyone with this pass can spend API credits on supervision. Rotate it if exposed.
- Set `ARTEFAX_APP_URL` to your own trusted origin before pairing a fork. Launch **Start Studio.command** on macOS or run `npm run bridge`. Keep the QR page open. Pair before capturing a new piece.
- Reference images stay in memory until saved to IndexedDB. Explicit Astra review sends up to five selected JPEG views and an optional render through the server to OpenAI with response storage disabled. It uses paid API credits. No video or model is added to the public repository. The Blender transfer uses an authenticated WebRTC data channel. Signaling services see connection metadata.

The repository is MIT licensed. See [third-party notices](docs/third-party.md) for library and font licenses.

