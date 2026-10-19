/**
 * The lifetime offer, shown once, after the product has proved itself.
 *
 * ## When it appears, and why not sooner
 *
 * Not on arrival. A paywall shown to somebody who has seen nothing is a price
 * tag on an unknown object, and the honest answer to it is always no. This
 * waits until they are on the dashboard with affirmations already written —
 * the first moment the thing being sold has a demonstrated value.
 *
 * There is also a short delay after mount. Appearing the instant the screen
 * draws reads as an ad that was waiting for them; appearing a few seconds in,
 * after they have looked at their own affirmations, reads as an offer about
 * the thing they are currently holding.
 *
 * ## Once, and never again
 *
 * Stored in localStorage, so it survives reloads and does not reappear on
 * every visit. A modal that returns is the fastest way to make somebody
 * uninstall an app — and the people most likely to buy are the ones who open
 * it most often, which is exactly who a repeating popup punishes.
 *
 * If they dismiss it, the offer still lives permanently on the upgrade screen.
 * Nothing is lost by letting them say no here.
 *
 * ## The honesty constraint
 *
 * No countdown and no invented scarcity. The UK (CPUTRs) and Australia (ACL
 * s18) both treat a fabricated deadline as misleading conduct, and those are
 * the markets this sells into. "Early-supporter offer" is true for as long as
 * withdrawing the lifetime price remains the plan — which is the only claim
 * made here.
 */

import { useEffect, useState } from "react";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useSubscription } from "@/features/billing/use-subscription";
import { supabase } from "@/integrations/supabase/client";

const SEEN_KEY = "manifest_lifetime_prompt_seen";

/**
 * How many lifetime passes exist in total.
 *
 * A real cap, not a decoration. Lifetime access on a product with per-listen
 * costs is a permanent liability, so limiting it is sound business as well as
 * the thing that makes the scarcity true. When the count reaches this, stop
 * selling them — the claim is only honest while that remains the plan.
 */
const TOTAL_SEATS = 100;

/** Long enough to read your own affirmations first, short enough to be seen. */
const DELAY_MS = 6000;

export function LifetimePrompt({ checkoutUrl }: { checkoutUrl: string }) {
  const { tier, isPending } = useSubscription();
  const [open, setOpen] = useState(false);
  const [claimed, setClaimed] = useState<number | null>(null);

  /**
   * The real count, read from the database.
   *
   * Null until it arrives, and the line is simply not rendered until then —
   * showing a placeholder number for even a moment would be showing a number
   * that is not true.
   */
  useEffect(() => {
    let live = true;
    // Cast because `types.ts` is generated and does not yet know about this
    // function. Regenerating types would fix it properly; this keeps the
    // change to one file while the migration is still being deployed.
    const rpc = supabase.rpc as unknown as (
      name: string,
    ) => Promise<{ data: unknown; error: unknown }>;

    void rpc("lifetime_seats_claimed").then(({ data, error }) => {
      if (!live || error || typeof data !== "number") return;
      setClaimed(data);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    // Paying customers must never see this. Selling someone something they
    // already own is the single most irritating thing an app can do.
    if (isPending || tier !== "free") return;

    try {
      if (window.localStorage.getItem(SEEN_KEY)) return;
    } catch {
      // Storage blocked. Showing once this session is better than never.
    }

    const timer = window.setTimeout(() => setOpen(true), DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [isPending, tier]);

  function dismiss() {
    setOpen(false);
    try {
      window.localStorage.setItem(SEEN_KEY, "1");
    } catch {
      // Nothing to do — it will show once more next session at worst.
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lifetime-prompt-title"
      onClick={dismiss}
    >
      <div
        className="w-full max-w-sm rounded-3xl bg-background p-7 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <p className="text-[11px] uppercase tracking-[0.22em] text-primary">
            Early-supporter offer
          </p>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Close"
            className="-mr-1 -mt-1 rounded-lg p-1 text-muted-foreground transition hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <h2 id="lifetime-prompt-title" className="mt-3 font-display text-2xl leading-snug">
          Keep all of this, for life.
        </h2>

        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          One payment of $79.99 — no subscription, nothing to cancel. When early access ends this
          becomes subscription-only, and everyone who bought before then keeps theirs permanently.
        </p>

        {/*
          Rendered only once the real number has arrived. A placeholder here
          would be a false claim for however long the request takes.
        */}
        {claimed !== null && claimed < TOTAL_SEATS ? (
          <p className="mt-4 text-sm font-medium text-primary">
            {TOTAL_SEATS - claimed} of {TOTAL_SEATS} lifetime passes left
          </p>
        ) : null}

        <ul className="mt-5 space-y-2 text-sm">
          <li>Unlimited affirmations and stories, written from your words</li>
          <li>Every sleep session, meditation and frequency</li>
          <li>Every future update, included</li>
        </ul>

        <Button asChild size="lg" className="mt-6 h-12 w-full rounded-full">
          <a href={checkoutUrl}>Get lifetime access — $79.99</a>
        </Button>

        <button
          type="button"
          onClick={dismiss}
          className="mt-3 w-full text-center text-xs text-muted-foreground transition hover:text-foreground"
        >
          Not now
        </button>
      </div>
    </div>
  );
}
