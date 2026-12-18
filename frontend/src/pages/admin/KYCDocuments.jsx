import { useEffect, useRef, useState } from 'react';
import api from '../../services/api';

const labelFor = (doc) => (doc.document_type || 'document').replaceAll('_', ' ');

function PdfPreview({ pdf }) {
  const canvas = useRef(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [error, setError] = useState(false);

  useEffect(() => {
    let task;
    let cancelled = false;
    pdf.getPage(pageNumber).then((page) => {
      if (cancelled) return;
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 1500 / Math.max(size.width, size.height) });
      const target = canvas.current;
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      task = page.render({ canvas: target, viewport });
      return task.promise;
    }).catch(() => { if (!cancelled) setError(true); });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, pageNumber]);

  return (
    <>
      {error && <p role="alert">This PDF page could not be displayed.</p>}
      <canvas ref={canvas} className="max-w-full h-auto mx-auto" aria-label={`Page ${pageNumber}`} />
      {pdf.numPages > 1 && (
        <div className="mt-3 flex items-center justify-between gap-2">
          <button className="p-2" disabled={pageNumber === 1} onClick={() => setPageNumber(pageNumber - 1)}>Previous</button>
          <span>{pageNumber} of {pdf.numPages}</span>
          <button className="p-2" disabled={pageNumber === pdf.numPages} onClick={() => setPageNumber(pageNumber + 1)}>Next</button>
        </div>
      )}
    </>
  );
}

function DocumentPreview({ userId, document, onClose }) {
  const dialog = useRef(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => { dialog.current.showModal(); }, []);
  useEffect(() => {
    const request = new AbortController();
    let url;
    let pdfTask;
    async function load() {
      try {
        const { data } = await api.get(`/admin/users/${userId}/documents/${document.id}`, {
          responseType: 'blob',
          signal: request.signal,
        });
        if (request.signal.aborted) return;
        const type = data.type || document.mime_type;
        if (type === 'application/pdf') {
          const [{ getDocument, GlobalWorkerOptions }, { default: workerURL }, bytes] = await Promise.all([
            import('pdfjs-dist'),
            import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
            data.arrayBuffer(),
          ]);
          if (request.signal.aborted) return;
          GlobalWorkerOptions.workerSrc = workerURL;
          pdfTask = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useWasm: false });
          const pdf = await pdfTask.promise;
          if (!request.signal.aborted) setPreview({ pdf });
          return;
        }
        let blob = data;
        if (/^image\/hei[cf]$/.test(type) || /\.hei[cf]$/i.test(document.file_name || '')) {
          const { heicTo } = await import('heic-to/csp');
          blob = await heicTo({ blob: data, type: 'image/jpeg', quality: 0.9 });
        }
        if (request.signal.aborted) return;
        if (!/^image\/(jpeg|jpg|png|webp)$|^video\/(mp4|webm|quicktime)$/.test(blob.type)) {
          throw new Error('Unsupported media');
        }
        url = URL.createObjectURL(blob);
        setPreview({ url, video: blob.type.startsWith('video/') });
      } catch (err) {
        if (request.signal.aborted) return;
        setError(err.response?.status === 404 ? 'The original file is unavailable.' : 'This file could not be opened. Close this preview and try again.');
      }
    }
    load();
    return () => {
      request.abort();
      if (url) URL.revokeObjectURL(url);
      pdfTask?.destroy().catch(() => {});
    };
  }, [userId, document]);

  return (
    <dialog ref={dialog} onClose={onClose} className="w-[min(94vw,54rem)] max-h-[86dvh] rounded-2xl border border-white/15 bg-[#151621] text-white p-0 backdrop:bg-black/75">
      <div className="flex items-center justify-between gap-3 p-4 border-b border-white/10">
        <h2 className="font-semibold capitalize break-words">{labelFor(document)}</h2>
        <button type="button" className="rounded-lg bg-white/10 px-4 min-h-11" onClick={() => dialog.current.close()}>Close</button>
      </div>
      <div className="p-4">
        {error ? <p role="alert">{error}</p>
          : !preview ? <p role="status">Loading document…</p>
          : preview.pdf ? <PdfPreview pdf={preview.pdf} />
          : preview.video ? <video src={preview.url} controls playsInline className="w-full" />
          : <img src={preview.url} alt={labelFor(document)} className="mx-auto max-w-full" />}
      </div>
    </dialog>
  );
}

export default function KYCDocuments({ userId, documents }) {
  const [selected, setSelected] = useState(null);

  return (
    <section className="glass-card p-4 sm:p-5">
      <h2 className="text-white font-semibold mb-3">KYC Documents</h2>
      {documents?.length ? (
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {documents.map((doc) => (
            <li key={doc.id}>
              <button type="button" onClick={() => setSelected(doc)} disabled={doc.has_file === false}
                className="w-full min-h-14 flex items-center justify-between gap-2 glass-card-hover rounded-lg px-3 py-2 text-left disabled:opacity-50">
                <span className="min-w-0">
                  <span className="capitalize text-white text-sm block">{labelFor(doc)}</span>
                  <span className="text-xs text-dark-300 block truncate">{doc.file_name}</span>
                </span>
                <span className="text-brand-300 text-xs shrink-0">{doc.has_file === false ? 'Unavailable' : 'View'}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="text-dark-300 text-sm">No documents are linked to this application.</p>}
      {selected && <DocumentPreview key={selected.id} userId={userId} document={selected} onClose={() => setSelected(null)} />}
    </section>
  );
}
