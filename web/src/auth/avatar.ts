export type AvatarPresetId =
  | "classic"
  | "cobalt"
  | "emerald"
  | "amber"
  | "slate"
  | "indigo";

export type UserAvatarValue =
  | { kind: "preset"; id: AvatarPresetId }
  | { kind: "image"; dataUrl: string };

export interface AvatarPresetMeta {
  id: AvatarPresetId;
  label: string;
  bg: string;
  fg: string;
}

export const AVATAR_PRESETS: AvatarPresetMeta[] = [
  { id: "classic", label: "默认人像", bg: "#d7e6ff", fg: "#235bca" },
  { id: "cobalt", label: "深海蓝", bg: "#235bca", fg: "#ffffff" },
  { id: "emerald", label: "松石绿", bg: "#107250", fg: "#ffffff" },
  { id: "amber", label: "琥珀棕", bg: "#995106", fg: "#ffffff" },
  { id: "indigo", label: "靛蓝灰", bg: "#334e86", fg: "#ffffff" },
  { id: "slate", label: "石墨灰", bg: "#3b4c66", fg: "#ffffff" },
];

const AVATAR_EVENT = "parsedock:avatar-change";

function storageKey(userId: string): string {
  return `parsedock.avatar.${userId}`;
}

export function loadUserAvatar(userId: string | undefined): UserAvatarValue {
  if (!userId || typeof window === "undefined") {
    return { kind: "preset", id: "classic" };
  }
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return { kind: "preset", id: "classic" };
    const parsed = JSON.parse(raw) as Partial<UserAvatarValue>;
    if (
      parsed.kind === "preset" &&
      typeof parsed.id === "string" &&
      AVATAR_PRESETS.some((item) => item.id === parsed.id)
    ) {
      return { kind: "preset", id: parsed.id as AvatarPresetId };
    }
    if (
      parsed.kind === "image" &&
      typeof parsed.dataUrl === "string" &&
      parsed.dataUrl.startsWith("data:image/")
    ) {
      return { kind: "image", dataUrl: parsed.dataUrl };
    }
  } catch {
    // 忽略损坏的本地头像缓存
  }
  return { kind: "preset", id: "classic" };
}

export function saveUserAvatar(userId: string, value: UserAvatarValue): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(storageKey(userId), JSON.stringify(value));
  window.dispatchEvent(new CustomEvent(AVATAR_EVENT, { detail: { userId } }));
}

export function clearUserAvatar(userId: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(storageKey(userId));
  window.dispatchEvent(new CustomEvent(AVATAR_EVENT, { detail: { userId } }));
}

export function subscribeUserAvatar(userId: string | undefined, onChange: () => void): () => void {
  if (!userId || typeof window === "undefined") return () => undefined;
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ userId?: string }>).detail;
    if (!detail?.userId || detail.userId === userId) onChange();
  };
  window.addEventListener(AVATAR_EVENT, handler);
  return () => window.removeEventListener(AVATAR_EVENT, handler);
}

/** 将用户选择的本地图片居中裁切并压缩为 160x160 头像数据 URL */
export function compressAvatarImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("请选择 PNG、JPEG 或 WebP 图片文件。"));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      reject(new Error("头像图片不能超过 5 MB。"));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("无法读取图片文件，请重试。"));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error("图片格式无效或已损坏。"));
      image.onload = () => {
        const size = 160;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("当前浏览器不支持图片裁剪。"));
          return;
        }
        const side = Math.min(image.naturalWidth, image.naturalHeight);
        const sx = (image.naturalWidth - side) / 2;
        const sy = (image.naturalHeight - side) / 2;
        ctx.drawImage(image, sx, sy, side, side, 0, 0, size, size);
        try {
          const url = canvas.toDataURL("image/webp", 0.86);
          resolve(url.startsWith("data:image/") ? url : canvas.toDataURL("image/jpeg", 0.86));
        } catch {
          reject(new Error("无法生成头像预览，请更换图片重试。"));
        }
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
