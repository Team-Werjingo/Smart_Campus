import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Building2, MessageCircle, Lock, Hand } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { AppNav, useMe } from "@/components/AppNav";
import { ChatThread } from "@/components/ChatThread";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { MATCHES_PER_ITEM } from "@/lib/campus";
import { loadConversations, shortText, signedUrls, timeAgo, type Conversation } from "@/lib/items";
import { FoundHandIllustration, LostBackpackIllustration } from "@/components/CampusIllustrations";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard — Smart Campus Lost & Found" },
      { name: "description", content: "Your matches, claims and messages." },
      { property: "og:title", content: "Dashboard — Smart Campus Lost & Found" },
      { property: "og:description", content: "Your matches, claims and messages." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Dashboard,
});

type MatchRow = {
  lost_id: string;
  found_id: string;
  score: number;
  lost: { id: string; description: string; user_id: string; status: string } | null;
  found: {
    id: string;
    photo_path: string | null;
    description: string | null;
    found_location: string;
    date_found: string;
    kept_with: string;
  } | null;
};

type PendingOwnershipClaim = {
  lost_id: string;
  found_id: string;
  claimant_name: string;
  lost_description: string | null;
  found_description: string | null;
  created_at: string;
};

type OpenChat = { lostId: string; foundId: string; title: string } | null;

function Dashboard() {
  const { data: me } = useMe();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [chat, setChat] = useState<OpenChat>(null);
  const [privateHints, setPrivateHints] = useState<Record<string, string>>({});
  const [savingHintId, setSavingHintId] = useState<string | null>(null);
  const [dismissedMatches, setDismissedMatches] = useState<string[]>([]);

  async function savePrivateHint(event: React.FormEvent<HTMLFormElement>, foundId: string) {
    event.preventDefault();
    const hint = privateHints[foundId]?.trim() ?? "";
    if (hint.length < 10) {
      toast.error("Add a private clue of at least 10 characters.");
      return;
    }

    setSavingHintId(foundId);
    try {
      const { error } = await supabase.rpc("set_found_item_verification_hint", {
        p_found_id: foundId,
        p_hint: hint,
      });
      if (error) throw error;
      toast.success("Private ownership clue saved.");
      setPrivateHints((current) => ({ ...current, [foundId]: "" }));
    } catch (error) {
      console.error("Could not save private ownership clue", error);
      toast.error(error instanceof Error ? error.message : "Could not save the private clue.");
    } finally {
      setSavingHintId(null);
    }
  }

  function openChat(lostId: string, foundId: string, title: string) {
    setChat({ lostId, foundId, title });
    setSheetOpen(true);
  }
  function openInbox() {
    setChat(null);
    setSheetOpen(true);
  }

  function scrollToSection(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const matchesQ = useQuery({
    queryKey: ["lost-matches", me?.id],
    enabled: !!me,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("score_comparison")
        .select(
          `lost_id, found_id, score,
          lost:lost_items!inner(id, description, user_id, status),
          found:found_items(id, photo_path, description, found_location, date_found, kept_with)`,
        )
        .eq("lost.user_id", me!.id)
        .eq("lost.status", "open")
        .order("score", { ascending: false });
      if (error) throw error;

      const perItem = new Map<string, number>();
      const rows = (data ?? []) as unknown as MatchRow[];
      const top = rows.filter((m) => {
        if (!m.found) return false;
        const n = perItem.get(m.lost_id) ?? 0;
        perItem.set(m.lost_id, n + 1);
        return n < MATCHES_PER_ITEM;
      });
      const urls = await signedUrls(top.map((m) => m.found?.photo_path));
      return top.map((m) => ({
        ...m,
        photo: m.found?.photo_path ? urls[m.found.photo_path] : null,
      }));
    },
  });

  const convsQ = useQuery({
    queryKey: ["conversations", me?.id],
    enabled: !!me,
    queryFn: loadConversations,
  });

  const pendingClaimsQ = useQuery({
    queryKey: ["pending-ownership-claims", me?.id],
    enabled: !!me,
    refetchInterval: 30_000,
    queryFn: async (): Promise<PendingOwnershipClaim[]> => {
      const { data, error } = await supabase.rpc("list_pending_ownership_claims");
      if (error) throw error;
      return (data ?? []) as PendingOwnershipClaim[];
    },
  });

  const reportsQ = useQuery({
    queryKey: ["my-reports", me?.id],
    enabled: !!me,
    queryFn: async () => {
      const [lost, found] = await Promise.all([
        supabase
          .from("lost_items")
          .select("id, description, lost_location, status, created_at")
          .eq("user_id", me!.id)
          .order("created_at", { ascending: false })
          .limit(12),
        supabase
          .from("found_items")
          .select("id, description, found_location, kept_with, status, created_at")
          .eq("user_id", me!.id)
          .order("created_at", { ascending: false })
          .limit(12),
      ]);
      if (lost.error) throw lost.error;
      if (found.error) throw found.error;
      return [
        ...(lost.data ?? []).map((r) => ({
          id: r.id as string,
          type: "lost" as const,
          title: shortText(r.description, 60, "Lost item"),
          place: r.lost_location as string,
          keptWith: null as string | null,
          status: r.status as string,
          created_at: r.created_at as string,
        })),
        ...(found.data ?? []).map((r) => ({
          id: r.id as string,
          type: "found" as const,
          title: shortText(r.description, 60, "Found item"),
          place: r.found_location as string,
          keptWith: r.kept_with as string,
          status: r.status as string,
          created_at: r.created_at as string,
        })),
      ]
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, 12);
    },
  });

  const convs = convsQ.data ?? [];
  const claims = convs.filter(
    (c) => c.found?.user_id === me?.id && c.found?.kept_with === "finder",
  );
  const hasKeptFound = (reportsQ.data ?? []).some(
    (r) => r.type === "found" && r.keptWith === "finder",
  );
  const firstName = me?.full_name?.split(" ")[0];
  const openReports = (reportsQ.data ?? []).filter((report) => report.status === "open");
  const visibleMatches = (matchesQ.data ?? []).filter(
    (match) => !dismissedMatches.includes(`${match.lost_id}-${match.found_id}`),
  );

  function convTitle(c: Conversation) {
    return shortText(c.found?.description, 40, "Found item");
  }

  const chatList = (
    <div className="space-y-2">
      {convs.length === 0 ? (
        <div className="rounded-lg border-2 border-dashed border-foreground p-4 text-sm text-muted-foreground">
          <Lock className="mb-2 h-4 w-4" />
          No messages yet. Claim a match or wait for someone to claim your found item.
        </div>
      ) : (
        convs.map((c) => {
          const mineFound = c.found?.user_id === me?.id;
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => openChat(c.lost_id, c.found_id, convTitle(c))}
              className="flex w-full items-center gap-3 rounded-lg border-2 border-foreground bg-card p-3 text-left transition-transform hover:-translate-y-0.5"
            >
              <MessageCircle className="h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{convTitle(c)}</div>
                <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {mineFound ? "Item you found" : "Item you're claiming"}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {c.last.sender_id === me?.id ? "You: " : ""}
                  {c.last.content}
                </div>
              </div>
            </button>
          );
        })
      )}
    </div>
  );

  return (
    <div className="dossier-page min-h-screen">
      <AppNav
        onInbox={openInbox}
        onClaims={() => scrollToSection("claims-review")}
        pendingClaimsCount={pendingClaimsQ.data?.length ?? 0}
        reportCount={reportsQ.data?.length ?? 0}
        matchCount={visibleMatches.length}
      />
      <main className="mx-auto grid max-w-7xl grid-cols-1 items-start gap-7 px-5 py-8 lg:grid-cols-12">
        <div className="min-w-0 space-y-8 lg:col-span-8">
          <section id="dashboard-section" className="scroll-mt-24">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-primary">
                  IBA campus recovery · student dashboard
                </p>
                <h1 className="mt-2 text-4xl font-extrabold tracking-tight md:text-5xl">
                  Hi{firstName ? `, ${firstName}` : ""}.
                </h1>
                <p className="mt-2 max-w-xl text-sm text-muted-foreground md:text-base">
                  What happened today? Track active reports or log a campus item.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <span className="dossier-chip px-3 py-1.5 font-mono text-[10px] font-bold uppercase">
                  {visibleMatches.length} Active {visibleMatches.length === 1 ? "Match" : "Matches"}
                </span>
                <span className="dossier-chip px-3 py-1.5 font-mono text-[10px] font-bold uppercase">
                  {openReports.length} Open {openReports.length === 1 ? "Report" : "Reports"}
                </span>
              </div>
            </div>
          </section>

          <section aria-label="Create a report" className="grid gap-5 md:grid-cols-2">
            <motion.div whileHover={{ y: -2 }}>
              <Link
                to="/report/lost"
                className="dossier-ticket group flex min-h-56 h-full flex-col justify-between p-5"
              >
                <div className="flex items-start justify-between">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                    Form 01-L
                  </span>
                  <LostBackpackIllustration className="h-16 w-16" />
                </div>
                <div>
                  <h2 className="text-2xl font-bold">Report Lost Item</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Describe what went missing and see suggested matches.
                  </p>
                  <span className="mt-4 inline-flex items-center gap-2 font-semibold text-primary">
                    Start report{" "}
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                  </span>
                </div>
                <div className="dossier-ticket-footer mt-4 pt-3 font-mono text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                  Owner intake · IBA
                </div>
              </Link>
            </motion.div>
            <motion.div whileHover={{ y: -2 }}>
              <Link
                to="/report/found"
                className="dossier-ticket group flex min-h-56 h-full flex-col justify-between p-5"
              >
                <div className="flex items-start justify-between">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                    Form 02-F
                  </span>
                  <FoundHandIllustration className="h-16 w-16" />
                </div>
                <div>
                  <h2 className="text-2xl font-bold">Report Found Item</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Add a photo and details to help its owner find it.
                  </p>
                  <span className="mt-4 inline-flex items-center gap-2 font-semibold text-primary">
                    Start report{" "}
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                  </span>
                </div>
                <div className="dossier-ticket-footer mt-4 pt-3 font-mono text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                  Finder intake · IBA
                </div>
              </Link>
            </motion.div>
          </section>

          <section id="matches-section" className="scroll-mt-24">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] font-bold uppercase tracking-[0.15em] text-primary">
                  Suggested pairings
                </p>
                <h2 className="mt-1 text-2xl font-bold md:text-3xl">Matches for your lost items</h2>
              </div>
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Ranked by combined similarity
              </span>
            </div>
            {matchesQ.isLoading ? (
              <div className="h-40 animate-pulse rounded-xl border-[1.5px] border-foreground bg-muted" />
            ) : visibleMatches.length === 0 ? (
              <div className="panel p-6 text-sm text-muted-foreground">
                No matches yet. When a found item looks like yours, it’ll show up here.
              </div>
            ) : (
              <div className="grid gap-5 md:grid-cols-2">
                {visibleMatches.map((m) => (
                  <motion.article
                    key={`${m.lost_id}-${m.found_id}`}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="panel overflow-hidden"
                  >
                    <div className="relative aspect-[16/10] bg-[#eee8dc]">
                      {m.photo ? (
                        <img
                          src={m.photo}
                          alt={shortText(m.found?.description, 40, "Found item")}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center bg-[linear-gradient(135deg,#eee8dc,#d9cdbb)]">
                          <FoundHandIllustration className="h-20 w-20 opacity-80" />
                        </div>
                      )}
                      <span className="absolute left-3 top-3 rounded-full border-[1.5px] border-foreground bg-white px-3 py-1 font-mono text-[10px] font-bold uppercase shadow-[2px_2px_0_#181412]">
                        {Math.round(Number(m.score) * 100)}% match
                      </span>
                    </div>
                    <div className="space-y-3 border-t-[1.5px] border-foreground p-4">
                      <div>
                        <span className="dossier-chip inline-flex px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider">
                          Suggested match
                        </span>
                        <div className="mt-2 text-xs text-muted-foreground">
                          For your “{shortText(m.lost?.description, 36, "lost item")}”
                        </div>
                        <h3 className="mt-1 text-lg font-bold leading-tight">
                          {shortText(m.found?.description, 60, "Found item")}
                        </h3>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {m.found?.found_location && (
                          <span className="rounded-full border border-foreground/30 bg-muted px-2.5 py-1 text-[11px]">
                            {m.found.found_location}
                          </span>
                        )}
                        {m.found?.date_found && (
                          <span className="rounded-full border border-foreground/30 bg-muted px-2.5 py-1 text-[11px]">
                            Found {timeAgo(m.found.date_found)}
                          </span>
                        )}
                      </div>
                      {m.found?.kept_with === "office" && (
                        <div className="flex items-center gap-2 rounded-lg border border-dashed border-foreground p-2.5 text-xs font-medium">
                          <Building2 className="h-4 w-4 shrink-0" /> At the Lost &amp; Found Office.
                          Go there to collect it.
                        </div>
                      )}
                      <div className="flex gap-2">
                        <Button
                          asChild
                          variant="hero"
                          className="flex-1 shadow-[3px_3px_0_#181412]"
                        >
                          <Link
                            to="/match/$lostId/$foundId"
                            params={{ lostId: m.lost_id, foundId: m.found_id }}
                          >
                            Verify &amp; Claim <ArrowRight />
                          </Link>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          className="border-[1.5px] border-foreground shadow-[2px_2px_0_#181412]"
                          onClick={() => {
                            setDismissedMatches((current) => [
                              ...current,
                              `${m.lost_id}-${m.found_id}`,
                            ]);
                          }}
                        >
                          Not mine
                        </Button>
                      </div>
                    </div>
                  </motion.article>
                ))}
              </div>
            )}
          </section>

          {pendingClaimsQ.isError && (
            <section
              id="claims-review"
              role="alert"
              className="panel scroll-mt-24 p-4 text-sm text-destructive"
            >
              Could not load ownership claims to review. Refresh the page and try again.
            </section>
          )}
          {(pendingClaimsQ.data?.length ?? 0) > 0 && (
            <section id="claims-review" className="scroll-mt-24">
              <div className="mb-4 flex items-end justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.15em] text-primary">
                    Finder review
                  </p>
                  <h2 className="mt-1 text-2xl font-bold">Ownership claims to review</h2>
                </div>
                <span className="dossier-chip px-3 py-1 font-mono text-[10px] font-bold">
                  {pendingClaimsQ.data!.length} pending
                </span>
              </div>
              <div className="panel divide-y divide-dashed divide-foreground/40">
                {pendingClaimsQ.data!.map((claim) => (
                  <div
                    key={`${claim.lost_id}-${claim.found_id}`}
                    className="flex flex-wrap items-center justify-between gap-3 p-4"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold">{claim.claimant_name} claims this item</div>
                      <div className="truncate text-sm text-muted-foreground">
                        {shortText(claim.found_description, 50, "Your found item")}
                        {" · "}
                        Lost report: {shortText(claim.lost_description, 50, "Lost item")}
                      </div>
                      <div className="mt-1 font-mono text-[10px] uppercase text-muted-foreground">
                        {timeAgo(claim.created_at)}
                      </div>
                    </div>
                    <Button asChild variant="ink" size="sm">
                      <Link
                        to="/match/$lostId/$foundId"
                        params={{ lostId: claim.lost_id, foundId: claim.found_id }}
                      >
                        Review claim <ArrowRight />
                      </Link>
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {hasKeptFound && (
            <section>
              <h2 className="mb-4 text-2xl font-bold">Claims on your found items</h2>
              {claims.length === 0 ? (
                <div className="panel p-6 text-sm text-muted-foreground">
                  No one has claimed your found items yet.
                </div>
              ) : (
                <div className="panel divide-y divide-dashed divide-foreground/40">
                  {claims.map((c) => (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => openChat(c.lost_id, c.found_id, convTitle(c))}
                      className="flex w-full items-center justify-between gap-3 p-4 text-left hover:bg-muted"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{convTitle(c)}</div>
                        <div className="truncate text-xs text-muted-foreground">
                          {c.last.content} · {timeAgo(c.last.created_at)}
                        </div>
                      </div>
                      <Badge variant="outline" className="shrink-0 border border-foreground">
                        Open chat
                      </Badge>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          <section id="my-reports" className="scroll-mt-24">
            <div className="mb-4 flex items-end justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] font-bold uppercase tracking-[0.15em] text-primary">
                  Activity log
                </p>
                <h2 className="mt-1 text-2xl font-bold">Your reports</h2>
              </div>
              <span className="font-mono text-[10px] font-bold uppercase text-muted-foreground">
                {reportsQ.data?.length ?? 0} shown
              </span>
            </div>
            {(reportsQ.data ?? []).length === 0 ? (
              <div className="panel p-6 text-sm text-muted-foreground">
                You haven’t reported anything yet.
              </div>
            ) : (
              <div className="panel divide-y divide-dashed divide-foreground/40">
                {reportsQ.data!.map((r) => (
                  <div key={`${r.type}-${r.id}`} className="space-y-3 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={`rounded-full border border-foreground px-2.5 py-1 font-mono text-[9px] font-bold uppercase ${r.type === "lost" ? "bg-primary text-primary-foreground" : "bg-accent"}`}
                        >
                          {r.type}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate font-semibold">{r.title}</div>
                          <div className="flex items-center gap-1 text-xs text-muted-foreground">
                            {r.place} · {timeAgo(r.created_at)}
                            {r.keptWith === "finder" && <Hand className="h-3 w-3" />}
                          </div>
                        </div>
                      </div>
                      <Badge
                        variant="outline"
                        className="shrink-0 border border-foreground capitalize"
                      >
                        {r.status}
                      </Badge>
                    </div>
                    {r.type === "found" && r.keptWith === "finder" && (
                      <details className="rounded-lg border border-foreground p-3">
                        <summary className="cursor-pointer text-sm font-semibold">
                          Add or update private ownership clue
                        </summary>
                        <form
                          onSubmit={(event) => void savePrivateHint(event, r.id)}
                          className="mt-3 space-y-2"
                        >
                          <label
                            htmlFor={`private-hint-${r.id}`}
                            className="text-xs text-muted-foreground"
                          >
                            Hidden from claimants; used to create ownership questions.
                          </label>
                          <textarea
                            id={`private-hint-${r.id}`}
                            required
                            minLength={10}
                            maxLength={500}
                            value={privateHints[r.id] ?? ""}
                            onChange={(event) =>
                              setPrivateHints((current) => ({
                                ...current,
                                [r.id]: event.target.value,
                              }))
                            }
                            className="min-h-20 w-full rounded-md border border-foreground bg-background p-2 text-sm"
                            placeholder="Describe a distinctive detail only the owner is likely to know."
                          />
                          <Button type="submit" size="sm" disabled={savingHintId === r.id}>
                            {savingHintId === r.id ? "Saving…" : "Save private clue"}
                          </Button>
                        </form>
                      </details>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-6 lg:sticky lg:top-24 lg:col-span-4">
          <section className="panel p-4">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <p className="font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-primary">
                  Private correspondence
                </p>
                <h2 className="mt-1 text-xl font-bold">Messages</h2>
              </div>
              <MessageCircle className="h-5 w-5" />
            </div>
            {chatList}
          </section>

          <section className="rounded-2xl border-[1.5px] border-foreground bg-[#fff8e8] p-4 shadow-[3px_3px_0_#181412]">
            <div className="flex items-start gap-3">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <h3 className="font-bold">DR1 privacy gate</h3>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  Claims are reviewed by the finder. Private chat becomes available only after
                  approval.
                </p>
              </div>
            </div>
          </section>

          <section className="panel p-4">
            <div className="mb-3 flex items-end justify-between gap-2">
              <div>
                <p className="font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-primary">
                  Quick status
                </p>
                <h2 className="mt-1 text-xl font-bold">My open reports</h2>
              </div>
              <a href="#my-reports" className="text-xs font-semibold text-primary hover:underline">
                All reports
              </a>
            </div>
            {openReports.length === 0 ? (
              <p className="text-sm text-muted-foreground">No open reports right now.</p>
            ) : (
              <ul className="space-y-2">
                {openReports.slice(0, 4).map((report) => (
                  <li
                    key={`${report.type}-${report.id}`}
                    className="flex items-center gap-2 border-t border-dashed border-foreground/30 pt-2"
                  >
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[9px] font-bold uppercase ${report.type === "lost" ? "bg-primary text-primary-foreground" : "bg-accent"}`}
                    >
                      {report.type}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold">
                      {report.title}
                    </span>
                    <span className="font-mono text-[9px] text-muted-foreground">
                      {timeAgo(report.created_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </main>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent className="flex flex-col border-l-2 border-foreground">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              {chat && (
                <button
                  type="button"
                  onClick={() => setChat(null)}
                  aria-label="Back to inbox"
                  className="rounded-md border-2 border-foreground p-1"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
              )}
              <span className="truncate">{chat ? chat.title : "Inbox"}</span>
            </SheetTitle>
          </SheetHeader>
          {chat && me ? (
            <ChatThread meId={me.id} lostId={chat.lostId} foundId={chat.foundId} />
          ) : (
            <div className="mt-4 overflow-y-auto">{chatList}</div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
