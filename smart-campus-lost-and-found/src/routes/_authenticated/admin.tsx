import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type Dispatch, type FormEvent, type SetStateAction } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowLeft,
  Building2,
  CalendarDays,
  Check,
  Clock3,
  ClipboardList,
  FileImage,
  ImageOff,
  LayoutDashboard,
  Loader2,
  MailCheck,
  MessageSquareWarning,
  RefreshCw,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Send,
  Users,
  X,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { AppNav, useMe } from "@/components/AppNav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { signedUrls, shortText } from "@/lib/items";

const ADMIN_OTP_LIFETIME_MS = 2 * 60 * 1000;

type AdminMfaResponse = {
  verified?: boolean;
  challenge_sent_at?: string | null;
  error?: string;
};

async function requestAdminMfa(action: "status" | "send" | "verify", code?: string) {
  const { data, error } = await supabase.functions.invoke<AdminMfaResponse>("admin-mfa", {
    body: { action, ...(code ? { code } : {}) },
  });
  if (error) {
    if ("context" in error && error.context instanceof Response) {
      const body: unknown = await error.context
        .clone()
        .json()
        .catch(() => null);
      if (
        typeof body === "object" &&
        body !== null &&
        "error" in body &&
        typeof body.error === "string"
      ) {
        throw new Error(body.error);
      }
    }
    throw error;
  }
  if (!data) throw new Error("The verification service returned no response.");
  return data;
}

function AdminMfaDialog({
  email,
  onVerified,
  onCancel,
}: {
  email: string;
  onVerified: Dispatch<SetStateAction<boolean>>;
  onCancel: () => void;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        const status = await requestAdminMfa("status");
        if (!active) return;
        if (status.verified) {
          onVerified(true);
          return;
        }
        if (status.challenge_sent_at) {
          setExpiresAt(new Date(status.challenge_sent_at).getTime() + ADMIN_OTP_LIFETIME_MS);
          setBusy(false);
          return;
        }
        const sent = await requestAdminMfa("send");
        if (!active) return;
        setExpiresAt(
          sent.challenge_sent_at
            ? new Date(sent.challenge_sent_at).getTime() + ADMIN_OTP_LIFETIME_MS
            : Date.now() + ADMIN_OTP_LIFETIME_MS,
        );
      } catch (requestError) {
        if (active) {
          setExpiresAt(Date.now());
          setError(
            requestError instanceof Error
              ? requestError.message
              : "Could not send the verification code.",
          );
        }
      } finally {
        if (active) setBusy(false);
      }
    }
    void initialize();
    return () => {
      active = false;
    };
  }, [onVerified]);

  useEffect(() => {
    if (expiresAt === null) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  const secondsLeft = expiresAt === null ? 0 : Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const canResend = expiresAt !== null && secondsLeft === 0;
  const timeLabel = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`;

  async function resendCode() {
    setBusy(true);
    setError("");
    try {
      const sent = await requestAdminMfa("send");
      setCode("");
      setExpiresAt(
        sent.challenge_sent_at
          ? new Date(sent.challenge_sent_at).getTime() + ADMIN_OTP_LIFETIME_MS
          : Date.now() + ADMIN_OTP_LIFETIME_MS,
      );
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not send the verification code.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6-digit code from your email.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await requestAdminMfa("verify", code);
      if (!result.verified) throw new Error(result.error ?? "Could not verify the code.");
      onVerified(true);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not verify the code.");
      setCode("");
      if (expiresAt !== null && Date.now() >= expiresAt) setExpiresAt(Date.now());
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={() => {}}>
      <DialogContent
        className="max-w-sm gap-5 border-2 border-foreground bg-card p-7 shadow-[5px_5px_0_hsl(var(--foreground))]"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border-2 border-foreground bg-accent">
          <MailCheck className="h-6 w-6" />
        </div>
        <DialogHeader className="items-center text-center">
          <DialogTitle className="font-display text-xl font-bold">Verify admin access</DialogTitle>
          <DialogDescription className="text-sm leading-5">
            Enter the 6-digit code sent to{" "}
            <strong className="break-all text-foreground">{email}</strong>.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={verifyCode} className="space-y-4">
          <div className="flex justify-center">
            <InputOTP
              maxLength={6}
              pattern="[0-9]*"
              inputMode="numeric"
              value={code}
              onChange={(value) => {
                setCode(value);
                if (error) setError("");
              }}
              disabled={busy}
              aria-label="6-digit email verification code"
            >
              <InputOTPGroup className="gap-2">
                {Array.from({ length: 6 }, (_, index) => (
                  <InputOTPSlot
                    key={index}
                    index={index}
                    className="h-11 w-10 rounded-md border-2 border-foreground bg-background text-lg font-bold shadow-[2px_2px_0_hsl(var(--foreground))]"
                  />
                ))}
              </InputOTPGroup>
            </InputOTP>
          </div>
          {error && (
            <p
              role="alert"
              className="rounded-md border border-destructive bg-destructive/10 px-3 py-2 text-sm font-semibold text-destructive"
            >
              {error}
            </p>
          )}
          {expiresAt !== null && !canResend && (
            <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Clock3 className="h-4 w-4" /> Code expires in {timeLabel}
            </p>
          )}
          <Button
            type="submit"
            variant="hero"
            size="lg"
            className="w-full"
            disabled={busy || code.length !== 6}
          >
            {busy && <Loader2 className="animate-spin" />} Verify and continue
          </Button>
          <Button
            type="button"
            variant="outline"
            className="w-full border-2 border-foreground"
            onClick={resendCode}
            disabled={busy || !canResend}
          >
            {busy && expiresAt !== null && canResend ? <Loader2 className="animate-spin" /> : null}
            {canResend ? "Resend OTP" : `Resend OTP${secondsLeft > 0 ? ` in ${timeLabel}` : ""}`}
          </Button>
          <button
            type="button"
            onClick={onCancel}
            className="w-full text-center text-sm font-semibold text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            Return to user dashboard
          </button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export const Route = createFileRoute("/_authenticated/admin")({
  validateSearch: (search: Record<string, unknown>) => ({
    section: search.section === "disputes" ? ("disputes" as const) : undefined,
    disputeId: typeof search.disputeId === "string" ? search.disputeId : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Admin dashboard — Smart Campus Lost & Found" },
      { name: "description", content: "Campus lost and found administration." },
    ],
  }),
  component: AdminDashboard,
});

const PAGE_SIZE = 40;
const REPORT_TYPE_CHART: ChartConfig = { count: { label: "Reports", color: "var(--primary)" } };
const LOCATION_CHART: ChartConfig = { count: { label: "Reports", color: "var(--chart-2)" } };

type DashboardRange = "7d" | "30d" | "90d" | "all";
type AdminSection = "dashboard" | "disputes" | "users" | "reports" | "matching" | "office" | "settings";
type UserRole = "user" | "admin" | "superadmin";

const sections: { id: AdminSection; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "disputes", label: "Disputes", icon: MessageSquareWarning },
  { id: "users", label: "Users", icon: Users },
  { id: "reports", label: "Reports", icon: ClipboardList },
  { id: "matching", label: "Matching Performance", icon: Activity },
  { id: "office", label: "Office-Held Items", icon: Building2 },
  { id: "settings", label: "Settings", icon: Settings },
];

type AdminMatch = {
  lost_id: string;
  found_id: string;
  score: number;
  created_at: string;
  lost: { id: string; description: string | null; photo_path: string | null; status: string } | null;
  found: {
    id: string;
    description: string | null;
    photo_path: string | null;
    found_location: string;
    date_found: string;
    kept_with: string;
    status: string;
  } | null;
  foundPhoto: string | null;
  lostPhoto: string | null;
};

type AdminItem = {
  id: string;
  user_id: string;
  description: string | null;
  photo_path: string | null;
  location: string;
  date: string;
  status: string;
  kept_with?: string;
  photo: string | null;
};

type AdminUser = {
  user_id: string;
  full_name: string;
  email: string;
  role: UserRole;
  lost_count: number;
  found_count: number;
  lost_returned_count: number;
  found_returned_count: number;
};

type PendingRoleChange = { user: AdminUser; role: "user" | "admin" } | null;
type ImagePreview = { url: string; title: string } | null;

type DisputeStatus = "open" | "under_review" | "resolved";
type DisputeResolution = "claim_approved" | "claim_rejected" | "closed_without_action";
type DisputeAction =
  "request_information" | "approve_claim" | "reject_claim" | "close_without_action";
type DisputeReason = "ownership" | "handover" | "item_condition" | "conduct" | "other";
type AdminDispute = {
  id: string;
  lost_id: string;
  found_id: string;
  raised_by: string;
  reason: DisputeReason;
  description: string;
  evidence_path: string | null;
  status: DisputeStatus;
  resolution: DisputeResolution | null;
  admin_notes: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  reporter_name: string;
  lost_description: string | null;
  lost_photo: string | null;
  found_description: string | null;
  found_photo: string | null;
  evidence_url: string | null;
};
type AdminDisputeUpdate = {
  id: string;
  author_name: string;
  author_role: "student" | "admin" | "system";
  update_type: "submitted" | "information_requested" | "response" | "decision";
  message: string;
  created_at: string;
};
type AdminDisputeContext = {
  match_score: number | null;
  verification_status: string | null;
  verification_attempts: number | null;
  messages: { sender_id: string; content: string; created_at: string }[];
  handover_history: {
    location: string;
    handover_date: string;
    handover_time: string;
    status: string;
    created_at: string;
    updated_at: string;
  }[];
};

function rangeStart(range: DashboardRange) {
  if (range === "all") return null;
  const start = new Date();
  start.setDate(start.getDate() - Number.parseInt(range, 10));
  return start.toISOString();
}

function rangeLabel(range: DashboardRange) {
  return range === "all" ? "All time" : `Last ${Number.parseInt(range, 10)} days`;
}

function AdminDashboard() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const queryClient = useQueryClient();
  const { data: me, isLoading: meLoading } = useMe();
  const [section, setSection] = useState<AdminSection>(
    search.section === "disputes" ? "disputes" : "dashboard",
  );
  const [matchPage, setMatchPage] = useState(0);
  const [officePage, setOfficePage] = useState(0);
  const [lostPage, setLostPage] = useState(0);
  const [foundPage, setFoundPage] = useState(0);
  const [threshold, setThreshold] = useState("");
  const [dateRange, setDateRange] = useState<DashboardRange>("30d");
  const [pendingRoleChange, setPendingRoleChange] = useState<PendingRoleChange>(null);
  const [imagePreview, setImagePreview] = useState<ImagePreview>(null);
  const [mfaVerified, setMfaVerified] = useState(false);
  const [selectedDisputeId, setSelectedDisputeId] = useState<string | null>(
    search.disputeId ?? null,
  );
  const [disputeNotes, setDisputeNotes] = useState("");

  const isSuperadmin = me?.role === "superadmin";
  const isAdmin = me?.role === "admin";
  const since = rangeStart(dateRange);

  const canView = isAdmin || isSuperadmin;
  const canAccessAdminData = canView && mfaVerified;

  const statsQuery = useQuery({
    queryKey: ["admin-stats", dateRange],
    enabled: canAccessAdminData,
    queryFn: async () => {
      const lost = supabase.from("lost_items").select("id", { count: "exact", head: true });
      const found = supabase.from("found_items").select("id", { count: "exact", head: true });
      const lostOpen = supabase.from("lost_items").select("id", { count: "exact", head: true }).eq("status", "open");
      const foundOpen = supabase.from("found_items").select("id", { count: "exact", head: true }).eq("status", "open");
      const returnedLost = supabase.from("lost_items").select("id", { count: "exact", head: true }).eq("status", "returned");
      const returnedFound = supabase.from("found_items").select("id", { count: "exact", head: true }).eq("status", "returned");
      const office = supabase.from("found_items").select("id", { count: "exact", head: true }).eq("kept_with", "office");
      const matches = supabase.from("score_comparison").select("lost_id", { count: "exact", head: true });
      const results = await Promise.all([
        since ? lost.gte("created_at", since) : lost,
        since ? found.gte("created_at", since) : found,
        since ? lostOpen.gte("created_at", since) : lostOpen,
        since ? foundOpen.gte("created_at", since) : foundOpen,
        since ? returnedLost.gte("created_at", since) : returnedLost,
        since ? returnedFound.gte("created_at", since) : returnedFound,
        since ? office.gte("created_at", since) : office,
        since ? matches.gte("created_at", since) : matches,
      ]);
      const error = results.find((result) => result.error)?.error;
      if (error) throw error;
      const [lostResult, foundResult, lostOpenResult, foundOpenResult, returnedLostResult, returnedFoundResult, officeResult, matchesResult] = results;
      return {
        lost: lostResult.count ?? 0,
        found: foundResult.count ?? 0,
        open: (lostOpenResult.count ?? 0) + (foundOpenResult.count ?? 0),
        returned: (returnedLostResult.count ?? 0) + (returnedFoundResult.count ?? 0),
        office: officeResult.count ?? 0,
        matches: matchesResult.count ?? 0,
      };
    },
  });

  const reportAnalyticsQuery = useQuery({
    queryKey: ["admin-report-analytics", dateRange],
    enabled: canAccessAdminData,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_admin_dashboard_analytics", { p_from: since });
      if (error) throw error;
      const byType = new Map<string, number>();
      const byLocation = new Map<string, number>();
      for (const row of data ?? []) {
        byType.set(row.report_kind, (byType.get(row.report_kind) ?? 0) + Number(row.report_count));
        byLocation.set(row.location, (byLocation.get(row.location) ?? 0) + Number(row.report_count));
      }
      return {
        byType: [...byType].map(([type, count]) => ({ type, count })),
        byLocation: [...byLocation].map(([location, count]) => ({ location, count })).sort((a, b) => b.count - a.count).slice(0, 8),
      };
    },
  });

  const usersQuery = useQuery({
    queryKey: ["admin-dashboard-users"],
    enabled: canAccessAdminData,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_admin_dashboard_users");
      if (error) throw error;
      return (data ?? []) as AdminUser[];
    },
  });

  const disputesQuery = useQuery({
    queryKey: ["admin-disputes"],
    enabled: canAccessAdminData && section === "disputes",
    refetchInterval: 15_000,
    queryFn: async (): Promise<AdminDispute[]> => {
      const { data, error } = await supabase
        .from("disputes")
        .select(
          "id,lost_id,found_id,raised_by,reason,description,evidence_path,status,resolution,admin_notes,created_at,updated_at,resolved_at",
        )
        .order("created_at", { ascending: false });
      if (error) throw error;

      const rows = (data ?? []) as Omit<
        AdminDispute,
        | "reporter_name"
        | "lost_description"
        | "lost_photo"
        | "found_description"
        | "found_photo"
        | "evidence_url"
      >[];
      if (!rows.length) return [];

      const [lostResult, foundResult, profileResult] = await Promise.all([
        supabase
          .from("lost_items")
          .select("id,description,photo_path")
          .in("id", [...new Set(rows.map((row) => row.lost_id))]),
        supabase
          .from("found_items")
          .select("id,description,photo_path")
          .in("id", [...new Set(rows.map((row) => row.found_id))]),
        supabase
          .from("profiles")
          .select("id,full_name")
          .in("id", [...new Set(rows.map((row) => row.raised_by))]),
      ]);
      const relatedError = lostResult.error ?? foundResult.error ?? profileResult.error;
      if (relatedError) throw relatedError;

      const evidencePaths = [
        ...new Set(rows.flatMap((row) => (row.evidence_path ? [row.evidence_path] : []))),
      ];
      const evidenceResult = evidencePaths.length
        ? await supabase.storage.from("dispute-evidence").createSignedUrls(evidencePaths, 3600)
        : { data: [], error: null };
      if (evidenceResult.error) throw evidenceResult.error;

      const lostById = new Map((lostResult.data ?? []).map((item) => [item.id, item]));
      const foundById = new Map((foundResult.data ?? []).map((item) => [item.id, item]));
      const profileById = new Map(
        (profileResult.data ?? []).map((profile) => [profile.id, profile]),
      );
      const paths = rows.flatMap((row) => [
        lostById.get(row.lost_id)?.photo_path,
        foundById.get(row.found_id)?.photo_path,
      ]);
      const photos = await signedUrls(paths);
      const evidenceUrls = new Map(
        (evidenceResult.data ?? [])
          .filter((entry) => entry.path && entry.signedUrl)
          .map((entry) => [entry.path!, entry.signedUrl!]),
      );
      return rows.map((row) => {
        const lost = lostById.get(row.lost_id);
        const found = foundById.get(row.found_id);
        return {
          ...row,
          reporter_name: profileById.get(row.raised_by)?.full_name || "Campus user",
          lost_description: lost?.description ?? null,
          lost_photo: lost?.photo_path ? (photos[lost.photo_path] ?? null) : null,
          found_description: found?.description ?? null,
          found_photo: found?.photo_path ? (photos[found.photo_path] ?? null) : null,
          evidence_url: row.evidence_path ? (evidenceUrls.get(row.evidence_path) ?? null) : null,
        };
      });
    },
  });

  const selectedDispute =
    disputesQuery.data?.find((dispute) => dispute.id === selectedDisputeId) ??
    disputesQuery.data?.[0] ??
    null;

  const disputeUpdatesQuery = useQuery({
    queryKey: ["admin-dispute-updates", selectedDispute?.id],
    enabled: canAccessAdminData && section === "disputes" && !!selectedDispute,
    refetchInterval: 15_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("dispute_updates")
        .select("id,author_name,author_role,update_type,message,created_at")
        .eq("dispute_id", selectedDispute!.id)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as AdminDisputeUpdate[];
    },
  });

  const disputeContextQuery = useQuery({
    queryKey: ["admin-dispute-context", selectedDispute?.id],
    enabled: canAccessAdminData && section === "disputes" && !!selectedDispute,
    queryFn: async (): Promise<AdminDisputeContext | null> => {
      const { data, error } = await supabase.rpc("admin_get_dispute_context", {
        p_dispute_id: selectedDispute!.id,
      });
      if (error) throw error;
      return ((data ?? []) as unknown as AdminDisputeContext[])[0] ?? null;
    },
  });

  const updateDispute = useMutation({
    mutationFn: async (action: DisputeAction) => {
      if (!selectedDispute) throw new Error("Select a dispute to review.");
      const { error } = await supabase.rpc("admin_update_dispute", {
        p_dispute_id: selectedDispute.id,
        p_action: action,
        p_admin_notes: disputeNotes.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: async (_, action) => {
      setDisputeNotes("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-disputes"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-dispute-updates", selectedDispute?.id] }),
        queryClient.invalidateQueries({ queryKey: ["admin-dispute-context", selectedDispute?.id] }),
        queryClient.invalidateQueries({ queryKey: ["user-notifications", me?.id] }),
        queryClient.invalidateQueries({ queryKey: ["match-dispute"] }),
        queryClient.invalidateQueries({ queryKey: ["match-dispute-updates"] }),
        queryClient.invalidateQueries({ queryKey: ["finder-ownership-claim"] }),
        queryClient.invalidateQueries({ queryKey: ["lost-matches"] }),
        queryClient.invalidateQueries({ queryKey: ["match-details"] }),
        queryClient.invalidateQueries({ queryKey: ["pending-ownership-claims"] }),
      ]);
      toast.success(
        action === "request_information"
          ? "Information request sent to the student."
          : "Dispute decision saved and participants notified.",
      );
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not update this dispute."),
  });

  const matchesQuery = useQuery({
    queryKey: ["admin-matches", matchPage],
    enabled: canAccessAdminData && section === "matching",
    queryFn: async () => {
      const start = matchPage * PAGE_SIZE;
      const { data, error } = await supabase
        .from("score_comparison")
        .select(`lost_id, found_id, score, created_at,
          lost:lost_items!inner(id, description, photo_path, status),
          found:found_items!inner(id, description, photo_path, found_location, date_found, kept_with, status)`)
        .order("score", { ascending: false })
        .order("lost_id", { ascending: true })
        .order("found_id", { ascending: true })
        .range(start, start + PAGE_SIZE - 1);
      if (error) throw error;
      const rows = (data ?? []) as unknown as Omit<AdminMatch, "foundPhoto" | "lostPhoto">[];
      const urls = await signedUrls(rows.flatMap((row) => [row.found?.photo_path, row.lost?.photo_path]));
      return rows.map((row) => ({
        ...row,
        foundPhoto: row.found?.photo_path ? urls[row.found.photo_path] ?? null : null,
        lostPhoto: row.lost?.photo_path ? urls[row.lost.photo_path] ?? null : null,
      })) as AdminMatch[];
    },
  });

  const lostItemsQuery = useQuery({
    queryKey: ["admin-lost-reports", lostPage],
    enabled: canAccessAdminData && section === "reports",
    queryFn: async () => {
      const start = lostPage * PAGE_SIZE;
      const { data, error } = await supabase
        .from("lost_items")
        .select("id, user_id, description, photo_path, lost_location, date_lost, status")
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(start, start + PAGE_SIZE - 1);
      if (error) throw error;
      const rows = data ?? [];
      const urls = await signedUrls(rows.map((item) => item.photo_path));
      return rows.map((item) => ({
        id: item.id,
        user_id: item.user_id,
        description: item.description,
        photo_path: item.photo_path,
        location: item.lost_location,
        date: item.date_lost,
        status: item.status,
        photo: item.photo_path ? urls[item.photo_path] ?? null : null,
      })) as AdminItem[];
    },
  });

  const foundItemsQuery = useQuery({
    queryKey: ["admin-found-reports", foundPage],
    enabled: canAccessAdminData && section === "reports",
    queryFn: async () => {
      const start = foundPage * PAGE_SIZE;
      const { data, error } = await supabase
        .from("found_items")
        .select("id, user_id, description, photo_path, found_location, date_found, kept_with, status")
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(start, start + PAGE_SIZE - 1);
      if (error) throw error;
      const rows = data ?? [];
      const urls = await signedUrls(rows.map((item) => item.photo_path));
      return rows.map((item) => ({
        id: item.id,
        user_id: item.user_id,
        description: item.description,
        photo_path: item.photo_path,
        location: item.found_location,
        date: item.date_found,
        status: item.status,
        kept_with: item.kept_with,
        photo: item.photo_path ? urls[item.photo_path] ?? null : null,
      })) as AdminItem[];
    },
  });

  const officeQuery = useQuery({
    queryKey: ["admin-office-items", officePage],
    enabled: canAccessAdminData && section === "office",
    queryFn: async () => {
      const start = officePage * PAGE_SIZE;
      const { data, error } = await supabase
        .from("found_items")
        .select("id, user_id, description, photo_path, found_location, date_found, kept_with, status")
        .eq("kept_with", "office")
        .order("date_found", { ascending: false })
        .order("id", { ascending: true })
        .range(start, start + PAGE_SIZE - 1);
      if (error) throw error;
      const rows = data ?? [];
      const urls = await signedUrls(rows.map((item) => item.photo_path));
      return rows.map((item) => ({
        id: item.id,
        user_id: item.user_id,
        description: item.description,
        photo_path: item.photo_path,
        location: item.found_location,
        date: item.date_found,
        kept_with: item.kept_with,
        status: item.status,
        photo: item.photo_path ? urls[item.photo_path] ?? null : null,
      })) as AdminItem[];
    },
  });

  const thresholdQuery = useQuery({
    queryKey: ["admin-matching-threshold"],
    enabled: canAccessAdminData && isSuperadmin && section === "settings",
    queryFn: async () => {
      const { data, error } = await supabase
        .from("matching_settings")
        .select("cosine_threshold")
        .eq("singleton", true)
        .single();
      if (error) throw error;
      return Number(data.cosine_threshold);
    },
  });

  const setRole = useMutation({
    mutationFn: async (change: NonNullable<PendingRoleChange>) => {
      const { error } = await supabase.rpc("set_user_role", { p_user_id: change.user.user_id, p_role: change.role });
      if (error) throw error;
    },
    onSuccess: async () => {
      setPendingRoleChange(null);
      toast.success("Account role updated");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-dashboard-users"] }),
        queryClient.invalidateQueries({ queryKey: ["me"] }),
      ]);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Could not update role"),
  });

  const saveThreshold = useMutation({
    mutationFn: async () => {
      const value = Number(threshold);
      if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error("Enter a value between 0 and 1.");
      const { error } = await supabase.rpc("set_matching_threshold", {
        p_threshold: Number(value.toFixed(2)),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin-matching-threshold"] });
      setThreshold("");
      toast.success("Match threshold saved");
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Could not save threshold"),
  });

  if (meLoading) {
    return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>;
  }

  if (!isAdmin && !isSuperadmin) {
    return (
      <div className="min-h-screen">
        <AppNav />
        <main className="mx-auto max-w-3xl px-5 py-12">
          <section className="panel p-8 text-center">
            <ShieldCheck className="mx-auto h-10 w-10 text-primary" />
            <h1 className="mt-4 text-3xl font-bold">Admin access required</h1>
            <p className="mt-2 text-muted-foreground">Your account is a standard user. Only an administrator can enable the admin dashboard.</p>
            <Button className="mt-6" variant="hero" onClick={() => navigate({ to: "/dashboard" })}>Return to user dashboard</Button>
          </section>
        </main>
      </div>
    );
  }

  if (!mfaVerified) {
    return (
      <div className="min-h-screen">
        <AppNav />
        <AdminMfaDialog
          email={me?.email ?? ""}
          onVerified={setMfaVerified}
          onCancel={() => navigate({ to: "/dashboard" })}
        />
      </div>
    );
  }

  const stats = statsQuery.data;
  const analytics = reportAnalyticsQuery.data;
  const returnedRate = stats && stats.lost + stats.found > 0
    ? Math.round((stats.returned / (stats.lost + stats.found)) * 100)
    : 0;

  return (
    <div className="min-h-screen">
      <AppNav />
      <div className="mx-auto flex max-w-[1600px] flex-col gap-6 px-4 py-6 lg:flex-row lg:px-6">
        <aside className="w-full shrink-0 lg:sticky lg:top-24 lg:h-[calc(100vh-7rem)] lg:w-64">
          <nav aria-label="Admin sections" className="panel flex gap-1 overflow-x-auto p-2 lg:h-full lg:flex-col lg:overflow-y-auto">
            {sections.map(({ id, label, icon: Icon }) => (
              <button
                type="button"
                key={id}
                aria-current={section === id ? "page" : undefined}
                onClick={() => setSection(id)}
                className={`flex shrink-0 items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition-colors lg:w-full ${section === id ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
            <div className="mt-auto hidden border-t-2 border-foreground px-3 pt-4 text-xs text-muted-foreground lg:block">
              Signed in as <span className="font-semibold text-foreground">{isSuperadmin ? "Superadmin" : "Admin"}</span>
            </div>
          </nav>
        </aside>

        <main className="min-w-0 flex-1 space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="mb-2 inline-flex items-center gap-2 rounded-full border-2 border-foreground bg-accent px-3 py-1 text-xs font-bold uppercase tracking-wide">
                <ShieldCheck className="h-4 w-4" /> {isSuperadmin ? "Superadmin" : "Admin"}
              </div>
              <h1 className="text-3xl font-bold sm:text-4xl">{sections.find((item) => item.id === section)?.label}</h1>
              <p className="mt-1 text-sm text-muted-foreground">{sectionDescription(section)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {section === "dashboard" && (
                <label className="flex items-center gap-2 text-sm font-semibold">
                  <CalendarDays className="h-4 w-4" />
                  <select
                    value={dateRange}
                    onChange={(event) => setDateRange(event.target.value as DashboardRange)}
                    aria-label="Analytics date range"
                    className="rounded-md border-2 border-foreground bg-card px-3 py-2"
                  >
                    <option value="7d">Last 7 days</option>
                    <option value="30d">Last 30 days</option>
                    <option value="90d">Last 90 days</option>
                    <option value="all">All time</option>
                  </select>
                </label>
              )}
              <Button
                variant="outline"
                className="border-2 border-foreground"
                onClick={() => queryClient.invalidateQueries({ predicate: (query) => String(query.queryKey[0]).startsWith("admin-") })}
              >
                <RefreshCw className="h-4 w-4" /> Refresh
              </Button>
            </div>
          </div>

          {section === "dashboard" && (
            <DashboardSection
              stats={stats}
              statsError={statsQuery.error}
              analytics={analytics}
              analyticsLoading={reportAnalyticsQuery.isLoading}
              analyticsError={reportAnalyticsQuery.error}
              dateRange={dateRange}
              returnedRate={returnedRate}
            />
          )}

          {section === "disputes" && (
            <DisputesSection
              disputes={disputesQuery.data ?? []}
              isLoading={disputesQuery.isLoading}
              error={disputesQuery.error}
              selected={selectedDispute}
              onSelect={(dispute) => {
                setSelectedDisputeId(dispute.id);
                setDisputeNotes(dispute.admin_notes ?? "");
              }}
              updates={disputeUpdatesQuery.data ?? []}
              updatesLoading={disputeUpdatesQuery.isLoading}
              updatesError={disputeUpdatesQuery.error}
              context={disputeContextQuery.data ?? null}
              contextLoading={disputeContextQuery.isLoading}
              contextError={disputeContextQuery.error}
              notes={disputeNotes}
              setNotes={setDisputeNotes}
              isSaving={updateDispute.isPending}
              onAction={(action) => updateDispute.mutate(action)}
              onImage={setImagePreview}
            />
          )}

          {section === "users" && (
            <UsersSection
              users={usersQuery.data ?? []}
              isLoading={usersQuery.isLoading}
              error={usersQuery.error}
              isSuperadmin={isSuperadmin}
              currentUserId={me?.id}
              onChangeRole={setPendingRoleChange}
            />
          )}

          {section === "reports" && (
            <ReportsSection
              lostItems={lostItemsQuery.data ?? []}
              foundItems={foundItemsQuery.data ?? []}
              lostLoading={lostItemsQuery.isLoading}
              foundLoading={foundItemsQuery.isLoading}
              lostError={lostItemsQuery.error}
              foundError={foundItemsQuery.error}
              lostPage={lostPage}
              foundPage={foundPage}
              setLostPage={setLostPage}
              setFoundPage={setFoundPage}
              onImage={setImagePreview}
            />
          )}

          {section === "matching" && (
            <MatchingSection
              matches={matchesQuery.data ?? []}
              isLoading={matchesQuery.isLoading}
              error={matchesQuery.error}
              page={matchPage}
              setPage={setMatchPage}
              onImage={setImagePreview}
            />
          )}

          {section === "office" && (
            <OfficeSection
              items={officeQuery.data ?? []}
              isLoading={officeQuery.isLoading}
              error={officeQuery.error}
              page={officePage}
              setPage={setOfficePage}
              onImage={setImagePreview}
            />
          )}

          {section === "settings" && (
            <SettingsSection
              isSuperadmin={isSuperadmin}
              threshold={threshold}
              setThreshold={setThreshold}
              currentThreshold={thresholdQuery.data}
              isLoading={thresholdQuery.isLoading}
              error={thresholdQuery.error}
              isSaving={saveThreshold.isPending}
              onSave={() => saveThreshold.mutate()}
            />
          )}
        </main>
      </div>

      <AlertDialog open={pendingRoleChange !== null} onOpenChange={(open) => { if (!open && !setRole.isPending) setPendingRoleChange(null); }}>
        <AlertDialogContent className="border-2 border-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm role change</AlertDialogTitle>
            <AlertDialogDescription>
              Change {pendingRoleChange?.user.full_name || pendingRoleChange?.user.email} from{" "}
              <strong>{pendingRoleChange?.user.role}</strong> to <strong>{pendingRoleChange?.role}</strong>?
              This changes their access to the admin dashboard.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={setRole.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={setRole.isPending} onClick={(event) => {
              event.preventDefault();
              if (pendingRoleChange) setRole.mutate(pendingRoleChange);
            }}>
              {setRole.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Confirm role change
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={imagePreview !== null} onOpenChange={(open) => { if (!open) setImagePreview(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto border-2 border-foreground sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{imagePreview?.title}</DialogTitle>
            <DialogDescription>Item photo</DialogDescription>
          </DialogHeader>
          {imagePreview && <img src={imagePreview.url} alt={imagePreview.title} className="max-h-[72vh] w-full rounded-lg border-2 border-foreground bg-muted object-contain" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function sectionDescription(section: AdminSection) {
  switch (section) {
    case "dashboard": return "Live lost-and-found activity and reports.";
    case "disputes": return "Review and resolve reported disputes.";
    case "users": return "Accounts, item totals, returns, and access roles.";
    case "reports": return "Browse lost and found submissions.";
    case "matching": return "Review every generated lost-and-found score comparison.";
    case "office": return "Items currently kept by the Lost & Found office.";
    case "settings": return "Configure matching behavior.";
  }
}

function DisputesSection({
  disputes,
  isLoading,
  error,
  selected,
  onSelect,
  updates,
  updatesLoading,
  updatesError,
  context,
  contextLoading,
  contextError,
  notes,
  setNotes,
  isSaving,
  onAction,
  onImage,
}: {
  disputes: AdminDispute[];
  isLoading: boolean;
  error: Error | null;
  selected: AdminDispute | null;
  onSelect: (dispute: AdminDispute) => void;
  updates: AdminDisputeUpdate[];
  updatesLoading: boolean;
  updatesError: Error | null;
  context: AdminDisputeContext | null;
  contextLoading: boolean;
  contextError: Error | null;
  notes: string;
  setNotes: (notes: string) => void;
  isSaving: boolean;
  onAction: (action: DisputeAction) => void;
  onImage: (preview: NonNullable<ImagePreview>) => void;
}) {
  const activeCount = disputes.filter((dispute) => dispute.status !== "resolved").length;
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(17rem,0.8fr)_minmax(0,1.8fr)]">
      <section className="panel h-fit overflow-hidden">
        <div className="flex items-center justify-between border-b-2 border-foreground p-4">
          <div>
            <h2 className="text-xl font-bold">Dispute cases</h2>
            <p className="text-sm text-muted-foreground">
              {activeCount} open · {disputes.length - activeCount} resolved
            </p>
          </div>
          <MessageSquareWarning className="h-5 w-5" />
        </div>
        {error ? (
          <ErrorBanner message={`Disputes could not be loaded: ${error.message}`} />
        ) : isLoading ? (
          <LoadingRows />
        ) : disputes.length === 0 ? (
          <div className="p-8 text-center">
            <p className="font-semibold">No dispute cases yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Cases raised by students and finders will appear here.
            </p>
          </div>
        ) : (
          <div className="max-h-[70vh] space-y-2 overflow-y-auto p-3">
            {disputes.map((dispute) => (
              <button
                type="button"
                key={dispute.id}
                aria-pressed={selected?.id === dispute.id}
                onClick={() => onSelect(dispute)}
                className={`w-full rounded-lg border-2 p-3 text-left transition-colors ${
                  selected?.id === dispute.id
                    ? "border-foreground bg-accent"
                    : "border-foreground/30 hover:border-foreground"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-bold">{shortText(dispute.description, 54)}</span>
                  <DisputeStatusBadge status={dispute.status} />
                </div>
                <p className="mt-2 text-sm text-muted-foreground">
                  {dispute.reporter_name} · {disputeReasonLabel(dispute.reason)}
                </p>
                <time
                  className="mt-1 block text-xs text-muted-foreground"
                  dateTime={dispute.created_at}
                >
                  {new Date(dispute.created_at).toLocaleString()}
                </time>
              </button>
            ))}
          </div>
        )}
      </section>

      {!selected ? (
        <section className="panel flex min-h-64 items-center justify-center p-8 text-center text-muted-foreground">
          Select a case to review its reports, evidence, and history.
        </section>
      ) : (
        <section className="panel min-w-0 space-y-5 p-4 sm:p-6">
          <header className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-foreground pb-4">
            <div>
              <p className="text-sm font-bold uppercase tracking-wide text-muted-foreground">
                {selected.status === "resolved" ? "Resolved case" : "Admin review"}
              </p>
              <h2 className="mt-1 break-all text-2xl font-bold">
                Dispute {selected.id.slice(0, 8).toUpperCase()}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Raised by {selected.reporter_name} · {disputeReasonLabel(selected.reason)}
              </p>
            </div>
            <DisputeStatusBadge status={selected.status} />
          </header>

          <div className="grid gap-3 md:grid-cols-2">
            <AdminDisputeItem
              title="Lost report"
              description={selected.lost_description}
              photo={selected.lost_photo}
              onImage={onImage}
            />
            <AdminDisputeItem
              title="Found report"
              description={selected.found_description}
              photo={selected.found_photo}
              onImage={onImage}
            />
          </div>

          <section className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border-2 border-foreground p-3">
              <p className="text-xs font-semibold uppercase text-muted-foreground">Match score</p>
              <p className="mt-1 text-xl font-bold">
                {contextLoading
                  ? "Loading…"
                  : context?.match_score == null
                    ? "Unavailable"
                    : `${Math.round(Number(context.match_score) * 100)}%`}
              </p>
            </div>
            <div className="rounded-lg border-2 border-foreground p-3">
              <p className="text-xs font-semibold uppercase text-muted-foreground">Verification</p>
              <p className="mt-1 font-bold">
                {contextLoading
                  ? "Loading…"
                  : context?.verification_status
                    ? `${context.verification_status.replace("_", " ")} · ${context.verification_attempts ?? 0} attempts`
                    : "No claim"}
              </p>
            </div>
            <div className="rounded-lg border-2 border-foreground p-3">
              <p className="text-xs font-semibold uppercase text-muted-foreground">
                Handover history
              </p>
              <p className="mt-1 font-bold">
                {contextLoading
                  ? "Loading…"
                  : context?.handover_history.length
                    ? `${context.handover_history.length} update${context.handover_history.length === 1 ? "" : "s"}`
                    : "No handovers"}
              </p>
            </div>
          </section>
          {contextError && (
            <ErrorBanner message={`Match context could not be loaded: ${contextError.message}`} />
          )}

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,0.8fr)]">
            <div className="space-y-4">
              <article className="rounded-lg border-2 border-foreground p-4">
                <h3 className="font-bold">Student&apos;s description</h3>
                <p className="mt-2 whitespace-pre-wrap text-sm">{selected.description}</p>
                {selected.evidence_url && (
                  <a
                    href={selected.evidence_url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-3 inline-flex items-center gap-2 text-sm font-semibold underline"
                  >
                    <FileImage className="h-4 w-4" /> Open evidence photo
                  </a>
                )}
              </article>
              <div>
                <h3 className="mb-2 font-bold">Case history</h3>
                {updatesError ? (
                  <ErrorBanner
                    message={`Case history could not be loaded: ${updatesError.message}`}
                  />
                ) : updatesLoading ? (
                  <LoadingRows />
                ) : updates.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No case updates yet.</p>
                ) : (
                  <ol className="space-y-2">
                    {updates.map((update) => (
                      <li key={update.id} className="rounded-lg border border-foreground/30 p-3">
                        <div className="flex flex-wrap justify-between gap-2 text-xs">
                          <span className="font-bold">
                            {update.author_name} · {disputeUpdateLabel(update.update_type)}
                          </span>
                          <time className="text-muted-foreground" dateTime={update.created_at}>
                            {new Date(update.created_at).toLocaleString()}
                          </time>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap text-sm">{update.message}</p>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>

            <div className="space-y-4">
              <section>
                <h3 className="mb-2 font-bold">Messages</h3>
                {!context?.messages.length ? (
                  <p className="text-sm text-muted-foreground">No match messages.</p>
                ) : (
                  <ol className="max-h-64 space-y-2 overflow-y-auto">
                    {context.messages.slice(-10).map((message, index) => (
                      <li
                        key={`${message.created_at}-${index}`}
                        className="rounded-lg border border-foreground/30 p-3"
                      >
                        <div className="flex justify-between gap-2 text-xs text-muted-foreground">
                          <span>Participant {message.sender_id.slice(0, 8)}</span>
                          <time dateTime={message.created_at}>
                            {new Date(message.created_at).toLocaleString()}
                          </time>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap text-sm">{message.content}</p>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
              <section>
                <h3 className="mb-2 font-bold">Handover history</h3>
                {!context?.handover_history.length ? (
                  <p className="text-sm text-muted-foreground">No handover has been proposed.</p>
                ) : (
                  <ol className="space-y-2">
                    {context.handover_history.map((handover, index) => (
                      <li
                        key={`${handover.created_at}-${index}`}
                        className="rounded-lg border border-foreground/30 p-3 text-sm"
                      >
                        <p className="font-semibold">
                          {handover.status} · {handover.location}
                        </p>
                        <p className="mt-1 text-muted-foreground">
                          {new Date(
                            `${handover.handover_date}T${handover.handover_time}`,
                          ).toLocaleString()}
                        </p>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>

            <aside className="space-y-3 rounded-lg border-2 border-foreground bg-muted/40 p-4">
              <h3 className="font-bold">Admin notes and decision</h3>
              {selected.admin_notes && selected.status === "resolved" && (
                <p className="rounded-md bg-background p-3 text-sm">
                  Previous notes: {selected.admin_notes}
                </p>
              )}
              <Textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                maxLength={2000}
                disabled={selected.status === "resolved" || isSaving}
                placeholder="Add notes or explain what information is needed…"
                className="min-h-28 border-2 border-foreground bg-background"
                aria-label="Admin notes"
              />
              {selected.resolution && (
                <p className="rounded-md border border-foreground/30 bg-background p-3 text-sm font-semibold">
                  {disputeResolutionLabel(selected.resolution)}
                </p>
              )}
              {!contextLoading && !context?.verification_status && (
                <p className="text-xs text-muted-foreground">
                  No ownership claim is available to approve or reject for this case.
                </p>
              )}
              {selected.status !== "resolved" ? (
                <div className="grid gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="border-2 border-foreground"
                    disabled={isSaving || notes.trim().length === 0}
                    onClick={() => onAction("request_information")}
                  >
                    <Send /> Request information
                  </Button>
                  <Button
                    type="button"
                    variant="ink"
                    disabled={isSaving || contextLoading || !context?.verification_status}
                    onClick={() => onAction("approve_claim")}
                  >
                    <Check /> Approve claim
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={isSaving || contextLoading || !context?.verification_status}
                    onClick={() => onAction("reject_claim")}
                  >
                    <X /> Reject claim
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="border-2 border-foreground"
                    disabled={isSaving}
                    onClick={() => onAction("close_without_action")}
                  >
                    Close without action
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  This case is resolved. Its decision and conversation history remain available.
                </p>
              )}
              {isSaving && (
                <p role="status" className="flex items-center gap-2 text-sm">
                  <Loader2 className="h-4 w-4 animate-spin" /> Saving case update…
                </p>
              )}
            </aside>
          </div>
        </section>
      )}
    </div>
  );
}

function DisputeStatusBadge({ status }: { status: DisputeStatus }) {
  const label =
    status === "under_review" ? "Under review" : status === "open" ? "Open" : "Resolved";
  return (
    <Badge
      variant={
        status === "resolved" ? "secondary" : status === "under_review" ? "outline" : "default"
      }
      className="shrink-0"
    >
      {label}
    </Badge>
  );
}

function disputeReasonLabel(reason: DisputeReason) {
  switch (reason) {
    case "ownership":
      return "Ownership or claim decision";
    case "handover":
      return "Handover issue";
    case "item_condition":
      return "Item condition or description";
    case "conduct":
      return "User conduct";
    case "other":
      return "Other";
  }
}

function disputeResolutionLabel(resolution: DisputeResolution) {
  switch (resolution) {
    case "claim_approved":
      return "Ownership claim approved by an administrator";
    case "claim_rejected":
      return "Ownership claim rejected by an administrator";
    case "closed_without_action":
      return "Closed without action";
  }
}

function disputeUpdateLabel(updateType: AdminDisputeUpdate["update_type"]) {
  switch (updateType) {
    case "submitted":
      return "Dispute submitted";
    case "information_requested":
      return "Information requested";
    case "response":
      return "Student response";
    case "decision":
      return "Admin decision";
  }
}

function AdminDisputeItem({
  title,
  description,
  photo,
  onImage,
}: {
  title: string;
  description: string | null;
  photo: string | null;
  onImage: (preview: NonNullable<ImagePreview>) => void;
}) {
  return (
    <article className="overflow-hidden rounded-lg border-2 border-foreground">
      {photo ? (
        <button
          type="button"
          onClick={() => onImage({ url: photo, title })}
          aria-label={`Enlarge ${title} photo`}
          className="block h-36 w-full bg-muted"
        >
          <img src={photo} alt={title} className="h-full w-full object-cover" />
        </button>
      ) : (
        <div className="flex h-24 items-center justify-center bg-muted text-sm text-muted-foreground">
          No photo provided
        </div>
      )}
      <div className="p-3">
        <h3 className="text-sm font-bold">{title}</h3>
        <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm">
          {description || "No description provided."}
        </p>
      </div>
    </article>
  );
}

function DashboardSection({
  stats,
  statsError,
  analytics,
  analyticsLoading,
  analyticsError,
  dateRange,
  returnedRate,
}: {
  stats?: { lost: number; found: number; open: number; returned: number; office: number; matches: number };
  statsError: unknown;
  analytics?: { byType: { type: string; count: number }[]; byLocation: { location: string; count: number }[] };
  analyticsLoading: boolean;
  analyticsError: unknown;
  dateRange: DashboardRange;
  returnedRate: number;
}) {
  return (
    <div className="space-y-6">
      {statsError && <ErrorBanner message="Dashboard statistics could not be loaded. Verify the admin RLS migration was applied." />}
      <section aria-label="Dashboard statistics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Lost reports" value={stats?.lost} hint={rangeLabel(dateRange)} />
        <StatCard label="Found reports" value={stats?.found} hint={rangeLabel(dateRange)} />
        <StatCard label="Open reports" value={stats?.open} hint={rangeLabel(dateRange)} />
        <StatCard label="Returned reports" value={stats?.returned} hint={`${returnedRate}% of reports`} />
        <StatCard label="Return rate" value={`${returnedRate}%`} hint="Returned / total reports" />
        <StatCard label="Held at office" value={stats?.office} hint="Items with office" />
        <StatCard label="AI comparisons" value={stats?.matches} hint="All score rows" />
      </section>

      <section className="grid gap-5 xl:grid-cols-2">
        <div className="panel p-5">
          <h2 className="text-xl font-bold">Reports by category</h2>
          <p className="mb-3 text-sm text-muted-foreground">Lost and found reports in {rangeLabel(dateRange).toLowerCase()}.</p>
          {analyticsError ? <ErrorBanner message="Report analytics could not be loaded." /> : analyticsLoading ? <LoadingRows /> : analytics?.byType.length ? (
            <ChartContainer config={REPORT_TYPE_CHART} className="h-64 w-full aspect-auto">
              <BarChart data={analytics.byType} accessibilityLayer>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="type" tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                <ChartTooltip cursor={false} content={<ChartTooltipContent />} />
                <Bar dataKey="count" name="Reports" fill="var(--color-count)" radius={4} />
              </BarChart>
            </ChartContainer>
          ) : <p className="py-12 text-center text-sm text-muted-foreground">No reports in this date range.</p>}
        </div>
        <div className="panel p-5">
          <h2 className="text-xl font-bold">Reports by location</h2>
          <p className="mb-3 text-sm text-muted-foreground">Top campus locations in {rangeLabel(dateRange).toLowerCase()}.</p>
          {analyticsError ? <ErrorBanner message="Report analytics could not be loaded." /> : analyticsLoading ? <LoadingRows /> : analytics?.byLocation.length ? (
            <ChartContainer config={LOCATION_CHART} className="h-64 w-full aspect-auto">
              <BarChart data={analytics.byLocation} accessibilityLayer>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="location" tickLine={false} axisLine={false} interval={0} angle={-15} textAnchor="end" height={55} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                <ChartTooltip cursor={false} content={<ChartTooltipContent />} />
                <Bar dataKey="count" name="Reports" fill="var(--color-count)" radius={4} />
              </BarChart>
            </ChartContainer>
          ) : <p className="py-12 text-center text-sm text-muted-foreground">No reports in this date range.</p>}
        </div>
      </section>
    </div>
  );
}

function UsersSection({
  users,
  isLoading,
  error,
  isSuperadmin,
  currentUserId,
  onChangeRole,
}: {
  users: AdminUser[];
  isLoading: boolean;
  error: unknown;
  isSuperadmin: boolean;
  currentUserId?: string;
  onChangeRole: (change: NonNullable<PendingRoleChange>) => void;
}) {
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-foreground p-5">
        <div>
          <h2 className="text-xl font-bold">Campus users</h2>
          <p className="text-sm text-muted-foreground">Lost/found totals and reports marked returned for each account.</p>
        </div>
        <Badge variant="outline" className="border-2 border-foreground">{users.length} users</Badge>
      </div>
      {error ? <ErrorBanner message="User list could not be loaded. Apply the latest admin dashboard SQL update." /> : isLoading ? <LoadingRows /> : users.length === 0 ? (
        <div className="p-8 text-center text-muted-foreground">No user accounts found.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[850px] text-left text-sm">
            <thead className="bg-muted/60 text-xs uppercase tracking-wide">
              <tr>
                <th className="p-3">User</th>
                <th className="p-3">Lost</th>
                <th className="p-3">Lost returned</th>
                <th className="p-3">Found</th>
                <th className="p-3">Found returned</th>
                <th className="p-3">Role</th>
              </tr>
            </thead>
            <tbody className="divide-y-2 divide-foreground/10">
              {users.map((user) => (
                <tr key={user.user_id}>
                  <td className="p-3">
                    <p className="font-semibold">{user.full_name || "Campus user"}</p>
                    <p className="text-xs text-muted-foreground">{user.email}</p>
                  </td>
                  <td className="p-3">{Number(user.lost_count)}</td>
                  <td className="p-3">{Number(user.lost_returned_count)}</td>
                  <td className="p-3">{Number(user.found_count)}</td>
                  <td className="p-3">{Number(user.found_returned_count)}</td>
                  <td className="p-3">
                    {isSuperadmin && user.role !== "superadmin" && user.user_id !== currentUserId ? (
                      <select
                        aria-label={`Change role for ${user.email}`}
                        value={user.role}
                        onChange={(event) => {
                          const role = event.target.value as "user" | "admin";
                          if (role !== user.role) onChangeRole({ user, role });
                        }}
                        className="rounded-md border-2 border-foreground bg-card px-2 py-1.5 font-semibold"
                      >
                        <option value="user">User</option>
                        <option value="admin">Admin</option>
                      </select>
                    ) : (
                      <Badge variant="outline" className="border-2 border-foreground capitalize">{user.role}</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ReportsSection({
  lostItems,
  foundItems,
  lostLoading,
  foundLoading,
  lostError,
  foundError,
  lostPage,
  foundPage,
  setLostPage,
  setFoundPage,
  onImage,
}: {
  lostItems: AdminItem[];
  foundItems: AdminItem[];
  lostLoading: boolean;
  foundLoading: boolean;
  lostError: unknown;
  foundError: unknown;
  lostPage: number;
  foundPage: number;
  setLostPage: (page: number) => void;
  setFoundPage: (page: number) => void;
  onImage: (preview: NonNullable<ImagePreview>) => void;
}) {
  return (
    <div className="grid items-start gap-5 xl:grid-cols-2">
      <ReportList title="Lost items" items={lostItems} isLoading={lostLoading} error={lostError} page={lostPage} setPage={setLostPage} onImage={onImage} />
      <ReportList title="Found items" items={foundItems} isLoading={foundLoading} error={foundError} page={foundPage} setPage={setFoundPage} onImage={onImage} />
    </div>
  );
}

function ReportList({
  title,
  items,
  isLoading,
  error,
  page,
  setPage,
  onImage,
}: {
  title: string;
  items: AdminItem[];
  isLoading: boolean;
  error: unknown;
  page: number;
  setPage: (page: number) => void;
  onImage: (preview: NonNullable<ImagePreview>) => void;
}) {
  return (
    <section className="panel overflow-hidden">
      <div className="border-b-2 border-foreground p-4">
        <h2 className="text-xl font-bold">{title}</h2>
      </div>
      {error ? <ErrorBanner message={`${title} could not be loaded.`} /> : isLoading ? <LoadingRows /> : items.length === 0 && page === 0 ? (
        <p className="p-6 text-center text-sm text-muted-foreground">No {title.toLowerCase()} found.</p>
      ) : (
        <>
          <div className="divide-y-2 divide-foreground/10">
            {items.map((item) => <ReportRow key={item.id} item={item} onImage={onImage} />)}
          </div>
          <PageControls page={page} canNext={items.length === PAGE_SIZE} setPage={setPage} noun={title.toLowerCase()} />
        </>
      )}
    </section>
  );
}

function ReportRow({ item, onImage }: { item: AdminItem; onImage: (preview: NonNullable<ImagePreview>) => void }) {
  return (
    <article className="flex gap-3 p-3">
      <ItemThumbnail item={item} onImage={onImage} />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 font-semibold">{item.description || "Description not provided"}</p>
        <p className="mt-1 text-xs text-muted-foreground">{item.location || "Location not provided"}</p>
        <p className="mt-1 text-xs text-muted-foreground">{formatDate(item.date)} · {item.status}{item.kept_with ? ` · ${item.kept_with}` : ""}</p>
      </div>
    </article>
  );
}

function MatchingSection({
  matches,
  isLoading,
  error,
  page,
  setPage,
  onImage,
}: {
  matches: AdminMatch[];
  isLoading: boolean;
  error: unknown;
  page: number;
  setPage: (page: number) => void;
  onImage: (preview: NonNullable<ImagePreview>) => void;
}) {
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-foreground p-5">
        <div>
          <h2 className="text-xl font-bold">Score comparisons</h2>
          <p className="text-sm text-muted-foreground">Found image and optional lost image on the left; lost description and optional found description on the right.</p>
        </div>
      </div>
      {error ? <ErrorBanner message="Score comparisons could not be loaded. Check the admin RLS policies." /> : isLoading ? <LoadingRows /> : matches.length === 0 && page === 0 ? (
        <p className="p-8 text-center text-muted-foreground">There are no score_comparison rows yet.</p>
      ) : (
        <>
          <div className="divide-y-2 divide-foreground/10">
            {matches.map((match) => (
              <article key={`${match.lost_id}-${match.found_id}`} className="grid gap-4 p-4 lg:grid-cols-[112px_minmax(0,1fr)_112px_minmax(0,1fr)] lg:items-center">
                <MatchImage url={match.foundPhoto} label={shortText(match.found?.description, 40, "Found item")} onImage={onImage} />
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Lost description</p>
                  <p className="mt-1 whitespace-pre-wrap font-semibold">{match.lost?.description || "Description not provided"}</p>
                  <p className="mt-2 text-xs text-muted-foreground">Lost item · {match.lost?.status ?? "—"}</p>
                </div>
                <div className="flex justify-start lg:justify-center">
                  <Badge className="border-2 border-foreground bg-primary text-primary-foreground">{(Number(match.score) * 100).toFixed(2)}% confidence</Badge>
                </div>
                <div className="flex min-w-0 items-start gap-3">
                  {match.lostPhoto && <MatchImage url={match.lostPhoto} label={shortText(match.lost?.description, 40, "Lost item")} onImage={onImage} />}
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Found description (optional)</p>
                    <p className="mt-1 whitespace-pre-wrap">{match.found?.description || "No found-side description"}</p>
                    <p className="mt-2 text-xs text-muted-foreground">{match.found?.found_location || "Location not provided"} · {match.found?.kept_with === "office" ? "At office" : "With finder"}</p>
                  </div>
                </div>
              </article>
            ))}
          </div>
          <PageControls page={page} canNext={matches.length === PAGE_SIZE} setPage={setPage} noun="comparisons" />
        </>
      )}
    </section>
  );
}

function OfficeSection({
  items,
  isLoading,
  error,
  page,
  setPage,
  onImage,
}: {
  items: AdminItem[];
  isLoading: boolean;
  error: unknown;
  page: number;
  setPage: (page: number) => void;
  onImage: (preview: NonNullable<ImagePreview>) => void;
}) {
  return (
    <section className="panel overflow-hidden">
      <div className="border-b-2 border-foreground p-5">
        <h2 className="text-xl font-bold">Items held at the office</h2>
        <p className="text-sm text-muted-foreground">All found items marked as kept with the office.</p>
      </div>
      {error ? <ErrorBanner message="Office-held items could not be loaded." /> : isLoading ? <LoadingRows /> : items.length === 0 && page === 0 ? (
        <p className="p-8 text-center text-muted-foreground">No items are currently kept with the office.</p>
      ) : (
        <>
          <div className="divide-y-2 divide-foreground/10">
            {items.map((item) => (
              <article key={item.id} className="flex flex-wrap items-center gap-4 p-4">
                <ItemThumbnail item={item} onImage={onImage} />
                <div className="min-w-0 flex-1">
                  <h3 className="font-bold">{item.description || "Found item — no description"}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{item.location || "Location not provided"}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Found {formatDate(item.date)} · {item.status}</p>
                </div>
                <Badge variant="outline" className="border-2 border-foreground">Office-held</Badge>
              </article>
            ))}
          </div>
          <PageControls page={page} canNext={items.length === PAGE_SIZE} setPage={setPage} noun="office items" />
        </>
      )}
    </section>
  );
}

function SettingsSection({
  isSuperadmin,
  threshold,
  setThreshold,
  currentThreshold,
  isLoading,
  error,
  isSaving,
  onSave,
}: {
  isSuperadmin: boolean;
  threshold: string;
  setThreshold: (value: string) => void;
  currentThreshold?: number;
  isLoading: boolean;
  error: unknown;
  isSaving: boolean;
  onSave: () => void;
}) {
  if (!isSuperadmin) return <EmptySection title="No settings available" message="Only the superadmin can change matching settings." />;
  const displayedThreshold =
    threshold !== "" && Number.isFinite(Number(threshold))
      ? (Number(threshold) * 100).toFixed(2)
      : currentThreshold === undefined
        ? "—"
        : (currentThreshold * 100).toFixed(2);

  return (
    <section className="panel max-w-3xl p-5">
      <div className="mb-5 flex items-center gap-3">
        <SlidersHorizontal className="h-6 w-6" />
        <div>
          <h2 className="text-xl font-bold">Matching threshold</h2>
          <p className="text-sm text-muted-foreground">
            Set the minimum relative confidence for future matches (0.01 increments; enter 0.30 for 30.00%).
          </p>
        </div>
      </div>
      {error && <ErrorBanner message="Matching threshold is unavailable. Check matching_settings permissions." />}
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); onSave(); }}>
        <Label htmlFor="match-threshold">
          Minimum confidence threshold: {displayedThreshold}%
        </Label>
        <input
          id="match-threshold"
          type="range"
          min="0"
          max="1"
          step="0.01"
          value={threshold === "" ? currentThreshold ?? 0 : threshold}
          onChange={(event) => setThreshold(event.target.value)}
          disabled={isLoading || isSaving}
          className="w-full accent-primary"
        />
        <Input
          type="number"
          min="0"
          max="1"
          step="0.01"
          aria-label="Threshold value"
          className="max-w-40 border-2"
          value={threshold === "" ? currentThreshold ?? "" : threshold}
          onChange={(event) => setThreshold(event.target.value)}
          disabled={isLoading || isSaving}
        />
        <Button type="submit" variant="hero" disabled={isSaving || isLoading}>
          {isSaving ? <Loader2 className="animate-spin" /> : <Check />} Save settings
        </Button>
      </form>
      <p className="mt-4 text-xs text-muted-foreground">Existing comparisons are not recalculated when the threshold changes.</p>
    </section>
  );
}

function ItemThumbnail({ item, onImage }: { item: AdminItem; onImage: (preview: NonNullable<ImagePreview>) => void }) {
  if (!item.photo) {
    return <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border-2 border-foreground bg-muted"><ImageOff className="h-6 w-6 text-muted-foreground" /></div>;
  }
  return (
    <button
      type="button"
      onClick={() => onImage({ url: item.photo!, title: shortText(item.description, 60, "Item photo") })}
      className="h-20 w-20 shrink-0 overflow-hidden rounded-lg border-2 border-foreground bg-muted"
      aria-label={`Enlarge ${shortText(item.description, 50, "item")} photo`}
    >
      <img src={item.photo} alt={shortText(item.description, 50, "Item")} className="h-full w-full object-cover" />
    </button>
  );
}

function MatchImage({
  url,
  label,
  onImage,
}: {
  url: string | null;
  label: string;
  onImage: (preview: NonNullable<ImagePreview>) => void;
}) {
  return url ? (
    <button type="button" onClick={() => onImage({ url, title: label })} aria-label={`Enlarge ${label} photo`} className="h-20 w-20 shrink-0 overflow-hidden rounded-lg border-2 border-foreground bg-muted">
      <img src={url} alt={label} className="h-full w-full object-cover" />
    </button>
  ) : (
    <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border-2 border-foreground bg-muted"><ImageOff className="h-6 w-6 text-muted-foreground" /></div>
  );
}

function PageControls({ page, canNext, setPage, noun }: { page: number; canNext: boolean; setPage: (page: number) => void; noun: string }) {
  if (!canNext && page === 0) return null;
  return (
    <div className="flex items-center justify-center gap-3 border-t-2 border-foreground p-3">
      <Button variant="outline" className="border-2 border-foreground" disabled={page === 0} onClick={() => setPage(page - 1)}>
        <ArrowLeft /> Previous
      </Button>
      <span className="text-sm text-muted-foreground">Page {page + 1}</span>
      <Button variant="outline" className="border-2 border-foreground" disabled={!canNext} onClick={() => setPage(page + 1)}>
        Next {noun} <ArrowDownToLine />
      </Button>
    </div>
  );
}

function StatCard({ label, value, hint }: { label: string; value?: number | string; hint: string }) {
  return (
    <div className="panel p-4">
      <p className="text-sm font-semibold text-muted-foreground">{label}</p>
      <p className="mt-2 text-3xl font-bold">{value === undefined ? <span className="inline-block h-8 w-14 animate-pulse rounded bg-muted" /> : typeof value === "number" ? value.toLocaleString() : value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

function EmptySection({ title, message }: { title: string; message: string }) {
  return (
    <section className="panel flex min-h-64 flex-col items-center justify-center p-8 text-center">
      <MessageSquareWarning className="h-9 w-9 text-muted-foreground" />
      <h2 className="mt-4 text-xl font-bold">{title}</h2>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">{message}</p>
    </section>
  );
}

function ErrorBanner({ message }: { message: string }) {
  return <p role="alert" className="m-4 rounded-lg border-2 border-destructive bg-destructive/5 p-3 text-sm">{message}</p>;
}

function LoadingRows() {
  return (
    <div className="space-y-3 p-5" aria-label="Loading">
      {[0, 1, 2].map((row) => <div key={row} className="h-14 animate-pulse rounded-lg border-2 border-foreground bg-muted" />)}
    </div>
  );
}

function formatDate(value: string | null | undefined) {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleDateString();
}
