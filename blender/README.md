# Blender studio

Use this optional companion when you want a transparent macro render and an editable Blender scene. The PWA builds and exports a GLB without it. Vercel serves the app. Rendering happens on the computer running Blender.

## Pair a phone

Install Blender 5.2 LTS or 5.3, Python 3.9+ and Node 22.13+ on your computer. Check that `blender --version` and `python3 --version` work. If Blender is outside PATH, set `BLENDER_EXE` to its executable in `.env.local`. On macOS, the usual path is `/Applications/Blender.app/Contents/MacOS/Blender`.

From the repository root run the following commands.

```sh
npm ci
node tools/bridge.mjs --open
```

On macOS the second command opens a private page. Elsewhere, open the loopback address printed in the terminal. The page displays a QR code when signaling is ready.

1. Scan the QR with your phone camera. Use **the same browser tab** for the entire session. Save any existing model before switching tabs.
2. Capture a piece or open the example. Open **Blender studio** and select **Render on paired Mac**.
3. Keep both devices awake and both pages open. Download the scene and render, or choose **Open polished mesh** to continue editing.
4. Press Ctrl+C in the terminal when finished. This invalidates the pairing. A separately configured studio pass stays valid until rotated.

The default destination is `https://3d-scan-pwa.vercel.app/`. Set `ARTEFAX_APP_URL` in `.env.local` to your own trusted HTTPS deployment if you use a different origin. If `ARTEFAX_ACCESS_TOKEN` is set, the pairing link includes this studio pass in the URL fragment. The app keeps the pass and pairing in session storage and removes them from the address bar. Never share a screenshot of the code. The worker bearer token stays on the desktop. The bridge does not require an OpenAI API key.

PeerJS Cloud handles WebRTC signaling. Its service and the STUN service can learn connection metadata including IP addresses. The GLB and outputs travel over a direct WebRTC data channel. Fresh challenges from each browser and a random 256-bit QR secret derive a session key via HKDF-SHA256. Every payload is encrypted and authenticated with AES-GCM using direction-specific counters. There is no TURN relay. If pairing fails, try the same Wi-Fi, turn off client isolation or use a trusted private HTTPS worker. Public signaling requires internet access even on the same Wi-Fi.

## Input and outputs

The worker accepts the static triangle subset exported by this app. Geometry is in millimeters under a parent scale of 0.001, making the final GLB coordinate system meters. The reader validates an embedded GLB and constructs meshes from bounded numeric arrays. It rejects external assets, image maps, rigs and animation. No uploaded Blender files or scripts run.

The finishing step retains existing surface positions, joins numerical seams on a 0.000001 mm grid, drops triangles with repeated vertex indices, and preserves supplied metal shading normals. Missing normals are rebuilt with splits across creases over 40°. Faceted gems use flat normals. Captured vertex tones are multiplied into metal reflectance when enabled. The GLB preserves the app's gem pivots, local axes, stone metadata, underlying unseated positions and optional tone data. Cycles adds six studio panels, a transparent background and transmission with the stone's preset refractive index. These settings approximate the appearance of a mounted gem. They cannot reconstruct obscured facets or certify physical dimensions.

| File | Contents |
| --- | --- |
| `polished.glb` | Isolated editable model without studio lights, background or camera |
| `studio.blend` | Source scene with camera, Cycles materials and lighting |
| `macro.png` | Square RGBA studio render, 1440 px at up to 64 samples by default |
| `report.json` | Source hash, dimensions, triangles, edge counts and transform rounding per mesh |

Boundary edges may include open modeled components. Inspect the report before fabrication. The rounding metric compares the generated mesh with the supplied coordinates. It does not measure scanner accuracy.

For offline processing, export a GLB and run Blender directly with a new output directory.

```sh
blender -b --factory-startup --disable-autoexec --offline-mode --python-exit-code 1 \
  -P blender/polish.py -- artefax.glb studio-output --size 1800 --samples 128
```

## Optional private HTTP worker

Use a single-operator machine and a separate, high-entropy bearer token. The Python worker binds only to loopback. For remote use put it behind an authenticated TLS reverse proxy with request rate and body limits on a private network. Run it as an unprivileged user in a resource-limited sandbox. The local worker is not hardened for anonymous uploads or multi-tenant hosting. Never place a worker token in public JavaScript or a URL.

```sh
export ARTEFAX_WORKER_TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
export ARTEFAX_ORIGINS="https://3d-scan-pwa.vercel.app,http://localhost:4173"
python3 blender/worker.py
```

Set exact allowed origins without trailing slashes. CORS is an extra browser restriction. Every GET and POST requires `Authorization: Bearer <token>`. A reverse proxy must forward the content length, preserve the origin and avoid logging credentials. The default base URL is `http://127.0.0.1:8787`. Loopback points to the device running the browser, so use the QR bridge or a trusted HTTPS address on a phone.

| Method and path | Request or response |
| --- | --- |
| `POST /jobs` | Raw `model/gltf-binary` body. Returns 202 with an opaque `id` and `status` |
| `GET /jobs/{id}` | Status is `queued`, `running`, `done` or `failed`. Completed jobs list files. Failed jobs return an error |
| `GET /jobs/{id}/{filename}` | One of the four files above |

Limits are 64 MiB, 1,024 mesh parts, 2 million input vertices and 2 million triangles per submission. One render runs at a time with a 20-minute timeout. The worker holds at most six jobs, including finished jobs. It deletes temporary files 30 minutes after completion or on normal shutdown. A hard crash can leave temporary files behind. Closing a transfer does not interrupt a render already submitted. Environment settings include `ARTEFAX_PORT`, `ARTEFAX_SIZE` (64–4096), `ARTEFAX_SAMPLES` (1–2048) and `BLENDER_EXE`. The bridge chooses temporary ports and credentials automatically.

## Verification

Run from the repository root.

```sh
node --test tests/bridge.test.js
python3 -m unittest discover -s blender -v
ARTEFAX_TEST_BLENDER=1 python3 -m unittest discover -s blender -v
npx playwright install chromium
node tools/test-bridge.mjs
ARTEFAX_TEST_SIGNAL=public node tools/test-bridge.mjs
```

The first two tests need no Blender. The third starts a temporary authenticated worker and checks an actual Cycles render and meter conversion. Optionally set `ARTEFAX_TEST_MODEL` to an app GLB. The browser test uses two Chromium pages with real WebRTC and local signaling, a thirteen-stone solitaire, and the local Blender process. The last command repeats it over the public signaling service. Neither browser test substitutes for a physical phone test on your network.
