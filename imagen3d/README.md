# Imagen a 3D

Convierte las vistas de un objeto (frente, espalda, perfil derecho, perfil izquierdo y, si la tienes, la vista de arriba) en un modelo 3D con texturas y medidas reales. Funciona dentro del navegador: no instala nada y no sube las imágenes a ningún servidor.

## Usar

1. Abre `index.html` en el navegador. Puedes hacer doble clic en el archivo, porque también funciona sin servidor, o servir la carpeta con `python3 -m http.server`. La IA que detecta personas solo funciona servida (http o https); sin servidor, el esqueleto se puede colocar a mano.
2. Carga las imágenes de una de estas formas:
   - en sus casillas, una por una;
   - con **Cargar varias**, que las reparte según su nombre (`frente`, `atras`, `derecha`, `izquierda`, `arriba`);
   - con **Hoja de turnaround**, si las vistas están todas en una sola imagen. El programa la corta y la ordena.
3. Escribe una medida real: el alto, el ancho o la profundidad, en mm, cm, m o pulgadas.
4. Pulsa **Generar modelo 3D**. Después puedes:
   - comparar el modelo con las fotos usando el deslizador **Comparar**;
   - ver las cotas;
   - descargar el resultado en **GLB** (con textura), **OBJ** (en ZIP, con MTL y JPG) o **STL** (en mm, para impresión 3D).

Los botones **Pingüino** y **Persona** cargan los ejemplos que vienen con el programa.

## Cómo mide

- **Medición de cada imagen.** Primero separa el objeto del fondo, aceptando fondos lisos o PNG transparente. Después mide su caja en píxeles. Todas las vistas se llevan a la misma altura, aunque las fotos tengan tamaños o encuadres distintos. El ancho sale del frente y de la espalda; la profundidad, de los perfiles; la vista de arriba se escala con el ancho.
- **Comprobación cruzada.** Compara frente con espalda, y perfil derecho con izquierdo, que deberían ser espejos uno del otro. Si no coinciden, lo avisa. Si un perfil está al revés o los dos están intercambiados, lo detecta por los colores y lo corrige.
- **Sección redondeada coherente con las siluetas.** El método clásico (casco visual) intersecta las siluetas y deja secciones cuadradas, así que un cilindro sale con +27 % de volumen. Aquí, en cada altura, la sección es una superelipse inscrita en el ancho del frente y la profundidad del perfil. Así proyecta *exactamente* todas las siluetas y además es redonda.
- **Forma de la sección.** El grado de redondez se elige solo:
  - con vista de arriba, comparando su contorno con cada forma posible (redonda para figuras y botellas, recta para cajas y muebles);
  - sin vista de arriba, también se puede fijar a mano.
- **Malla.** Se genera con *Surface Nets* y queda cerrada (estanca) y sin aristas dobles. Luego se ajusta con precisión de subpíxel al contorno y se suaviza sin perder la silueta.
- **Textura.** Cada zona se pinta con la foto que mejor la ve. Las vistas de arriba solo se usan donde ninguna otra ve bien.
- **Informe de fidelidad.** Vuelve a proyectar el modelo en cada vista y mide la coincidencia (IoU) y el error de contorno en píxeles de *tu* imagen.

## Personas: brazos y piernas separados con IA

Si las fotos son de una persona, una IA de pose (MediaPipe Pose Landmarker, dentro del navegador) marca su esqueleto en cada vista: hombros, codos, muñecas, manos, caderas, rodillas y tobillos. Con él, el programa separa los brazos pegados al cuerpo y las piernas juntas, que de otro modo se fundirían en un bloque.

- **La IA solo localiza articulaciones.** La forma sale siempre de las fotos. Cada brazo es un tubo que sigue el hueso. Su ancho sale de la silueta de frente: donde el brazo toca el cuerpo, se usa la costura (el borde de color entre brazo y tronco) que se busca en la foto. Su grosor sale del perfil, y su sección es casi redonda, como la de un brazo real; la mano puede ser plana.
- **No inventa formas.** El modelo final se recorta con todas las siluetas, así que nunca sobresale de ninguna foto. Los huecos por los que se ve el fondo entre el brazo y la cintura (o entre las piernas) se respetan: no se rellenan. Un estampado del color del fondo en el pecho, lejos del brazo, no se confunde con un hueco.
- **Axila y hombro.** El tronco suelta el brazo poco a poco desde el hombro hasta la axila, sin escalones. Sobre la articulación, el hombro lo forma el tronco.
- **Control de calidad.** Si la IA no ve bien a la persona, o sus articulaciones caen fuera de la silueta, no se usa: el objeto se reconstruye de la forma normal. Con el ejemplo del pingüino la IA ni se carga.
- **Revisar esqueleto.** Abre un editor en el que se pueden arrastrar los puntos de cada vista, volver a detectar con IA, colocar una plantilla o descartar una vista. La casilla **Detectar con IA** desactiva la detección automática.

Los archivos de la IA (unos 25 MB, en `ia/`) se descargan solo la primera vez que aparece una persona. Donde la IA no puede cargarse (abriendo el archivo sin servidor, o sin la carpeta `ia/`), el esqueleto se coloca a mano, y el ejemplo de la persona usa la pose que la IA detectó al prepararlo.

## Precisión medida

Las pruebas usan objetos de medidas conocidas, renderizados desde todas las vistas:

| Objeto | Vistas | Error de volumen |
|---|---|---|
| Elipsoide 8×5×16 | frente + perfil | −0,11 % |
| Cilindro 6×10 | 4 vistas | −0,31 % (casco clásico: +26,5 %) |
| Caja 6×4×10 | frente + perfil + arriba | −0,29 % |
| Esfera Ø8 | frente + perfil + arriba | −0,90 % |
| Dos esferas separadas | frente + perfil | +0,45 % |
| Jarrón | solo frente | −0,19 % |

En todos los casos, la silueta del modelo coincide con la de las fotos con un IoU de 99 % o más y un error de contorno de unos 0,5 px.

**Pingüino de ejemplo** (17,4 cm de alto, con aletas, pico, bufanda y patas):

| | Volumen | Error medio de superficie | p95 |
|---|---|---|---|
| Este programa | +3,3 % | 0,53 mm | 2,6 mm |
| Casco visual clásico | +17,6 % | 2,14 mm | 7,0 mm |

En un portátil normal tarda entre 3 y 5 s y genera unos 300 000 triángulos.

**Persona de ejemplo** (169,6 cm, brazos pegados al cuerpo de hombro a mano), comparada con su forma real:

| | Volumen | Superficie: modelo→real (p95) | real→modelo (p95) | Brazos: real→modelo (p95) |
|---|---|---|---|---|
| Sin esqueleto | +11,6 % | 5,05 mm (21,3) | 8,26 mm (33,5) | 12,87 mm (45,7) |
| Esqueleto exacto | −1,8 % | 2,87 mm (11,9) | 3,89 mm (9,7) | 3,34 mm (6,6) |
| Esqueleto de la IA (MediaPipe) | −2,1 % | 3,05 mm (12,9) | 4,06 mm (11,0) | 3,85 mm (8,8) |

Con los brazos en A y las piernas juntas (esqueleto con ±2 cm de ruido, como el de la IA), el error de los brazos baja de 8,42 mm a 4,20 mm y el volumen pasa de +6,9 % a −1,1 %. Las siluetas siguen coincidiendo con las fotos (IoU 99,3–99,6 %).

## Límites

- Solo puede reconstruir lo que se ve en alguna silueta. Una concavidad que ninguna vista muestra (el interior de una taza, el hueco entre la nariz y la mejilla) se cierra con la forma más simple que encaja con todas las vistas. Un generador con IA "inventaría" esa parte; este programa prefiere no inventar.
- En objetos que no son personas, los brazos o aletas pegados al cuerpo en la vista de frente se funden con él. Para esos personajes, lo mejor es una pose en T o en A.
- En personas:
  - sobre la axila, el brazo y el hombro quedan en una sola pieza, como en el cuerpo real;
  - un brazo que apunta hacia la cámara (escorzado) no se separa;
  - bajo una falda o un abrigo largo, las piernas no se separan;
  - la parte del cuerpo que tapa el brazo en todas las fotos no se ve: se completa con la forma más simple, y su color puede no ser exacto.
- Las fotos con perspectiva fuerte deforman las medidas. Conviene usar cámara lejos y zoom, o dibujos ortográficos.

## Pruebas

```bash
node pruebas/prueba_nucleo.js             # pruebas del núcleo; deja mallas en pruebas/salida/
node pruebas/prueba_humano.js             # persona con brazos pegados: sin esqueleto, exacto y de la IA
python3 pruebas/evaluar_pinguino.py      # compara el pingüino con su forma real (numpy, scipy, trimesh)
```

## Archivos

| Archivo | Qué hace |
|---|---|
| `index.html` | Interfaz |
| `app.js` | Carga de imágenes, ajustes, descargas |
| `nucleo.js` | Medición, reconstrucción, textura, exportadores (GLB, OBJ, STL, ZIP). Se ejecuta en un *Web Worker* y también con Node |
| `visor.js` | Visor WebGL2 con cotas y comparación con las fotos |
| `ia.js` | Carga la IA de pose y detecta el esqueleto |
| `ia/` | MediaPipe Tasks Vision 1.2.3 y el modelo *Pose Landmarker (full)*, sin modificar (Apache 2.0, ver `ia/LEEME.md`) |
| `ejemplo.js`, `ejemplo/` | Imágenes del pingüino y de la persona de ejemplo |
| `herramientas/` | Scripts que generaron los ejemplos (`generar_humano.js` dibuja la persona y conoce su forma exacta) |
| `pruebas/humano_mediapipe.json` | Lo que detectó la IA en la persona de ejemplo, para la prueba sin navegador |
