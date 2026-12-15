// Scanning the link code on your PC's screen with the phone's camera.
// Uses the phone's built-in barcode reader when it has one, and jsQR otherwise.
import jsQR from 'jsqr';
import { $, el, ICON, pushPage, closePage } from './ui.js';
import { haptic } from './native.js';

export function scanQR() {
  return new Promise((resolve) => {
    let stream = null, raf = 0, done = false, detector = null;
    const page = el(`<div class="scan">
      <video playsinline muted autoplay></video>
      <div class="scan-shade"></div>
      <div class="scan-frame"><i></i><i></i><i></i><i></i><div class="scan-line"></div></div>
      <header class="scan-hdr"><button class="icon-btn glass" data-back>${ICON.close}</button></header>
      <div class="scan-help glass"><b>Point at the code on your PC</b><span>Nexus → Settings → Devices &amp; sync → Link a phone</span></div>
      <div class="scan-err" hidden></div>
    </div>`);
    const finish = (text) => {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      closePage(page);
      resolve(text || null);
    };
    pushPage(page, { onClose: () => finish(null) });
    $('[data-back]', page).onclick = () => finish(null);
    const video = $('video', page);
    const canvas = document.createElement('canvas');
    const g = canvas.getContext('2d', { willReadFrequently: true });

    const tick = async () => {
      if (done) return;
      if (video.readyState >= 2 && video.videoWidth) {
        let text = null;
        try {
          if (detector) {
            const codes = await detector.detect(video);
            text = codes[0]?.rawValue || null;
          } else {
            // decode the middle of the picture at a modest size: fast, and the code is there
            const vw = video.videoWidth, vh = video.videoHeight;
            const side = Math.min(vw, vh) * 0.8;
            const size = Math.min(720, Math.round(side));
            canvas.width = canvas.height = size;
            g.drawImage(video, (vw - side) / 2, (vh - side) / 2, side, side, 0, 0, size, size);
            const img = g.getImageData(0, 0, size, size);
            text = jsQR(img.data, size, size, { inversionAttempts: 'dontInvert' })?.data || null;
          }
        } catch {}
        if (text && /^nexus:\/\//i.test(text)) { haptic.success(); page.classList.add('hit'); setTimeout(() => finish(text), 220); return; }
      }
      raf = requestAnimationFrame(tick);
    };

    (async () => {
      try {
        if ('BarcodeDetector' in window) {
          const formats = await window.BarcodeDetector.getSupportedFormats?.().catch(() => []);
          if (!formats || formats.includes('qr_code')) detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        }
      } catch { detector = null; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
        if (done) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.srcObject = stream;
        await video.play().catch(() => {});
        raf = requestAnimationFrame(tick);
      } catch (err) {
        const box = $('.scan-err', page);
        box.hidden = false;
        box.innerHTML = `<b>The camera isn’t available</b><span>${/denied|NotAllowed/i.test(String(err?.name || err)) ? 'Allow Nexus to use the camera in your phone’s Settings → Apps → Nexus → Permissions, or point your phone’s camera app at the code instead.' : 'Point your phone’s camera app at the code instead, or sign in with email.'}</span>`;
      }
    })();
  });
}
