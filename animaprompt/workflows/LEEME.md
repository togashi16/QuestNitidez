# Workflows de ComfyUI

Si eliges **ComfyUI (local)** como proveedor de una tarea en *Ajustes IA*, AnimaPrompt usa
el workflow de esta carpeta con el nombre de la tarea:

| Archivo      | Tarea                                                        |
|--------------|--------------------------------------------------------------|
| `t2i.json`   | Texto → imagen clave                                         |
| `edit.json`  | Imagen + instrucción → imagen editada (regiones, personajes) |
| `i2v.json`   | Imagen clave (+ imagen final opcional) → vídeo               |
| `t2v.json`   | Texto → vídeo                                                |
| `vedit.json` | Vídeo → vídeo editado (alcance «Vídeo» del editor de regiones) |

Puedes cambiar el nombre de cada archivo en *Ajustes IA → ComfyUI*.

## Cómo prepararlo

1. Monta tu workflow en ComfyUI (Wan, AnimateDiff, Hunyuan, SDXL anime…) y comprueba que funciona.
2. Sustituye los valores que quieres que ponga AnimaPrompt por estos marcadores (entre comillas):

   | Marcador              | Valor                                               |
   |-----------------------|-----------------------------------------------------|
   | `{{prompt}}`          | Prompt completo (escena + personajes + estilo + cámara) |
   | `{{negative_prompt}}` | Prompt negativo                                     |
   | `{{seed}}`            | Semilla (número)                                    |
   | `{{width}}` `{{height}}` | Tamaño en píxeles                                |
   | `{{fps}}` `{{duration}}` `{{num_frames}}` | Fotogramas por segundo, segundos y nº de fotogramas |
   | `{{image}}`           | Imagen clave subida (úsalo en un nodo *Load Image*) |
   | `{{end_image}}`       | Imagen final (para interpolar entre dos imágenes)   |
   | `{{video}}`           | Vídeo de entrada (tarea `vedit`)                    |
   | `{{mask}}`            | Máscara pintada (blanco = zona a cambiar)           |

   Si el texto de un campo es exactamente el marcador, se pone con el tipo correcto
   (número o texto). Si el marcador está dentro de un texto más largo, se reemplaza dentro.
3. En ComfyUI usa **Workflow → Export (API)** y guarda el `.json` aquí.
   (El formato normal de «Save» no sirve; el programa te avisará si lo usas.)

El programa recoge el primer vídeo, GIF o secuencia de imágenes que produzca el workflow.
