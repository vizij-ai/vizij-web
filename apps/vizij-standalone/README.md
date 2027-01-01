# Vizij Standalone

The face page: one face on the Bevy view, run by its own Arora runtime, and a
voice agent talking through it. Everything the page needs is
[`@vizij/runtime`](https://github.com/vizij-ai/vizij-rs/tree/main/npm/@vizij/runtime)
— the view and the face's Arora in one wasm module — plus the agent's two
services. A Tauri shell (`src-tauri`) wraps the same page on the desktop
until the native [`vizij`](https://github.com/vizij-ai/vizij-rs/tree/main/crates/vizij)
binary ships installers.

## What it does

- Loads a face GLB — the page's `?glb=` URL, the shell's `--glb`, a file you
  open or drop, else the repository's
  `apps/vizij-authoring/public/assets/Quori_Current_Extended.glb` (Quori with
  its standard adaptation, so its expressions and lips follow the face
  standard) — and shows it through the App handle `mount` resolves to:
  `placeIn`, `load`, its `ready` event, then `run`.
- Speaks: a `say` run on the runtime (`runtime.invoke("say", { text })`,
  which resolves to the run's `RunHandle`), its audio played by the
  runtime's Web Audio player, its lips driven by the runtime's viseme
  players. `stop` halts the run (`runtime.halt(run.run)`); the audio cuts
  within 250 ms. The run has ended once its `status` key reads terminal.
- Listens and thinks: the microphone streamed to Deepgram (`src/agent/listen.ts`),
  each utterance answered by OpenAI (`src/agent/think.ts`) with the text to
  say and an expression name of the face standard, said with that expression. The user
  speaking over the face interrupts it (`src/agent/conversation.ts`).
- Expresses: twelve of the face standard's expression names, each its
  weight `runtime.path("standard/vizij/expression/<name>")` (an `f32` in
  `[0, 1]`, the type the profile declares, as the device requires). One
  store change sets the new expression's weight to 1 and the previous one's
  to 0; the face's standard adaptation maps the weights onto its own poses.

Without a Deepgram key the microphone is off; without an OpenAI key the text
box says what you type. Keys come from the shell's flags (`--deepgram-key`,
`--openai-key`, `--api-url`, `--auto-mic`), the build's `VITE_DEEPGRAM_API_KEY`
/ `VITE_OPENAI_API_KEY` / `VITE_API_URL`, or the page's own settings panel
(kept in the browser).

The page tells the face what the dialogue is doing through the face
standard's conversation state, each
`runtime.path("standard/vizij/conversation/<state>")` an `f32`, 1 while it
holds and 0 at rest. `speaking` is 1 from the moment
the `say` run is spawned until its status reads terminal or the page stops
it (`stop`, or the user speaking over the face); `user_speaking` follows
Deepgram's voice activity, from its `SpeechStarted` to its `UtteranceEnd`
or the microphone closing; `thinking` is 1 while a call to OpenAI is
pending. A face reacts as its author chose: the shipped Quori's
conversational program takes a listening, a thinking and a speaking
posture of its mouth, eyes and brows. Showing another face returns all
three to 0 on the face being left.

## Run

```bash
pnpm --filter vizij-standalone run vite    # the page, http://localhost:1420
pnpm --filter vizij-standalone run dev     # the Tauri shell around it
pnpm --filter vizij-standalone run build   # a static build under dist/
pnpm --filter vizij-standalone run test    # the agent's units
```

The e2e suite (`e2e/tests/vizij-standalone-face.spec.ts`) boots the page,
waits for the face to be ready, and checks the canvas shows it and that an
expression changes it. It then says a typed line over a synthesis it serves
itself and reads the conversation state back through the page's runtime —
which the dev server's page hands it as `window.vizijFace` — while the face
speaks and once `stop` has cut the audio.

## Replacing a face

If the runtime rejects a file while reading its bytes or building its graph,
the current face stays available. Dismiss the error and keep using the face,
or pick another file. Reloading the page repeats startup selection.

## Faces from earlier workshops

A face may have its own poses without a mapping from standard commands.
For older Extended Hugo and Quori files the page checks the face ID and
every destination of the matching shipped mapping against the declared rig
inputs. If they match, **Use Hugo controls** or **Use Quori controls**
reopens the face with the mapping for this session. Reopening restarts its
local programs. Pick the original again to return to the unmodified face.
No file is written. Existing embedded adaptations take precedence.

When there is no match, use Authoring to inspect **Control paths** on a
copy and locate the original rig or adaptation. Do not assume every
expression button has a corresponding pose on every character.

## The Tauri shell

**The desktop port controls the displayed face through its mapped inputs.**
The shell runs the ROS4HRI profile on its existing Arora 13 device. The page
keeps the loaded GLB, animation players and local programs. The device relays
mapped expression weights, gaze, captions and visemes to the visible slot.
Buttons and remote expressions share the same named input. On replacement
the page applies the latest controls to the new rig. A rejected file leaves
the current face connected. Idle playback needs no controller.

Start with a face containing a standard adaptation such as the bundled Quori.
Send this JSON over the loopback WebSocket to request a full smile.

```json
{
  "type": "write_values",
  "values": {
    "standard/ros4hri/expression/name": { "str": "happy" },
    "standard/ros4hri/expression/arousal": { "f32": 1 }
  }
}
```

Send the same pair with `neutral` to release it. A zero intensity suppresses
the expression. The shell accepts profile inputs, not arbitrary rig paths or
player commands. It maps gaze from a three-float array. A successful response
confirms a write. Check that the face actually moves, since a missing mapping,
hold or higher-priority program may prevent the intended result. Existing
commands remain in effect on disconnect. No remote heartbeat is required.

The shell supplies the GLB and agent settings through `get_glb_source`,
`read_glb_file` and `get_speech_keys`. Its own `say` method still needs a
TTS service at `--api-url`. The separate browser page works without Tauri.
The device is reachable over the following transports.

- the WebSocket bridge, `ws://127.0.0.1:9000` (`--port`), with its control
  panel on the same port unless `--no-web-control`;
- the ROS 2 bridge, with `--features ros2` (`ros2-zenoh` for the Zenoh
  backend): the ROS4HRI preset's face topics, the `/skill/look_at` and
  `/skill/say` actions, `/skill/set_expression` onto the expression keys, and
  each key published under `/vizij/keys/<path>` (`--ros2-namespace`,
  `--ros2-domain-id`);
- Semio Studio, with `--features studio-bridge`, the Android build's feature:
  `arora-studio-bridge-client` 10, whose keys a Studio reads from studio
  client 10 on. The device signs in under one anonymous Studio identity across
  launches and asks to register as `vizij-<random>`, owned by `DEVICE_OWNERS`
  or by the owners an earlier launch was given — an APK has neither;
  `STUDIO_BRIDGE_ENDPOINT` names another bridge. Production Studio refuses to
  create that record: its rules let no client create a device, and Studio's
  enrollment takes a later client, so a fresh install has no record there. A
  device that cannot open the connection, as when it starts before its network
  is up, runs on without it and tries again every 1 to 60 s.

## Files

- [`src/App.tsx`](./src/App.tsx): the page.
- [`src/face.ts`](./src/face.ts): the face over `@vizij/runtime`.
- [`src/agent/`](./src/agent): the ear, the mind, the conversation, the keys.
- [`src/glb.ts`](./src/glb.ts): where the face comes from.
- [`src-tauri/`](./src-tauri): the shell, its CLI flags and its device;
  `src/skills.rs` holds the device's interpreter, `src/studio.rs` its Studio
  connection.
