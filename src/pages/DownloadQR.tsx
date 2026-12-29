// GitHub Pages landing: one scannable QR that downloads the latest us!! APK from GitHub Releases.
import { QRCodeSVG } from 'qrcode.react';

/** https://<owner>.github.io/<repo>/ → https://github.com/<owner>/<repo>/releases/latest/download/us-app.apk */
export function apkUrl() {
  const env = import.meta.env.VITE_APK_URL as string | undefined;
  if (env) return env;
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  const repo = location.pathname.split('/').filter(Boolean)[0];
  return m && repo ? `https://github.com/${m[1]}/${repo}/releases/latest/download/us-app.apk` : 'https://github.com/releases/latest/download/us-app.apk';
}

export default function DownloadQR() {
  const url = apkUrl();
  return (
    <div className="app menu"><div className="dl">
        <div className="col center" style={{ maxWidth: 300 }}>
          <h1 className="wordmark big">us!!</h1>
          <div className="muted">Our tiny world. Scan with your phone camera to download the app.</div>
          <ol className="small" style={{ textAlign: 'left', lineHeight: 1.7, paddingLeft: 18 }}>
            <li>Scan the code and download <b>us-app.apk</b></li>
            <li>Open it and allow “install unknown apps” when Android asks</li>
            <li>Open <b>us!!</b>, enter our Partner Code, pick who you are</li>
          </ol>
          <a className="btn" href={url}>Download for Android</a>
          <a className="btn ghost" href={url.replace('us-app.apk', 'us-pc-setup.exe')}>Download for Windows</a>
        </div>
        <div className="dl-code">
          <QRCodeSVG value={url} size={230} fgColor="#3a2330" bgColor="#ffffff" level="M" />
        </div>
    </div></div>
  );
}
