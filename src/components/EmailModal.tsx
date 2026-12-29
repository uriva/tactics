import { useState } from "react";
import { ArrowLeft, KeyRound, Mail, X } from "lucide-react";

interface EmailModalProps {
  open: boolean;
  onClose: () => void;
  onRequestCode: (email: string) => Promise<void>;
  onVerifyCode: (
    email: string,
    code: string,
    displayName?: string,
  ) => Promise<void>;
}

export function EmailModal({
  open,
  onClose,
  onRequestCode,
  onVerifyCode,
}: EmailModalProps) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleClose = () => {
    setStep("email");
    setCode("");
    setError(null);
    onClose();
  };

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await onRequestCode(email.trim());
      setStep("code");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not send verification code",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await onVerifyCode(
        email.trim(),
        code.trim(),
        displayName.trim() || undefined,
      );
      handleClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid verification code");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4">
      <div className="w-full max-w-sm rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-6 shadow-2xl space-y-5 animate-msg">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold tracking-tight text-[#0a0a0a] dark:text-white">
              {step === "email" ? "Keep your ships" : "Enter verification code"}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
              {step === "email"
                ? "You're in guest mode. Verify your email with a one-time code to save your fleet's SafeScript, record ranked ELO matches, and load it from any device."
                : `We sent a 6-digit verification code to ${email.trim()}.`}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="p-1.5 rounded-full text-neutral-400 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {step === "email" ? (
          <form onSubmit={handleRequestCode} className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                Email
              </label>
              <input
                type="email"
                required
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@domain.com"
                className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0a0a0a] text-sm outline-none focus:border-black dark:focus:border-white transition-colors"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                Commander handle <span className="text-neutral-400">(optional)</span>
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="uri"
                maxLength={32}
                className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0a0a0a] text-sm outline-none focus:border-black dark:focus:border-white transition-colors"
              />
            </div>

            {error && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-[#0a0a0a] dark:hover:bg-neutral-200 text-sm font-medium transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Mail className="w-4 h-4" />
              <span>{loading ? "Sending code..." : "Send verification code"}</span>
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyCode} className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                6-digit code
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                autoFocus
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456"
                className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0a0a0a] text-sm font-mono tracking-widest text-center outline-none focus:border-black dark:focus:border-white transition-colors"
              />
            </div>

            {error && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
            )}

            <button
              type="submit"
              disabled={loading || code.length !== 6}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-[#0a0a0a] dark:hover:bg-neutral-200 text-sm font-medium transition-colors disabled:opacity-50 cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              <span>{loading ? "Verifying..." : "Verify & save fleet"}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStep("email");
                setCode("");
                setError(null);
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 text-xs text-neutral-500 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Use a different email</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
