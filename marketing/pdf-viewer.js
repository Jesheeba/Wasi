// Shows one PDF inside any browser, Instagram's in-app one included (it can't open PDFs).
// Page: server/src/routes/publicFile.js. Pages are drawn when they come near the screen.
import * as pdfjs from './pdfjs/pdf.min.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = '/marketing/pdfjs/pdf.worker.min.mjs';
const main = document.getElementById('pages');
const status = document.getElementById('status');

async function draw(doc, box, n) {
  try {
    const page = await doc.getPage(n);
    const natural = page.getViewport({ scale: 1 });
    // At least 2x, so pinch-zoomed text stays readable; capped to keep phones out of memory.
    const width = Math.min(box.clientWidth * Math.max(2, window.devicePixelRatio || 1), 2000);
    const viewport = page.getViewport({ scale: width / natural.width });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `Page ${n} of ${doc.numPages}`);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    box.style.aspectRatio = `${natural.width} / ${natural.height}`;
    box.replaceChildren(canvas);
    for (const a of await page.getAnnotations()) {
      if (a.subtype !== 'Link' || !/^(https?|mailto|tel):/i.test(a.url || '')) continue;
      const [x1, y1, x2, y2] = natural.convertToViewportRectangle(a.rect);
      const link = document.createElement('a');
      link.href = a.url;
      link.rel = 'noopener noreferrer';
      link.setAttribute('aria-label', a.url);
      const pct = (v, of) => `${(100 * v) / of}%`;
      Object.assign(link.style, {
        left: pct(Math.min(x1, x2), natural.width), top: pct(Math.min(y1, y2), natural.height),
        width: pct(Math.abs(x2 - x1), natural.width), height: pct(Math.abs(y2 - y1), natural.height),
      });
      box.append(link);
    }
  } catch { box.textContent = `Page ${n} could not be shown. Use Download.`; }
}

try {
  const doc = await pdfjs.getDocument({ url: main.dataset.url, isEvalSupported: false }).promise;
  const first = (await doc.getPage(1)).getViewport({ scale: 1 });
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen.unobserve(e.target);
      draw(doc, e.target, Number(e.target.dataset.page));
    }
  }, { rootMargin: '800px' });
  for (let n = 1; n <= doc.numPages; n += 1) {
    const box = document.createElement('div');
    box.className = 'page';
    box.dataset.page = n;
    box.style.aspectRatio = `${first.width} / ${first.height}`;
    main.append(box);
    seen.observe(box);
  }
  status.textContent = `${doc.numPages} page${doc.numPages === 1 ? '' : 's'}`;
} catch (err) {
  console.error('pdf viewer', err);
  status.textContent = 'This PDF could not be shown here. Use Download to open it.';
}
