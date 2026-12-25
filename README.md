# foxglove-mavlink-gimbal-control

Live gimbal pitch/yaw attitude visualizer and interactive pan/tilt/preset controller for Foxglove Studio.

## Features

- Dual dark-theme SVG gauges for Pitch (`-135°..+45°` default) and Yaw (`-160°..+160°` default) with actual and target needles
- Interactive D-pad, Pitch/Yaw range sliders, and quick orientation presets (`Center 0°/0°`, `Forward -15°`, `Look Down -90°`, `Left -45°`, `Right +45°`)
- Automatic topic discovery for `*/gimbal/attitude` and automatic command topic derivation (`<prefix>/gimbal/command`)
- The addressed vehicle is shown in the header; with several vehicles nothing is sent until one is selected
- Safe read-only fallback for MCAP playback and non-publishing data sources with a live `Publish Ready` / `Read-Only` status badge

## Topics and Message Schemas

| Direction | Default Topic | Schema | Fields (degrees) |
| --- | --- | --- | --- |
| Subscribe | Auto-detected `*/gimbal/attitude` | `geometry_msgs/msg/Vector3Stamped` | `vector.x` (roll), `vector.y` (pitch), `vector.z` (yaw) |
| Publish | Derived `<prefix>/gimbal/command` | `geometry_msgs/msg/Vector3` | `x: 0`, `y: pitchDeg`, `z: yawDeg` |

## Panel Settings

| Setting | Default | Description |
| --- | --- | --- |
| `Prefix` | `""` (auto) | Vehicle to show and command, as `/ida_v2_1` or `ida-v2-1`. Taken from `*/gimbal/attitude` when empty and only one vehicle publishes it. |
| `Attitude Topic` | `""` (auto) | Topic to subscribe for gimbal attitude (`geometry_msgs/msg/Vector3Stamped`). `<prefix>/gimbal/attitude` when empty. |
| `Command Topic` | `""` (auto) | Topic to publish gimbal commands (`geometry_msgs/msg/Vector3`). Derived as `<prefix>/gimbal/command` when empty. |
| `Pitch Min (deg)` | `-135` | Minimum pitch angle limit for gauge and commands. |
| `Pitch Max (deg)` | `45` | Maximum pitch angle limit for gauge and commands. |
| `Yaw Min (deg)` | `-160` | Minimum yaw angle limit for gauge and commands. |
| `Yaw Max (deg)` | `160` | Maximum yaw angle limit for gauge and commands. |
| `D-Pad Step (deg)` | `10` | Angle increment applied per D-pad click. |

## Build and Installation

Install dependencies and build the extension:

```bash
npm install
npm run build
```

Package a `.foxe` archive for distribution or manual import:

```bash
npm run package
```

Install directly into local Foxglove Studio:

```bash
npm run local-install
```

Alternatively, drag and drop the generated `.foxe` file into the Foxglove Studio desktop application, then add the **Gimbal Control** panel to your layout.

## License

MIT
