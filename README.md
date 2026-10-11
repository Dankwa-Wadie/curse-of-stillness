# ASCII Gate: How a 49 KB HTML File Became a Ray-Traced Castle

> *"Same castle, same file. It started as a text renderer that tracked open row-spans per screen column so you could see through the gate's arch. It ended as a WebGL2 ray marcher with mortar between every brick, plus a G key that brings the ASCII back."*

![ASCII vs Ray-Traced Wipe](images/01_ascii_vs_raytraced_wipe.jpg)

### 📊 File Facts (Measured)
- **File size:** `50,217 bytes` (~49 KB)
- **Lines of code:** `944 lines`
- **Compressed:** `17.8 KB gzipped`
- **External assets:** `0` (Zero 3D models, zero images, zero audio files, 0 non-ASCII bytes)

---

## 📖 The Build Log & Architecture

### 1. The World: 1024 × 1024 Heightmap with Dual-Slab Arch
The world is a $1024 \times 1024$ elevation grid sampled bilinearly. Every cell stores terrain elevation—**except the gate**. 

To overcome the classic heightmap limitation (which cannot represent tunnels or bridges), gate cells store both a floor and a roof, with an analytical parabolic arch curve:
```javascript
gFloor[i] = BASE; 
gRoof[i]  = BASE + WALL;
// Arch curve: underside = spring + rise * sqrt(1 - u^2)
```
This dual-slab structure allows physical geometry both above and below the passage.

![Heightmap and Arch Math](images/02_heightmap_arch_math.jpg)

---

### 2. v1: The ASCII Column Renderer
In the original software renderer, each screen column tracked open row-spans (rather than a simple 1D horizon buffer). When a ray reached the gate, it drew the arch ceiling, peered through the opening to draw what was behind it, and rendered the wall above and floor below.

Materials are mapped to typographic density ramps using **Cascadia Mono**:
- **Grass:** `.,:;+*%#`
- **Rock:** `.:-=+*#%@`
- **Brick:** `=+#H%` (with `_` and `|` mortar)
- **Water:** `~ - .`

![v1 ASCII Column Renderer](images/03_v1_ascii_column_renderer.jpg)

---

### 3. The ANSI Experiment
To improve resolution in terminal/text mode, ANSI quadrant blocks (`▀ ▄ ▖ ▗ ▘ ▝`) were evaluated to pack $2 \times 2$ sub-cells with 2 colors per character.

**Verdict:** *Rejected.* While it provided a 4x grid density, limiting each cell to two colors flattened the lighting and produced fewer visible colors than native per-pixel canvas rendering.

![ANSI Block Quantization Experiment](images/04_ansi_block_quantization.jpg)

---

### 4. The Solution: A Pure WebGL2 Ray Marcher
The renderer was rewritten as an in-file WebGL2 ray marcher casting **1 ray per pixel every frame**:
- **Float Textures**: The heightmap, material kinds, and tree distributions are packed into floating-point GPU textures.
- **Hierarchical Grid Traversal**: An $8 \times 8$ max-height grid accelerates ray marching by skipping empty air without stepping through empty space.
- **Procedural Shading**: Running-bond brick pattern with procedural mortar grooves, voussoir keystone arch wedges, water Fresnel reflections, and real-time shadow rays.

![WebGL2 Ray Marcher](images/05_webgl2_ray_marcher.jpg)

---

### 5. Movement & Collision Physics
The exact same collision routines govern both the ASCII and ray-traced modes:
- Step-height tolerance allows walking up the stairs along the curtain wall.
- Arch clearance allows walking smoothly under the gate or climbing up and leaping across the merlons.
- Physics: $v_z = 7.5$, $\text{gravity} = 22$.

![Walk Under Arch or Jump Along the Top](images/06_collision_arch_physics.jpg)

---

### 6. ASCII Lives On: The Glyph Overlay
The ASCII heritage was preserved as a real-time post-processing stage. Pressing **`G`** cycles the glyph overlay mode:
- **Off:** Pure ray-traced WebGL2 view
- **Subtle:** 8% contrast text lattice over lit surfaces
- **Strong:** Full retro monospace terminal aesthetic using the density ramp `" .:-=+*#%@"`

![ASCII Glyph Overlay Modes](images/07_ascii_overlay_toggle.jpg)

---

### 7. Performance: 60 FPS on Retina Displays
On high-DPI (Retina) displays, rendering at device pixel ratio ($\text{DPR}=2$) means processing **4× the pixels**, each casting primary and shadow rays.

By decoupling the internal ray-marching resolution from the canvas display size and introducing dynamic adaptive resolution scaling, the engine maintains a stable **60 FPS**.

![Retina 60 FPS Optimization](images/08_retina_60fps_optimization.jpg)

---

### 8. Final Overview
Zero dependencies: `index.html` plus plain scripts in [`src/`](src/), one per system (world, GPU renderer, player, snail, traversal, zones, story, views, main loop):

![Final Stats Overview](images/09_final_stats_overview.jpg)

---

## 🎮 Controls

Click the screen to lock the mouse pointer and look around. Press `ESC` to release.

| Key / Input | Action |
| :--- | :--- |
| **W / A / S / D** | Walk Forward / Left / Backward / Right |
| **Mouse Look** | Yaw & Pitch camera rotation |
| **Arrow Keys** | Alternative camera rotation |
| **Space** | Jump |
| **Shift (Hold)** | Sprint |
| **G** | Cycle ASCII overlay mode (`off` / `subtle` / `strong`) |
| **[ / ]** | Adjust resolution scale down / up |
| **- / =** | Adjust font size |

---

## 🚀 Running Locally

No build tools, Node.js, or local servers are required. Clone and open [`index.html`](index.html):

```bash
git clone https://github.com/Dankwa-Wadie/ansi_game.git
cd ansi_game
open index.html # On macOS, or double-click index.html in file explorer
```

### Proof capture (optional, dev only)

[`tools/capture`](tools/capture/capture.mjs) plays a scripted run in headless Chrome on the real GPU and records it. The game's clock and `Math.random` are replaced before load, so the same scenario and seed always render the same frames. That makes before/after comparisons exact.

```bash
cd tools/capture && npm install
node capture.mjs tour                # out/tour/proof.mp4 + sheet.jpg (one tile per second)
node capture.mjs tour --shots-only   # just the named shots as PNGs, a few seconds faster
```

Options: `--seconds N`, `--fps 30`, `--size 1280x720`, `--seed 1`, `--headed`. Scenarios live in [`tools/capture/scenarios/`](tools/capture/scenarios/tour.mjs) as timed key holds, presses, view turns and named shots. The run exits non-zero if the page logs any errors.

---

## 📄 License & Attribution

This project is licensed under the **MIT License**.

You are free to use, modify, study, and distribute this software for personal or commercial projects, **provided that you retain the original copyright notice and give appropriate credit to the author**:

```text
ASCII Gate / ANSI Game
Copyright (c) 2026 Dankwa Wadie
```

See the full [`LICENSE`](LICENSE) file for legal details.
