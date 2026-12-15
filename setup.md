# Project Setup

The test range uses Three.js and Vite. Use Node.js 22.12 or later and a desktop browser with WebGL 2.

## 3D models

Place the supplied assets in the local `models/` directory before starting Vite. Git ignores this directory because the files are large.

- `models/abandoned_city_street_for_games.glb` supplies the city terrain, props, and materials. The model credits **dasy444** as its author.
- `models/rusty_streetlight.glb` supplies the night fixtures. [Rusty Streetlight by barbodoji](https://sketchfab.com/3d-models/rusty-streetlight-d75f8d8a26054e3584f55eb07644801a) is available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The game rescales and lights the model.
- `models/animated_fps_m4a4.glb` includes rifle draw, holster, fire, and reload.
- `models/animatedpistol.glb` includes pistol draw, holster, idle, fire, reload, and sprint transitions.

## Development setup

```sh
npm install
npm run dev
```

Open the local URL printed by Vite and click **Start range** to capture the mouse. Press **Esc** to pause and release it. The start and pause menus show the full controls. Press **T** while idle to reset targets and refill both weapons.

Use `npm run build` to bundle the range and its city and weapon models into `dist/`. Use `npm run preview` to serve the build locally.
