import { useEffect, useState } from "react";
import {
  AVATAR_PRESETS,
  loadUserAvatar,
  subscribeUserAvatar,
  type UserAvatarValue,
} from "@/auth/avatar";
import { cn } from "@/lib/utils";

export function BrandLogo() {
  return (
    <div className="brand">
      <svg viewBox="0 0 32 32" className="size-[31px] shrink-0" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="#235bca" />
        <path d="M8 8h12l4 4v12H8z" fill="white" />
        <path d="M12 13h8m-8 4h8m-8 4h4" stroke="#235bca" strokeWidth="2" />
      </svg>
      <span>ParseDock</span>
    </div>
  );
}

function ClassicAvatarSvg() {
  return (
    <svg viewBox="0 0 40 40" className="block size-full" aria-hidden="true">
      <circle cx="20" cy="20" r="20" fill="#c7ddff" />
      <path fill="#2455af" d="M4 40Q5 26 20 26T36 40" />
      <path fill="#ffcc9e" d="M16 23h8v7q-4 5-8 0z" />
      <ellipse cx="20" cy="18" rx="9" ry="10" fill="#ffdab8" />
      <path fill="#172f58" d="M11 21Q5 6 20 5Q33 4 29 21L25 13Q21 16 13 14Z" />
      <path
        stroke="#493935"
        fill="none"
        strokeLinecap="round"
        d="M17 19v1m6-1v1m-5 3q2 2 4 0"
      />
    </svg>
  );
}

const AVATAR_SIZE_CLASSES = {
  sm: "size-[36px] text-sm",
  md: "size-[44px] text-base",
  lg: "size-[60px] text-xl",
} as const;

export function AvatarGraphic({
  avatar,
  username,
  size = "sm",
  className,
}: {
  avatar: UserAvatarValue;
  username?: string;
  size?: keyof typeof AVATAR_SIZE_CLASSES;
  className?: string;
}) {
  const initial = (username?.trim().slice(0, 1) || "U").toUpperCase();

  if (avatar.kind === "image") {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border/60 bg-accent",
          AVATAR_SIZE_CLASSES[size],
          className,
        )}
        aria-hidden="true"
      >
        <img src={avatar.dataUrl} alt="" className="block size-full object-cover" />
      </span>
    );
  }

  if (avatar.id === "classic") {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#d7e6ff]",
          AVATAR_SIZE_CLASSES[size],
          className,
        )}
        aria-hidden="true"
      >
        <ClassicAvatarSvg />
      </span>
    );
  }

  const preset = AVATAR_PRESETS.find((item) => item.id === avatar.id) ?? AVATAR_PRESETS[1];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-semibold leading-none",
        AVATAR_SIZE_CLASSES[size],
        className,
      )}
      style={{ backgroundColor: preset.bg, color: preset.fg }}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}

export function AvatarMark({
  userId,
  username,
  size = "sm",
  className,
}: {
  userId?: string;
  username?: string;
  size?: keyof typeof AVATAR_SIZE_CLASSES;
  className?: string;
}) {
  const [avatar, setAvatar] = useState<UserAvatarValue>(() => loadUserAvatar(userId));

  useEffect(() => {
    setAvatar(loadUserAvatar(userId));
    return subscribeUserAvatar(userId, () => setAvatar(loadUserAvatar(userId)));
  }, [userId]);

  return <AvatarGraphic avatar={avatar} username={username} size={size} className={className} />;
}
