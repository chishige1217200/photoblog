"use client";
import "@/styles/pageflip.css";
import React, { useEffect, useId, useRef, useState } from "react";
import { PageFlip, SizeType } from "page-flip";
import { Photo } from "@/types/PhotoBlog/photo";
import { Book } from "@/types/PhotoBlog/book";
import Image from "next/image";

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

// レンズを模したエンブレム（実際の 8 枚羽根絞りの運動を再現）。
// 実際の絞りでは、各羽根は鏡筒内側のピボットピン（半径 Rp の円周上の点 P_i）を軸に
// 回転し、羽根の「刃先」は自分のピンから始まる直線（P_i → 先端 T_i）そのもの。
// 羽根本体は刃先の後ろ側（回転の後方）に広がり、隣り合う羽根の上に重なっていく。
// 羽根を φ 回すと刃先となる直線は P_i の周りを回るので、その直線からレンズ中心 O
// までの距離（＝開口の半径）は常に
//   r(φ) = Rp · sin(φ)
// となり、開口は常に「中央に据わった正八角形」として開閉する。
// 全閉では刃先がすべて中心 O を通り、羽根が風車状に重なって隙間なく閉じる。
// 数値検証（Rp=34, 刃先長 40, 羽根の張り 100°）で φ=0〜44° まで
// 実測 r(φ) = Rp·sin(φ) と一致、偏心・余分な隙間はいずれもゼロ。
//   --iris: 0   → r = 0（完全閉）
//   --iris: 8   → r ≈ 4.7（既定・わずかに開いた状態）
//   --iris: 32  → r ≈ 18（鏡筒 R=40 に対し f/2.2 相当の大きな開口）
// page-flip は button 要素上のポインター操作をページめくりに使わないため、
// タップしてもページがめくれず、モバイルでも安全に操作できる。
const LENS_R = 40;
// 羽根の形状は viewBox 絶対座標で保持し、--px/--py にその羽根の回転中心（= ピボットピン）を持たせる。
// CSS 側で transform-box: view-box / transform-origin: var(--px) var(--py) を当てることで、
// 刃が実際に「見えるピンの上で」回転する。
// d は「ピン P → 刃先 T（中心を越えて反対側へ）→ 外周円 R=46 の弧 → ピンへ戻る」。
// 外周は鏡筒（R=40）より外側なのでクリップで消え、見えるのは刃先と羽根の重なりだけ。
const BLADES: { d: string; px: number; py: number }[] = [
  { d: "M 84 50 L 44 50 L 42.01 4.7 A 46 46 0 0 1 96 50 Z", px: 84, py: 50 },
  { d: "M 74.04 74.04 L 45.76 45.76 L 76.38 12.32 A 46 46 0 0 1 82.53 82.53 Z", px: 74.04, py: 74.04 },
  { d: "M 50 84 L 50 44 L 95.3 42.01 A 46 46 0 0 1 50 96 Z", px: 50, py: 84 },
  { d: "M 25.96 74.04 L 54.24 45.76 L 87.68 76.38 A 46 46 0 0 1 17.47 82.53 Z", px: 25.96, py: 74.04 },
  { d: "M 16 50 L 56 50 L 57.99 95.3 A 46 46 0 0 1 4 50 Z", px: 16, py: 50 },
  { d: "M 25.96 25.96 L 54.24 54.24 L 23.62 87.68 A 46 46 0 0 1 17.47 17.47 Z", px: 25.96, py: 25.96 },
  { d: "M 50 16 L 50 56 L 4.7 57.99 A 46 46 0 0 1 50 4 Z", px: 50, py: 16 },
  { d: "M 74.04 25.96 L 45.76 54.24 L 12.32 23.62 A 46 46 0 0 1 82.53 17.47 Z", px: 74.04, py: 25.96 },
];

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
          {/* 羽根ごとの bbox に合わせて陰影を入れる（デフォルトの objectBoundingBox） */}
          <linearGradient id={`${uid}-blade`} x1="0" y1="0" x2="0.9" y2="1">
            <stop offset="0" stopColor="#8a5054" />
            <stop offset="0.5" stopColor="#5c2b2e" />
            <stop offset="1" stopColor="#331619" />
          </linearGradient>
          <radialGradient
            id={`${uid}-glass`}
            cx="0.36"
            cy="0.3"
            r="0.78"
          >
            <stop offset="0" stopColor="#9a6066" />
            <stop offset="0.55" stopColor="#4a2226" />
            <stop offset="1" stopColor="#1d0c0e" />
          </radialGradient>
        </defs>

        {/* 鏡筒の奥にあるガラス（開口部から見えた色） */}
        <circle cx="50" cy="50" r={LENS_R} fill={`url(#${uid}-glass)`} />

        {/* ガラス上の反射。絞り羽根より奥（＝開口部から見える分だけ光る）に置く。
            閉じているときは羽根に隠れて構わないので、左上（ガラスの明るい位置）に寄せ、
            傾きは立てて（-24° → -40°）開口の対角に沿う形にした。
            鏡筒の縁より外には見えないのでクリップする。 */}
        <g clipPath={`url(#${uid}-barrel)`}>
          <ellipse
            className="cover-glare"
            cx="44"
            cy="40"
            rx="13"
            ry="7"
            transform="rotate(-40 44 40)"
          />
        </g>

        {/* 絞り羽根。鏡筒の縁より外には見えないのでクリップする。
            回転は path 自身の CSS transform（transform-box: view-box）で行うため、
            transform 属性は使わない（属性と CSS が競合すると属性が消える）。 */}
        <g clipPath={`url(#${uid}-barrel)`}>
          {BLADES.map((blade, i) => (
            <path
              key={i}
              className="cover-blade"
              d={blade.d}
              fill={`url(#${uid}-blade)`}
              style={{ "--px": `${blade.px}px`, "--py": `${blade.py}px` } as React.CSSProperties}
            />
          ))}
        </g>

        {/* 各羽根のピボットピン（＝回転中心と同一座標） */}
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
                  <Image
                    src={thumbnail.url}
                    alt={book?.title ?? ""}
                    width={thumbnail.width}
                    height={thumbnail.height}
                    loading="eager"
                  />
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
                <Image
                  src={photo.photograph?.url ?? ""}
                  alt={photo.title ?? ""}
                  width={photo.photograph?.width ?? 0}
                  height={photo.photograph?.height ?? 0}
                  loading="eager"
                  onLoad={handleImageLoad}
                />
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
