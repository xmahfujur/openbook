import { media, upload } from "./common";

// Stored images use an asset ID. New images stay local until Save or Post.
export type Photo = File | string;
export type Mode = "avatar" | "cover" | "photo";
export const hostingNote =
  "Photos go to ImgBB, with Cloudinary as a backup if enabled. Anyone with a direct ImgBB link can view the photo. Avoid sensitive images.";

const maxInput = 32 * 1024 ** 2;
const tooLarge = "Choose a photo up to 32 MB.";
const unavailable =
  "Couldn’t read this photo. In Google Photos, download it to your device, then choose the saved copy.";
const unsupported =
  "Choose a JPEG, PNG, WebP, HEIC, HEIF, AVIF, GIF or BMP photo.";

// Android document providers can return an empty, generic or stale MIME type.
// Inspect the actual file and never pass unknown formats (including SVG) to the preview.
function photoType(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 128));
  const header = String.fromCharCode(...bytes);
  if (header.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (header.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (header.startsWith("RIFF") && header.slice(8, 12) === "WEBP")
    return "image/webp";
  if (header.startsWith("GIF87a") || header.startsWith("GIF89a"))
    return "image/gif";
  if (header.startsWith("BM")) return "image/bmp";
  if (header.slice(4, 8) === "ftyp") {
    const end = Math.min(header.length, new DataView(buffer).getUint32(0));
    const brands = [];
    for (let i = 8; i + 4 <= end; i += 4)
      if (i !== 12) brands.push(header.slice(i, i + 4));
    if (brands.some((b) => b === "avif" || b === "avis")) return "image/avif";
    if (
      brands.some((b) =>
        /^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1)$/.test(b),
      )
    )
      return "image/heic";
  }
  throw new Error(unsupported);
}

// Take a local snapshot while the picker still grants access. A cloud-backed
// handle can become unreadable when we clear the input or reopen the picker.
async function snapshot(file: File) {
  if (file.size > maxInput) throw new Error(tooLarge);
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = reader.onabort = () => reject(new Error(unavailable));
    try {
      reader.readAsArrayBuffer(file);
    } catch {
      reject(new Error(unavailable));
    }
  });
  if (!bytes.byteLength) throw new Error(unavailable);
  if (bytes.byteLength > maxInput) throw new Error(tooLarge);
  const type = photoType(bytes);
  return new File([bytes], "photo." + type.slice(6), { type });
}

function checkDimensions(width: number, height: number) {
  if (!width || !height)
    throw new Error("This photo is incomplete. Try a different copy.");
  if (width * height > 64000000)
    throw new Error("Please choose a photo up to 64 megapixels.");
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
      "Couldn’t open this photo. Try another copy or export it as JPEG.",
    );
  } finally {
    if (local) URL.revokeObjectURL(image.src);
  }
  return image;
}

// Load the extra decoder only on devices that cannot read this container
// natively. No image is sent to a conversion service.
async function convertHeif(file: File) {
  const { heicTo } = await import("heic-to/csp").catch(() => {
    throw new Error(
      "Couldn’t load the photo converter. Check your connection and try again.",
    );
  });
  let bitmap: ImageBitmap;
  try {
    bitmap = await heicTo({ blob: file, type: "bitmap" });
  } catch {
    throw new Error(
      "This phone photo couldn’t be converted. Try exporting a JPEG copy.",
    );
  }
  try {
    checkDimensions(bitmap.width, bitmap.height);
    return await renderPhoto(bitmap, initial, "photo");
  } finally {
    bitmap.close();
  }
}

export async function preparePhoto(input: File): Promise<File> {
  const photo = await snapshot(input);
  let image: HTMLImageElement;
  try {
    image = await decode(photo);
  } catch (error) {
    if (photo.type === "image/heic" || photo.type === "image/avif")
      return convertHeif(photo);
    throw error;
  }
  checkDimensions(image.naturalWidth, image.naturalHeight);
  if (
    ["image/jpeg", "image/png", "image/webp"].includes(photo.type) &&
    photo.size <= 5 * 1024 ** 2 &&
    Math.max(image.naturalWidth, image.naturalHeight) <= 2048
  )
    return photo;
  return renderPhoto(image, initial, "photo");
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
  image: HTMLImageElement | ImageBitmap,
  t: Transform,
  max: number,
) {
  const w = "naturalWidth" in image ? image.naturalWidth : image.width,
    h = "naturalHeight" in image ? image.naturalHeight : image.height;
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
  image: HTMLImageElement | ImageBitmap,
  t: Transform,
  mode: Mode,
) {
  const canvas = document.createElement("canvas");
  try {
    // Some mobile browsers fall back to PNG when WebP encoding is unavailable.
    // Shrink lossless output too, keeping all uploads within the API limit.
    for (const [max, quality] of [
      [2048, 0.92],
      [2048, 0.76],
      [1280, 0.76],
      [960, 0.76],
    ]) {
      draw(canvas, image, t, mode === "avatar" ? 800 : max);
      const blob = await new Promise<Blob | null>((done) =>
        canvas.toBlob(done, "image/webp", quality),
      );
      if (blob && blob.size > 0 && blob.size <= 5 * 1024 ** 2) {
        return new File([blob], "photo." + blob.type.slice(6), {
          type: blob.type,
        });
      }
    }
    throw new Error("This photo could not be resized. Try a smaller crop.");
  } finally {
    canvas.width = canvas.height = 1;
  }
}

// All locally selected files pass through preparePhoto or the crop editor.
// A failed post or send can be retried without uploading the same file twice.
const uploaded = new WeakMap<File, string>();
export async function sendPhoto(photo: Photo) {
  if (typeof photo === "string") return photo;
  const existing = uploaded.get(photo);
  if (existing) return existing;
  const id = await upload(photo);
  uploaded.set(photo, id);
  return id;
}
