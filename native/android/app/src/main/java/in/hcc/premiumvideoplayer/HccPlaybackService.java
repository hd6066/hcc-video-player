package in.hcc.premiumvideoplayer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/** Foreground service that keeps the app process alive while media plays in the background. */
public class HccPlaybackService extends Service {
    private static final String CHANNEL = "hcc_playback";

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private PendingIntent act(String name, int code) {
        Intent i = new Intent(this, HccPlaybackService.class);
        i.putExtra("action", name);
        return PendingIntent.getService(this, code, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getStringExtra("action") : null;
        if (action != null) {
            // Notification button pressed: the native player takes it if it is open, otherwise the web player.
            boolean handled = false;
            try {
                Object r = Class.forName("in.hcc.premiumvideoplayer.NativePlayerActivity").getMethod("handleBgAction", String.class).invoke(null, action);
                handled = r instanceof Boolean && ((Boolean) r).booleanValue();
            } catch (Throwable ignored) {
                // native player not in this build
            }
            if (!handled) HccMediaStorePlugin.dispatchBgAction(action);
            return START_NOT_STICKY;
        }
        String title = intent != null ? intent.getStringExtra("title") : null;
        if (title == null || title.length() == 0) title = "Playing";
        boolean playing = intent == null || intent.getBooleanExtra("playing", true);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Playback", NotificationManager.IMPORTANCE_LOW);
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.createNotificationChannel(ch);
        }
        Class<?> openCls = MainActivity.class;
        String target = intent != null ? intent.getStringExtra("target") : null;
        if (target != null) {
            try {
                openCls = Class.forName(target);
            } catch (Throwable ignored) {
                // keep MainActivity
            }
        }
        Intent open = new Intent(this, openCls);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        b.setContentTitle(title)
            .setContentText(playing ? "Playing - HCC Premium Video Player" : "Paused - HCC Premium Video Player")
            .setSmallIcon(playing ? android.R.drawable.ic_media_play : android.R.drawable.ic_media_pause)
            .setContentIntent(pi)
            .setOngoing(playing)
            .setShowWhen(false);
        if (Build.VERSION.SDK_INT >= 23) {
            b.addAction(new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(this, android.R.drawable.ic_media_previous), "Previous", act("prev", 11)).build());
            b.addAction(new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(this, playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play), playing ? "Pause" : "Play", act("toggle", 12)).build());
            b.addAction(new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(this, android.R.drawable.ic_media_next), "Next", act("next", 13)).build());
            if (Build.VERSION.SDK_INT >= 21) b.setStyle(new Notification.MediaStyle().setShowActionsInCompactView(0, 1, 2));
        }
        Notification n = b.build();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(1, n);
        }
        if (!playing) stopForeground(false); // paused: notification can be swiped away, buttons stay
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        stopForeground(true);
        super.onDestroy();
    }
}
