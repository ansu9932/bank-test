import { preprocessIdImage, binarizeIdImage } from './faceMath';
import { parseIndianId, mergeParsedId } from './idParser';

const OCR_TIMEOUT = 20000;

export async function readId(image, signal) {
  let worker;
  let closed = false;
  let fail;
  let timer;
  let parsed = { idType: 'unknown', fullName: '', dob: '', idNumber: '' };
  const interrupted = new Promise((_, reject) => { fail = reject; });
  const finish = () => {
    closed = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    if (worker) {
      const activeWorker = worker;
      worker = null;
      activeWorker.terminate().catch(() => {});
    }
  };
  const abort = () => fail(new Error('ID extraction cancelled'));

  async function recognize() {
    const [{ createWorker }, { default: workerPath }] = await Promise.all([
      import('tesseract.js'),
      import('tesseract.js/dist/worker.min.js?url'),
    ]);
    if (closed) return;
    const loaded = await createWorker('eng', 1, {
      workerPath: new URL(workerPath, window.location.href).href,
      workerBlobURL: false,
      errorHandler: (err) => fail(new Error(String(err))),
    });
    if (closed) {
      await loaded.terminate();
      return;
    }
    worker = loaded;
    await worker.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: '300' });
    // Process the unaltered capture first. Run an enhanced pass for fields
    // that could not be read in the original photo.
    for (const variant of [null, preprocessIdImage, binarizeIdImage]) {
      if (closed) return;
      const candidate = variant ? await variant(image).catch(() => null) : image;
      if (!candidate || closed) continue;
      const result = await worker.recognize(candidate);
      parsed = mergeParsedId(parsed, parseIndianId(result.data.text));
      if (parsed.idType !== 'unknown' && parsed.fullName && parsed.dob && parsed.idNumber) return;
    }
  }

  if (signal.aborted) return parsed;
  signal.addEventListener('abort', abort, { once: true });
  timer = setTimeout(() => fail(new Error('ID extraction timed out')), OCR_TIMEOUT);
  try {
    await Promise.race([recognize(), interrupted]);
  } catch {
    // The captured photo is still available for review, including partial OCR.
  } finally {
    finish();
  }
  return parsed;
}
