import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowRight, Check, Loader2, Sparkles } from "lucide-react";
import { useState } from "react";

import { AuroraBackground } from "@/components/aurora-background";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AFFIRMATION_CATEGORIES } from "@/features/affirmations/affirmation-library";
import type { OnboardingAnswers } from "@/features/onboarding/personalize";
import { useCompleteOnboarding } from "@/features/onboarding/use-profile";
import {
  PRACTICE_LENGTHS,
  PRACTICE_STYLES,
  PRACTICE_TIMES,
} from "@/features/practice/practice-plan";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/onboarding")({
  head: () => ({ meta: [{ title: "Welcome — ManifestAI" }] }),
  component: Onboarding,
});

const TONES = [
  { id: "warm", label: "Warm", hint: "Gentle and encouraging" },
  { id: "direct", label: "Direct", hint: "Plain, no softening" },
  { id: "calm", label: "Calm", hint: "Steady and unhurried" },
] as const;

/**
 * Nine questions now, not six.
 *
 * The three added ones — style, length, time — exist because the daily
 * practice is assembled from them. Without them everyone gets the same
 * five-minute session with all seven steps, which is exactly the generic
 * experience the app is meant to avoid.
 *
 * They sit after the personal questions on purpose. Asking "how long do you
 * have?" before someone has told you what they want makes the app feel like a
 * settings screen; asking it afterwards makes it feel like it's being fitted
 * to them.
 */
/**
 * Three steps, not nine.
 *
 * ## The evidence
 *
 * Six accounts were created in a week from paid traffic. ZERO finished
 * onboarding — not one person ever reached the app. The ads worked, the
 * signup worked, and then every single visitor hit nine screens of questions
 * from a product they had known for ninety seconds, and left.
 *
 * Nine steps is not nine small asks. Each one loses a share of the people on
 * it, and the losses compound; at a fairly ordinary 80% per step, nine steps
 * keeps 13% of the people who start. The observed figure was zero.
 *
 * ## What survived, and why
 *
 * `name` — every screen in the app addresses them by it, and an empty
 * greeting is the first thing a new user sees.
 *
 * `focus` — one tap, and it decides which affirmations and stories get
 * written. Without it the first thing the product does is generic, which is
 * the one thing this app claims not to be.
 *
 * `desire` — their own words. This is the entire product. Everything
 * generated for them is built from this sentence.
 *
 * ## What was cut, and where it went
 *
 * feeling, obstacle, tone, style, length and time are all genuinely useful —
 * and all of them are refinements to an experience the person has not had
 * yet. Asking before the first affirmation exists is asking someone to tune
 * something they cannot hear.
 *
 * None of the data is lost: every one of those fields keeps its existing
 * default in `answers` below, so `useCompleteOnboarding` writes exactly the
 * same shape it always did, and every screen reading those columns is
 * unaffected. They can be asked later, in the app, from someone who now has a
 * reason to care about the answer.
 */
const STEPS = ["name", "focus", "desire"] as const;

function Onboarding() {
  const navigate = useNavigate();
  const complete = useCompleteOnboarding();

  const [stepIndex, setStepIndex] = useState(0);
  const [answers, setAnswers] = useState<OnboardingAnswers>({
    displayName: "",
    focusAreas: [],
    desires: "",
    obstacles: "",
    desiredFeeling: "",
    tone: "warm",
    practiceMinutes: 5,
    practiceStyles: [],
    practiceTimeOfDay: "morning",
  });

  const step = STEPS[stepIndex]!;
  const isLast = stepIndex === STEPS.length - 1;

  // Only name and the desire are load-bearing. Everything else can be skipped —
  // forcing reflection just teaches people to type filler.
  const canAdvance =
    step === "name"
      ? answers.displayName.trim().length > 0
      : step === "focus"
        ? answers.focusAreas.length > 0
        : step === "desire"
          ? answers.desires.trim().length > 0
          : true;

  function toggleStyle(id: string) {
    setAnswers((a) => ({
      ...a,
      practiceStyles: a.practiceStyles.includes(id)
        ? a.practiceStyles.filter((x) => x !== id)
        : [...a.practiceStyles, id],
    }));
  }

  function toggleFocus(id: string) {
    setAnswers((a) => ({
      ...a,
      focusAreas: a.focusAreas.includes(id)
        ? a.focusAreas.filter((x) => x !== id)
        : [...a.focusAreas, id],
    }));
  }

  async function finish() {
    await complete.mutateAsync(answers);
    void navigate({ to: "/app" });
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-5 py-12">
      <AuroraBackground />

      <div className="relative w-full max-w-lg">
        <div className="mb-8 flex items-center justify-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl surface-gradient shadow-glow">
            <Sparkles className="h-4 w-4 text-primary-foreground" />
          </span>
          <span className="font-display text-lg font-semibold">ManifestAI</span>
        </div>

        <div
          className="mb-8 flex gap-1.5"
          role="progressbar"
          aria-valuenow={stepIndex + 1}
          aria-valuemin={1}
          aria-valuemax={STEPS.length}
        >
          {STEPS.map((s, i) => (
            <span
              key={s}
              className={cn(
                "h-1 flex-1 rounded-full transition-colors duration-300",
                i <= stepIndex ? "surface-gradient" : "bg-muted",
              )}
            />
          ))}
        </div>

        <div className="relative min-h-[300px]">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step}
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -24 }}
              transition={{ duration: 0.24, ease: "easeOut" }}
              className="space-y-5"
            >
              {step === "name" && (
                <>
                  <Heading
                    title="First — what should I call you?"
                    hint="Your affirmations will use your name, so it's worth getting right."
                  />
                  <Input
                    autoFocus
                    value={answers.displayName}
                    onChange={(e) => setAnswers({ ...answers, displayName: e.target.value })}
                    placeholder="Your first name"
                    onKeyDown={(e) => e.key === "Enter" && canAdvance && setStepIndex(1)}
                  />
                </>
              )}

              {step === "focus" && (
                <>
                  <Heading
                    title="What matters most right now?"
                    hint="Pick as many as apply. This decides which affirmations you see."
                  />
                  <div className="flex flex-wrap gap-2">
                    {AFFIRMATION_CATEGORIES.map((category) => {
                      const selected = answers.focusAreas.includes(category.id);
                      return (
                        <button
                          key={category.id}
                          type="button"
                          onClick={() => toggleFocus(category.id)}
                          aria-pressed={selected}
                          className={cn(
                            "rounded-2xl border px-4 py-2.5 text-sm font-medium transition-colors",
                            selected
                              ? "border-transparent surface-gradient text-primary-foreground shadow-glow"
                              : "border-border text-muted-foreground hover:bg-accent/50",
                          )}
                        >
                          <span className="mr-1.5">{category.emoji}</span>
                          {category.label}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {step === "desire" && (
                <>
                  <Heading
                    title="What do you want?"
                    hint="One thing. Specific enough that you'd know when you had it."
                  />
                  <Textarea
                    autoFocus
                    rows={3}
                    value={answers.desires}
                    onChange={(e) => setAnswers({ ...answers, desires: e.target.value })}
                    placeholder="A remote job that pays well and leaves me time to write"
                    className="resize-none"
                  />
                </>
              )}

              {/*
                feeling, obstacle, tone, style, length and time used to live
                here as six more screens. They are refinements to an
                experience the person has not had yet — asking before the
                first affirmation exists is asking someone to tune something
                they cannot hear. Their defaults are set in `answers`, so the
                saved profile shape is unchanged and every screen reading
                those columns still works.
              */}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="mt-8 flex items-center justify-between gap-3">
          <Button
            variant="ghost"
            onClick={() => setStepIndex((i) => i - 1)}
            disabled={stepIndex === 0 || complete.isPending}
          >
            <ArrowLeft /> Back
          </Button>

          <span className="text-xs text-muted-foreground">
            {stepIndex + 1} of {STEPS.length}
          </span>

          {isLast ? (
            <Button variant="hero" onClick={finish} disabled={complete.isPending}>
              {complete.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
              Create my affirmations
            </Button>
          ) : (
            <Button
              variant="hero"
              onClick={() => setStepIndex((i) => i + 1)}
              disabled={!canAdvance}
            >
              Continue <ArrowRight />
            </Button>
          )}
        </div>

        {!isLast && !canAdvance && step !== "name" && (
          <p className="mt-3 text-center text-xs text-muted-foreground">
            {step === "focus" ? "Pick at least one." : "This one shapes everything else."}
          </p>
        )}
      </div>
    </div>
  );
}

function Heading({ title, hint }: { title: string; hint: string }) {
  return (
    <div>
      <h1 className="font-display text-2xl font-semibold leading-snug md:text-3xl">{title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{hint}</p>
    </div>
  );
}
