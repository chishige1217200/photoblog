import { getUserSession } from "@/lib/sessionManager";
import { CmsBook, isCollaborator } from "@/types/microCMS/book";
import { CmsPhoto, isOwner } from "@/types/microCMS/photo";
import { compressFileToBudget, ImageCompressError } from "@/lib/imageCompress";

export async function POST(
  req: Request,
  ctx: RouteContext<"/api/book/[id]/photo">,
) {
  const session = await getUserSession();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!process.env.MICROCMS_SERVICE_DOMAIN)
    return new Response("MICROCMS_SERVICE_DOMAIN is required", { status: 500 });
  if (!process.env.MICROCMS_API_KEY)
    return new Response("MICROCMS_API_KEY is required", { status: 500 });

  const { id } = await ctx.params;
  if (!id) {
    return new Response("Book ID is required", { status: 400 });
  }

  // FormDataの読み取り
  // file: 新規アップロード / photoId: アップロード済みフォトへの参照登録
  const formData = await req.formData();
  const file = formData.get("file") as File | null;
  const photoId: string | undefined =
    (formData.get("photoId") as string) || undefined;
  if (!file && !photoId) {
    return new Response("No file or photoId provided", { status: 400 });
  }
  const title: string | undefined =
    (formData.get("title") as string) || undefined;
  const caption: string | undefined =
    (formData.get("caption") as string) || undefined;
  const shotAt: string | undefined =
    (formData.get("shotAt") as string) || undefined;

  // 既存のブックを取得し、編集権限を確認
  const existingRes = await fetch(
    `https://${process.env.MICROCMS_SERVICE_DOMAIN}.microcms.io/api/v1/book/${id}`,
    {
      method: "GET",
      headers: {
        "X-MICROCMS-API-KEY": process.env.MICROCMS_API_KEY!,
      },
    },
  );

  if (!existingRes.ok) {
    return new Response("Failed to fetch book data", { status: existingRes.status });
  }

  const existingBook: CmsBook = await existingRes.json();
  if (!isCollaborator(existingBook, session.user?.email ?? "")) {
    return new Response("You don't have permission to perform this action", {
      status: 403,
    });
  }

  // 既存のphotographs（フォトID配列）
  const existingPhotoIds = (existingBook.photographs ?? []).map(
    (photo) => photo.id,
  );

  // ブックに追加するフォトのIDを決める
  let addedPhotoId: string;

  if (photoId) {
    // 参照登録：アップロード済みフォトを取得し、所有者であることを確認
    const photoRes = await fetch(
      `https://${process.env.MICROCMS_SERVICE_DOMAIN}.microcms.io/api/v1/photo/${photoId}`,
      {
        method: "GET",
        headers: {
          "X-MICROCMS-API-KEY": process.env.MICROCMS_API_KEY!,
        },
      },
    );

    if (!photoRes.ok) {
      const error = await photoRes.text();
      console.error("Photo fetch error:", error);
      return new Response("Failed to fetch photo data", {
        status: photoRes.status,
      });
    }

    const photo: CmsPhoto = await photoRes.json();
    if (!isOwner(photo, session.user?.email || undefined)) {
      return new Response("You don't have permission to perform this action", {
        status: 403,
      });
    }

    if (existingPhotoIds.includes(photoId)) {
      return new Response("Photo is already registered in this book", {
        status: 409,
      });
    }

    addedPhotoId = photoId;
    console.log("Photo reference add requested: ", addedPhotoId);
  } else {
    // 新規アップロード：sharpでEXIFを除去し、microCMSの上限内に圧縮する
    let noExifBuffer: Buffer;
    try {
      noExifBuffer = await compressFileToBudget(file!);
    } catch (err) {
      if (err instanceof ImageCompressError) {
        return new Response(err.message, { status: 413 });
      }
      throw err;
    }

    // microCMSにアップロード
    const uploadForm = new FormData();
    uploadForm.append(
      "file",
      new Blob([new Uint8Array(noExifBuffer)], { type: "image/jpeg" }),
      file!.name,
    );

    const uploadRes = await fetch(
      `https://${process.env.MICROCMS_SERVICE_DOMAIN}.microcms-management.io/api/v1/media`,
      {
        method: "POST",
        headers: {
          "X-MICROCMS-API-KEY": process.env.MICROCMS_API_KEY!,
        },
        body: uploadForm,
      },
    );

    if (!uploadRes.ok) {
      const error = await uploadRes.text();
      console.error("Upload error:", error);
      return new Response(error, { status: uploadRes.status });
    }

    const uploadResData = (await uploadRes.json()) as { url: string };
    console.log("Upload success: ", uploadResData.url);

    // photoAPIでフォトコンテンツを登録（photographsはphotoへの複数コンテンツ参照）
    const photoData = {
      photograph: uploadResData.url,
      title,
      caption,
      shotAt,
      ownerUserId: session.user?.email,
    };

    const photoRes = await fetch(
      `https://${process.env.MICROCMS_SERVICE_DOMAIN}.microcms.io/api/v1/photo`,
      {
        method: "POST",
        headers: {
          "X-MICROCMS-API-KEY": process.env.MICROCMS_API_KEY!,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(photoData),
      },
    );

    if (!photoRes.ok) {
      const error = await photoRes.text();
      console.error("Photo registration error:", error);
      return new Response(error, { status: photoRes.status });
    }

    const photoResData = (await photoRes.json()) as { id: string };
    console.log("Photo registration successful: ", photoResData.id);

    addedPhotoId = photoResData.id;
  }

  // 既存のphotographs（フォトID配列）に新フォトIDを追加
  const photographs = [...existingPhotoIds, addedPhotoId];

  // photographsのみを更新（複数コンテンツ参照は参照先コンテンツのID配列で指定）
  const res = await fetch(
    `https://${process.env.MICROCMS_SERVICE_DOMAIN}.microcms.io/api/v1/book/${id}`,
    {
      method: "PATCH",
      headers: {
        "X-MICROCMS-API-KEY": process.env.MICROCMS_API_KEY!,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ photographs }),
    },
  );

  if (!res.ok) {
    const error = await res.text();
    console.error("Book photo add error:", error);
    return new Response(error, { status: res.status });
  }

  const resData = await res.json();
  console.log("Book photo add successful: ", resData.id);

  return Response.json(resData);
}
