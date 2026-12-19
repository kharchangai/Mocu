import { createAbortError, throwIfAborted } from './abort';

// Explicit recall requests need time to retrieve evidence. Ordinary follow-ups
// can use the live conversation if retrieval is slow.
export function memoryBudget(text: string) {
  return /\b(remember|recall|history|previously|yesterday|last time|our earlier)\b|یادته|یادت هست|قبلا|قبلاً|تاریخچه|حافظه|دفعه.?ی? قبل|دیروز|جلسه.?ی? قبل/i.test(text)
    ? 12000 : 1600;
}

export async function optionalContext<T>(
  read: (signal: AbortSignal) => Promise<T>,
  fallback: T,
  label: string,
  signal?: AbortSignal,
  timeoutMs = 1200,
): Promise<T> {
  throwIfAborted(signal);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  let cancel: () => void;
  const deadline = new Promise<T>((resolve, reject) => {
    cancel = () => {
      reject(createAbortError());
      controller.abort();
    };
    signal?.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(() => {
      resolve(fallback);
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([deadline, read(controller.signal)]);
  } catch (error) {
    throwIfAborted(signal);
    console.warn('[Context] Unable to load ' + label, error);
    return fallback;
  } finally {
    clearTimeout(timer!);
    signal?.removeEventListener('abort', cancel!);
  }
}
