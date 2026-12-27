// =========================================================================
// nativeShare — Helper for Web Share API (PNG File + prompt text)
// Graceful silent handling for AbortError and clean fallback callback.
// =========================================================================

export interface ShareNavigatorLike {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data?: ShareData) => boolean;
}

export type NativeShareStatus = 'shared_with_file' | 'shared_text_only' | 'aborted' | 'fallback';

export interface ShareNanoBananaOptions {
  pngBlob: Blob | null;
  filename: string;
  promptText: string;
  title?: string;
  nav?: ShareNavigatorLike;
  onFallback: () => void | Promise<void>;
}

function getDefaultNavigator(): ShareNavigatorLike | undefined {
  return typeof navigator !== 'undefined' ? navigator : undefined;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  return 'name' in err && (err as { name?: unknown }).name === 'AbortError';
}

export function isNativeShareAvailable(nav: ShareNavigatorLike | undefined = getDefaultNavigator()): boolean {
  return typeof nav?.share === 'function';
}

export async function shareNanoBananaExport(
  options: ShareNanoBananaOptions
): Promise<NativeShareStatus> {
  const nav = options.nav ?? getDefaultNavigator();
  if (!isNativeShareAvailable(nav) || typeof nav?.share !== 'function') {
    await options.onFallback();
    return 'fallback';
  }

  const title = options.title ?? 'Maison 3D — Vue d\'artiste';

  try {
    let file: File | null = null;
    if (options.pngBlob && typeof File === 'function') {
      file = new File([options.pngBlob], options.filename, {
        type: options.pngBlob.type || 'image/png',
      });
    }

    if (file && typeof nav.canShare === 'function' && nav.canShare({ files: [file] })) {
      await nav.share({
        title,
        text: options.promptText,
        files: [file],
      });
      return 'shared_with_file';
    }

    await nav.share({
      title,
      text: options.promptText,
    });
    return 'shared_text_only';
  } catch (err) {
    if (isAbortError(err)) {
      return 'aborted';
    }
    await options.onFallback();
    return 'fallback';
  }
}
