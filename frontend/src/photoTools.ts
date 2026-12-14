import { media, upload } from "./common";

// Stored images use an asset ID. New images stay local until Save or Post.
export type Photo = File | string;
export type Mode = "avatar" | "cover" | "photo";
export const hostingNote =
  "ImgBB hosts these photos. Anyone with a direct ImgBB link can view them. Avoid sensitive images.";

export function checkFiles(files: File[]) {
  for (const file of files) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
      throw new Error("Choose a JPEG, PNG or WebP photo.");
    if (!file.size || file.size > 20 * 1024 ** 2)
      throw new Error("Choose a photo up to 20 MB.");
  }
}

export async function decode(photo: Photo) {
  const image = new Image();
  const local = typeof photo !== "string";
  if (!local) image.crossOrigin = "use-credentials";
  image.src = local ? URL.createObjectURL(photo) : media(photo);
  try {
    await image.decode();
  } catch {
    throw new Error(
      "Unable to open this photo. Try another JPEG, PNG or WebP.",
    );
  } finally {
    if (local) URL.revokeObjectURL(image.src);
  }
  if (image.naturalWidth * image.naturalHeight > 50000000)
    throw new Error("Please choose a photo up to 50 megapixels.");
  return image;
}

export type Transform = {
  turn: number;
  zoom: number;
  x: number;
  y: number;
  ratio: number;
};
export const initial: Transform = { turn: 0, zoom: 1, x: 0, y: 0, ratio: 0 };
export const clamp = (n: number, limit: number) =>
  Math.max(-limit, Math.min(limit, n));

export function geometry(w: number, h: number, t: Transform) {
  const [width, height] = t.turn % 2 ? [h, w] : [w, h];
  const ratio = t.ratio || width / height;
  const cropW = Math.min(width, height * ratio) / t.zoom;
  const cropH = cropW / ratio;
  const maxX = Math.max(0, (width / cropW - 1) / 2);
  const maxY = Math.max(0, (height / cropH - 1) / 2);
  return { cropW, cropH, x: clamp(t.x, maxX), y: clamp(t.y, maxY) };
}

export function draw(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  t: Transform,
  max: number,
) {
  const w = image.naturalWidth,
    h = image.naturalHeight;
  const { cropW, cropH, x, y } = geometry(w, h, t);
  const scale = Math.min(1, max / Math.max(cropW, cropH));
  canvas.width = Math.max(1, Math.round(cropW * scale));
  canvas.height = Math.max(1, Math.round(cropH * scale));
  const context = canvas.getContext("2d");
  if (!context)
    throw new Error("Photo editing is unavailable in this browser.");
  context.imageSmoothingQuality = "high";
  context.translate(canvas.width * (0.5 + x), canvas.height * (0.5 + y));
  context.scale(canvas.width / cropW, canvas.height / cropH);
  context.rotate((t.turn * Math.PI) / 2);
  context.drawImage(image, -w / 2, -h / 2);
}

export async function renderPhoto(
  image: HTMLImageElement,
  t: Transform,
  mode: Mode,
) {
  const canvas = document.createElement("canvas");
  draw(canvas, image, t, mode === "avatar" ? 800 : 2048);
  for (const quality of [0.92, 0.76]) {
    const blob = await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, "image/webp", quality),
    );
    if (blob && blob.size <= 5 * 1024 ** 2)
      return new File(
        [blob],
        "photo." + (blob.type === "image/png" ? "png" : "webp"),
        { type: blob.type },
      );
  }
  throw new Error("This photo is too large. Try a smaller crop.");
}

// A failed post or send can be retried without uploading the same file twice.
const uploaded = new WeakMap<File, string>();
export async function sendPhoto(photo: Photo) {
  if (typeof photo === "string") return photo;
  const existing = uploaded.get(photo);
  if (existing) return existing;
  const image = await decode(photo);
  const resized =
    photo.size > 5 * 1024 ** 2 ||
    Math.max(image.naturalWidth, image.naturalHeight) > 2048;
  const id = await upload(
    resized ? await renderPhoto(image, initial, "photo") : photo,
  );
  uploaded.set(photo, id);
  return id;
}
