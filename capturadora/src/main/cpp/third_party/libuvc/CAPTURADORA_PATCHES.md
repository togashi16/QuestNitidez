# Cambios locales a libuvc 0.0.9

Fuente: `libuvc_0.0.9.orig.tar.gz` (Debian), snapshot 448d78b.

Solo se copiaron `src/` (sin ejemplos ni pruebas) e `include/`.

1. `include/libuvc/libuvc_config.h` escrito a mano (no se usa el CMake de libuvc).
2. `src/stream.c` + `libuvc_internal.h`: dos limites ajustables en tiempo de ejecucion:
   - `uvc_packets_per_transfer_max`: paquetes isocronos por transferencia. Algunos
     Android rechazan transferencias grandes con ENOMEM; la app reintenta con menos.
   - `uvc_max_bytes_in_flight`: limita la memoria encolada en usbfs (16 MB en Android)
     reduciendo el numero de transferencias.
