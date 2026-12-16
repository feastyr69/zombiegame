# Browser Zombie Survival

An original first-person zombie survival game for the browser, inspired by the round-based survival of Call of Duty Zombies. The survival roadmap below describes a storm-battered coastal research station where players earn credits, restore power, and open new routes as the horde grows.

The playable build takes place in an abandoned city. In **Survival**, listen for movement on the roofs and survive escalating waves of infected. **Practice Range** lets you try the rifle and pistol against three stationary targets.

## Play the city

Install dependencies with `npm install` and start Vite with `npm run dev`. Open the local URL in a desktop browser. The start and pause menus show the keyboard and mouse controls. See [setup.md](setup.md) for setup and model details.

## Core loop

1. **Survive the wave.** Earn credits by taking down zombies. As waves escalate, use the station's layout to keep an escape route open and avoid getting boxed in.
2. **Spend between rounds.** Ammo, weapons, upgrades, and locked routes draw from the same credit pool. Refill your current weapon to survive the next wave or spend those credits opening a route that gives you more room to move.
3. **Choose when to leave.** An optional objective revealed by a field radio unlocks an extraction opportunity after a later wave. Take it to complete the run or stay at the station and push for a higher round.

## Coastal research station

Start in a cramped maintenance bay. Spend credits to reach the research labs and service tunnels. Opening a wing creates escape routes and gives the horde new approaches, so a position that worked in an early wave may become harder to hold.

Restore power to bring upgrade stations online and open powered shortcuts. During occasional blackout rounds, powered stations temporarily go offline and emergency lighting guides players through the station.

## Enemy roles

| Enemy | How it changes the wave |
| --- | --- |
| Shamblers | Crowd corridors and slowly cut off escape routes. |
| Runners | Close gaps quickly and punish players who get caught in the open. |
| Armored infected | Pressure defensive positions and force players to choose between spending ammo and giving up ground. |

Mixed waves make those roles interact. Shamblers can clog a service tunnel while runners close in from behind, turning an open shortcut into a valuable escape route.

## Gear and replayability

Supply stations sell ammo and weapons. Weapon upgrades offer tradeoffs such as faster handling for moving through tight corridors or better sustained fire for holding a wider approach. Limited-use tools such as decoys can pull a crowd away long enough to reach an exit or buy supplies.

Track your best round and completed extractions across runs. Purchases and upgrades earned during a run expire when it ends, so each attempt starts from the same baseline.

## Visual target

The goal is console-quality 3D graphics in the browser, with detailed interiors, atmospheric lighting, readable enemy silhouettes, and responsive animation. Emergency lights and enemy silhouettes should help players read threats even during dark rounds. The project owner will provide the high-quality 3D models.

## Development milestones

- **First playable.** A solo run on a compact section of the station with escalating standard waves, credits, an ammo purchase, one unlockable route, and the ability to restart after a run ends.
- **Expanded survival.** Add specialist enemies, blackout rounds, weapon upgrades, tactical tools, the field radio objective, extraction, and tracking for best rounds and completed extractions.
- **Later goal.** Online co-op.

See [setup.md](setup.md) for the development setup status and the details to capture when the models arrive.
