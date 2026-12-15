package com.nexus.brain;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

/** After an update installs, Android closes the old version; this offers to open the new one. */
public class UpdatedReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (!Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) return;
        try {
            String version = "";
            try {
                PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
                version = pi.versionName == null ? "" : " " + pi.versionName;
            } catch (Exception ignored) { }
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel("updates", "App updates", NotificationManager.IMPORTANCE_DEFAULT);
                ch.setDescription("When a new version of Nexus from your PC has been installed");
                ctx.getSystemService(NotificationManager.class).createNotificationChannel(ch);
            }
            Intent open = new Intent(ctx, MainActivity.class);
            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent tap = PendingIntent.getActivity(ctx, 7, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            NotificationCompat.Builder n = new NotificationCompat.Builder(ctx, "updates")
                .setSmallIcon(R.drawable.ic_stat_nexus)
                .setColor(0xFFDCDCD8)
                .setContentTitle("Nexus" + version + " is installed")
                .setContentText("Tap to open it. Your brain is right where you left it.")
                .setContentIntent(tap)
                .setAutoCancel(true);
            NotificationManagerCompat.from(ctx).notify(7, n.build());
        } catch (SecurityException ignored) {
            // notifications aren't allowed: nothing to do
        } catch (Exception ignored) { }
    }
}
