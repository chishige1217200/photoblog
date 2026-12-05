"use client";
import "@/styles/pageflip.css";
import React, { Fragment, useEffect, useId, useRef, useState } from "react";
import { PageFlip, SizeType } from "page-flip";
import { Photo } from "@/types/PhotoBlog/photo";
import { Book } from "@/types/PhotoBlog/book";
import Image from "next/image";
import { Lens } from "./ui/lens";

type Props = {
  photos: Photo[];
  book?: Book;
  width?: number;
  height?: number;
  // 縦長の画面では単ページ表示になる。その場合はコンテナ幅が1ページ分で足りる。
  portrait?: boolean;
};

// 表紙・裏表紙の革の質感（下地・背表紙側の陰・金枠）。
// .cover-inner の中へ置き、em がページ幅基準でスケールするようにする。
const coverChrome = () => (
  <>
    <div className="cover-surface" aria-hidden />
    <div className="cover-spine" aria-hidden />
    <div className="cover-frame" aria-hidden />
  </>
);

// レンズを模したエンブレム（8枚の螺旋状絞り羽根）。
// 各羽根はレンズ外周上のピボットを中心に独立回転する。
// 螺旋は環として閉じ、各羽根は自分から見て後続 BLADE_STACK_DEPTH 枚に覆われる。
// 1 枚ずつ順に描くため後続の羽根は自動的に上位になるが、先に描かれた羽根が
// 上位になってしまう組み合わせだけはマスクで切り抜いて下敷きに沈める
// （→ .cover-blade-cut と ${uid}-seam-{i} マスク）。
// 開放時の羽根は、レンズ円周上に長さ LENS_R の円弧を持つ環状セクター。
// セクターの内側境界は半径 LENS_R、外側境界は LENS_R + BLADE_DEPTH。
// そのため開放時には羽根本体がレンズ外にあり、円弧の辺だけが外周に一致する。
// 正角度へ回転するとセクターがレンズ内へ入り、隣接羽根と重なりながら開口を覆う。
// 鏡筒（r=LENS_R）でクリップされるため、負角度ではセクターが外側へ退いて
// 羽根が完全に消える。CSS 側の回転角は 0 度以上（0 度が最大開放）にする。
const LENS_R = 40;
const BLADE_COUNT = 8;
// 各羽根が下敷きになる枚数。1 枚隣だけでなく半周分近くまで重ねて螺旋を厚くする。
// 例: 8 → 1 → 2 → 3 の順で下から上になる。
// 枚数のちょうど半分にすると向かい合う羽根同士が互いに下敷きになろうとして
// 厳密な重ね順が作れないため、半分より 1 枚少なくする。
const BLADE_STACK_DEPTH = BLADE_COUNT / 2 - 1;
const BLADE_ARC_LENGTH = LENS_R * 1.3;
const BLADE_ARC_ANGLE = BLADE_ARC_LENGTH / LENS_R; // 1 radian
const BLADE_DEPTH = 28;

type Blade = { d: string; px: number; py: number };

const polar = (radius: number, angle: number) => ({
  x: 50 + radius * Math.cos(angle),
  y: 50 + radius * Math.sin(angle),
});

// 各羽根の円弧はレンズ中心を中心とした半径 LENS_R の真円。
// 8枚の配置間隔(45°)より円弧角(約57.3°)を大きくし、隣接羽根を重ねる。
const BLADES: Blade[] = Array.from({ length: BLADE_COUNT }, (_, i) => {
  const start = (i * Math.PI * 2) / BLADE_COUNT;
  const end = start + BLADE_ARC_ANGLE;
  const p = polar(LENS_R, start);
  const q = polar(LENS_R, end);
  const qOuter = polar(LENS_R + BLADE_DEPTH, end);
  const pOuter = polar(LENS_R + BLADE_DEPTH, start);
  const n = (v: number) => Number(v.toFixed(4));

  return {
    d: [
      `M ${n(p.x)} ${n(p.y)}`,
      `A ${LENS_R} ${LENS_R} 0 0 1 ${n(q.x)} ${n(q.y)}`,
      `L ${n(qOuter.x)} ${n(qOuter.y)}`,
      `A ${LENS_R + BLADE_DEPTH} ${LENS_R + BLADE_DEPTH} 0 0 0 ${n(pOuter.x)} ${n(pOuter.y)}`,
      "Z",
    ].join(" "),
    px: p.x,
    py: p.y,
  };
});

// 各羽根より上位にあるべき羽根のうち、先に描かれてしまうもの。
// 羽根 i は (i+1)…(i+BLADE_STACK_DEPTH)（環状）に覆われるはずだが、描画順が
// 先になる羽根は自動的に上位にならないため、マスクで切り抜いて下敷きにする。
const BLADE_CUTS: number[][] = BLADES.map((_, i) =>
  Array.from({ length: BLADE_STACK_DEPTH }, (_, k) => (i + 1 + k) % BLADE_COUNT).filter(
    (j) => j < i,
  ),
);

// 羽根（とマスク内の切り抜き）をピボット周りへ回すためのインラインスタイル。
// transform-box/origin は CSS 側で定義し、ピボット座標だけを渡す。
const bladeTransform = (blade: Blade) =>
  ({
    "--px": `${blade.px}px`,
    "--py": `${blade.py}px`,
  }) as React.CSSProperties;

const LensEmblem = ({ label }: { label: string }) => {
  const uid = useId().replace(/[:]/g, "");
  const [open, setOpen] = useState(false);

  return (
    <button
      type="button"
      className={`cover-emblem${open ? " is-open" : ""}`}
      aria-label={label}
      aria-pressed={open}
      onClick={() => setOpen((v) => !v)}
    >
      <svg viewBox="0 0 100 100" aria-hidden focusable="false">
        <defs>
          <clipPath id={`${uid}-barrel`}>
            <circle cx="50" cy="50" r={LENS_R} />
          </clipPath>
          <linearGradient id={`${uid}-blade`} x1="0" y1="0" x2="0.9" y2="1">
            <stop offset="0" stopColor="#8a5054" />
            <stop offset="0.5" stopColor="#5c2b2e" />
            <stop offset="1" stopColor="#331619" />
          </linearGradient>
          <radialGradient id={`${uid}-glass`} cx="0.36" cy="0.3" r="0.78">
            <stop offset="0" stopColor="#9a6066" />
            <stop offset="0.55" stopColor="#4a2226" />
            <stop offset="1" stopColor="#1d0c0e" />
          </radialGradient>
          {/* 螺旋を環で閉じるためのマスク。白で残し、先に描かれて上位にできない
              後続羽根（同じ角度だけ回転させた同一形状）で黒く塗り潰して切り抜く。
              マスク内容は要素の transform を継承しないため、切り抜き側にも同じ回転を当てる。 */}
          {BLADE_CUTS.map(
            (cutters, i) =>
              cutters.length > 0 && (
                <mask
                  key={i}
                  id={`${uid}-seam-${i}`}
                  maskUnits="userSpaceOnUse"
                  x="-100"
                  y="-100"
                  width="300"
                  height="300"
                >
                  <rect x="-100" y="-100" width="300" height="300" fill="#fff" />
                  {cutters.map((j) => (
                    <path
                      key={j}
                      className="cover-blade-cut"
                      d={BLADES[j].d}
                      style={bladeTransform(BLADES[j])}
                    />
                  ))}
                </mask>
              ),
          )}
        </defs>

        <circle cx="50" cy="50" r={LENS_R} fill={`url(#${uid}-glass)`} />

        <g clipPath={`url(#${uid}-barrel)`}>
          <ellipse
            className="cover-glare"
            cx="40"
            cy="26"
            rx="13"
            ry="7"
            transform="rotate(-40 44 40)"
          />
        </g>

        {/* 配列順に描画し、羽根が一方向に連なる積層（螺旋）を作る。
            各羽根は後続 BLADE_STACK_DEPTH 枚に覆われる。先に描かれて上位にできない
            組み合わせはマスクで切り抜いて下敷きに沈める。 */}
        <g clipPath={`url(#${uid}-barrel)`}>
          {BLADES.map((blade, i) => {
            const path = (
              <path
                className="cover-blade"
                d={blade.d}
                fill={`url(#${uid}-blade)`}
                style={bladeTransform(blade)}
              />
            );
            return BLADE_CUTS[i].length > 0 ? (
              <g key={i} mask={`url(#${uid}-seam-${i})`}>
                {path}
              </g>
            ) : (
              <Fragment key={i}>{path}</Fragment>
            );
          })}
        </g>

        {BLADES.map((blade, i) => (
          <circle key={i} className="cover-pin" cx={blade.px} cy={blade.py} r="1.6" />
        ))}
      </svg>
    </button>
  );
};

const formatDate = (dateStr?: string) => {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(
    d.getDate(),
  ).padStart(2, "0")}`;
};

const PhotoBook: React.FC<Props> = ({
  photos,
  book,
  width = 450,
  height = 650,
  portrait = false,
}) => {
  const bookRef = useRef<HTMLDivElement>(null);
  const flipRef = useRef<PageFlip | null>(null);

  const [loadedCount, setLoadedCount] = useState(0);

  const handleImageLoad = () => {
    // キャッシュ済み画像が再度 onLoad を発火させても ready が false に戻らないよう、
    // 上限で止める。ready が戻ると破棄と再初期化が繰り返され、BookView が
    // 一瞬表示された後に消える原因になる。
    setLoadedCount((c) => Math.min(c + 1, photos.length));
  };

  const ready = photos.length > 0 && loadedCount >= photos.length;

  useEffect(() => {
    if (!ready) return;
    if (!bookRef.current) return;
    // 初回レンダリングは GetWindowSize() が 0 を返すため、サイズが確定するまで待機する
    if (width <= 0 || height <= 0) return;

    const container = bookRef.current;
    const pages = Array.from(
      container.querySelectorAll(":scope > .page"),
    ) as HTMLElement[];
    if (pages.length === 0) return;

    // page-flip はコンテナ（stf__parent）の幅を測って見開き/単ページを決める。
    // コンテナの実効幅が「1ページ分の幅 × 2」でないと単ページの縦表示へ落ちるため、
    // 実測した配置領域から1ページ分のサイズを決め、コンテナ幅を見開き分へ広げる。
    const parent = container.parentElement;
    let measuredWidth = 0;
    let measuredHeight = 0;
    if (parent) {
      const parentStyle = getComputedStyle(parent);
      const rect = parent.getBoundingClientRect();
      measuredWidth =
        rect.width -
        (parseFloat(parentStyle.paddingLeft) || 0) -
        (parseFloat(parentStyle.paddingRight) || 0);
      measuredHeight =
        rect.height -
        (parseFloat(parentStyle.paddingTop) || 0) -
        (parseFloat(parentStyle.paddingBottom) || 0);
    }

    // 1ページ分の縦横比は呼び出し側が渡した寸法から決まる。
    // ページ高さは「ページ幅 × (1 / 縦横比)」なので、高さ制限から逆算した幅の上限は
    // 「実測高さ × 縦横比」になる。
    // 単ページ表示では幅の制限が 1ページ分なので、見開きより大きくできる。
    const aspect = width / height;
    const spread = portrait ? 1 : 2;
    const limitWidth = measuredWidth > 0 ? measuredWidth / spread : width;
    const limitHeight = measuredHeight > 0 ? measuredHeight * aspect : height;
    const pageWidth = Math.max(
      1,
      Math.floor(Math.min(width, limitWidth, limitHeight)),
    );
    const pageHeight = Math.max(1, Math.round(pageWidth / aspect));

    // page-flip はコンテナへ自前のノードを注入し、React が描画したページを内部へ移動し、
    // クラスやスタイルを書き換える。破棄時に元へ戻すため、変更前を控えておく。
    const containerSnapshot = {
      className: container.className,
      style: container.getAttribute("style"),
    };
    const pageSnapshot = pages.map((page) => ({
      page,
      className: page.className,
      style: page.getAttribute("style"),
    }));

    // ページが page-flip の体裁になるまでは重ね描きした状態が見えるため、非表示にする
    container.style.visibility = "hidden";
    container.style.height = `${pageHeight}px`;

    flipRef.current = new PageFlip(container, {
      width: pageWidth,
      height: pageHeight,
      size: "fixed" as SizeType,
      showCover: true,
      useMouseEvents: true,
      mobileScrollSupport: true,
    });

    flipRef.current.on("init", () => {
      container.style.visibility = "visible";
    });
    flipRef.current.loadFromHTML(pages);

    return () => {
      // destroy() はコンテナ自体を削除してしまうため、page-flip が注入した UI だけを消す。
      // コンテナが削除されると再初期化できず、BookView が一瞬表示された後に消える。
      flipRef.current?.getUI().destroy();
      flipRef.current = null;

      // page-flip が書き換えたコンテナとページを、React が描画した状態へ戻す
      container.className = containerSnapshot.className;
      if (containerSnapshot.style === null) container.removeAttribute("style");
      else container.setAttribute("style", containerSnapshot.style);

      for (const { page, className, style } of pageSnapshot) {
        container.appendChild(page);
        page.className = className;
        if (style === null) page.removeAttribute("style");
        else page.setAttribute("style", style);
      }
    };
  }, [ready, photos, width, height, portrait]);

  const renderCover = () => {
    const thumbnail = book?.thumbnail;

    return (
      <div className="page cover cover--front" data-density="hard">
        <div className="cover-face">
          {coverChrome()}
          <div className="cover-inner">
            <p className="cover-kicker">Photo Blog</p>

            {thumbnail?.url && thumbnail.width > 0 && thumbnail.height > 0 ? (
              <figure className="cover-media">
                {/* 台紙を写真の縦横比に合わせて縁取りする */}
                <div
                  className="cover-photo"
                  style={{
                    aspectRatio: `${thumbnail.width} / ${thumbnail.height}`,
                  }}
                >
                  {/* h-full w-full でマット内容領域いっぱいに広げ、
                      .cover-photo img の contain 表示を拡大鏡のコピーにも
                      適用して元画像と位置がずれないようにする */}
                  <Lens
                    zoomFactor={2}
                    lensSize={150}
                    ariaLabel="表紙画像の拡大表示"
                    className="h-full w-full"
                  >
                    <Image
                      src={thumbnail.url}
                      alt={book?.title ?? ""}
                      width={thumbnail.width}
                      height={thumbnail.height}
                      loading="eager"
                    />
                  </Lens>
                </div>
              </figure>
            ) : (
              <LensEmblem label="エンブレム（絞り羽根）" />
            )}

            <div className="cover-titles">
              <h2 className="cover-title">{book?.title || "Photoblog"}</h2>
              {book?.subTitle && (
                <p className="cover-subtitle">{book.subTitle}</p>
              )}
              <div className="cover-rule" aria-hidden>
                <span />
              </div>
              {book?.author && <p className="cover-author">{book.author}</p>}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderBackCover = () => (
    <div className="page cover cover--back" data-density="hard">
      <div className="cover-face">
        {coverChrome()}
        <div className="cover-inner cover-inner--back">
          <LensEmblem label="エンブレム（絞り羽根）" />
          <p className="cover-back-title">{book?.title || "Photoblog"}</p>
          <div className="cover-rule" aria-hidden>
            <span />
          </div>
          <p className="cover-back-note">The End</p>
        </div>
      </div>
    </div>
  );

  return (
    <div
      ref={bookRef}
      style={{
        width,
        height,
        margin: "0 auto",
        visibility: ready ? "visible" : "hidden",
      }}
    >
      {renderCover()}
      {photos.map((photo) => {
        const isPortrait =
          photo.photograph && photo.photograph.height > photo.photograph.width;

        return (
          <div className="page" key={photo.id}>
            <div
              className={`photo-container ${
                isPortrait ? "portrait" : "landscape"
              }`}
            >
              <div className="image-area">
                {/* <img
                  src={photo.photograph?.url}
                  onLoad={handleImageLoad}
                  alt={photo.title ?? ""}
                /> */}
                {/* image-area を満たすコンテナにすることで、拡大鏡のコピーと
                    元画像の位置がずれない（.image-area img で contain 表示） */}
                <Lens
                  zoomFactor={2}
                  lensSize={170}
                  ariaLabel={`${photo.title ?? "写真"} の拡大表示`}
                  className="h-full w-full"
                >
                  <Image
                    src={photo.photograph?.url ?? ""}
                    alt={photo.title ?? ""}
                    width={photo.photograph?.width ?? 0}
                    height={photo.photograph?.height ?? 0}
                    loading="eager"
                    onLoad={handleImageLoad}
                  />
                </Lens>
              </div>

              <div className="info-area font-medium text-zinc-950 dark:text-zinc-50">
                {photo.title && (
                  <h3 className="text-gray-900">{photo.title}</h3>
                )}
                {photo.caption && (
                  <p className="text-gray-900">{photo.caption}</p>
                )}
                {photo.shotAt && (
                  <p className="shotAt">📅 {formatDate(photo.shotAt)}</p>
                )}
              </div>
            </div>
          </div>
        );
      })}
      {photos.length % 2 !== 0 && <div className="page" />}
      {renderBackCover()}
    </div>
  );
};

export default PhotoBook;
