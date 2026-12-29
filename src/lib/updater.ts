// Automatic updates: every new build is published as a GitHub Release ("vN" with us-app.apk). The app checks the
// latest release on start, whenever it comes back to the front and every 20 minutes; if it is newer than the
// installed build, both phones show the update card. The native Updater plugin downloads the APK in-app and opens
// Android's installer (Android always asks you to confirm an install).
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
const APP_BUILD = Number(import.meta.env.VITE_BUILD || 1);

/** running inside the Windows app (desktop/) */
export const PC_APP = !!(window as any).usDesktop;

interface UpdaterNative {
  info(): Promise<{ versionCode: number; versionName: string; packageName: string; canInstall: boolean }>;
  download(o: { url: string }): Promise<{ bytes: number }>;
  install(): Promise<{ started?: boolean; needsPermission?: boolean }>;
  addListener(ev: 'progress', cb: (p: { pct: number; got: number; total: number }) => void): Promise<PluginListenerHandle>;
}
export const Updater = registerPlugin<UpdaterNative>('Updater');
export const REPO = 'shaurya4325/us';
export const MAIN_APP = 'com.shaurya.us';

export interface Release { build: number; tag: string; name: string; notes: string; url: string; size: number; at: string }

/** the build installed on this phone (the APK's versionCode on Android, the web build number elsewhere) */
export async function installedBuild(): Promise<{ build: number; pkg: string }> {
  if (PC_APP) return { build: APP_BUILD, pkg: 'pc' };
  if (!Capacitor.isNativePlatform()) return { build: APP_BUILD, pkg: 'web' };
  try { const i = await Updater.info(); return { build: i.versionCode, pkg: i.packageName }; } catch { return { build: APP_BUILD, pkg: 'unknown' }; }
}

/** the newest published release, or null (no network, rate limited, no APK attached) */
export async function latestRelease(): Promise<Release | null> {
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
    if (!r.ok) return null;
    const j = await r.json();
    const asset = (j.assets ?? []).find((a: any) => a.name === (PC_APP ? 'us-pc-setup.exe' : 'us-app.apk'));
    const build = Number(String(j.tag_name ?? '').replace(/\D/g, ''));
    if (!asset || !build) return null;
    return { build, tag: j.tag_name, name: j.name || `us!! build ${build}`, notes: String(j.body ?? '').trim(), url: asset.browser_download_url, size: asset.size ?? 0, at: j.published_at ?? '' };
  } catch { return null; }
}
