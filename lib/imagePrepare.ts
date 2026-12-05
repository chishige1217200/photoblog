/**
 * アップロード前のブラウザ側画像処理。
 *
 * サーバー側（lib/imageCompress.ts）で microCMS の 5MB 上限には収めるが、
 * Vercel の Serverless Functions はリクエストボディが約 4.5MB までため、
 * 大きな元ファイルをそのまま POST するとサーバーに届く前に失敗する。
 * そこでブラウザ側で先に縮小・再エンコードして、送信サイズを抑える。
 *
 * 既に条件を満たすファイルは劣化させないためそのまま返す。
 */

/** 送信する画像の目標バイト数（Vercel の inbound 制限を意識した値） */
export const PREPARE_MAX_BYTES = 4.5 * 1024 * 1024;

/** 長辺の最大ピクセル数 */
export const PREPARE_MAX_EDGE = 4096;

const MIN_QUALITY = 0.35;
const MAX_QUALITY = 0.9;
/** 1 段階につき許容するエンコード回数（canvas のエンコードは重いので最小限にする） */
const MAX_ENCODINGS = 4;
/** 品質を下げても収まらないときの縮小率（大きい順に試す） */
const SCALE_STEPS = [1, 0.7, 0.5, 0.35];

export class ImagePrepareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImagePrepareError";
  }
}

type DecodedImage = {
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => void;
  close?: () => void;
};

async function decode(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      // EXIF の向きをピクセルに反映させる（向きのまま描画すると縦横が入れ替わる）
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      } as ImageBitmapOptions);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx) => ctx.drawImage(bitmap, 0, 0),
        close: () => bitmap.close?.(),
      };
    } catch (err) {
      console.error("createImageBitmap failed, falling back to <img>", err);
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("画像の読み込みに失敗しました"));
      img.src = url;
    });
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      draw: (ctx) => ctx.drawImage(img, 0, 0),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function makeCanvas(width: number, height: number) {
  if (typeof OffscreenCanvas === "function") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (ctx) return { canvas, ctx };
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ImagePrepareError("画像を処理できませんでした");
  return { canvas, ctx };
}

async function encode(
  image: DecodedImage,
  edge: number,
  quality: number,
): Promise<Blob> {
  const ratio = Math.min(1, edge / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * ratio));
  const height = Math.max(1, Math.round(image.height * ratio));

  const { canvas, ctx } = makeCanvas(width, height);
  // JPEG は透明を持てないため白で塗ってから描画する
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  image.draw(ctx);

  const blob =
    canvas instanceof OffscreenCanvas
      ? await canvas.convertToBlob({ type: "image/jpeg", quality })
      : await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (result) =>
              result
                ? resolve(result)
                : reject(new Error("画像の変換に失敗しました")),
            "image/jpeg",
            quality,
          ),
        );
  return blob;
}

/**
 * アップロード送信に適するサイズまで画像を整える。
 * 条件を満たす場合は元ファイルをそのまま返す（劣化を防ぐ）。
 *
 * @throws {ImagePrepareError} 読み込めない画像、または上限内に圧縮できない画像
 */
export async function prepareForUpload(
  file: File,
  maxBytes: number = PREPARE_MAX_BYTES,
): Promise<File> {
  const isImage = file.type.startsWith("image/");
  if (!isImage) {
    throw new ImagePrepareError("画像ファイルのみアップロードできます");
  }

  let image: DecodedImage;
  try {
    image = await decode(file);
  } catch (err) {
    if (err instanceof ImagePrepareError) throw err;
    console.error("Image decode error:", err);
    throw new ImagePrepareError("画像を読み込めませんでした");
  }

  try {
    const withinEdgeLimit =
      Math.max(image.width, image.height) <= PREPARE_MAX_EDGE;
    if (file.size <= maxBytes && withinEdgeLimit) {
      return file;
    }

    for (const scale of SCALE_STEPS) {
      const edge = Math.max(1, Math.round(PREPARE_MAX_EDGE * scale));

      // サーバー側と同じ方針。まず最高品質で試し、超過していれば
      // サイズ比率から必要品質を概算して、少ないエンコード回数で収束させる。
      let blob: Blob | null = null;
      let quality = MAX_QUALITY;
      for (let i = 0; i < MAX_ENCODINGS && quality >= MIN_QUALITY; i++) {
        const candidate = await encode(image, edge, quality);
        if (candidate.size <= maxBytes) {
          blob = candidate;
          break;
        }
        // 5% のマージン付きで必要品質を引き下げる
        quality = Math.floor(quality * (maxBytes / candidate.size) * 0.95 * 100) / 100;
      }

      if (blob) {
        const name = file.name.replace(/\.[^.]+$/i, "") + ".jpg";
        return new File([blob], name, { type: "image/jpeg" });
      }
    }

    throw new ImagePrepareError(
      `画像を ${Math.floor(maxBytes / (1024 * 1024))}MB 以内に圧縮できませんでした`,
    );
  } finally {
    image.close?.();
  }
}
