package com.shaurya.us;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * In-app updates without a store: the web side finds a newer build on GitHub Releases, this downloads the APK into the
 * app's cache (with progress events) and hands it to Android's package installer. Android always asks the person to
 * confirm an install; the first time it also asks them to allow "install unknown apps" for us!!.
 */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {
    private volatile boolean busy = false;

    @PluginMethod
    public void info(PluginCall call) {
        try {
            Context c = getContext();
            PackageInfo pi = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
            JSObject r = new JSObject();
            r.put("versionCode", Build.VERSION.SDK_INT >= 28 ? (int) pi.getLongVersionCode() : pi.versionCode);
            r.put("versionName", pi.versionName);
            r.put("packageName", c.getPackageName());
            r.put("canInstall", canInstall());
            call.resolve(r);
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    private boolean canInstall() { return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls(); }
    private File apk() { File d = new File(getContext().getCacheDir(), "updates"); d.mkdirs(); return new File(d, "us-app.apk"); }

    @PluginMethod
    public void download(final PluginCall call) {
        final String url = call.getString("url");
        if (url == null || busy) { call.reject(busy ? "already downloading" : "no url"); return; }
        busy = true;
        new Thread(() -> {
            File out = apk(), tmp = new File(out.getPath() + ".part");
            try {
                URL u = new URL(url); HttpURLConnection h = null;
                for (int hop = 0; hop < 6; hop++) {                       // GitHub redirects to its file CDN
                    h = (HttpURLConnection) u.openConnection();
                    h.setInstanceFollowRedirects(false); h.setConnectTimeout(20000); h.setReadTimeout(30000);
                    h.setRequestProperty("User-Agent", "us-app-updater");
                    int code = h.getResponseCode();
                    if (code >= 300 && code < 400) { u = new URL(u, h.getHeaderField("Location")); h.disconnect(); continue; }
                    if (code != 200) throw new Exception("HTTP " + code);
                    break;
                }
                long total = h.getContentLengthLong(), got = 0; int lastPct = -1;
                try (InputStream in = h.getInputStream(); FileOutputStream os = new FileOutputStream(tmp)) {
                    byte[] b = new byte[64 * 1024]; int n;
                    while ((n = in.read(b)) > 0) {
                        os.write(b, 0, n); got += n;
                        int pct = total > 0 ? (int) (got * 100 / total) : -1;
                        if (pct != lastPct) { lastPct = pct; JSObject p = new JSObject(); p.put("pct", pct); p.put("got", got); p.put("total", total); notifyListeners("progress", p); }
                    }
                }
                if (total > 0 && got != total) throw new Exception("download cut short");
                if (out.exists()) out.delete();
                if (!tmp.renameTo(out)) throw new Exception("could not save the update");
                JSObject r = new JSObject(); r.put("bytes", got); call.resolve(r);
            } catch (Exception e) { tmp.delete(); call.reject(e.getMessage()); }
            finally { busy = false; }
        }).start();
    }

    @PluginMethod
    public void install(PluginCall call) {
        try {
            File f = apk();
            if (!f.exists()) { call.reject("download the update first"); return; }
            JSObject r = new JSObject();
            if (!canInstall()) {                                          // one-time: let us!! install its own updates
                Intent s = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
                s.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(s);
                r.put("needsPermission", true); call.resolve(r); return;
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            r.put("started", true); call.resolve(r);
        } catch (Exception e) { call.reject(e.getMessage()); }
    }
}
