import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeftRight,
  Bell,
  Loader2,
  LogOut,
  MessageCircle,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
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
        .select("full_name, role")
        .eq("id", auth.user.id)
        .maybeSingle();
      if (error) throw error;
      return {
        id: auth.user.id,
        email: auth.user.email ?? "",
        full_name: (data?.full_name as string | undefined) ?? "",
        role: (data?.role as "user" | "admin" | "superadmin" | undefined) ?? "user",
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
  const [activeSection, setActiveSection] = useState("dashboard-section");
  const knownHandoverNotifications = useRef<Set<string> | null>(null);

  const handoverNotificationsQ = useQuery({
    queryKey: ["handover-notifications", me?.id],
    enabled: !!me,
    refetchInterval: 15_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_handover_notifications");
      if (error) throw error;
      return (data ?? []) as {
        lost_id: string;
        found_id: string;
        notification: string;
        updated_at: string;
      }[];
    },
  });
  const handoverNotifications = handoverNotificationsQ.data ?? [];
  const handoverNotificationsError =
    handoverNotificationsQ.error instanceof Error
      ? handoverNotificationsQ.error.message
      : undefined;

  useEffect(() => {
    const notifications = handoverNotificationsQ.data;
    if (!notifications) return;

    const current = new Set(
      notifications.map(
        ({ lost_id, found_id, notification }) => `${lost_id}:${found_id}:${notification}`,
      ),
    );
    if (knownHandoverNotifications.current) {
      for (const notification of notifications) {
        const key = `${notification.lost_id}:${notification.found_id}:${notification.notification}`;
        if (!knownHandoverNotifications.current.has(key)) {
          toast.info(notification.notification, {
            description: "Open the notifications menu to review this handover update.",
          });
        }
      }
    }
    knownHandoverNotifications.current = current;
  }, [handoverNotificationsQ.data]);

  useEffect(() => {
    if (profileOpen) setName(me?.full_name ?? "");
  }, [profileOpen, me?.full_name]);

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

  const saveName = useMutation({
    mutationFn: async (fullName: string) => {
      const { error } = await supabase
        .from("profiles")
        .update({ full_name: fullName })
        .eq("id", me!.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Name updated");
      queryClient.invalidateQueries({ queryKey: ["me"] });
      setProfileOpen(false);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not update name"),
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
    saveName.mutate(clean);
  }

  const initials = (me?.full_name || me?.email || "?")
    .split(/\s+/)
    .map((s) => s[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const isDashboard = location.pathname === "/dashboard";
  const notificationCount = pendingClaimsCount + handoverNotifications.length;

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
                notificationCount
                  ? `Notifications, ${notificationCount} updates need attention`
                  : "Notifications"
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
            <DropdownMenuContent align="end" className="w-72 border-2 border-foreground">
              <DropdownMenuLabel>Notifications</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {pendingClaimsCount > 0 && (
                <DropdownMenuItem onClick={onClaims}>
                  {pendingClaimsCount} ownership {pendingClaimsCount === 1 ? "claim" : "claims"}{" "}
                  need review
                </DropdownMenuItem>
              )}
              {handoverNotifications.map((notification) => (
                <DropdownMenuItem
                  key={`${notification.lost_id}:${notification.found_id}:${notification.notification}`}
                  onClick={() =>
                    void navigate({
                      to: "/match/$lostId/$foundId",
                      params: {
                        lostId: notification.lost_id,
                        foundId: notification.found_id,
                      },
                    })
                  }
                  className="whitespace-normal"
                >
                  {notification.notification}
                </DropdownMenuItem>
              ))}
              {handoverNotificationsError && (
                <div role="alert" className="px-2 py-2 text-sm text-destructive">
                  Handover notifications unavailable: {handoverNotificationsError}
                </div>
              )}
              {pendingClaimsCount === 0 &&
                handoverNotifications.length === 0 &&
                !handoverNotificationsError && (
                  <div className="px-2 py-2 text-sm text-muted-foreground">
                    No new notifications.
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
              disabled={saveName.isPending}
            >
              {saveName.isPending && <Loader2 className="animate-spin" />} Save name
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </header>
  );
}
