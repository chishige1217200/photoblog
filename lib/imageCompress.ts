import sharp, { type Metadata, type OutputInfo } from "sharp";

/**
 * アップロード画像を、microCMS が受け付けられるサイズまで確実に圧縮する。
 *
 * microCMS の Management API（POST /media）は 1 ファイル 5MB までという上限があり、
 * 超過するとアップロードが失敗する。固定品質（旧実装の quality: 90）では、
 * 大きな元画像を変換したときに上限を超えうる。
 *
 * ここでは「目標バイト数に収まる品質を自動決定する」方式をとり、品質を落としても
 * 収まらない場合は段階的に解像度を下げて再試行する。これにより、正常な画像ファイルに
 * 対しては上限超過による失敗が発生しなくなる。
 *
 * @see https://document.microcms.io/management-api/post-media
 */

/** microCMS の上限 5MB に対する安全マージンを含む目標バイト数 */
export const UPLOAD_MAX_BYTES = 4.5 * 1024 * 1024;

/** 長辺の最大ピクセル数。超える画像は縮小する */
export const UPLOAD_MAX_EDGE = 4096;

/** 品質探索の下限・上限 */
const MIN_QUALITY = 20;
const MAX_QUALITY = 90;

/**
 * 1 段階につき許容するエンコード回数。
 * mozjpeg は高圧縮だが遅い（4096px で 1 回 2 秒級）ため、探索は最小限に抑える。
 * 実写の大半は最高品質 1 回で上限内に収まる。
 */
const MAX_ENCODINGS = 4;

/** 品質を下げても収まらないときの縮小率（大きい順に試す） */
const SCALE_STEPS = [1, 0.7, 0.5, 0.35];

/** 圧縮不能などの理由でユーザーに返してよいメッセージにするためのエラー */
export class ImageCompressError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageCompressError";
  }
}

/**
 * クライアント側（lib/imagePrepare.ts）が既に処理済みのファイルを、サーバーで
 * 再エンコードしてよい状態か判定する。
 *
 * canvas 経由の JPEG はメタデータを含まないため、この条件を満たせば
 * 「EXIF 除去の目的は既に果たされている」と言える。ここで再エンコードすると
 * JPEG を JPEG に変換する世代劣化が二重に発生するので、素通しする。
 *
 * メタデータが 1 つでも残るファイル（元のカメラ画像など）は、EXIF 除去を
 * 確実にするため必ず再エンコードする。
 */
async function isAlreadyCompliant(
  buffer: Buffer,
  maxBytes: number,
): Promise<boolean> {
  let meta: Metadata;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    return false;
  }

  if (meta.format !== "jpeg") return false;
  if (meta.hasAlpha) return false;
  // EXIF・ICC・IPTC・XMP のいずれかが残っていれば除去が必要
  if (meta.exif || meta.icc || meta.iptc || meta.xmp) return false;
  // 向きが未適用（orientation 2-8）なら再エンコードで反映させる
  if (meta.orientation !== undefined && meta.orientation > 1) return false;

  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (Math.max(width, height) > UPLOAD_MAX_EDGE) return false;
  if (buffer.length > maxBytes) return false;

  return true;
}

/**
 * 画像を JPEG（EXIF 除去済み）に変換し、maxBytes 以内に収まるまで圧縮する。
 *
 * - `rotate()` で EXIF の向き情報をピクセルに反映したうえでメタデータごと破棄する
 *   （EXIF 除去のみを行うと向き情報も失われ縦横が入れ替わるため）
 * - `flatten()` で透明部分を白背景に合成する（JPEG は alpha を保持できない）
 *
 * 品質は「まず最高品質で試し、超過していればサイズ比率から必要品質を概算して絞り込む」
 * 方式で決める。それでも収まらない場合は段階的に解像度を下げて再試行する。
 *
 * 入力デコードは 1 回だけ行い、以降は raw ピクセルから再エンコードする
 * （大きな画像で探索のたびにデコードすると極端に遅くなるため）。
 *
 * @throws {ImageCompressError} 読み込めない画像、または上限内に圧縮できない画像
 */
export async function compressToBudget(
  input: Buffer,
  maxBytes: number = UPLOAD_MAX_BYTES,
): Promise<Buffer> {
  // 既に条件を満たすファイル（ブラウザ側で処理済みなど）は再エンコードしない
  if (await isAlreadyCompliant(input, maxBytes)) {
    return input;
  }

  // 最大辺まで縮小した raw ピクセルを一度だけ作る
  let data: Buffer;
  let info: OutputInfo;
  try {
    const result = await sharp(input, { failOn: "none" })
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize({
        width: UPLOAD_MAX_EDGE,
        height: UPLOAD_MAX_EDGE,
        fit: "inside",
        withoutEnlargement: true,
      })
      // 再エンコードを繰り返すため、ロスレスな raw で保持する
      .raw()
      .toBuffer({ resolveWithObject: true });
    data = result.data;
    info = result.info;
  } catch (err) {
    console.error("Image decode error:", err);
    throw new ImageCompressError("画像を読み込めませんでした");
  }

  for (const scale of SCALE_STEPS) {
    const edge = Math.max(1, Math.round(UPLOAD_MAX_EDGE * scale));
    const encode = (quality: number) =>
      sharp(data, {
        raw: { width: info.width, height: info.height, channels: info.channels },
      })
        .resize({
          width: edge,
          height: edge,
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality, progressive: true, mozjpeg: true })
        .toBuffer();

    // まず最高品質で試す。大半の実写画像はここで上限内に収まる。
    // 超過した場合は、JPEG のサイズが品質にほぼ比例することを利用して
    // 必要品質を概算し、少ないエンコード回数で収束させる。
    let best: Buffer | null = null;
    let quality = MAX_QUALITY;
    for (let i = 0; i < MAX_ENCODINGS && quality >= MIN_QUALITY; i++) {
      const buffer = await encode(quality);
      if (buffer.length <= maxBytes) {
        best = buffer;
        break;
      }
      // 5% のマージン付きで必要品質を引き下げる
      quality = Math.floor(quality * (maxBytes / buffer.length) * 0.95);
    }
    if (best) return best;
  }

  throw new ImageCompressError(
    `画像を ${Math.floor(maxBytes / (1024 * 1024))}MB 以内に圧縮できませんでした`,
  );
}

/**
 * ファイルをデコードして圧縮する。ルートの FormData 処理から共通で使う。
 */
export async function compressFileToBudget(
  file: File,
  maxBytes: number = UPLOAD_MAX_BYTES,
): Promise<Buffer> {
  const buffer = Buffer.from(await file.arrayBuffer());
  try {
    return await compressToBudget(buffer, maxBytes);
  } catch (err) {
    if (err instanceof ImageCompressError) throw err;
    console.error("Image decode error:", err);
    throw new ImageCompressError("画像を読み込めませんでした");
  }
}
