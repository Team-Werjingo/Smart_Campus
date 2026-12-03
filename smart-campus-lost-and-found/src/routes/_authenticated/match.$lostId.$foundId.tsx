import { createFileRoute, Link, useNavigate, useParams } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import {
  ArrowLeft,
  Building2,
  Clock,
  Check,
  MapPin,
  MessageCircle,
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
  const finderClaimQ = useQuery({
    queryKey: ["finder-ownership-claim", lostId, foundId, me?.id],
    enabled: isFinder,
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
  const chatUnlocked =
    !match?.closed &&
    (isFinder
      ? finderClaim?.status === "verified"
      : verification?.screen === "result" && verification.status === "verified");
  const score = match ? Math.round(Number(match.score) * 100) : null;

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
                <p className="text-sm font-semibold text-muted-foreground">Overall match score</p>
                <p className="text-4xl font-bold">
                  {score}
                  <span className="text-2xl">/100</span>
                </p>
              </div>
              <div className="rounded-lg border-2 border-foreground bg-muted p-4 text-sm">
                The current score compares your lost-item description with the found-item photo.
                Location and time similarity are shown above but are not scored separately.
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
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full border-2 border-foreground"
                    disabled
                    title="Concern reporting is not available yet"
                  >
                    <ShieldAlert /> Report concern (coming soon)
                  </Button>
                </>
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
