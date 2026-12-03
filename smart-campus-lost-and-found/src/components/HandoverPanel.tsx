import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Loader2, MapPin, Star } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const locations = ["Student Affairs Office", "Library entrance", "Cafeteria"] as const;

type Handover = {
  lost_id: string;
  found_id: string;
  proposer_id: string;
  location: (typeof locations)[number];
  handover_date: string;
  handover_time: string;
  status: "proposed" | "accepted" | "declined" | "completed";
  owner_confirmed_at: string | null;
  finder_confirmed_at: string | null;
  my_rating: number | null;
  my_comment: string | null;
  created_at: string;
};

function localDateString() {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
}

function formatHandoverTime(date: string, time: string) {
  return new Date(`${date}T${time}`).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function mutationErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message;
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return fallback;
}

export function HandoverPanel({
  lostId,
  foundId,
  isFinder,
  onCompleted,
}: {
  lostId: string;
  foundId: string;
  isFinder: boolean;
  onCompleted: () => void;
}) {
  const queryClient = useQueryClient();
  const [location, setLocation] = useState<(typeof locations)[number]>(locations[0]);
  const [date, setDate] = useState(localDateString);
  const [time, setTime] = useState("12:00");
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const queryKey = ["item-handover", lostId, foundId];

  const handoverQuery = useQuery({
    queryKey,
    queryFn: async (): Promise<Handover | null> => {
      const { data, error } = await supabase.rpc("get_item_handover", {
        p_lost_id: lostId,
        p_found_id: foundId,
      });
      if (error) throw error;
      return ((data ?? [])[0] as Handover | undefined) ?? null;
    },
  });

  useEffect(() => {
    if (handoverQuery.data?.status !== "completed") return;
    setRating(handoverQuery.data.my_rating);
    setComment(handoverQuery.data.my_comment ?? "");
  }, [handoverQuery.data]);

  useEffect(() => {
    const channel = supabase
      .channel(`handover-${lostId}-${foundId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "item_handovers",
          filter: `lost_id=eq.${lostId}`,
        },
        (payload) => {
          if ((payload.new as { found_id?: string }).found_id !== foundId) return;
          queryClient.invalidateQueries({ queryKey: ["item-handover", lostId, foundId] });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [foundId, lostId, queryClient]);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey }),
      queryClient.invalidateQueries({ queryKey: ["handover-notifications"] }),
    ]);
  const proposal = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("propose_item_handover", {
        p_lost_id: lostId,
        p_found_id: foundId,
        p_location: location,
        p_handover_date: date,
        p_handover_time: time,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Handover proposal sent.");
      await refresh();
    },
    onError: (error) => {
      console.error("Could not propose a handover", error);
      toast.error(mutationErrorMessage(error, "Could not propose a handover."));
    },
  });

  const respond = useMutation({
    mutationFn: async (accept: boolean) => {
      const { error } = await supabase.rpc("respond_to_item_handover", {
        p_lost_id: lostId,
        p_found_id: foundId,
        p_accept: accept,
      });
      if (error) throw error;
    },
    onSuccess: async (_, accept) => {
      toast.success(
        accept ? "Handover time accepted." : "Proposal declined. You can suggest another time.",
      );
      await refresh();
    },
    onError: (error) => {
      console.error("Could not respond to the handover proposal", error);
      toast.error(mutationErrorMessage(error, "Could not respond to the proposal."));
    },
  });

  const confirm = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc("confirm_item_handover", {
        p_lost_id: lostId,
        p_found_id: foundId,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: async (status) => {
      if (status === "completed") {
        toast.success("Both parties confirmed. This case is now closed.");
        onCompleted();
      } else {
        toast.success("Your confirmation is saved. Waiting for the other person.");
      }
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: ["lost-matches"] }),
        queryClient.invalidateQueries({ queryKey: ["my-reports"] }),
        queryClient.invalidateQueries({ queryKey: ["conversations"] }),
      ]);
    },
    onError: (error) => {
      console.error("Could not confirm the handover", error);
      toast.error(mutationErrorMessage(error, "Could not confirm the handover."));
    },
  });

  const feedback = useMutation({
    mutationFn: async () => {
      if (rating === null) throw new Error("Choose a rating from 1 to 5.");
      const { error } = await supabase.rpc("submit_handover_feedback", {
        p_lost_id: lostId,
        p_found_id: foundId,
        p_rating: rating,
        p_comment: comment.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Thanks for rating the handover.");
      await refresh();
    },
    onError: (error) => {
      console.error("Could not submit handover feedback", error);
      toast.error(mutationErrorMessage(error, "Could not submit feedback."));
    },
  });

  const handover = handoverQuery.data;
  const isAwaitingResponse = handover?.status === "proposed";
  const myConfirmation = isFinder ? handover?.finder_confirmed_at : handover?.owner_confirmed_at;

  return (
    <section className="panel space-y-4 p-5">
      <div>
        <h2 className="text-2xl font-bold">Arrange handover</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          The finder proposes a public campus location, date, and time. The owner is notified and
          can accept or decline.
        </p>
      </div>

      {handoverQuery.isLoading ? (
        <div className="h-16 animate-pulse rounded-lg border border-foreground bg-muted" />
      ) : handoverQuery.isError ? (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-destructive p-3 text-sm text-destructive"
        >
          <p>Could not load handover details.</p>
          <p>
            {handoverQuery.error instanceof Error
              ? handoverQuery.error.message
              : "The request failed unexpectedly."}
          </p>
          <p className="text-muted-foreground">
            If the error says the function does not exist, run{" "}
            <code>supabase/handover-workflow.sql</code> in the Supabase SQL Editor after{" "}
            <code>ownership-verification.sql</code>.
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={handoverQuery.isFetching}
            onClick={() => void handoverQuery.refetch()}
          >
            {handoverQuery.isFetching && <Loader2 className="animate-spin" />}
            Retry
          </Button>
        </div>
      ) : handover?.status === "completed" ? (
        <div className="space-y-4">
          <div className="rounded-lg border border-[#2D6A4F] bg-[#2D6A4F]/10 p-4">
            <p className="flex items-center gap-2 font-semibold text-[#2D6A4F]">
              <Check className="h-5 w-5" /> Both reports are Returned · case closed
            </p>
            <p className="mt-2 text-sm">
              {handover.location} ·{" "}
              {formatHandoverTime(handover.handover_date, handover.handover_time)}
            </p>
          </div>
          <div className="space-y-3 rounded-lg border border-foreground p-4">
            <h3 className="text-lg font-bold">Rate this handover</h3>
            {handover.my_rating ? (
              <p className="text-sm text-muted-foreground">
                Your rating: {handover.my_rating}/5
                {handover.my_comment ? ` · ${handover.my_comment}` : ""}
              </p>
            ) : null}
            <div className="flex gap-2" role="group" aria-label="Handover rating">
              {[1, 2, 3, 4, 5].map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-label={`${value} star${value === 1 ? "" : "s"}`}
                  aria-pressed={rating === value}
                  onClick={() => setRating(value)}
                  className={`flex h-10 w-10 items-center justify-center rounded-full border border-foreground ${
                    rating === value ? "bg-accent" : "bg-card hover:bg-muted"
                  }`}
                >
                  <Star
                    className={`h-4 w-4 ${rating !== null && value <= rating ? "fill-primary text-primary" : ""}`}
                  />
                </button>
              ))}
            </div>
            <Input
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              maxLength={1000}
              placeholder="Comment (optional)"
              className="border border-foreground"
            />
            <Button
              type="button"
              variant="ink"
              disabled={feedback.isPending || rating === null}
              onClick={() => feedback.mutate()}
            >
              {feedback.isPending && <Loader2 className="animate-spin" />}
              {handover.my_rating ? "Update feedback" : "Submit feedback"}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {handover && (
            <div className="space-y-3 rounded-lg border border-foreground bg-muted/50 p-4">
              <p className="flex items-center gap-2 font-semibold">
                <MapPin className="h-4 w-4" /> Proposed handover
              </p>
              <p className="text-sm">
                {handover.location} ·{" "}
                {formatHandoverTime(handover.handover_date, handover.handover_time)}
              </p>
              {isAwaitingResponse ? (
                isFinder ? (
                  <p className="text-sm text-muted-foreground">
                    Your proposal was sent. The owner will be notified and can accept or decline.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="ink"
                      disabled={respond.isPending}
                      onClick={() => respond.mutate(true)}
                    >
                      Accept time
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={respond.isPending}
                      onClick={() => respond.mutate(false)}
                    >
                      Decline
                    </Button>
                  </div>
                )
              ) : handover.status === "accepted" ? (
                <div className="space-y-3">
                  <p className="text-sm font-medium text-[#2D6A4F]">
                    Both parties accepted this plan.
                  </p>
                  <div className="grid gap-2 text-sm sm:grid-cols-2">
                    <p>Owner: {handover.owner_confirmed_at ? "Confirmed" : "Waiting"}</p>
                    <p>Finder: {handover.finder_confirmed_at ? "Confirmed" : "Waiting"}</p>
                  </div>
                  <Button
                    type="button"
                    variant="ink"
                    disabled={confirm.isPending || !!myConfirmation}
                    onClick={() => confirm.mutate()}
                  >
                    {confirm.isPending && <Loader2 className="animate-spin" />}
                    {myConfirmation
                      ? `You confirmed · waiting for ${isFinder ? "owner" : "finder"}`
                      : isFinder
                        ? "Finder: I handed it over"
                        : "Owner: I got my item"}
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {isFinder
                    ? "The owner declined your proposal. You can suggest another time."
                    : "You declined the proposal. The finder can suggest another time."}
                </p>
              )}
            </div>
          )}

          {isFinder && (!handover || handover.status === "declined") ? (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                proposal.mutate();
              }}
            >
              <h3 className="font-semibold">
                {handover ? "Propose an alternative" : "Propose a handover"}
              </h3>
              <label className="block space-y-1 text-sm">
                <span>Public meeting place</span>
                <select
                  value={location}
                  onChange={(event) => {
                    const selected = locations.find((option) => option === event.target.value);
                    if (selected) setLocation(selected);
                  }}
                  className="h-10 w-full rounded-md border border-foreground bg-background px-3"
                >
                  {locations.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1 text-sm">
                  <span>Date</span>
                  <Input
                    type="date"
                    min={localDateString()}
                    required
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                    className="border border-foreground"
                  />
                </label>
                <label className="block space-y-1 text-sm">
                  <span>Time</span>
                  <Input
                    type="time"
                    required
                    value={time}
                    onChange={(event) => setTime(event.target.value)}
                    className="border border-foreground"
                  />
                </label>
              </div>
              <Button type="submit" variant="ink" disabled={proposal.isPending}>
                {proposal.isPending && <Loader2 className="animate-spin" />}
                Propose handover
              </Button>
            </form>
          ) : !handover && !isFinder ? (
            <p className="rounded-lg border border-dashed border-foreground p-4 text-sm text-muted-foreground">
              Waiting for the finder to propose a handover. You’ll receive a dashboard notification
              when they do.
            </p>
          ) : null}

          {handover?.status === "accepted" && (
            <p className="text-xs text-muted-foreground">
              If plans change, either person can propose an alternative; both will need to accept it
              again.
            </p>
          )}
        </>
      )}
    </section>
  );
}
