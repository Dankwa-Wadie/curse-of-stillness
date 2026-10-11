# ASCII Gate: how a 49 KB HTML file became a ray-traced castle

**Angle:** "Same castle, same file." The hook wipes from the original ASCII renderer to the ray-traced view on the exact same camera path, then the guide walks through how it was built and the walls we hit. Every shot is real footage captured from `index.html`, with the camera driven frame by frame.

**Tone:** polished build-log. Dark terminal look, amber and green accents, monospace for anything that is real code or text.
**Format:** landscape 1920x1080, 30 fps, 58 s. Longer than a launch clip because the user asked for a guide that covers each challenge.

**File facts (measured):** 50,217 bytes, 944 lines, 17,793 bytes gzipped, 0 non-ASCII bytes.

| # | Time | Scene | Footage | On-screen text (exact strings where quoted) |
|---|---|---|---|---|
| 1 | 0-5 | Hook: wipe from ASCII to ray-traced | gate_ascii -> gate_gl | "One HTML file. 49 KB." / "Same castle. Same file." |
| 2 | 5-11 | The world | gate_gl, slow push | "1024 x 1024 heightmap: one height per cell"; "except the gate"; code `gFloor[i] = BASE; gRoof[i] = BASE + WALL;` and `// Arch curve: underside = spring + rise * sqrt(1 - u^2)`, with a floor/roof/arch diagram |
| 3 | 11-18 | v1: the ASCII column renderer | gate_ascii | "Each screen column tracks open row-spans"; ramps `GRASS ".,:;+*%#"`, `ROCK ".:-=+*#%@"`, `BRICK "=+#H%"`, mortar `_ |`, water `~ - .` |
| 4 | 18-24 | Challenge 1: smooth idle, blocky motion | gate_ascii, dimmed | "Idle: colour fill + dense glyphs "M#@" at 8% contrast"; "2x -> 4x supersampling"; "16 jittered samples"; "Moving: still pixelated" |
| 5 | 24-31 | Challenge 2: tried ANSI | still frame, live 2x2 two-colour block quantization | "ANSI blocks ▀ ▄ ▖ ▗ ▘ ▝: 2 colours per cell" vs "canvas: every pixel its own colour"; verdict "Rejected: fewer colours, not more detail" |
| 6 | 31-40 | The fix: a WebGL2 ray marcher | bricks -> forest | "1 ray per pixel"; "world -> float textures"; "8x8 max-height grid skips empty space"; "shadow rays · running-bond bricks · voussoir arch · water fresnel"; code `float mortar = (1. - smoothstep(.025, .045, e)) * fade;` |
| 7 | 40-45 | Jumping | jump clip | "Walk under the arch, or jump along the top"; "vz = 7.5 · gravity 22" |
| 8 | 45-50 | ASCII lives on as an overlay | gate_subtle -> gate_strong | "G: off / subtle / strong"; ramp `" .:-=+*#%@"` |
| 9 | 50-54 | Challenge 3: choppy on Retina | gate_gl | "dpr 2 = 4x the pixels -> choppy"; "CSS-pixel render + adaptive scale -> 60 fps" |
| 10 | 54-58 | Outro | forest, dimmed | "50,217 bytes · 944 lines · 17.8 KB gzipped · 0 non-ASCII bytes"; "One file. No assets. Ray-traced from text." |

**Sound:** synthesized in A minor at 96 bpm. Soft pad and plucked arpeggio, a light kick from scene 2, gentle filtered-noise swells on the cuts, 2 s fade out.
