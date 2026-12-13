# Imagen a 3D

Convierte las vistas de un objeto (frente, espalda, perfil derecho, perfil izquierdo y, si la tienes, la vista de arriba) en un modelo 3D con texturas y medidas reales. Funciona dentro del navegador: no instala nada y no sube las imágenes a ningún servidor.

## Usar

1. Abre `index.html` en el navegador. Puedes hacer doble clic en el archivo, porque también funciona sin servidor, o servir la carpeta con `python3 -m http.server`.
2. Carga las imágenes de una de estas formas:
   - en sus casillas, una por una;
   - con **Cargar varias**, que las reparte según su nombre (`frente`, `atras`, `derecha`, `izquierda`, `arriba`);
   - con **Hoja de turnaround**, si las vistas están todas en una sola imagen. El programa la corta y la ordena.
3. Escribe una medida real: el alto, el ancho o la profundidad, en mm, cm, m o pulgadas.
4. Pulsa **Generar modelo 3D**. Después puedes:
   - comparar el modelo con las fotos usando el deslizador **Comparar**;
   - ver las cotas;
   - descargar el resultado en **GLB** (con textura), **OBJ** (en ZIP, con MTL y JPG) o **STL** (en mm, para impresión 3D).

El botón **Ejemplo** carga un pingüino de prueba que viene con el programa.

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

## Límites

- Solo puede reconstruir lo que se ve en alguna silueta. Una concavidad que ninguna vista muestra (el interior de una taza, el hueco entre la nariz y la mejilla) se cierra con la forma más simple que encaja con todas las vistas. Un generador con IA "inventaría" esa parte; este programa prefiere no inventar.
- Brazos o aletas pegados al cuerpo en la vista de frente se funden con él. Para personajes, lo mejor es una pose en T o en A.
- Las fotos con perspectiva fuerte deforman las medidas. Conviene usar cámara lejos y zoom, o dibujos ortográficos.

## Pruebas

```bash
node pruebas/prueba_nucleo.js             # pruebas del núcleo; deja mallas en pruebas/salida/
python3 pruebas/evaluar_pinguino.py      # compara el pingüino con su forma real (numpy, scipy, trimesh)
```

## Archivos

| Archivo | Qué hace |
|---|---|
| `index.html` | Interfaz |
| `app.js` | Carga de imágenes, ajustes, descargas |
| `nucleo.js` | Medición, reconstrucción, textura, exportadores (GLB, OBJ, STL, ZIP). Se ejecuta en un *Web Worker* y también con Node |
| `visor.js` | Visor WebGL2 con cotas y comparación con las fotos |
| `ejemplo.js`, `ejemplo/` | Imágenes del pingüino de ejemplo |
| `herramientas/` | Scripts que generaron el ejemplo |
