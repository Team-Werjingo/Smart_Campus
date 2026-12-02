import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/Logo";
import {
  AiMatchThreadIllustration,
  ClaimKeySealIllustration,
  HandoverCareIllustration,
  SnapNoteIllustration,
} from "@/components/CampusIllustrations";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Smart Campus Lost & Found — AI matches your stuff" },
      {
        name: "description",
        content:
          "Report lost or found items on campus. AI matches photos and descriptions, then connects owners with finders.",
      },
      { property: "og:title", content: "Smart Campus Lost & Found" },
      { property: "og:description", content: "AI-matched lost and found with built-in messaging." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Landing,
});

const steps = [
  {
    illustration: SnapNoteIllustration,
    title: "Snap or describe",
    text: "Finders photograph the item. Owners describe what they lost.",
  },
  {
    illustration: AiMatchThreadIllustration,
    title: "AI matches",
    text: "Photos and descriptions are scored against campus reports.",
  },
  {
    illustration: ClaimKeySealIllustration,
    title: "Claim it",
    text: "Answer ownership questions, then let the finder review your claim.",
  },
  {
    illustration: HandoverCareIllustration,
    title: "Hand it over",
    text: "Once approved, chat to agree a safe handover on campus.",
  },
];

function Landing() {
  return (
    <div className="dossier-page min-h-screen">
      <header className="sticky top-0 z-30 border-b-[1.5px] border-foreground bg-card/95 backdrop-blur">
        <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between gap-4 px-5">
          <Logo />
          <div className="hidden rounded-full border border-foreground/30 bg-background px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground sm:block">
            IBA Karachi · Campus recovery
          </div>
          <Button asChild variant="ink" size="sm" className="shadow-[3px_3px_0_#181412]">
            <Link to="/auth">Sign in</Link>
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-5 pb-20 pt-8 md:pt-14">
        <section className="grid items-center gap-10 lg:grid-cols-12">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="lg:col-span-7"
          >
            <span className="dossier-chip inline-flex items-center gap-2 bg-accent px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.13em]">
              <span className="h-2 w-2 rounded-full bg-success" />
              Campus only · @IBA.EDU.PK
            </span>
            <h1 className="mt-6 max-w-3xl text-6xl font-extrabold leading-[0.9] tracking-[-0.055em] md:text-8xl">
              Lost it?
              <br />
              <span className="text-primary">Someone found it.</span>
            </h1>
            <p className="mt-6 max-w-xl text-base leading-7 text-muted-foreground md:text-lg">
              A campus item can find its way back. Report what you lost or found, review suggested
              matches, and coordinate a handover after the owner is confirmed.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button
                asChild
                variant="hero"
                size="xl"
                className="shadow-[4px_4px_0_#181412] transition-transform hover:-translate-y-0.5"
              >
                <Link to="/auth">
                  Get started <span aria-hidden="true">→</span>
                </Link>
              </Button>
              <Button
                asChild
                variant="outline"
                size="xl"
                className="border-[1.5px] border-foreground bg-card shadow-[3px_3px_0_#181412]"
              >
                <Link to="/auth">Sign in with IBA email</Link>
              </Button>
            </div>
            <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-foreground/20 pt-4 text-xs font-semibold text-muted-foreground">
              <span>IBA student community</span>
              <span aria-hidden="true" className="text-primary">
                ✳
              </span>
              <span>Main &amp; City campuses</span>
              <span aria-hidden="true" className="text-primary">
                ✳
              </span>
              <span>Private until claim approval</span>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, rotate: 2, y: 16 }}
            animate={{ opacity: 1, rotate: 0, y: 0 }}
            transition={{ duration: 0.55, delay: 0.1 }}
            className="relative mx-auto w-full max-w-[520px] lg:col-span-5"
          >
            <div className="absolute -left-3 top-8 h-full w-full rotate-3 rounded-2xl border-[1.5px] border-foreground/60 bg-accent/70" />
            <article className="panel relative rotate-[-1deg] overflow-hidden p-5 md:p-6">
              <div className="flex items-start justify-between gap-4 border-b border-dashed border-foreground/35 pb-4">
                <div>
                  <div className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                    Example match · dossier 01
                  </div>
                  <h2 className="mt-2 text-2xl font-bold">AI match detected</h2>
                </div>
                <span className="rounded-full border-[1.5px] border-foreground bg-accent px-3 py-1 font-mono text-xs font-bold">
                  Example
                </span>
              </div>
              <div className="my-5 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                <ExampleWallet side="Lost report" title="Black leather wallet" />
                <span className="font-mono text-xs font-bold text-primary">↔</span>
                <ExampleWallet side="Found report" title="Dark bifold wallet" found />
              </div>
              <div className="rounded-xl border-[1.5px] border-foreground bg-[#f7f4ed] p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Illustrative confidence score
                  </span>
                  <span className="font-mono text-xl font-bold text-primary">91%</span>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full border border-foreground/30 bg-white">
                  <div className="h-full w-[91%] bg-primary" />
                </div>
                <p className="mt-3 flex items-center gap-2 text-xs font-semibold">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-success text-white">
                    ✓
                  </span>
                  Contact stays private until a claim is approved
                </p>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-dashed border-foreground/35 pt-3 font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                <span>Sample preview · not a live match</span>
                <span>IBA · DR1</span>
              </div>
            </article>
          </motion.div>
        </section>

        <section className="mt-16 md:mt-20">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-primary">
                The return route
              </p>
              <h2 className="mt-2 text-3xl font-bold md:text-4xl">
                Four steps, one campus community.
              </h2>
            </div>
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              IBA · Student recovery guide
            </span>
          </div>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((step, index) => (
              <motion.article
                key={step.title}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.15 + index * 0.08 }}
                className="dossier-ticket flex min-h-64 flex-col p-5"
              >
                <div className="flex items-start justify-between">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                    Step {String(index + 1).padStart(2, "0")}
                  </span>
                  <step.illustration className="h-14 w-14" />
                </div>
                <h3 className="mt-5 text-xl font-bold">{step.title}</h3>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">{step.text}</p>
                <div className="dossier-ticket-footer mt-auto pt-4 font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                  Campus Found · IBA Karachi
                </div>
              </motion.article>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}

function ExampleWallet({
  side,
  title,
  found = false,
}: {
  side: string;
  title: string;
  found?: boolean;
}) {
  return (
    <div className="rounded-xl border-[1.5px] border-foreground bg-[#efe6d9] p-3">
      <div className="flex h-24 items-center justify-center">
        <svg viewBox="0 0 100 80" className="h-full w-full" aria-hidden="true">
          <path
            d={found ? "M22 18h56l-4 51H26l-4-51Z" : "M22 18h56l-4 51H26l-4-51Z"}
            fill={found ? "#332A26" : "#292321"}
            stroke="#181412"
            strokeWidth="3"
          />
          <path
            d="M29 24h42l-2 37H31l-2-37Z"
            fill={found ? "#57443A" : "#3E3430"}
            stroke="#8C152B"
            strokeWidth="2"
          />
          <path d="M39 17c0-7 5-11 11-11s11 4 11 11" fill="none" stroke="#181412" strokeWidth="3" />
          {found ? (
            <path d="M48 38h4v11h-4z" fill="#F59E0B" />
          ) : (
            <circle cx="50" cy="42" r="5" fill="#F59E0B" />
          )}
        </svg>
      </div>
      <div className="mt-2 border-t border-dashed border-foreground/30 pt-2">
        <p className="font-mono text-[9px] font-bold uppercase text-muted-foreground">{side}</p>
        <p className="mt-1 text-xs font-bold">{title}</p>
      </div>
    </div>
  );
}
