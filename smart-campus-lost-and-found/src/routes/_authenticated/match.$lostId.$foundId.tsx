import { createFileRoute, Link, useNavigate, useParams } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  ArrowLeft,
  Building2,
  Clock,
  Check,
  FileImage,
  MapPin,
  MessageCircle,
  Send,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { AppNav, useMe } from "@/components/AppNav";
import { ChatThread } from "@/components/ChatThread";
import { HandoverPanel } from "@/components/HandoverPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { dismissMatch as persistMatchDismissal, signedUrls, timeAgo } from "@/lib/items";

export const Route = createFileRoute("/_authenticated/match/$lostId/$foundId")({
  head: () => ({
    meta: [
      { title: "Match details — Smart Campus Lost & Found" },
      { name: "description", content: "Review the lost and found items in a suggested match." },
    ],
  }),
  component: MatchDetails,
});

type MatchDetailsData = {
  score: number;
  lost: {
    id: string;
    description: string | null;
    photo_path: string | null;
    lost_location: string;
    date_lost: string;
    user_id: string;
    status: string;
  };
  found: {
    id: string;
    description: string | null;
    photo_path: string | null;
    found_location: string;
    date_found: string;
    user_id: string;
    kept_with: string;
    status: string;
  };
  lostPhoto: string | null;
  foundPhoto: string | null;
  closed: boolean;
};

type ClaimStatus = "pending" | "awaiting_finder" | "verified" | "rejected";
type FinderClaim = {
  claimant_name: string;
  questions: string[];
  claimant_answers: string[] | null;
  status: ClaimStatus;
  decision_note: string | null;
  created_at: string;
};

type Dispute = {
  id: string;
  lost_id: string;
  found_id: string;
  raised_by: string;
  reason: "ownership" | "handover" | "item_condition" | "conduct" | "other";
  description: string;
  evidence_path: string | null;
  status: "open" | "under_review" | "resolved";
  resolution: "claim_approved" | "claim_rejected" | "closed_without_action" | null;
  admin_notes: string | null;
  created_at: string;
  resolved_at: string | null;
  evidence_url: string | null;
};

type DisputeUpdate = {
  id: string;
  author_name: string;
  author_role: "student" | "admin" | "system";
  update_type: "submitted" | "information_requested" | "response" | "decision";
  message: string;
  created_at: string;
};

const DISPUTE_BUCKET = "dispute-evidence";

async function verificationErrorMessage(error: unknown) {
  if (error instanceof Error && "context" in error && error.context instanceof Response) {
    try {
      const body = (await error.context.clone().json()) as { error?: unknown };
      if (typeof body.error === "string") return body.error;
    } catch {
      return error.message;
    }
  }
  return error instanceof Error ? error.message : "Could not complete verification.";
}

function MatchDetails() {
  const { lostId, foundId } = useParams({ from: "/_authenticated/match/$lostId/$foundId" });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const [verification, setVerification] = useState<
    | { screen: "challenge"; questions: string[]; answers: string[] }
    | { screen: "result"; status: Exclude<ClaimStatus, "pending">; decisionNote?: string | null }
    | null
  >(null);
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [decisionNote, setDecisionNote] = useState("");
  const [disputeReason, setDisputeReason] = useState<Dispute["reason"]>("ownership");
  const [disputeDescription, setDisputeDescription] = useState("");
  const [disputeEvidence, setDisputeEvidence] = useState<File | null>(null);
  const [disputeResponse, setDisputeResponse] = useState("");
  const [showDisputeForm, setShowDisputeForm] = useState(false);

  async function dismissMatch() {
    if (!me) {
      toast.error("Sign in again before dismissing this match.");
      return;
    }

    try {
      await persistMatchDismissal(lostId, foundId);
      await queryClient.invalidateQueries({ queryKey: ["lost-matches"] });
      void navigate({ to: "/dashboard" });
    } catch (error) {
      console.error("Could not dismiss suggested match", error);
      toast.error(error instanceof Error ? error.message : "Could not close this match.");
    }
  }

  async function beginVerification() {
    setVerificationBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke("ownership-verification", {
        body: { action: "challenge", lost_id: lostId, found_id: foundId },
      });
      if (error) throw error;
      const response = data as {
        status: ClaimStatus;
        questions?: string[];
        decision_note?: string | null;
      };
      if (response.status === "pending") {
        if (!Array.isArray(response.questions) || response.questions.length !== 3) {
          throw new Error("The verification challenge could not be loaded.");
        }
        setVerification({
          screen: "challenge",
          questions: response.questions,
          answers: ["", "", ""],
        });
      } else {
        setVerification({
          screen: "result",
          status: response.status,
          decisionNote: response.decision_note ?? null,
        });
      }
    } catch (error) {
      console.error("Could not start ownership verification", error);
      toast.error(await verificationErrorMessage(error));
    } finally {
      setVerificationBusy(false);
    }
  }

  async function submitVerification(event: React.FormEvent) {
    event.preventDefault();
    if (!verification || verification.screen !== "challenge") return;
    if (verification.answers.some((answer) => !answer.trim())) {
      toast.error("Please answer all three questions.");
      return;
    }

    setVerificationBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke("ownership-verification", {
        body: {
          action: "submit",
          lost_id: lostId,
          found_id: foundId,
          answers: verification.answers,
        },
      });
      if (error) throw error;
      const response = data as {
        status: ClaimStatus;
        decision_note?: string | null;
      };
      if (response.status === "pending") {
        await beginVerification();
        return;
      }
      setVerification({
        screen: "result",
        status: response.status,
        decisionNote: response.decision_note ?? null,
      });
    } catch (error) {
      console.error("Could not submit ownership verification", error);
      toast.error(await verificationErrorMessage(error));
    } finally {
      setVerificationBusy(false);
    }
  }

  const matchQ = useQuery({
    queryKey: ["match-details", lostId, foundId, me?.id],
    enabled: !!me,
    queryFn: async (): Promise<MatchDetailsData> => {
      const { data, error } = await supabase
        .from("score_comparison")
        .select(
          `score,
          lost:lost_items!inner(id, description, photo_path, lost_location, date_lost, user_id, status),
          found:found_items!inner(id, description, photo_path, found_location, date_found, user_id, kept_with, status)`,
        )
        .eq("lost_id", lostId)
        .eq("found_id", foundId)
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("This suggested match is no longer available.");

      const row = data as unknown as Omit<MatchDetailsData, "lostPhoto" | "foundPhoto">;
      if (row.lost.user_id !== me!.id && row.found.user_id !== me!.id) {
        throw new Error("You do not have access to this match.");
      }
      const { data: dismissal, error: dismissalError } = await supabase
        .from("dismissed_matches")
        .select("lost_id")
        .eq("lost_id", lostId)
        .eq("found_id", foundId)
        .maybeSingle();
      if (dismissalError) throw dismissalError;
      const photoUrls = await signedUrls([row.lost.photo_path, row.found.photo_path]);
      return {
        ...row,
        closed: !!dismissal,
        lostPhoto: row.lost.photo_path ? (photoUrls[row.lost.photo_path] ?? null) : null,
        foundPhoto: row.found.photo_path ? (photoUrls[row.found.photo_path] ?? null) : null,
      };
    },
  });

  const match = matchQ.data;
  const isFinder = !!me && !!match && match.found.user_id === me.id;
  const claimantClaimQ = useQuery({
    queryKey: ["claimant-ownership-status", lostId, foundId, me?.id],
    enabled: !!me && !!match && !isFinder,
    refetchInterval: 15_000,
    refetchOnMount: "always",
    queryFn: async (): Promise<
      | { status: Exclude<ClaimStatus, "pending">; decisionNote: string | null }
      | null
    > => {
      const { data, error } = await supabase.functions.invoke("ownership-verification", {
        body: { action: "status", lost_id: lostId, found_id: foundId },
      });
      if (error) throw error;
      const response = data as {
        status: ClaimStatus | "none";
        decision_note?: string | null;
      };
      if (response.status === "none" || response.status === "pending") return null;
      return {
        status: response.status,
        decisionNote: response.decision_note ?? null,
      };
    },
  });
  useEffect(() => {
    const claim = claimantClaimQ.data;
    if (claim) {
      setVerification({
        screen: "result",
        status: claim.status,
        decisionNote: claim.decisionNote,
      });
    }
  }, [claimantClaimQ.data]);

  const finderClaimQ = useQuery({
    queryKey: ["finder-ownership-claim", lostId, foundId, me?.id],
    enabled: isFinder,
    refetchInterval: 15_000,
    refetchOnMount: "always",
    queryFn: async (): Promise<FinderClaim | null> => {
      const { data, error } = await supabase.rpc("get_ownership_claim_for_finder", {
        p_lost_id: lostId,
        p_found_id: foundId,
      });
      if (error) throw error;
      return ((data ?? [])[0] as FinderClaim | undefined) ?? null;
    },
  });
  const finderClaim = finderClaimQ.data;
  const disputeQ = useQuery({
    queryKey: ["match-dispute", lostId, foundId, me?.id],
    enabled: !!me && !!match,
    queryFn: async (): Promise<Dispute | null> => {
      const { data, error } = await supabase
        .from("disputes")
        .select(
          "id,lost_id,found_id,raised_by,reason,description,evidence_path,status,resolution,admin_notes,created_at,resolved_at",
        )
        .eq("lost_id", lostId)
        .eq("found_id", foundId)
        .order("created_at", { ascending: false })
        .limit(1);
      if (error) throw error;
      const dispute = ((data ?? []) as Omit<Dispute, "evidence_url">[])[0];
      if (!dispute) return null;

      let evidenceUrl: string | null = null;
      if (dispute.evidence_path) {
        const { data: signed, error: signedError } = await supabase.storage
          .from(DISPUTE_BUCKET)
          .createSignedUrl(dispute.evidence_path, 3600);
        if (signedError) throw signedError;
        evidenceUrl = signed.signedUrl;
      }
      return { ...dispute, evidence_url: evidenceUrl };
    },
  });
  const dispute = disputeQ.data;
  const disputeUpdatesQ = useQuery({
    queryKey: ["match-dispute-updates", dispute?.id, me?.id],
    enabled: !!dispute?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("dispute_updates")
        .select("id,author_name,author_role,update_type,message,created_at")
        .eq("dispute_id", dispute!.id)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as DisputeUpdate[];
    },
  });
  const createDispute = useMutation({
    mutationFn: async () => {
      if (!me) throw new Error("Sign in again before raising a dispute.");
      const description = disputeDescription.trim();
      if (description.length < 10 || description.length > 2000) {
        throw new Error("Dispute details must be between 10 and 2000 characters.");
      }
      const disputeId = crypto.randomUUID();
      let evidencePath: string | null = null;
      if (disputeEvidence) {
        const extension =
          disputeEvidence.type === "image/png"
            ? "png"
            : disputeEvidence.type === "image/webp"
              ? "webp"
              : "jpg";
        evidencePath = `${me.id}/${disputeId}/evidence.${extension}`;
        const { error: uploadError } = await supabase.storage
          .from(DISPUTE_BUCKET)
          .upload(evidencePath, disputeEvidence, {
            contentType: disputeEvidence.type,
            upsert: false,
          });
        if (uploadError) throw uploadError;
      }

      const { error } = await supabase.rpc("create_dispute", {
        p_dispute_id: disputeId,
        p_lost_id: lostId,
        p_found_id: foundId,
        p_reason: disputeReason,
        p_description: description,
        p_evidence_path: evidencePath,
      });
      if (error) {
        if (evidencePath) {
          const { error: cleanupError } = await supabase.storage
            .from(DISPUTE_BUCKET)
            .remove([evidencePath]);
          if (cleanupError) {
            console.error(
              "Could not remove evidence after dispute submission failed",
              cleanupError,
            );
          }
        }
        throw error;
      }
    },
    onSuccess: async () => {
      setDisputeDescription("");
      setDisputeEvidence(null);
      setShowDisputeForm(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["match-dispute", lostId, foundId] }),
        queryClient.invalidateQueries({ queryKey: ["user-notifications", me?.id] }),
      ]);
      toast.success("Dispute submitted. An administrator will review your case.");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not submit dispute."),
  });
  const respondToDispute = useMutation({
    mutationFn: async () => {
      const message = disputeResponse.trim();
      if (!dispute || !message) throw new Error("Enter a response before sending.");
      const { error } = await supabase.rpc("respond_to_dispute", {
        p_dispute_id: dispute.id,
        p_message: message,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setDisputeResponse("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["match-dispute-updates", dispute?.id] }),
        queryClient.invalidateQueries({ queryKey: ["match-dispute", lostId, foundId] }),
        queryClient.invalidateQueries({ queryKey: ["user-notifications", me?.id] }),
      ]);
      toast.success("Your response was sent to the administrators.");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not send your response."),
  });
  const chatUnlocked =
    !match?.closed &&
    (isFinder
      ? finderClaim?.status === "verified"
      : verification?.screen === "result" && verification.status === "verified");
  const score = match ? (Number(match.score) * 100).toFixed(2) : null;

  async function reviewClaim(approve: boolean) {
    setVerificationBusy(true);
    try {
      const { error } = await supabase.rpc("review_ownership_claim", {
        p_lost_id: lostId,
        p_found_id: foundId,
        p_approve: approve,
        p_decision_note: approve ? null : decisionNote.trim() || null,
      });
      if (error) throw error;
      await finderClaimQ.refetch();
      await matchQ.refetch();
      await queryClient.invalidateQueries({ queryKey: ["lost-matches"] });
      await queryClient.invalidateQueries({ queryKey: ["pending-ownership-claims"] });
      if (approve) setShowChat(true);
      else setShowChat(false);
      toast.success(approve ? "Claim approved. Chat is now open." : "Claim declined.");
    } catch (error) {
      console.error("Could not review ownership claim", error);
      toast.error(error instanceof Error ? error.message : "Could not review this claim.");
    } finally {
      setVerificationBusy(false);
    }
  }

  return (
    <div className="min-h-screen">
      <AppNav />
      <main className="mx-auto max-w-5xl px-5 py-8">
        <Link
          to="/dashboard"
          className="mb-6 inline-flex items-center gap-1 text-sm font-medium hover:underline"
        >
          <ArrowLeft className="h-4 w-4" /> Suggested matches
        </Link>
        <div className="mb-5 flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-primary" />
          <h1 className="text-3xl font-bold">Match details</h1>
        </div>

        {matchQ.isLoading ? (
          <div className="h-72 animate-pulse rounded-2xl border-2 border-foreground bg-muted" />
        ) : matchQ.isError ? (
          <div role="alert" className="panel p-6 text-destructive">
            {matchQ.error instanceof Error ? matchQ.error.message : "Could not load this match."}
          </div>
        ) : match ? (
          <div className="space-y-5">
            <section className="grid gap-5 md:grid-cols-2">
              <ItemDetails
                title={isFinder ? "Claimant's lost item" : "Your lost item"}
                photo={match.lostPhoto}
                description={match.lost.description}
                location={match.lost.lost_location}
                date={match.lost.date_lost}
              />
              <ItemDetails
                title={isFinder ? "Your found item" : "Suggested found item"}
                photo={match.foundPhoto}
                description={match.found.description}
                location={match.found.found_location}
                date={match.found.date_found}
              />
            </section>

            <section className="panel space-y-4 p-5">
              <div>
                <p className="text-sm font-semibold text-muted-foreground">Relative match confidence</p>
                <p className="text-4xl font-bold">
                  {score}
                  <span className="text-2xl">/100</span>
                </p>
              </div>
              <div className="rounded-lg border-2 border-foreground bg-muted p-4 text-sm">
                This confidence compares the lost-item description with this photo against other
                active found-item photos using CLIP scores. Location and time are not scored.
              </div>
              {match.closed ? (
                <div
                  role="status"
                  className="rounded-lg border-2 border-foreground bg-muted p-4 text-sm font-medium"
                >
                  This match is closed. It has been removed from the active matches list, and
                  messaging is disabled.
                </div>
              ) : (
                <>
                  {match.found.kept_with === "office" ? (
                    <div className="flex items-center gap-2 rounded-lg border-2 border-foreground p-3 text-sm font-medium">
                      <Building2 className="h-4 w-4 shrink-0" /> This item is at the Lost & Found
                      Office.
                    </div>
                  ) : !isFinder ? (
                    <Button
                      variant="ink"
                      className="w-full"
                      disabled={verificationBusy}
                      onClick={() => void beginVerification()}
                    >
                      <MessageCircle />
                      {verificationBusy
                        ? "Loading…"
                        : verification?.screen === "result"
                          ? verification.status === "awaiting_finder"
                            ? "Refresh claim status"
                            : "View claim decision"
                          : "Claim match"}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full border-2 border-foreground"
                    onClick={() => void dismissMatch()}
                  >
                    Not my item
                  </Button>
                </>
              )}
            </section>

            <section className="panel space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-bold">Dispute and case status</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Raise a concern about this match for an administrator to review.
                  </p>
                </div>
                {dispute?.status && (
                  <span className="rounded-full border-2 border-foreground px-3 py-1 text-sm font-bold capitalize">
                    {dispute.status.replace("_", " ")}
                  </span>
                )}
              </div>

              {disputeQ.isLoading ? (
                <p className="text-sm text-muted-foreground">Loading case status…</p>
              ) : disputeQ.error ? (
                <p role="alert" className="text-sm text-destructive">
                  Could not load the dispute status: {disputeQ.error.message}
                </p>
              ) : dispute ? (
                <div className="space-y-4">
                  <div className="rounded-lg border-2 border-foreground bg-muted/50 p-4">
                    <p className="text-sm font-bold">
                      {disputeReasonLabel(dispute.reason)} · Opened{" "}
                      {new Date(dispute.created_at).toLocaleString()}
                    </p>
                    <p className="mt-2 whitespace-pre-wrap text-sm">{dispute.description}</p>
                    {dispute.evidence_url && (
                      <a
                        href={dispute.evidence_url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-3 inline-flex items-center gap-2 text-sm font-semibold underline"
                      >
                        <FileImage className="h-4 w-4" /> View evidence photo
                      </a>
                    )}
                    {dispute.resolution && (
                      <p className="mt-3 border-t border-foreground/30 pt-3 text-sm font-semibold">
                        Resolution: {disputeResolutionLabel(dispute.resolution)}
                      </p>
                    )}
                  </div>

                  {disputeUpdatesQ.isError ? (
                    <p role="alert" className="text-sm text-destructive">
                      Could not load the case history: {disputeUpdatesQ.error.message}
                    </p>
                  ) : (
                    <ol className="space-y-3">
                      {(disputeUpdatesQ.data ?? []).map((update) => (
                        <li key={update.id} className="rounded-lg border border-foreground/30 p-3">
                          <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                            <span className="font-semibold text-foreground">
                              {update.author_name} · {disputeUpdateLabel(update.update_type)}
                            </span>
                            <time dateTime={update.created_at}>
                              {new Date(update.created_at).toLocaleString()}
                            </time>
                          </div>
                          <p className="mt-2 whitespace-pre-wrap text-sm">{update.message}</p>
                        </li>
                      ))}
                    </ol>
                  )}

                  {dispute.status !== "resolved" && (
                    <form
                      className="space-y-3 border-t-2 border-foreground pt-4"
                      onSubmit={(event) => {
                        event.preventDefault();
                        respondToDispute.mutate();
                      }}
                    >
                      <label className="block space-y-1 text-sm font-semibold">
                        <span>Respond to the case or provide requested information</span>
                        <textarea
                          required
                          minLength={1}
                          maxLength={2000}
                          value={disputeResponse}
                          onChange={(event) => setDisputeResponse(event.target.value)}
                          className="min-h-24 w-full rounded-md border-2 border-foreground bg-background p-3 font-normal"
                          placeholder="Add a message for the administrator…"
                        />
                      </label>
                      <Button type="submit" variant="ink" disabled={respondToDispute.isPending}>
                        <Send />
                        {respondToDispute.isPending ? "Sending…" : "Send response"}
                      </Button>
                    </form>
                  )}
                </div>
              ) : null}

              {!disputeQ.isError && (!dispute || dispute.status === "resolved") && (
                <div className="space-y-3">
                  {!showDisputeForm ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="border-2 border-foreground"
                      onClick={() => setShowDisputeForm(true)}
                    >
                      <ShieldAlert />
                      {dispute ? "Raise another dispute" : "Raise dispute"}
                    </Button>
                  ) : (
                    <form
                      className="space-y-4 border-t-2 border-foreground pt-4"
                      onSubmit={(event) => {
                        event.preventDefault();
                        createDispute.mutate();
                      }}
                    >
                      <label className="block space-y-1 text-sm font-semibold">
                        <span>Reason</span>
                        <select
                          value={disputeReason}
                          onChange={(event) =>
                            setDisputeReason(event.target.value as Dispute["reason"])
                          }
                          className="w-full rounded-md border-2 border-foreground bg-background px-3 py-2"
                        >
                          <option value="ownership">Ownership or claim decision</option>
                          <option value="handover">Handover issue</option>
                          <option value="item_condition">Item condition or description</option>
                          <option value="conduct">User conduct</option>
                          <option value="other">Other</option>
                        </select>
                      </label>
                      <label className="block space-y-1 text-sm font-semibold">
                        <span>Describe what happened</span>
                        <textarea
                          required
                          minLength={10}
                          maxLength={2000}
                          value={disputeDescription}
                          onChange={(event) => setDisputeDescription(event.target.value)}
                          className="min-h-28 w-full rounded-md border-2 border-foreground bg-background p-3 font-normal"
                          placeholder="Include the relevant details so the administrator can review your case."
                        />
                        <span className="text-xs font-normal text-muted-foreground">
                          {disputeDescription.length}/2000 characters
                        </span>
                      </label>
                      <label className="block space-y-1 text-sm font-semibold">
                        <span>Evidence photo (optional)</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(event) => {
                            const file = event.target.files?.[0] ?? null;
                            if (file && file.size > 8 * 1024 * 1024) {
                              toast.error("Evidence photo must be 8 MB or smaller.");
                              event.target.value = "";
                              setDisputeEvidence(null);
                              return;
                            }
                            setDisputeEvidence(file);
                          }}
                          className="block w-full rounded-md border-2 border-foreground bg-background p-2 text-sm"
                        />
                        <span className="text-xs font-normal text-muted-foreground">
                          JPG, PNG, or WebP up to 8 MB. Only case participants and administrators
                          can view it.
                        </span>
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <Button type="submit" variant="ink" disabled={createDispute.isPending}>
                          <ShieldAlert />
                          {createDispute.isPending ? "Submitting…" : "Submit dispute"}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={createDispute.isPending}
                          onClick={() => setShowDisputeForm(false)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </section>

            {isFinder && !match.closed && (
              <section className="panel space-y-4 p-5">
                <h2 className="border-b-2 border-foreground pb-2 text-2xl font-bold">
                  Ownership claim review
                </h2>
                {finderClaimQ.isLoading ? (
                  <p className="text-sm text-muted-foreground">Loading claim…</p>
                ) : finderClaimQ.isError ? (
                  <p role="alert" className="text-sm text-destructive">
                    Could not load the claim. Please refresh and try again.
                  </p>
                ) : !finderClaim ? (
                  <p className="text-sm text-muted-foreground">
                    No ownership claim has been submitted for this item yet.
                  </p>
                ) : (
                  <>
                    <p className="text-sm">
                      Claim submitted by <strong>{finderClaim.claimant_name}</strong>.
                    </p>
                    {finderClaim.status === "awaiting_finder" && (
                      <>
                        <div className="space-y-3 rounded-lg border-2 border-foreground p-4">
                          {finderClaim.questions.map((question, index) => (
                            <div key={`${index}-${question}`} className="space-y-1">
                              <p className="text-sm font-semibold">
                                Q{index + 1}: {question}
                              </p>
                              <p className="rounded-md bg-muted p-2 text-sm">
                                {finderClaim.claimant_answers?.[index] || "No answer provided"}
                              </p>
                            </div>
                          ))}
                        </div>
                        <label className="block space-y-1 text-sm">
                          <span>Optional note to the claimant if you decline</span>
                          <textarea
                            maxLength={500}
                            value={decisionNote}
                            onChange={(event) => setDecisionNote(event.target.value)}
                            className="min-h-20 w-full rounded-md border-2 border-foreground bg-background p-2"
                            placeholder="Explain what detail did not match."
                          />
                        </label>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Button
                            type="button"
                            variant="ink"
                            disabled={verificationBusy}
                            onClick={() => void reviewClaim(true)}
                          >
                            <Check /> {verificationBusy ? "Saving…" : "Approve claim"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={verificationBusy}
                            onClick={() => void reviewClaim(false)}
                          >
                            <X /> Decline claim
                          </Button>
                        </div>
                      </>
                    )}
                    {finderClaim.status === "verified" && (
                      <div className="rounded-lg border-2 border-foreground p-4 font-medium">
                        You approved this claim. Chat is unlocked.
                      </div>
                    )}
                    {finderClaim.status === "rejected" && (
                      <div className="rounded-lg border-2 border-foreground p-4">
                        You declined this claim.
                        {finderClaim.decision_note && (
                          <p className="mt-2 text-sm text-muted-foreground">
                            Note to claimant: {finderClaim.decision_note}
                          </p>
                        )}
                      </div>
                    )}
                    {finderClaim.status === "verified" && (
                      <Button variant="ink" className="w-full" onClick={() => setShowChat(true)}>
                        <MessageCircle /> Open chat
                      </Button>
                    )}
                  </>
                )}
              </section>
            )}

            {!match.closed && !isFinder && verification?.screen === "challenge" && (
              <section className="panel space-y-4 p-5">
                <p className="rounded-lg border-2 border-dashed border-foreground p-3 text-sm">
                  Your answers will be sent to the finder. They decide whether to approve your
                  claim; AI does not make the ownership decision.
                </p>
                <p className="text-xs text-muted-foreground">
                  Groq generates the questions using the found-item photo and the finder&apos;s
                  private clue. Your answers are shared with the finder for review.
                </p>
                <h2 className="border-b-2 border-foreground pb-2 text-2xl font-bold">
                  Verify ownership
                </h2>
                <form onSubmit={(event) => void submitVerification(event)} className="space-y-3">
                  {verification.questions.map((question, index) => (
                    <label
                      key={`${index}-${question}`}
                      className="block space-y-1 text-sm font-medium"
                    >
                      <span>
                        Q{index + 1}: {question}
                      </span>
                      <Input
                        required
                        maxLength={300}
                        autoComplete="off"
                        value={verification.answers[index] ?? ""}
                        onChange={(event) =>
                          setVerification((current) =>
                            current?.screen === "challenge"
                              ? {
                                  ...current,
                                  answers: current.answers.map((answer, answerIndex) =>
                                    answerIndex === index ? event.target.value : answer,
                                  ),
                                }
                              : current,
                          )
                        }
                        className="border-2 border-foreground"
                      />
                    </label>
                  ))}
                  <Button
                    type="submit"
                    variant="outline"
                    className="w-full border-2 border-foreground"
                    disabled={verificationBusy}
                  >
                    {verificationBusy ? "Submitting…" : "Send answers to finder"}
                  </Button>
                  <p className="text-xs italic text-muted-foreground">
                    Your answers will be shared with the finder; the private clue and answer key
                    remain hidden.
                  </p>
                </form>
              </section>
            )}

            {!match.closed && !isFinder && claimantClaimQ.isError && (
              <section role="alert" className="panel space-y-3 p-4 text-sm text-destructive">
                <p>
                  Could not refresh your claim status:{" "}
                  {claimantClaimQ.error instanceof Error
                    ? claimantClaimQ.error.message
                    : "Please try again."}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={claimantClaimQ.isFetching}
                  onClick={() => void claimantClaimQ.refetch()}
                >
                  {claimantClaimQ.isFetching ? "Refreshing…" : "Refresh claim status"}
                </Button>
              </section>
            )}

            {!match.closed && !isFinder && verification?.screen === "result" && (
              <section aria-live="polite" className="panel space-y-3 p-5">
                <h2 className="text-2xl font-bold">Claim status</h2>
                {verification.status === "verified" ? (
                  <>
                    <div className="rounded-lg border-2 border-foreground p-4 font-medium">
                      The finder approved your claim. Chat is now unlocked.
                    </div>
                    <Button variant="ink" className="w-full" onClick={() => setShowChat(true)}>
                      <MessageCircle /> Open chat
                    </Button>
                  </>
                ) : verification.status === "awaiting_finder" ? (
                  <div className="rounded-lg border-2 border-foreground p-4">
                    Your answers were sent to the finder. Chat will open if they approve the claim.
                    Check this match again later for an update.
                  </div>
                ) : (
                  <>
                    <div className="rounded-lg border-2 border-foreground p-4">
                      The finder did not approve this claim. Chat remains locked.
                    </div>
                    {verification.decisionNote && (
                      <p className="text-sm text-muted-foreground">
                        Finder&apos;s note: {verification.decisionNote}
                      </p>
                    )}
                  </>
                )}
              </section>
            )}

            {!match.closed &&
              (chatUnlocked ||
                (match.lost.status === "returned" && match.found.status === "returned")) &&
              me &&
              match.found.kept_with === "finder" && (
                <HandoverPanel
                  lostId={lostId}
                  foundId={foundId}
                  isFinder={isFinder}
                  onCompleted={() => {
                    setShowChat(false);
                    void matchQ.refetch();
                  }}
                />
              )}

            {showChat &&
              !match.closed &&
              chatUnlocked &&
              me &&
              match.found.kept_with === "finder" &&
              match.lost.status === "open" &&
              match.found.status === "open" && (
                <section className="panel flex h-[28rem] flex-col p-5">
                  <h2 className="mb-3 text-xl font-bold">Message the finder</h2>
                  <ChatThread meId={me.id} lostId={lostId} foundId={foundId} />
                </section>
              )}
          </div>
        ) : null}
      </main>
    </div>
  );
}

function ItemDetails({
  title,
  photo,
  description,
  location,
  date,
}: {
  title: string;
  photo: string | null;
  description: string | null;
  location: string;
  date: string;
}) {
  return (
    <article className="panel overflow-hidden">
      <div className="relative aspect-[4/3] bg-muted">
        {photo ? (
          <img src={photo} alt={title} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            No photo provided
          </div>
        )}
      </div>
      <div className="space-y-3 border-t-2 border-foreground p-4">
        <h2 className="text-xl font-bold">{title}</h2>
        <p className="whitespace-pre-wrap text-sm">{description || "No description provided."}</p>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <MapPin className="h-4 w-4" />
            {location}
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock className="h-4 w-4" />
            {timeAgo(date)}
          </span>
        </div>
      </div>
    </article>
  );
}

function disputeReasonLabel(reason: Dispute["reason"]) {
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

function disputeResolutionLabel(resolution: NonNullable<Dispute["resolution"]>) {
  switch (resolution) {
    case "claim_approved":
      return "Ownership claim approved by an administrator";
    case "claim_rejected":
      return "Ownership claim rejected by an administrator";
    case "closed_without_action":
      return "Closed without action";
  }
}

function disputeUpdateLabel(updateType: DisputeUpdate["update_type"]) {
  switch (updateType) {
    case "submitted":
      return "Dispute submitted";
    case "information_requested":
      return "Information requested";
    case "response":
      return "Response";
    case "decision":
      return "Admin decision";
  }
}
