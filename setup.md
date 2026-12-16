# Project Setup

The test range uses Three.js and Vite. Use Node.js 22.12 or later and a desktop browser with WebGL 2.

## 3D models

Place the supplied assets in the local `models/` directory before starting Vite. Git ignores this directory because the files are large.

- `models/map.glb` supplies the city terrain, props, and materials. The original city model credits **dasy444** as its author.
- `models/lightmap.png` supplies the city's baked lighting using UV channel 2 from `map.glb`.
- `models/animated_fps_m4a4.glb` includes rifle draw, holster, fire, and reload.
- `models/animatedpistol.glb` includes pistol draw, holster, idle, fire, reload, and sprint transitions.

## Development setup

```sh
npm install
npm run dev
```

Open the local URL printed by Vite and click **Start range** to capture the mouse. Press **Esc** to pause and release it. The start and pause menus show the full controls. Press **T** while idle to reset targets and refill both weapons.

Choose **Lighting** from either menu to adjust the daylight sun, shadows, fog, and exposure. The lightmap blend starts at zero.

Use `npm run build` to bundle the range and its city and weapon models into `dist/`. Use `npm run preview` to serve the build locally.
