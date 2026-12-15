package com.nexus.brain;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.app.PendingIntent;
import android.content.pm.PackageInstaller;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The parts of Nexus that need Android itself: this phone's name, finding your PC on the Wi-Fi,
 * installing a new version that came from your PC, and things shared to Nexus from other apps.
 */
@CapacitorPlugin(name = "NexusNative")
public class NexusNativePlugin extends Plugin {
    private static final int PORT = 47821;
    private static WeakReference<NexusNativePlugin> current = new WeakReference<>(null);
    private JSObject pendingShare = null;

    @Override
    public void load() {
        current = new WeakReference<>(this);
        pendingShare = readShare(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        JSObject data = readShare(intent);
        if (data != null) notifyListeners("shared", data, true);
    }

    // ------------------------------------------------------------ this phone
    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        r.put("model", Build.MODEL);
        r.put("manufacturer", Build.MANUFACTURER);
        r.put("sdk", Build.VERSION.SDK_INT);
        r.put("release", Build.VERSION.RELEASE);
        String name = null;
        try { name = Settings.Global.getString(getContext().getContentResolver(), "device_name"); } catch (Exception ignored) { }
        r.put("name", name == null ? "" : name);
        call.resolve(r);
    }

    // ------------------------------------------------------------ API keys
    // Stored encrypted (AES-GCM). The key that opens them is made inside Android's Keystore and
    // never leaves it, so a copy of this app's files is useless on its own.
    private static final String SECRET_KEY = "nexus.secrets";
    private static final Set<String> SECRET_NAMES = new HashSet<>(Arrays.asList("claude", "openai", "gemini"));

    private SharedPreferences secretStore() {
        return getContext().getSharedPreferences("nexus.secrets", Context.MODE_PRIVATE);
    }

    private static synchronized SecretKey secretKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        KeyStore.Entry e = ks.getEntry(SECRET_KEY, null);
        if (e instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) e).getSecretKey();
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(SECRET_KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return g.generateKey();
    }

    @PluginMethod
    public void secretSet(PluginCall call) {
        String name = call.getString("name", "");
        String value = call.getString("value", "");
        if (!SECRET_NAMES.contains(name) || value.isEmpty() || value.length() > 500) { call.reject("Bad key."); return; }
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, secretKey());
            c.updateAAD(name.getBytes(StandardCharsets.UTF_8));
            byte[] sealed = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
            String line = Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + "." + Base64.encodeToString(sealed, Base64.NO_WRAP);
            if (!secretStore().edit().putString(name, line).commit()) throw new IOException("not written");
            call.resolve();
        } catch (Exception e) {
            call.reject("This phone couldn't store the key safely.");
        }
    }

    @PluginMethod
    public void secretGet(PluginCall call) {
        String name = call.getString("name", "");
        JSObject r = new JSObject();
        String line = SECRET_NAMES.contains(name) ? secretStore().getString(name, null) : null;
        if (line == null) { call.resolve(r); return; }
        try {
            String[] p = line.split("\\.");
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
            c.updateAAD(name.getBytes(StandardCharsets.UTF_8));
            r.put("value", new String(c.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("This phone couldn't open the key. Add it again.");
        }
    }

    @PluginMethod
    public void secretDelete(PluginCall call) {
        String name = call.getString("name", "");
        if (SECRET_NAMES.contains(name)) secretStore().edit().remove(name).commit();
        call.resolve();
    }

    // ------------------------------------------------------------ finding the PC on this Wi-Fi
    @PluginMethod
    public void discover(PluginCall call) {
        final int timeout = Math.max(500, Math.min(6000, call.getInt("timeout", 1800)));
        new Thread(() -> {
            JSArray found = new JSArray();
            Set<String> seen = new HashSet<>();
            try (DatagramSocket sock = new DatagramSocket()) {
                sock.setBroadcast(true);
                sock.setSoTimeout(200);
                byte[] msg = "NEXUS? v1".getBytes(StandardCharsets.UTF_8);
                List<InetAddress> targets = broadcastTargets();
                long end = System.currentTimeMillis() + timeout;
                long nextSend = 0;
                while (System.currentTimeMillis() < end) {
                    if (System.currentTimeMillis() >= nextSend) {
                        for (InetAddress t : targets) {
                            try { sock.send(new DatagramPacket(msg, msg.length, t, PORT)); } catch (Exception ignored) { }
                        }
                        nextSend = System.currentTimeMillis() + 600;
                    }
                    try {
                        byte[] buf = new byte[4096];
                        DatagramPacket p = new DatagramPacket(buf, buf.length);
                        sock.receive(p);
                        JSObject j = new JSObject(new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8));
                        String key = j.optString("k", "");
                        if (!key.isEmpty() && j.optInt("nexus", 0) == 1 && seen.add(key)) {
                            j.put("addr", p.getAddress().getHostAddress());
                            found.put(j);
                        }
                    } catch (SocketTimeoutException ignored) {
                    } catch (Exception ignored) { }
                }
            } catch (Exception ignored) { }
            JSObject r = new JSObject();
            r.put("found", found);
            call.resolve(r);
        }).start();
    }

    private static List<InetAddress> broadcastTargets() {
        List<InetAddress> out = new ArrayList<>();
        try { out.add(InetAddress.getByName("255.255.255.255")); } catch (Exception ignored) { }
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress b = ia.getBroadcast();
                    if (b != null && !out.contains(b)) out.add(b);
                }
            }
        } catch (Exception ignored) { }
        return out;
    }

    // ------------------------------------------------------------ updates from your PC
    @PluginMethod
    public void canInstall(PluginCall call) {
        boolean ok = Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
        JSObject r = new JSObject();
        r.put("allowed", ok);
        call.resolve(r);
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't open the setting: " + e.getMessage());
        }
    }

    /** Download the new version from the PC and check it's exactly the file the PC described. */
    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url");
        final String want = call.getString("sha256", "");
        if (url == null || !url.startsWith("http://")) { call.reject("bad address"); return; }
        new Thread(() -> {
            File dir = new File(getContext().getCacheDir(), "updates");
            dir.mkdirs();
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            File out = new File(dir, "nexus-update.apk");
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(8000);
                c.setReadTimeout(30000);
                int code = c.getResponseCode();
                if (code != 200) throw new IOException(code == 404 ? "Your PC no longer offers that version. Check again." : "Your PC answered " + code + ".");
                long total = c.getContentLengthLong();
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                try (InputStream in = new BufferedInputStream(c.getInputStream()); OutputStream os = new FileOutputStream(out)) {
                    byte[] buf = new byte[65536];
                    long got = 0, last = 0;
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        os.write(buf, 0, n);
                        md.update(buf, 0, n);
                        got += n;
                        long now = System.currentTimeMillis();
                        if (now - last > 90 || got == total) {
                            last = now;
                            JSObject p = new JSObject();
                            p.put("received", got);
                            p.put("total", total);
                            notifyListeners("downloadProgress", p);
                        }
                    }
                }
                String hex = toHex(md.digest());
                if (!want.isEmpty() && !want.equalsIgnoreCase(hex)) {
                    out.delete();
                    throw new IOException("The download didn't match what your PC described, so it wasn't installed.");
                }
                JSObject r = new JSObject();
                r.put("path", out.getAbsolutePath());
                r.put("sha256", hex);
                call.resolve(r);
            } catch (Exception e) {
                out.delete();
                call.reject(e.getMessage() == null ? "The download failed." : e.getMessage());
            } finally {
                if (c != null) c.disconnect();
            }
        }).start();
    }

    /** Hand the downloaded version to Android's installer (it asks you to confirm, at least the first time). */
    @PluginMethod
    public void install(PluginCall call) {
        String path = call.getString("path", "");
        File f = new File(path);
        File dir = new File(getContext().getCacheDir(), "updates");
        if (!f.exists() || f.getParentFile() == null || !f.getParentFile().getAbsolutePath().equals(dir.getAbsolutePath())) {
            call.reject("There's no downloaded update to install.");
            return;
        }
        try {
            PackageInstaller pi = getContext().getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(getContext().getPackageName());
            params.setSize(f.length());
            if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            int id = pi.createSession(params);
            try (PackageInstaller.Session s = pi.openSession(id)) {
                try (InputStream in = new FileInputStream(f); OutputStream out = s.openWrite("nexus.apk", 0, f.length())) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    s.fsync(out);
                }
                Intent i = new Intent(getContext(), UpdateReceiver.class);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                PendingIntent done = PendingIntent.getBroadcast(getContext(), id, i, flags);
                s.commit(done.getIntentSender());
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Android wouldn't start the install: " + e.getMessage());
        }
    }

    /** Called by UpdateReceiver when the install ends without success. */
    static void installStatus(int status, String message) {
        NexusNativePlugin p = current.get();
        if (p == null) return;
        JSObject r = new JSObject();
        r.put("status", status);
        r.put("message", message == null ? "" : message);
        p.notifyListeners("installStatus", r);
    }

    // ------------------------------------------------------------ "Share → Nexus" from other apps
    @PluginMethod
    public void getShared(PluginCall call) {
        JSObject r = pendingShare == null ? new JSObject() : pendingShare;
        pendingShare = null;
        call.resolve(r);
    }

    @SuppressWarnings("deprecation")
    private JSObject readShare(Intent intent) {
        if (intent == null) return null;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return null;
        JSObject out = new JSObject();
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (text != null) out.put("text", text);
        if (subject != null) out.put("subject", subject);
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else {
            ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        }
        JSArray images = new JSArray();
        for (Uri u : uris) {
            if (images.length() >= 10) break;
            JSObject im = readImage(u);
            if (im != null) images.put(im);
        }
        out.put("images", images);
        // handled once: don't share the same thing again if the activity is recreated
        intent.setAction(Intent.ACTION_MAIN);
        return out;
    }

    /** A shared picture, upright and no bigger than 2048 px, as base64. */
    private JSObject readImage(Uri uri) {
        try {
            ContentResolver cr = getContext().getContentResolver();
            String mime = cr.getType(uri);
            if (mime == null || !mime.startsWith("image/")) return null;
            String name = "image";
            try (Cursor cur = cr.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                if (cur != null && cur.moveToFirst()) name = cur.getString(0);
            } catch (Exception ignored) { }
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            try (InputStream in = cr.openInputStream(uri)) { BitmapFactory.decodeStream(in, null, bounds); }
            int big = Math.max(bounds.outWidth, bounds.outHeight);
            if (big <= 0) return null;
            int sample = 1;
            while (big / (sample * 2) >= 2048) sample *= 2;
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            Bitmap bmp;
            try (InputStream in = cr.openInputStream(uri)) { bmp = BitmapFactory.decodeStream(in, null, opts); }
            if (bmp == null) return null;
            int rotate = 0;
            try (InputStream in = cr.openInputStream(uri)) {
                int o = new ExifInterface(in).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
                rotate = o == ExifInterface.ORIENTATION_ROTATE_90 ? 90 : o == ExifInterface.ORIENTATION_ROTATE_180 ? 180 : o == ExifInterface.ORIENTATION_ROTATE_270 ? 270 : 0;
            } catch (Exception ignored) { }
            float k = Math.min(1f, 2048f / Math.max(bmp.getWidth(), bmp.getHeight()));
            if (k < 1f || rotate != 0) {
                Matrix m = new Matrix();
                if (k < 1f) m.postScale(k, k);
                if (rotate != 0) m.postRotate(rotate);
                Bitmap r = Bitmap.createBitmap(bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), m, true);
                if (r != bmp) bmp.recycle();
                bmp = r;
            }
            boolean png = "image/png".equals(mime);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            bmp.compress(png ? Bitmap.CompressFormat.PNG : Bitmap.CompressFormat.JPEG, 88, bos);
            bmp.recycle();
            JSObject im = new JSObject();
            im.put("name", name);
            im.put("mime", png ? "image/png" : "image/jpeg");
            im.put("b64", Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
            return im;
        } catch (Exception e) {
            return null;
        }
    }

    private static String toHex(byte[] b) {
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format("%02x", x));
        return sb.toString();
    }
}
