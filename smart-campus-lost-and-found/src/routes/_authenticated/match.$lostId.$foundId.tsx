import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import {
  ArrowLeft,
  Building2,
  Clock,
  MapPin,
  MessageCircle,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { AppNav, useMe } from "@/components/AppNav";
import { ChatThread } from "@/components/ChatThread";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { signedUrls, timeAgo } from "@/lib/items";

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
    kept_with: string;
    status: string;
  };
  lostPhoto: string | null;
  foundPhoto: string | null;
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
  const { data: me } = useMe();
  const [verification, setVerification] = useState<
    | { screen: "challenge"; questions: string[]; answers: string[]; attemptsLeft: number }
    | { screen: "result"; status: "pending" | "verified" | "locked"; attemptsLeft: number }
    | null
  >(null);
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [showChat, setShowChat] = useState(false);

  async function beginVerification() {
    setVerificationBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke("ownership-verification", {
        body: { action: "challenge", lost_id: lostId, found_id: foundId },
      });
      if (error) throw error;
      const response = data as {
        status: "pending" | "verified" | "locked";
        questions?: string[];
        attempts_left: number;
      };
      if (response.status === "pending") {
        if (!Array.isArray(response.questions) || response.questions.length !== 3) {
          throw new Error("The verification challenge could not be loaded.");
        }
        setVerification({
          screen: "challenge",
          questions: response.questions,
          answers: ["", "", ""],
          attemptsLeft: response.attempts_left,
        });
      } else {
        setVerification({
          screen: "result",
          status: response.status,
          attemptsLeft: response.attempts_left,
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
        status: "pending" | "verified" | "locked";
        attempts_left: number;
      };
      setVerification({
        screen: "result",
        status: response.status,
        attemptsLeft: response.attempts_left,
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
          found:found_items!inner(id, description, photo_path, found_location, date_found, kept_with, status)`,
        )
        .eq("lost_id", lostId)
        .eq("found_id", foundId)
        .eq("lost.user_id", me!.id)
        .eq("lost.status", "open")
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("This suggested match is no longer available.");

      const row = data as unknown as Omit<MatchDetailsData, "lostPhoto" | "foundPhoto">;
      const photoUrls = await signedUrls([row.lost.photo_path, row.found.photo_path]);
      return {
        ...row,
        lostPhoto: row.lost.photo_path ? (photoUrls[row.lost.photo_path] ?? null) : null,
        foundPhoto: row.found.photo_path ? (photoUrls[row.found.photo_path] ?? null) : null,
      };
    },
  });

  const match = matchQ.data;
  const score = match ? Math.round(Number(match.score) * 100) : null;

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
                title="Your lost item"
                photo={match.lostPhoto}
                description={match.lost.description}
                location={match.lost.lost_location}
                date={match.lost.date_lost}
              />
              <ItemDetails
                title="Suggested found item"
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
              {match.found.kept_with === "office" ? (
                <div className="flex items-center gap-2 rounded-lg border-2 border-foreground p-3 text-sm font-medium">
                  <Building2 className="h-4 w-4 shrink-0" /> This item is at the Lost & Found
                  Office.
                </div>
              ) : (
                <Button
                  variant="ink"
                  className="w-full"
                  disabled={verificationBusy}
                  onClick={() => void beginVerification()}
                >
                  <MessageCircle /> {verificationBusy ? "Loading…" : "Claim match"}
                </Button>
              )}
              <Button asChild variant="outline" className="w-full border-2 border-foreground">
                <Link to="/dashboard">Not my item</Link>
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
            </section>

            {verification?.screen === "challenge" && (
              <section className="panel space-y-4 p-5">
                <p className="rounded-lg border-2 border-dashed border-foreground p-3 text-sm">
                  Contact details stay hidden until ownership is verified.
                </p>
                <p className="text-xs text-muted-foreground">
                  The found-item photo, finder-only clue, and your answers are sent to Google Gemini
                  for verification. Free-tier content may be used by Google to improve its services.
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
                  <p className="text-sm">Attempts left: {verification.attemptsLeft} of 3</p>
                  <Button
                    type="submit"
                    variant="outline"
                    className="w-full border-2 border-foreground"
                    disabled={verificationBusy}
                  >
                    {verificationBusy ? "Checking…" : "Submit answers"}
                  </Button>
                  <p className="text-xs italic text-muted-foreground">
                    Correct answers are never shown.
                  </p>
                </form>
              </section>
            )}

            {verification?.screen === "result" && (
              <section aria-live="polite" className="panel space-y-3 p-5">
                <h2 className="text-2xl font-bold">Verification result</h2>
                {verification.status === "verified" ? (
                  <>
                    <div className="rounded-lg border-2 border-foreground p-4 font-medium">
                      Passed: ownership verified. Contact is now unlocked.
                    </div>
                    <Button variant="ink" className="w-full" onClick={() => setShowChat(true)}>
                      <MessageCircle /> Open chat
                    </Button>
                  </>
                ) : (
                  <>
                    <div className="rounded-lg border-2 border-foreground p-4">
                      Failed: we could not verify ownership. Contact stays hidden.
                    </div>
                    <p className="text-sm">Attempts left: {verification.attemptsLeft} of 3</p>
                    {verification.attemptsLeft > 0 && (
                      <Button
                        variant="outline"
                        className="w-full border-2 border-foreground"
                        onClick={() => void beginVerification()}
                        disabled={verificationBusy}
                      >
                        Try again
                      </Button>
                    )}
                  </>
                )}
              </section>
            )}

            {showChat &&
              verification?.screen === "result" &&
              verification.status === "verified" &&
              me &&
              match.found.kept_with === "finder" && (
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
