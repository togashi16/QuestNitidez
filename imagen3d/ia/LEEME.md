# IA de pose (MediaPipe)

Archivos de **MediaPipe Tasks Vision** (Google), sin modificar:

| Archivo | Origen |
|---|---|
| `vision_bundle.js`, `vision_wasm_internal.js`, `vision_wasm_internal.wasm` | paquete npm `@mediapipe/tasks-vision` 1.2.3 |
| `pose_landmarker_full.task` | modelo *Pose Landmarker (full)*, `storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/` |

Licencia: Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0).

El modelo se ejecuta en el navegador (WebAssembly, CPU): las imágenes no salen del equipo.
Solo localiza articulaciones (hombros, codos, muñecas, caderas, rodillas, tobillos); la forma
del modelo 3D sale siempre de las siluetas y los bordes de las fotos.
