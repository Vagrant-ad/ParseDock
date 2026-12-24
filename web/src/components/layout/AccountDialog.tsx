import {
  CheckCircle2Icon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  KeyRoundIcon,
  LogOutIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  UploadIcon,
  UserIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { api } from "@/api/client";
import {
  AVATAR_PRESETS,
  clearUserAvatar,
  compressAvatarImage,
  loadUserAvatar,
  saveUserAvatar,
  type UserAvatarValue,
} from "@/auth/avatar";
import { AvatarGraphic } from "@/components/Brand";
import { InlineError, Notice, Tag } from "@/components/Common";
import { Dialog } from "@/components/Dialog";
import { useToast } from "@/components/Toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import type { User } from "@/types/api";
import { ROLE_LABELS } from "@/utils/format";

const USER_MODULES = ["文档库", "解析任务", "原文对照", "接口集成", "运行追溯"];
const ADMIN_MODULES = ["回归评测", "运行配置", "用户管理"];

export function AccountDialog({
  open,
  user,
  onClose,
  onRequestLogout,
  returnFocusRef,
}: {
  open: boolean;
  user: User | null;
  onClose: () => void;
  onRequestLogout: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const { toast } = useToast();
  const [tab, setTab] = useState<"profile" | "security">("profile");
  const [avatar, setAvatar] = useState<UserAvatarValue>(() => loadUserAvatar(user?.user_id));
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !user) return;
    setTab("profile");
    setAvatar(loadUserAvatar(user.user_id));
    setAvatarError(null);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setShowCurrent(false);
    setShowNew(false);
    setShowConfirm(false);
    setLocalError(null);
    setSubmitError(null);
  }, [open, user]);

  if (!user) return null;

  const isAdmin = user.role === "ADMIN";

  const handleSelectPreset = (id: (typeof AVATAR_PRESETS)[number]["id"]) => {
    const next: UserAvatarValue = { kind: "preset", id };
    setAvatar(next);
    setAvatarError(null);
    saveUserAvatar(user.user_id, next);
    toast("头像已更新。", "ok");
  };

  const handlePickAvatarFile = async (file: File | undefined) => {
    if (!file) return;
    setAvatarError(null);
    try {
      const dataUrl = await compressAvatarImage(file);
      const next: UserAvatarValue = { kind: "image", dataUrl };
      setAvatar(next);
      saveUserAvatar(user.user_id, next);
      toast("自定义头像已更新。", "ok");
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "图片处理失败，请重试。");
    }
  };

  const handleResetAvatar = () => {
    clearUserAvatar(user.user_id);
    setAvatar({ kind: "preset", id: "classic" });
    setAvatarError(null);
    toast("已恢复默认头像。", "info");
  };

  const handleChangePassword = async (event: FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    setSubmitError(null);
    if (!currentPassword) {
      setLocalError("请输入当前密码。");
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      setLocalError("新密码长度需在 6 到 128 个字符之间。");
      return;
    }
    if (newPassword === currentPassword) {
      setLocalError("新密码不能与当前密码相同。");
      return;
    }
    if (newPassword !== confirmPassword) {
      setLocalError("两次输入的新密码不一致。");
      return;
    }

    setSubmitting(true);
    try {
      await api.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast("密码已修改，当前会话保持有效。", "ok");
    } catch (err) {
      setSubmitError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      title="账户设置"
      onClose={() => {
        if (!submitting) onClose();
      }}
      returnFocusRef={returnFocusRef}
      footer={
        <div className="flex w-full items-center justify-between gap-2.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive hover:bg-destructive-bg hover:text-destructive"
            disabled={submitting}
            onClick={() => {
              onClose();
              onRequestLogout();
            }}
          >
            <LogOutIcon aria-hidden="true" />
            退出登录
          </Button>
          <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>
            关闭
          </Button>
        </div>
      }
    >
      <div className="flex items-center gap-3.5 rounded-[10px] border border-border bg-table-header p-3.5">
        <AvatarGraphic avatar={avatar} username={user.username} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <b className="truncate text-base text-foreground">{user.username}</b>
            <Tag tone={isAdmin ? "info" : ""}>{ROLE_LABELS[user.role]}</Tag>
          </div>
          <small className="mt-1 block font-mono text-xs text-muted-foreground">
            账户 ID · {user.user_id}
          </small>
        </div>
      </div>

      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as "profile" | "security")}
        className="mt-4 gap-3"
      >
        <TabsList variant="line" className="h-auto w-full justify-start gap-4 border-b border-border bg-transparent p-0">
          <TabsTrigger value="profile" className="h-auto flex-none gap-1.5 px-1 pb-2.5 pt-1 text-sm">
            <UserIcon className="size-3.5" aria-hidden="true" />
            个人资料与头像
          </TabsTrigger>
          <TabsTrigger value="security" className="h-auto flex-none gap-1.5 px-1 pb-2.5 pt-1 text-sm">
            <KeyRoundIcon className="size-3.5" aria-hidden="true" />
            修改密码
          </TabsTrigger>
        </TabsList>

        <TabsContent value="profile" className="space-y-4 pt-1">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-foreground">更改头像</span>
              <div className="flex items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    void handlePickAvatarFile(file);
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <UploadIcon aria-hidden="true" />
                  本地图片
                </Button>
                {(avatar.kind === "image" || avatar.id !== "classic") && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="h-7 gap-1 px-2 text-xs text-muted-foreground"
                    onClick={handleResetAvatar}
                  >
                    <RotateCcwIcon aria-hidden="true" />
                    恢复默认
                  </Button>
                )}
              </div>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-2.5" role="group" aria-label="预设头像">
              {AVATAR_PRESETS.map((preset) => {
                const selected = avatar.kind === "preset" && avatar.id === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.label}
                    aria-label={`选择${preset.label}头像`}
                    aria-pressed={selected}
                    onClick={() => handleSelectPreset(preset.id)}
                    className={cn(
                      "relative rounded-full p-0.5 transition-[box-shadow,transform] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected ? "ring-2 ring-primary ring-offset-2" : "hover:scale-105",
                    )}
                  >
                    <AvatarGraphic avatar={{ kind: "preset", id: preset.id }} username={user.username} size="md" />
                    {selected && (
                      <span className="absolute -bottom-0.5 -right-0.5 grid size-4 place-items-center rounded-full bg-primary text-primary-foreground shadow-xs">
                        <CheckIcon className="size-2.5" aria-hidden="true" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {avatarError && (
              <Notice tone="fail" role="alert" className="my-2.5 py-2">
                {avatarError}
              </Notice>
            )}
            <small className="mt-2 block text-xs text-muted-foreground">
              头像偏好按账户保存在当前浏览器本地，切换预设或上传后即刻同步至顶栏。
            </small>
          </div>

          <div className="border-t border-border pt-3.5">
            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
              <ShieldCheckIcon className="size-4 text-primary" aria-hidden="true" />
              访问权限范围
            </div>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {USER_MODULES.map((mod) => (
                <span
                  key={mod}
                  className="inline-flex items-center gap-1 rounded-full bg-success-bg px-2.5 py-1 text-xs font-medium text-success"
                >
                  <CheckCircle2Icon className="size-3" aria-hidden="true" />
                  {mod}
                </span>
              ))}
              {ADMIN_MODULES.map((mod) => (
                <span
                  key={mod}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium",
                    isAdmin
                      ? "bg-accent text-primary"
                      : "bg-neutral-bg text-muted-foreground line-through opacity-70",
                  )}
                  title={isAdmin ? "管理员可访问" : "仅管理员可访问"}
                >
                  {isAdmin && <CheckCircle2Icon className="size-3" aria-hidden="true" />}
                  {mod}
                </span>
              ))}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="security" className="pt-1">
          <form onSubmit={handleChangePassword} className="space-y-3.5" noValidate>
            {localError && (
              <Notice tone="fail" role="alert" className="my-0 py-2.5">
                {localError}
              </Notice>
            )}
            {submitError !== null && <InlineError error={submitError} />}

            <Label className="flex flex-col items-stretch gap-1.5">
              当前密码
              <div className="relative">
                <Input
                  type={showCurrent ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="请输入当前密码"
                  className="pr-9"
                  value={currentPassword}
                  disabled={submitting}
                  onChange={(event) => {
                    setCurrentPassword(event.target.value);
                    setLocalError(null);
                    setSubmitError(null);
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="absolute right-1.5 top-1/2 size-7 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label={showCurrent ? "隐藏当前密码" : "显示当前密码"}
                  onClick={() => setShowCurrent((v) => !v)}
                >
                  {showCurrent ? <EyeOffIcon /> : <EyeIcon />}
                </Button>
              </div>
            </Label>

            <Label className="flex flex-col items-stretch gap-1.5">
              新密码
              <div className="relative">
                <Input
                  type={showNew ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="至少 6 个字符"
                  className="pr-9"
                  value={newPassword}
                  disabled={submitting}
                  onChange={(event) => {
                    setNewPassword(event.target.value);
                    setLocalError(null);
                    setSubmitError(null);
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="absolute right-1.5 top-1/2 size-7 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label={showNew ? "隐藏新密码" : "显示新密码"}
                  onClick={() => setShowNew((v) => !v)}
                >
                  {showNew ? <EyeOffIcon /> : <EyeIcon />}
                </Button>
              </div>
            </Label>

            <Label className="flex flex-col items-stretch gap-1.5">
              确认新密码
              <div className="relative">
                <Input
                  type={showConfirm ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="请再次输入新密码"
                  className="pr-9"
                  value={confirmPassword}
                  disabled={submitting}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    setLocalError(null);
                    setSubmitError(null);
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="absolute right-1.5 top-1/2 size-7 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label={showConfirm ? "隐藏确认新密码" : "显示确认新密码"}
                  onClick={() => setShowConfirm((v) => !v)}
                >
                  {showConfirm ? <EyeOffIcon /> : <EyeIcon />}
                </Button>
              </div>
            </Label>

            <div className="flex items-center justify-between gap-2 pt-1">
              <small className="text-xs text-muted-foreground">修改后自动刷新安全令牌，无需重新登录。</small>
              <Button type="submit" loading={submitting} disabled={submitting}>
                保存新密码
              </Button>
            </div>
          </form>
        </TabsContent>
      </Tabs>
    </Dialog>
  );
}
