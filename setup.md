# Project Setup

The test range uses Three.js and Vite. Use Node.js 22.12 or later and a desktop browser with WebGL 2.

## 3D models

The project owner supplies the high-quality 3D models. The range loads these two supplied assets and uses their embedded materials, rigs, and animations.

- `models/animated_fps_m4a4.glb` includes rifle draw, holster, fire, and reload.
- `models/animatedpistol.glb` includes pistol draw, holster, idle, fire, reload, and sprint transitions.

## Development setup

```sh
npm install
npm run dev
```

Open the local URL printed by Vite and click **Start range** to capture the mouse. Press **Esc** to pause and release it. The start and pause menus show the full controls. Press **T** while idle to reset targets and refill both weapons.

Use `npm run build` to bundle the test range and both models into `dist/`. Use `npm run preview` to serve the build locally.
