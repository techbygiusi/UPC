import React, { useEffect, useRef, useState } from 'react';

/**
 * 1.5.139: PDF preview of the file manager. pdf.js draws every page onto a canvas, so the
 * preview looks the same in every browser, also on Android and iOS (where a PDF in a frame
 * shows only one page or nothing). The library is loaded only when a PDF is opened.
 */
const MAX_PAGES = 200;

let loader = null;
function loadPdfJs() {
  if (!loader) {
    loader = Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?worker&url')]).then(([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    }).catch((error) => { loader = null; throw error; });
  }
  return loader;
}

export default function PdfView({ data, name, tx, onError }) {
  const box = useRef(null);
  const [pages, setPages] = useState(0);
  const [total, setTotal] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const doc = useRef(null);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') { setWidth(800); return undefined; }
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let gone = false;
    let task = null;
    loadPdfJs().then((lib) => {
      if (gone) return;
      // A copy: pdf.js hands the buffer over to its worker.
      task = lib.getDocument({ data: new Uint8Array(data.slice(0)), useSystemFonts: true });
      return task.promise.then((pdf) => {
        if (gone) return;
        doc.current = pdf;
        setTotal(pdf.numPages);
        setPages(Math.min(pdf.numPages, MAX_PAGES));
      });
    }).catch((error) => { if (!gone) onError?.(error); });
    return () => {
      gone = true;
      doc.current = null;
      if (task) task.destroy();
    };
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const pdf = doc.current;
    const el = box.current;
    if (!pdf || !el || !pages || !width) return undefined;
    let stop = false;
    const canvases = [...el.querySelectorAll('canvas[data-page]')];
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const fit = Math.max(width - 32, 200) * zoom;
    (async () => {
      for (const canvas of canvases) {
        if (stop) return;
        try {
          const page = await pdf.getPage(Number(canvas.dataset.page));
          const base = page.getViewport({ scale: 1 });
          const scale = fit / base.width;
          const viewport = page.getViewport({ scale: scale * ratio });
          const next = document.createElement('canvas');
          next.width = Math.floor(viewport.width);
          next.height = Math.floor(viewport.height);
          await page.render({ canvas: next, viewport }).promise;
          if (stop) return;
          canvas.width = next.width;
          canvas.height = next.height;
          canvas.style.width = `${Math.floor(base.width * scale)}px`;
          canvas.style.height = `${Math.floor(base.height * scale)}px`;
          canvas.getContext('2d').drawImage(next, 0, 0);
        } catch (error) { if (!stop) { onError?.(error); return; } }
      }
    })();
    return () => { stop = true; };
  }, [pages, width, zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoomBy = (step) => setZoom((value) => Math.min(3, Math.max(0.5, Math.round((value + step) * 4) / 4)));

  return (
    <div className="fm-pdf">
      <div className="fm-hint">
        <span>{total ? (total === 1 ? tx('1 page', '1 Seite') : tx(`${total} pages`, `${total} Seiten`)) : tx('Loading…', 'Wird geladen…')}{total > MAX_PAGES ? tx(`, the first ${MAX_PAGES} are shown`, `, die ersten ${MAX_PAGES} werden gezeigt`) : ''}</span>
        <span className="fm-actions-gap" />
        <button type="button" className="fm-icon-btn" onClick={() => zoomBy(-0.25)} disabled={zoom <= 0.5} aria-label={tx('Zoom out', 'Verkleinern')} title={tx('Zoom out', 'Verkleinern')}>−</button>
        <span className="fm-pdf-zoom">{Math.round(zoom * 100)} %</span>
        <button type="button" className="fm-icon-btn" onClick={() => zoomBy(0.25)} disabled={zoom >= 3} aria-label={tx('Zoom in', 'Vergrößern')} title={tx('Zoom in', 'Vergrößern')}>+</button>
      </div>
      <div className="fm-pdf-pages" ref={box} aria-label={name}>
        {Array.from({ length: pages }, (_, index) => <canvas key={index} data-page={index + 1} aria-label={tx(`Page ${index + 1}`, `Seite ${index + 1}`)} />)}
      </div>
    </div>
  );
}
