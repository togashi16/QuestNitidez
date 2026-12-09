package com.olaturbo.vr;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Ola Turbo VR para Meta Quest.
 *
 * Arranca el servidor local del juego y abre el juego en el navegador de las Quest, que es
 * donde funciona la realidad virtual (WebXR). Todo va dentro del APK: no hace falta internet.
 */
public class MainActivity extends Activity {

    private static final String QUEST_BROWSER = "com.oculus.browser";

    private final Handler main = new Handler(Looper.getMainLooper());
    private TextView status;
    private boolean openWhenReady;

    // colores del juego: oceano profundo, turquesa holografico y amarillo boya
    private final int bg = Color.parseColor("#06364A");
    private final int card = Color.parseColor("#0B4A63");
    private final int holo = Color.parseColor("#5FE3FF");
    private final int buoy = Color.parseColor("#FFD23F");
    private final int ink = Color.parseColor("#F2FBFF");
    private final int muted = Color.parseColor("#B9DCEA");

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(buildUi());
        startServer();
        // al abrir la app desde la biblioteca se va directo al juego
        openWhenReady = savedInstanceState == null;
        waitForServer();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (Intent.ACTION_MAIN.equals(intent.getAction())) {
            startServer();
            openWhenReady = true;
            waitForServer();
        }
    }

    @Override
    protected void onDestroy() {
        main.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    private void startServer() {
        startForegroundService(new Intent(this, GameServer.class));
    }

    private void waitForServer() {
        main.removeCallbacksAndMessages(null);
        status.setText("Preparando el juego…");
        main.post(new Runnable() {
            int tries = 0;

            @Override
            public void run() {
                if (GameServer.port > 0) {
                    status.setText("Juego listo en " + GameServer.url());
                    if (openWhenReady) {
                        openWhenReady = false;
                        openGame();
                    }
                } else if (++tries < 200) {
                    main.postDelayed(this, 50);
                } else {
                    status.setText("No se pudo arrancar el servidor del juego. Cierra la app y vuelve a abrirla.");
                }
            }
        });
    }

    private void openGame() {
        if (GameServer.port <= 0) {
            startServer();
            openWhenReady = true;
            waitForServer();
            return;
        }
        Uri uri = Uri.parse(GameServer.url());
        Intent view = new Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            // el navegador de las Quest es el que tiene realidad virtual
            startActivity(new Intent(view).setPackage(QUEST_BROWSER));
            return;
        } catch (ActivityNotFoundException ignored) {
            // fuera de las Quest: cualquier navegador sirve para jugar en pantalla
        }
        try {
            startActivity(view);
        } catch (ActivityNotFoundException e) {
            status.setText("No hay ningún navegador para abrir " + uri);
        }
    }

    private void stopServer() {
        startService(new Intent(this, GameServer.class).setAction(GameServer.ACTION_STOP));
        finish();
    }

    // ---------------- interfaz ----------------

    private View buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_VERTICAL);
        root.setPadding(dp(40), dp(32), dp(40), dp(32));
        root.setBackgroundColor(bg);

        TextView title = label("Ola Turbo ", 34, ink, true);
        title.append(colored("VR", holo));
        root.addView(title);
        TextView lead = label("Carreras de motos de agua en realidad virtual", 17, muted, false);
        lead.setPadding(0, dp(4), 0, dp(18));
        root.addView(lead);

        LinearLayout steps = new LinearLayout(this);
        steps.setOrientation(LinearLayout.VERTICAL);
        steps.setPadding(dp(20), dp(16), dp(20), dp(16));
        steps.setBackground(rounded(card, 18));
        steps.addView(label("1. El juego se abre en el navegador de las Quest.", 16, ink, false));
        steps.addView(label("2. Pulsa «Entrar en VR».", 16, ink, false));
        steps.addView(label("3. Aprieta el gatillo derecho para empezar la carrera.", 16, ink, false));
        root.addView(steps);

        status = label("", 14, buoy, false);
        status.setPadding(0, dp(14), 0, dp(14));
        root.addView(status);

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        Button play = button("Jugar", holo, Color.parseColor("#04222F"));
        play.setOnClickListener(v -> openGame());
        row.addView(play);
        Button close = button("Cerrar servidor", Color.parseColor("#1A5C76"), ink);
        close.setOnClickListener(v -> stopServer());
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.leftMargin = dp(12);
        row.addView(close, lp);
        root.addView(row);
        return root;
    }

    private TextView label(String text, float sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setLineSpacing(0, 1.15f);
        return t;
    }

    private CharSequence colored(String text, int color) {
        android.text.SpannableString s = new android.text.SpannableString(text);
        s.setSpan(new android.text.style.ForegroundColorSpan(color), 0, text.length(), 0);
        return s;
    }

    private Button button(String text, int fill, int textColor) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(textColor);
        b.setBackground(rounded(fill, 14));
        b.setPadding(dp(24), dp(12), dp(24), dp(12));
        b.setMinHeight(dp(52));
        return b;
    }

    private GradientDrawable rounded(int color, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radiusDp));
        return d;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
