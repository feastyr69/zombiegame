# Project Setup

The game uses Three.js and Vite. Use Node.js 22.12 or later and a desktop browser with WebGL 2.

## 3D models

Place the supplied assets in the local `models/` directory before starting Vite. Git ignores this directory because the files are large.

- `models/map.glb` supplies the city terrain, props, and materials. The original city model credits **dasy444** as its author.
- `models/lightmap.png` supplies the city's baked lighting using UV channel 2 from `map.glb`.
- `models/animated_fps_m4a4.glb` includes rifle draw, holster, fire, and reload.
- `models/animatedpistol.glb` includes pistol draw, holster, idle, fire, reload, and sprint transitions.
- `models/zombie/` supplies the five character FBXs for Survival. Keep `Parasite L Starkie.fbx`, `Warzombie F Pedroso.fbx`, `Yaku J Ignite.fbx`, `Zombiegirl W Kurniawan.fbx`, and `copzombie_l_actisdato.fbx` under their supplied names, with the Mixamo FBXs in `models/zombie/anims/`.

## Development setup

```sh
npm install
npm run dev
```

Open the local URL printed by Vite and click **Start Survival** or **Practice Range** to capture the mouse. Press **Esc** to pause and release it. The start and pause menus show the controls. In Practice Range, press **T** while idle to reset targets and refill both weapons.

Choose **Graphics** from the main or pause menu to switch between Balanced and Performance or turn on Reduced Motion. Settings take effect immediately and are saved in the browser. Choose **Lighting** to adjust the current scene's sun, shadows, fog, and exposure.

Use `npm run build` to bundle the city, weapons, infected, and audio into `dist/`. Use `npm run preview` to serve the build locally.

## Survival audio credits

- **Zombie vocals and impacts** use the supplied recordings in `sounds/zombies/` and `sounds/bullet_hit_zombie_.mp3`.
- **Footsteps** are synthesized in-game.
- **Landing** uses the recording by MentalSanityOff from [Jump Landing Sound](https://opengameart.org/content/jump-landing-sound), CC0.
