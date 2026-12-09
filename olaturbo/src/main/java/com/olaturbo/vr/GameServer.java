package com.olaturbo.vr;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.IBinder;
import android.util.Log;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Servidor web local del juego.
 *
 * Las Quest solo dejan entrar en realidad virtual (WebXR inmersivo) desde su navegador, no desde
 * un WebView dentro de una app. Por eso el APK lleva el juego en assets/ y lo sirve en
 * http://127.0.0.1:PUERTO: el navegador de las Quest lo abre ahi, y como 127.0.0.1 cuenta como
 * origen seguro, "Entrar en VR" funciona sin HTTPS y sin internet.
 *
 * Es un servicio en primer plano para que el sistema no lo cierre mientras el navegador esta delante.
 */
public class GameServer extends Service {
    static final String TAG = "OlaTurboVR";
    static final String ACTION_STOP = "com.olaturbo.vr.STOP";
    // puerto fijo (y los siguientes si esta ocupado): mismo origen en cada partida, asi el
    // navegador recuerda los permisos y ajustes de la pagina
    static final int FIRST_PORT = 8642;
    private static final String CHANNEL = "servidor";

    /** Puerto en uso, o -1 mientras el servidor no esta escuchando. */
    static volatile int port = -1;

    private volatile ServerSocket server;
    private ExecutorService pool;
    private final Map<String, byte[]> cache = new ConcurrentHashMap<>();

    static String url() {
        return "http://127.0.0.1:" + port + "/index.html";
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }
        startForeground(1, notification());
        if (pool == null) {
            pool = Executors.newCachedThreadPool();
            pool.execute(this::listen);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        port = -1;
        ServerSocket s = server;
        server = null;
        if (s != null) {
            try {
                s.close();
            } catch (IOException ignored) {
            }
        }
        if (pool != null) pool.shutdownNow();
        super.onDestroy();
    }

    // ---------------- servidor ----------------

    private void listen() {
        ServerSocket s = null;
        int p = FIRST_PORT;
        for (; p < FIRST_PORT + 20 && s == null; p++) {
            ServerSocket t = null;
            try {
                t = new ServerSocket();
                t.setReuseAddress(true);
                t.bind(new InetSocketAddress(InetAddress.getByAddress(new byte[] {127, 0, 0, 1}), p), 64);
                s = t;
            } catch (IOException e) {
                if (t != null) {
                    try {
                        t.close();
                    } catch (IOException ignored) {
                    }
                }
            }
        }
        if (s == null) {
            Log.e(TAG, "No hay ningun puerto libre para el servidor del juego");
            stopSelf();
            return;
        }
        server = s;
        port = p - 1;
        Log.i(TAG, "Juego en " + url());
        while (!s.isClosed()) {
            try {
                Socket c = s.accept();
                pool.execute(() -> serve(c));
            } catch (IOException e) {
                if (!s.isClosed()) Log.w(TAG, "Error aceptando una conexion", e);
            } catch (RuntimeException e) {
                // el pool ya se cerro: el servicio se esta apagando
                break;
            }
        }
    }

    private void serve(Socket socket) {
        try (Socket c = socket) {
            c.setSoTimeout(15000);
            InputStream in = new BufferedInputStream(c.getInputStream());
            OutputStream out = new BufferedOutputStream(c.getOutputStream());
            String request = readLine(in);
            if (request == null || request.isEmpty()) return;
            // las cabeceras de la peticion no hacen falta
            String header;
            do {
                header = readLine(in);
            } while (header != null && !header.isEmpty());

            String[] parts = request.split(" ");
            if (parts.length < 2) {
                sendText(out, 400, "Bad Request");
                return;
            }
            boolean head = parts[0].equals("HEAD");
            if (!head && !parts[0].equals("GET")) {
                sendText(out, 405, "Method Not Allowed");
                return;
            }
            String path = parts[1];
            int cut = path.indexOf('?');
            if (cut >= 0) path = path.substring(0, cut);
            cut = path.indexOf('#');
            if (cut >= 0) path = path.substring(0, cut);
            path = Uri.decode(path);
            if (path.endsWith("/")) path += "index.html";
            while (path.startsWith("/")) path = path.substring(1);
            if (path.isEmpty() || path.contains("..") || path.contains("\\")) {
                sendText(out, 403, "Forbidden");
                return;
            }
            byte[] body = asset(path);
            if (body == null) {
                sendText(out, 404, "Not Found");
                return;
            }
            send(out, 200, mime(path), body, head);
        } catch (IOException ignored) {
            // conexion cortada por el navegador
        }
    }

    private byte[] asset(String path) {
        byte[] b = cache.get(path);
        if (b != null) return b;
        try (InputStream in = getAssets().open(path)) {
            ByteArrayOutputStream buf = new ByteArrayOutputStream(64 * 1024);
            byte[] chunk = new byte[64 * 1024];
            int n;
            while ((n = in.read(chunk)) > 0) buf.write(chunk, 0, n);
            b = buf.toByteArray();
        } catch (IOException e) {
            return null;
        }
        cache.put(path, b);
        return b;
    }

    private static String readLine(InputStream in) throws IOException {
        StringBuilder sb = new StringBuilder();
        int ch;
        while ((ch = in.read()) != -1) {
            if (ch == '\n') break;
            if (ch != '\r') sb.append((char) ch);
            if (sb.length() > 8192) throw new IOException("Linea demasiado larga");
        }
        if (ch == -1 && sb.length() == 0) return null;
        return sb.toString();
    }

    private static void sendText(OutputStream out, int code, String text) throws IOException {
        send(out, code, "text/plain; charset=utf-8", text.getBytes(StandardCharsets.UTF_8), false);
    }

    private static void send(OutputStream out, int code, String type, byte[] body, boolean head) throws IOException {
        String reason;
        switch (code) {
            case 200: reason = "OK"; break;
            case 403: reason = "Forbidden"; break;
            case 404: reason = "Not Found"; break;
            case 405: reason = "Method Not Allowed"; break;
            default: reason = "Bad Request"; break;
        }
        String headers = "HTTP/1.1 " + code + " " + reason + "\r\n"
                + "Content-Type: " + type + "\r\n"
                + "Content-Length: " + body.length + "\r\n"
                // sin cache: tras instalar una version nueva del APK se carga el juego nuevo
                + "Cache-Control: no-cache\r\n"
                + "X-Content-Type-Options: nosniff\r\n"
                + "Connection: close\r\n\r\n";
        out.write(headers.getBytes(StandardCharsets.ISO_8859_1));
        if (!head) out.write(body);
        out.flush();
    }

    static String mime(String path) {
        String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        switch (ext) {
            case "html": case "htm": return "text/html; charset=utf-8";
            // los modulos de JavaScript solo cargan con un tipo de JavaScript
            case "js": case "mjs": return "text/javascript; charset=utf-8";
            case "css": return "text/css; charset=utf-8";
            case "json": return "application/json; charset=utf-8";
            case "txt": case "md": return "text/plain; charset=utf-8";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "jpg": case "jpeg": return "image/jpeg";
            case "webp": return "image/webp";
            case "gif": return "image/gif";
            case "ico": return "image/x-icon";
            case "ktx2": return "image/ktx2";
            case "glb": return "model/gltf-binary";
            case "gltf": return "model/gltf+json";
            case "wav": return "audio/wav";
            case "mp3": return "audio/mpeg";
            case "ogg": return "audio/ogg";
            case "woff2": return "font/woff2";
            case "wasm": return "application/wasm";
            default: return "application/octet-stream";
        }
    }

    // ---------------- aviso del sistema ----------------

    private Notification notification() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Servidor del juego", NotificationManager.IMPORTANCE_LOW));
        }
        PendingIntent open = PendingIntent.getActivity(this, 0,
                new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, 1,
                new Intent(this, GameServer.class).setAction(ACTION_STOP),
                PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setContentTitle("Ola Turbo VR")
                .setContentText("El juego está listo en el navegador")
                .setContentIntent(open)
                .addAction(new Notification.Action.Builder(
                        Icon.createWithResource(this, android.R.drawable.ic_menu_close_clear_cancel), "Cerrar", stop).build())
                .setOngoing(true)
                .build();
    }
}
