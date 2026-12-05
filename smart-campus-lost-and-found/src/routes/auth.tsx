import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CircleCheck, Loader2, MailCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Logo } from "@/components/Logo";
import { CAMPUS_EMAIL_DOMAINS, isCampusEmail } from "@/lib/campus";

function getAuthRedirectUrl(path: string) {
  return new URL(path, window.location.origin).toString();
}

function getErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message;
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return fallback;
}

function AuthSuccessDialog({
  open,
  onOpenChange,
  title,
  description,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm gap-4 border-2 border-[#1C1917] bg-white p-7 shadow-[5px_5px_0_#1C1917]">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#22c55e]">
          <CircleCheck className="h-9 w-9 fill-[#22c55e] text-white" strokeWidth={2.5} />
        </div>
        <DialogHeader className="items-center text-center">
          <DialogTitle className="font-display text-xl font-bold">{title}</DialogTitle>
          <DialogDescription className="text-sm leading-5 text-[#292321]">
            {description}
          </DialogDescription>
        </DialogHeader>
        <Button
          variant="hero"
          size="lg"
          className="w-full shadow-[3px_3px_0_#1C1917]"
          onClick={() => onOpenChange(false)}
        >
          Okay
        </Button>
      </DialogContent>
    </Dialog>
  );
}

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in — Smart Campus Lost & Found" },
      { name: "description", content: "Sign in or create your campus account to report and recover lost items." },
      { property: "og:title", content: "Sign in — Smart Campus Lost & Found" },
      { property: "og:description", content: "Create your campus account with email verification." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [busy, setBusy] = useState(false);
  const [verificationLinkOpen, setVerificationLinkOpen] = useState(false);
  const [passwordResetSentOpen, setPasswordResetSentOpen] = useState(false);
  const [verifiedOpen, setVerifiedOpen] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotError, setForgotError] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  useEffect(() => {
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const queryParams = new URLSearchParams(window.location.search);
    const isRecovery =
      queryParams.get("flow") === "recovery" ||
      hashParams.get("type") === "recovery" ||
      queryParams.get("type") === "recovery" ||
      queryParams.has("code");
    const isVerified = queryParams.get("verified") === "1";

    if (isRecovery) {
      setResetOpen(true);
      return;
    }

    if (isVerified) {
      supabase.auth.getSession().then(({ data }) => {
        if (data.session) setVerifiedOpen(true);
      });
      return;
    }

    supabase.auth.getUser().then(({ data }) => {
      if (data.user) navigate({ to: "/dashboard", replace: true });
    });

    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") setResetOpen(true);
    });
    return () => data.subscription.unsubscribe();
  }, [navigate]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!isCampusEmail(email)) {
      toast.error(`Please use an @${CAMPUS_EMAIL_DOMAINS[0]} or @${CAMPUS_EMAIL_DOMAINS[1]} email`);
      return;
    }
    setBusy(true);
    try {
      if (mode === "signup") {
        const { error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: getAuthRedirectUrl("/auth?verified=1"),
            data: { full_name: fullName.trim() },
          },
        });
        if (error) throw error;
        setVerificationLinkOpen(true);
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) {
          if (error.message.toLowerCase().includes("confirm")) {
            await supabase.auth.resend({ type: "signup", email: email.trim() });
            setVerificationLinkOpen(true);
            return;
          }
          throw error;
        }
        const { error: bootstrapError } = await supabase.functions.invoke("admin-bootstrap");
        if (bootstrapError) {
          console.error("Could not check the configured superadmin account:", bootstrapError);
        }
        navigate({ to: "/dashboard", replace: true });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  async function sendPasswordReset(e: React.FormEvent) {
    e.preventDefault();
    if (!isCampusEmail(email)) {
      setForgotError(`Please use an @${CAMPUS_EMAIL_DOMAINS[0]} or @${CAMPUS_EMAIL_DOMAINS[1]} email`);
      return;
    }
    setForgotError("");
    setBusy(true);
    try {
      const normalizedEmail = email.trim().toLowerCase();
      const { data: accountData, error: accountError } = await supabase.rpc("account_exists_by_email", {
        p_email: normalizedEmail,
      });
      if (accountError) throw accountError;
      if (!accountData) {
        setForgotError("Account does not exist.");
        return;
      }
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: getAuthRedirectUrl("/auth?flow=recovery"),
      });
      if (error) throw error;
      setForgotOpen(false);
      setPasswordResetSentOpen(true);
    } catch (error) {
      setForgotError(getErrorMessage(error, "Could not send reset email"));
    } finally {
      setBusy(false);
    }
  }

  async function saveNewPassword(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword.length < 8) {
      toast.error("Password must be at least 8 characters");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("Passwords do not match");
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      await supabase.auth.signOut();
      toast.success("Password updated. Please sign in.");
      setResetOpen(false);
      setNewPassword("");
      setConfirmPassword("");
      window.history.replaceState({}, "", "/auth");
      setMode("signin");
      window.setTimeout(() => {
        window.close();
        window.location.replace("about:blank");
      }, 700);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update password");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col grid-paper">
      <header className="mx-auto w-full max-w-6xl px-5 py-5"><Logo /></header>
      <main className="flex flex-1 items-center justify-center px-5 pb-16">
        <div className="panel w-full max-w-md p-7">
          <img
            src="/iba-logo.png"
            alt="Institute of Business Administration"
            className="mx-auto mb-5 h-auto w-full max-w-[240px] object-contain"
          />
          <div className="mb-6 grid grid-cols-2 gap-1 rounded-lg border-2 border-foreground p-1">
            {(["signin", "signup"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`rounded-md py-2 text-sm font-semibold transition-colors ${mode === m ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
              >
                {m === "signin" ? "Sign in" : "Create account"}
              </button>
            ))}
          </div>
          <h1 className="text-2xl font-bold">{mode === "signin" ? "Welcome back" : "Join your campus"}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Use your @iba.edu.pk or @khi.iba.edu.pk email.
          </p>
          <form onSubmit={submit} className="mt-6 space-y-4">
            {mode === "signup" && (
              <div className="space-y-1.5">
                <Label htmlFor="name">Full name</Label>
                <Input id="name" required value={fullName} onChange={(e) => setFullName(e.target.value)} className="border-2" />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="email">Campus email</Label>
              <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="border-2" placeholder="you@iba.edu.pk" />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                {mode === "signin" && (
                  <button
                    type="button"
                    onClick={() => setForgotOpen(true)}
                    className="cursor-pointer text-sm font-semibold text-primary underline underline-offset-4 transition-colors hover:text-primary/75 focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <Input id="password" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className="border-2" />
            </div>
            <Button type="submit" variant="hero" size="xl" className="w-full" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              {mode === "signin" ? "Sign in" : "Create account"}
            </Button>
          </form>
        </div>
      </main>

      <Dialog open={forgotOpen} onOpenChange={(open) => {
        setForgotOpen(open);
        if (!open) setForgotError("");
      }}>
        <DialogContent className="border-2 border-foreground">
          <DialogHeader>
            <DialogTitle>Reset your password</DialogTitle>
            <DialogDescription>Enter your IBA campus email and we will send you a password reset link.</DialogDescription>
          </DialogHeader>
          <form onSubmit={sendPasswordReset} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="forgot-email">Campus email</Label>
              <Input id="forgot-email" type="email" required value={email} onChange={(e) => {
                setEmail(e.target.value);
                if (forgotError) setForgotError("");
              }} placeholder="you@iba.edu.pk" className="border-2" />
            </div>
            {forgotError && (
              <div role="alert" className="rounded-md border border-destructive bg-destructive/10 px-3 py-2 text-sm font-semibold text-destructive">
                {forgotError}
              </div>
            )}
            <Button type="submit" variant="hero" size="lg" className="w-full" disabled={busy || !email.trim()}>
              {busy && <Loader2 className="animate-spin" />} Send reset link
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={resetOpen} onOpenChange={() => {}}>
        <DialogContent className="border-2 border-foreground" onEscapeKeyDown={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>Create a new password</DialogTitle>
            <DialogDescription>Enter a new password for your campus account.</DialogDescription>
          </DialogHeader>
          <form onSubmit={saveNewPassword} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="new-password">New password</Label>
              <Input id="new-password" type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="border-2" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm-password">Confirm password</Label>
              <Input id="confirm-password" type="password" required minLength={8} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="border-2" />
            </div>
            <Button type="submit" variant="hero" size="lg" className="w-full" disabled={busy || newPassword.length < 8 || confirmPassword.length < 8}>
              {busy && <Loader2 className="animate-spin" />} Update password
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      <AuthSuccessDialog
        open={verificationLinkOpen}
        onOpenChange={setVerificationLinkOpen}
        title="Verification Email Sent!"
        description={`A verification email has been sent to ${email.trim()}. Please check your inbox and verify your account to proceed.`}
      />

      <AuthSuccessDialog
        open={passwordResetSentOpen}
        onOpenChange={setPasswordResetSentOpen}
        title="Password Reset Link Sent"
        description={`A password reset link has been successfully sent to ${email.trim()}. Please check your inbox and follow the instructions to reset your password.`}
      />

      <Dialog open={verifiedOpen} onOpenChange={setVerifiedOpen}>
        <DialogContent className="border-2 border-foreground">
          <DialogHeader>
            <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-lg border-2 border-foreground bg-accent"><MailCheck className="h-5 w-5" /></div>
            <DialogTitle>Email verified</DialogTitle>
            <DialogDescription>Your campus account has been activated successfully.</DialogDescription>
          </DialogHeader>
          <Button variant="hero" size="lg" className="w-full" onClick={() => {
            setVerifiedOpen(false);
            window.history.replaceState({}, "", "/auth");
            navigate({ to: "/dashboard", replace: true });
          }}>
            Continue
          </Button>
        </DialogContent>
      </Dialog>

    </div>
  );
}
