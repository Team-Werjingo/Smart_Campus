import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeftRight,
  Bell,
  Camera,
  Loader2,
  LogOut,
  MessageCircle,
  ShieldCheck,
  UserRound,
  X,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { compressImage } from "@/lib/image-compression";
import { AVATAR_BUCKET, signedUrls } from "@/lib/items";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const ALLOWED_AVATAR_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_AVATAR_INPUT_BYTES = 10 * 1024 * 1024;

function avatarExtension(mimeType: string) {
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/webp") return "webp";
  return "jpg";
}

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) return null;
      // The endpoint promotes only the exact, server-configured ADMIN_EMAIL.
      // A failure here must not prevent ordinary accounts from using the app.
      const { error: bootstrapError } = await supabase.functions.invoke("admin-bootstrap");
      if (bootstrapError)
        console.error("Could not check the configured superadmin account:", bootstrapError);
      const { data, error } = await supabase
        .from("profiles")
        .select("full_name, role, avatar_path")
        .eq("id", auth.user.id)
        .maybeSingle();
      if (error) throw error;
      const avatarPath = (data?.avatar_path as string | null | undefined) ?? null;
      const avatarUrls = avatarPath ? await signedUrls([avatarPath], AVATAR_BUCKET) : {};
      return {
        id: auth.user.id,
        email: auth.user.email ?? "",
        full_name: (data?.full_name as string | undefined) ?? "",
        role: (data?.role as "user" | "admin" | "superadmin" | undefined) ?? "user",
        avatar_path: avatarPath,
        avatar_url: avatarPath ? (avatarUrls[avatarPath] ?? null) : null,
      };
    },
  });
}

export function AppNav({
  onInbox,
  onClaims,
  pendingClaimsCount = 0,
}: {
  onInbox?: () => void;
  onClaims?: () => void;
  pendingClaimsCount?: number;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const [profileOpen, setProfileOpen] = useState(false);
  const [name, setName] = useState("");
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [compressingAvatar, setCompressingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [activeSection, setActiveSection] = useState("dashboard-section");
  const knownNotificationIds = useRef<{ userId: string; ids: Set<string> } | null>(null);

  const notificationsQ = useQuery({
    queryKey: ["user-notifications", me?.id],
    enabled: !!me,
    refetchInterval: 15_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_user_notifications", { p_limit: 100 });
      if (error) throw error;
      return (data ?? []) as {
        id: string;
        notification_type:
          | "new_match"
          | "verification_needed"
          | "claim_update"
          | "handover_proposal"
          | "handover_reminder"
          | "handover_completed"
          | "dispute_decision";
        title: string;
        body: string;
        lost_id: string | null;
        found_id: string | null;
        dispute_id: string | null;
        created_at: string;
        read_at: string | null;
      }[];
    },
  });
  const notifications = notificationsQ.data ?? [];
  const unreadNotificationCount = notifications.filter(
    (notification) => !notification.read_at,
  ).length;

  useEffect(() => {
    const currentNotifications = notificationsQ.data;
    if (!me?.id || !currentNotifications) return;
    const current = new Set(currentNotifications.map(({ id }) => id));
    if (knownNotificationIds.current?.userId === me.id) {
      for (const notification of currentNotifications) {
        if (!knownNotificationIds.current.ids.has(notification.id)) {
          toast.info(notification.title, {
            description: notification.body,
          });
        }
      }
    }
    knownNotificationIds.current = { userId: me.id, ids: current };
  }, [notificationsQ.data, me?.id]);

  useEffect(() => {
    if (profileOpen) {
      setName(me?.full_name ?? "");
      setAvatarFile(null);
      setRemoveAvatar(false);
      if (avatarInputRef.current) avatarInputRef.current.value = "";
    }
  }, [profileOpen, me?.full_name]);

  useEffect(() => {
    if (!avatarFile) {
      setAvatarPreview(null);
      return;
    }
    const url = URL.createObjectURL(avatarFile);
    setAvatarPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [avatarFile]);

  useEffect(() => {
    if (location.pathname !== "/dashboard") return;

    const sectionIds = ["dashboard-section", "my-reports", "matches-section"];
    const sections = sectionIds
      .map((id) => document.getElementById(id))
      .filter((section): section is HTMLElement => section !== null);
    if (!sections.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visibleSections = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const active = visibleSections[0]?.target.id;
        if (active) setActiveSection(active);
      },
      { rootMargin: "-88px 0px -65% 0px", threshold: 0 },
    );

    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [location.pathname]);

  async function pickAvatar(file: File | undefined | null) {
    if (!file) return;
    if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
      toast.error("Please choose a JPG, PNG, or WebP image");
      return;
    }
    if (file.size > MAX_AVATAR_INPUT_BYTES) {
      toast.error("Image must be under 10 MB");
      return;
    }
    setCompressingAvatar(true);
    try {
      const compressed = await compressImage(file);
      setAvatarFile(compressed);
      setRemoveAvatar(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not compress this image");
    } finally {
      setCompressingAvatar(false);
      if (avatarInputRef.current) avatarInputRef.current.value = "";
    }
  }

  function clearAvatar() {
    setAvatarFile(null);
    if (avatarInputRef.current) avatarInputRef.current.value = "";
    if (me?.avatar_path) setRemoveAvatar(true);
  }

  const saveProfile = useMutation({
    mutationFn: async ({
      fullName,
      file,
      removeExisting,
    }: {
      fullName: string;
      file: File | null;
      removeExisting: boolean;
    }) => {
      if (!me) throw new Error("Please sign in again");
      const userId = me.id;
      const previousPath = me.avatar_path ?? null;
      let uploadedPath: string | null = null;

      if (file) {
        uploadedPath = `${userId}/${crypto.randomUUID()}.${avatarExtension(file.type)}`;
        const { error: uploadError } = await supabase.storage
          .from(AVATAR_BUCKET)
          .upload(uploadedPath, file, { contentType: file.type, upsert: false });
        if (uploadError) throw uploadError;
      }

      const updates: { full_name: string; avatar_path?: string | null } = {
        full_name: fullName,
      };
      if (uploadedPath) {
        updates.avatar_path = uploadedPath;
      } else if (removeExisting) {
        updates.avatar_path = null;
      }

      const { error } = await supabase.from("profiles").update(updates).eq("id", userId);
      if (error) {
        if (uploadedPath) {
          const { error: cleanupError } = await supabase.storage
            .from(AVATAR_BUCKET)
            .remove([uploadedPath]);
          if (cleanupError) {
            console.error("Could not remove uploaded avatar after profile update failed", cleanupError);
          }
        }
        throw error;
      }

      if ((uploadedPath || removeExisting) && previousPath && previousPath !== uploadedPath) {
        const { error: removeOldError } = await supabase.storage
          .from(AVATAR_BUCKET)
          .remove([previousPath]);
        if (removeOldError) {
          console.error("Could not remove previous profile picture", removeOldError);
        }
      }
    },
    onSuccess: () => {
      toast.success("Profile updated");
      queryClient.invalidateQueries({ queryKey: ["me"] });
      setProfileOpen(false);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not update profile"),
  });

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  function onSave(e: React.FormEvent) {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) {
      toast.error("Name cannot be empty");
      return;
    }
    saveProfile.mutate({
      fullName: clean,
      file: avatarFile,
      removeExisting: removeAvatar && !avatarFile,
    });
  }

  const initials = (me?.full_name || me?.email || "?")
    .split(/\s+/)
    .map((s) => s[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const isDashboard = location.pathname === "/dashboard";
  const notificationCount = unreadNotificationCount;

  async function markNotificationRead(notificationId: string) {
    const { error } = await supabase.rpc("mark_notification_read", {
      p_notification_id: notificationId,
    });
    if (error) throw error;
    await queryClient.invalidateQueries({ queryKey: ["user-notifications", me?.id] });
  }

  async function openNotification(notification: (typeof notifications)[number]) {
    try {
      await markNotificationRead(notification.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update notification");
      return;
    }

    if (notification.dispute_id && (me?.role === "admin" || me?.role === "superadmin")) {
      await navigate({
        to: "/admin",
        search: {
          section: "disputes",
          disputeId: notification.dispute_id,
        },
      });
    } else if (notification.lost_id && notification.found_id) {
      await navigate({
        to: "/match/$lostId/$foundId",
        params: {
          lostId: notification.lost_id,
          foundId: notification.found_id,
        },
      });
    } else if (notification.notification_type === "dispute_decision") {
      toast.info("This dispute update does not have a linked case.");
    }
  }

  async function markAllNotificationsRead() {
    const { error } = await supabase.rpc("mark_all_notifications_read");
    if (error) {
      toast.error(error.message);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["user-notifications", me?.id] });
  }

  function toggleAdminDashboard() {
    navigate({ to: location.pathname === "/admin" ? "/dashboard" : "/admin" });
  }

  return (
    <header className="sticky top-0 z-30 border-b-[1.5px] border-foreground bg-card/95 backdrop-blur">
      <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between gap-4 px-5">
        <Logo />
        {isDashboard && (
          <nav
            aria-label="Dashboard sections"
            className="hidden items-center gap-1 rounded-full border border-foreground/30 bg-background p-1 md:flex"
          >
            <a
              href="#dashboard-section"
              aria-current={activeSection === "dashboard-section" ? "location" : undefined}
              className={`rounded-full px-4 py-2 text-xs ${
                activeSection === "dashboard-section"
                  ? "bg-primary font-bold text-primary-foreground"
                  : "font-semibold hover:bg-muted"
              }`}
            >
              Dashboard
            </a>
            <a
              href="#matches-section"
              aria-current={activeSection === "matches-section" ? "location" : undefined}
              className={`rounded-full px-4 py-2 text-xs ${
                activeSection === "matches-section"
                  ? "bg-primary font-bold text-primary-foreground"
                  : "font-semibold hover:bg-muted"
              }`}
            >
              Matches
            </a>
            <a
              href="#my-reports"
              aria-current={activeSection === "my-reports" ? "location" : undefined}
              className={`rounded-full px-4 py-2 text-xs ${
                activeSection === "my-reports"
                  ? "bg-primary font-bold text-primary-foreground"
                  : "font-semibold hover:bg-muted"
              }`}
            >
              My Reports
            </a>
          </nav>
        )}
        <div className="flex items-center gap-2 sm:gap-3">
          {onInbox && (
            <button
              type="button"
              aria-label="Open messages"
              onClick={onInbox}
              className="relative flex h-10 w-10 items-center justify-center rounded-xl border-[1.5px] border-foreground bg-card shadow-[3px_3px_0_#181412] transition-transform hover:-translate-y-0.5"
            >
              <MessageCircle className="h-5 w-5" />
            </button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={
                notificationCount ? `Notifications, ${notificationCount} unread` : "Notifications"
              }
              className="relative flex h-10 w-10 items-center justify-center rounded-xl border-[1.5px] border-foreground bg-card shadow-[3px_3px_0_#181412] transition-transform hover:-translate-y-0.5"
            >
              <Bell className="h-5 w-5" />
              {notificationCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full border border-white bg-primary px-1 text-[10px] font-bold text-white">
                  {notificationCount > 9 ? "9+" : notificationCount}
                </span>
              )}
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-[min(24rem,calc(100vw-2rem))] border-2 border-foreground"
            >
              <div className="flex items-center justify-between gap-2 px-2 py-1">
                <DropdownMenuLabel className="p-0">Notifications</DropdownMenuLabel>
                {unreadNotificationCount > 0 && (
                  <button
                    type="button"
                    className="text-xs font-semibold underline underline-offset-2"
                    onClick={() => void markAllNotificationsRead()}
                  >
                    Mark all read
                  </button>
                )}
              </div>
              <DropdownMenuSeparator />
              {pendingClaimsCount > 0 && (
                <DropdownMenuItem onClick={onClaims}>
                  {pendingClaimsCount} ownership {pendingClaimsCount === 1 ? "claim" : "claims"}{" "}
                  need review
                </DropdownMenuItem>
              )}
              {notificationsQ.isLoading && (
                <div className="px-2 py-3 text-sm text-muted-foreground">
                  Loading notifications…
                </div>
              )}
              {notificationsQ.error && (
                <div role="alert" className="px-2 py-2 text-sm text-destructive">
                  Notifications unavailable: {notificationsQ.error.message}
                </div>
              )}
              {notifications.map((notification) => (
                <DropdownMenuItem
                  key={notification.id}
                  onClick={() => void openNotification(notification)}
                  className={`items-start whitespace-normal py-3 ${!notification.read_at ? "bg-accent/50" : ""}`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {!notification.read_at && (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full bg-primary"
                          aria-label="Unread"
                        />
                      )}
                      <span className="font-semibold">{notification.title}</span>
                    </div>
                    <p className="mt-1 whitespace-normal text-xs text-muted-foreground">
                      {notification.body}
                    </p>
                    <time
                      className="mt-1 block text-[11px] text-muted-foreground"
                      dateTime={notification.created_at}
                    >
                      {new Intl.DateTimeFormat(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(new Date(notification.created_at))}
                    </time>
                  </div>
                </DropdownMenuItem>
              ))}
              {!notificationsQ.isLoading &&
                !notificationsQ.error &&
                pendingClaimsCount === 0 &&
                notifications.length === 0 && (
                  <div className="px-2 py-2 text-sm text-muted-foreground">
                    You’re all caught up.
                  </div>
                )}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Account"
              className="rounded-full border-2 border-foreground"
            >
              <Avatar className="h-9 w-9">
                {me?.avatar_url && (
                  <AvatarImage
                    src={me.avatar_url}
                    alt={me.full_name || "Profile picture"}
                    className="object-cover"
                  />
                )}
                <AvatarFallback className="bg-accent font-bold">{initials}</AvatarFallback>
              </Avatar>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="border-2 border-foreground">
              <DropdownMenuLabel>
                <div className="font-semibold">{me?.full_name || "Student"}</div>
                <div className="text-xs font-normal text-muted-foreground">{me?.email}</div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setProfileOpen(true)}>
                <UserRound className="mr-2 h-4 w-4" /> Edit profile
              </DropdownMenuItem>
              {(me?.role === "admin" || me?.role === "superadmin") && (
                <DropdownMenuItem onClick={toggleAdminDashboard}>
                  {location.pathname === "/admin" ? (
                    <ArrowLeftRight className="mr-2 h-4 w-4" />
                  ) : (
                    <ShieldCheck className="mr-2 h-4 w-4" />
                  )}
                  {location.pathname === "/admin" ? "Return to user dashboard" : "Admin dashboard"}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={signOut}>
                <LogOut className="mr-2 h-4 w-4" /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <Dialog open={profileOpen} onOpenChange={setProfileOpen}>
        <DialogContent className="border-2 border-foreground">
          <DialogHeader>
            <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-lg border-2 border-foreground bg-accent">
              <UserRound className="h-5 w-5" />
            </div>
            <DialogTitle>Your profile</DialogTitle>
            <DialogDescription>{me?.email}</DialogDescription>
          </DialogHeader>
          <form onSubmit={onSave} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="profile-avatar">Profile picture</Label>
              <div className="flex items-center gap-4">
                <Avatar className="h-16 w-16 border-2 border-foreground">
                  {(avatarPreview || (!removeAvatar && me?.avatar_url)) && (
                    <AvatarImage
                      src={avatarPreview ?? me?.avatar_url ?? undefined}
                      alt={me?.full_name || "Profile picture"}
                      className="object-cover"
                    />
                  )}
                  <AvatarFallback className="bg-accent text-base font-bold">
                    {initials}
                  </AvatarFallback>
                </Avatar>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="profile-avatar"
                    ref={avatarInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => void pickAvatar(e.target.files?.[0])}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={compressingAvatar || saveProfile.isPending}
                    onClick={() => avatarInputRef.current?.click()}
                  >
                    {compressingAvatar ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : (
                      <Camera className="mr-1.5 h-4 w-4" />
                    )}
                    {avatarPreview || (!removeAvatar && me?.avatar_url)
                      ? "Change photo"
                      : "Upload photo"}
                  </Button>
                  {(avatarPreview || (!removeAvatar && me?.avatar_url)) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={compressingAvatar || saveProfile.isPending}
                      onClick={clearAvatar}
                    >
                      <X className="mr-1 h-4 w-4" /> Remove
                    </Button>
                  )}
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                JPG, PNG, or WebP up to 10 MB. Compressed automatically before upload.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="profile-name">Full name</Label>
              <Input
                id="profile-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={100}
                className="border-2"
              />
            </div>
            <Button
              type="submit"
              variant="hero"
              size="lg"
              className="w-full"
              disabled={saveProfile.isPending || compressingAvatar}
            >
              {saveProfile.isPending && <Loader2 className="animate-spin" />} Save profile
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </header>
  );
}
