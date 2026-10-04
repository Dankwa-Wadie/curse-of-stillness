# 🏰 ASCII Gate — 3D Procedural World in a Single HTML File

A self-contained, real-time 3D world rendered entirely out of ASCII/ANSI characters inside a single, zero-dependency HTML file.

No 3D models. No external image textures. No third-party rendering engines. Just pure JavaScript, heightmap raymarching, and the monospace font on your system.

---

## 📸 Showcase

| Castle Gate & Fortifications | Mountain Ranges & Cliffs |
| :---: | :---: |
| ![Castle Gate](images/castle_gate.png) | ![Mountain Ranges](images/mountain_cliffs.png) |

| Day & Night Lighting | Dynamic Water Reflection & Refraction |
| :---: | :---: |
| ![Day/Night Lighting](images/day_night_cycle.png) | ![Water Reflections](images/water_reflections.png) |

| Procedural Continent Map | Sunlight Specular Shading |
| :---: | :---: |
| ![Procedural Map](images/procedural_map.png) | ![Sunlight on Water](images/sunlight_water.png) |

---

## ✨ Features & Architecture

- **100% Single-File Architecture**: The whole experience lives inside `index.html`. Open it directly in any modern browser without web servers, bundlers, or asset downloads.
- **The Font is the Texture**: Renders through `Cascadia Mono` (with monospace fallbacks). Characters are selected using a typographic density ladder (`.,:;+*%#@`) based on material, slope, and illumination.
- **Ray-Marched Heightmap Engine**:
  - The landscape is governed by an elevation grid sampled bilinearly.
  - Every column of characters casts a ray forward through the world to sample elevation, hit distance, surface type, and lighting.
- **Dual-Slab Arch & Bridge Geometry**:
  - Solves the classic heightmap limitation (where you cannot normally have tunnels or overpasses).
  - Gate and bridge cells track floor, ceiling, and parabolic arch curves so you can stand on top *and* walk underneath with full physical collision.
- **Ray-Traced Water Simulation**:
  - Water does not use canned wave textures.
  - Surface rays bounce upward to capture environmental reflections (trees, hills, sky).
  - Secondary rays refract downward to sample depth and render the submerged riverbed.
  - Surface perturbation angles the rays dynamically, creating organic water disturbance and reflection breaking.
- **Dynamic Day / Night Cycle & Shadow Casting**:
  - Sun and moon cycle across the sky.
  - Because text cannot be rendered "darker than the canvas", brightness is represented through typographic character weight and color blending.
  - Mountain ridges and terrain dynamically occlude the sun to cast sweeping terrain shadows.
- **Procedural Continents & Gravity River Carving**:
  - Seed-driven fractal noise generates sprawling landmasses, mountain chains, and coastal archipelagos.
  - Rivers are formed by simulating gravity across the elevation gradient to carve natural drainage valleys.

---

## 🎮 Controls

Click the canvas to lock the mouse pointer and look around. Press `ESC` to release.

| Key / Input | Action |
| :--- | :--- |
| **W / A / S / D** | Move Forward / Left / Backward / Right |
| **Mouse Look** | Yaw & Pitch Camera Orientation |
| **Arrow Keys** | Alternative Camera Rotation |
| **Space** | Jump |
| **Shift (Hold)** | Sprint |
| **G** | Cycle Glyph Rendering Mode |
| **[ / ]** | Decrease / Increase Render Resolution Scale |
| **- / =** | Adjust Font Size |

---

## 🚀 Getting Started

Simply clone or download this repository, and open [`index.html`](index.html) in your browser:

```bash
git clone https://github.com/Dankwa-Wadie/ansi_game.git
cd ansi_game
open index.html # On macOS, or double-click index.html
```

---

## 📄 License & Attribution

This project is licensed under the **MIT License**.

Under this license, you are free to use, modify, and distribute this software for personal or commercial projects, **provided that you retain the original copyright notice and give appropriate credit to the author**:

```text
ASCII Gate / ANSI Game
Copyright (c) 2026 Dankwa Wadie
```

See the full [`LICENSE`](LICENSE) file for legal details.
