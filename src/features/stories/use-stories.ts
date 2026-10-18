import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useUserId } from "@/hooks/use-session-user";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

import { PaywallError, rethrowIfPaywalled } from "@/features/billing/paywall-error";

import { coverImage, themeFor } from "./imagery";

export type Desire = Database["public"]["Tables"]["desires"]["Row"];
export type Story = Database["public"]["Tables"]["moments"]["Row"];

export const storyKeys = {
  desires: ["desires"] as const,
  stories: ["stories"] as const,
  story: (id: string) => ["stories", id] as const,
};

/**
 * How often the feed rewrites itself.
 *
 * Was 4 hours, copied from Stella's refresh countdown. Stella can afford it;
 * this account could not. Six refreshes a day times six stories times every
 * active dream is how 240 stories got written in one day for one person, and
 * how an OpenAI balance disappears without anyone doing anything unusual.
 *
 * Once a day is what a daily practice actually needs. Nobody reads forty
 * stories before lunch, and the "Refresh" button is still there for anyone who
 * wants new ones sooner.
 */
export const REFRESH_HOURS = 24;

export function nextRefreshAt(from = new Date()): Date {
  const next = new Date(from);
  const block = Math.floor(from.getHours() / REFRESH_HOURS) + 1;
  next.setHours(block * REFRESH_HOURS, 0, 0, 0);
  return next;
}

/**
 * The trending strip. These are the front door — most people tap one rather
 * than type, so they have to be specific and a bit bold. Vague suggestions
 * ("be happier") produce vague stories.
 *
 * Deliberately worded as things you're working toward rather than things that
 * arrive on their own, which is the line the whole app holds.
 *
 * Amounts are in USD because the audience is global English rather than India.
 * Apple and Google localise the actual subscription price per storefront, but
 * these are copy, not prices, so they have to be picked — and dollars read as
 * neutral to more English speakers than rupees or pounds do.
 */
export const TRENDING_DESIRES = [
  // Money and work
  "$10k months",
  "Financial freedom",
  "My business taking off",
  "Dream job offer",
  "Quitting the job I hate",
  "Being paid what I'm worth",
  "Going viral",
  "My first million",

  // Love and self
  "Being deeply loved",
  "Unshakeable confidence",
  "Walking into any room",
  "Loving my own company",
  "Being chosen clearly",
  "Getting over him",
  "Attracting my person",

  // Body, mind, life
  "A calmer mind",
  "Sleeping through the night",
  "The strongest I've been",
  "A summer in Europe",
  "My own apartment",
  "Moving abroad",
  "Being the person my family relies on",
  "Finishing what I start",
] as const;

export function useDesires() {
  const userId = useUserId();
  return useQuery({
    queryKey: storyKeys.desires,
    enabled: Boolean(userId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("desires")
        .select("*")
        .eq("is_active", true)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

/**
 * How many dreams one person may keep at once.
 *
 * Deliberately generous — nobody with a real practice reaches twenty — but not
 * unbounded. The live account has forty, and forty dreams is not forty times
 * the focus: it is a chip row nobody can read, forty sets of stories to
 * generate, and a separate daily action for each.
 */
export const MAX_DESIRES = 20;

/** Collapse whitespace and case, so the same dream retyped later matches. */
function desireKey(title: string): string {
  return title.trim().replace(/\s+/g, " ").toLowerCase();
}

export function useCreateDesire() {
  const userId = useUserId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ title, description }: { title: string; description?: string }) => {
      if (!userId) throw new Error("Not signed in");

      const clean = title.trim().replace(/\s+/g, " ");
      if (!clean) throw new Error("Type what you want first.");

      /**
       * An email address is not a dream.
       *
       * The live account has `vimanu9.vr+playreview@gmail.com` in the chip row
       * as a desire, sitting next to "A summer in Europe". Somebody typed into
       * the wrong box — easy to do, because Home's input is the first thing on
       * the screen and looks like a search field — and the app accepted it,
       * wrote six stories about it, and has shown it back ever since.
       */
      if (/\S+@\S+\.\S+/.test(clean) || /^https?:\/\//i.test(clean)) {
        throw new Error("That looks like an email or a link. What is it you actually want?");
      }

      /**
       * Long enough to be a desire, short enough to splice into a sentence.
       *
       * "ncpoig" is in the live data. So is "money", which is a perfectly real
       * answer — hence a floor of three characters rather than a word count.
       * The ceiling is what keeps `desirePhrase` able to do its job.
       */
      if (clean.length < 3) throw new Error("A few more words — what does it look like?");
      if (clean.length > 120) {
        throw new Error("Shorter, if you can. One thing you want, in a line.");
      }

      /**
       * ACTIVE desires only, and the filter is the whole fix.
       *
       * Deleting is a soft delete — `useDeleteDesire` sets `is_active: false`
       * rather than removing the row, so the stories and affirmations written
       * from it are not orphaned. Every list in the app filters on that flag,
       * so a deleted desire correctly disappears.
       *
       * This query did not, and the consequences were invisible and permanent.
       * Deleted desires still counted toward MAX_DESIRES, so somebody who had
       * tidied up saw "That's 20 dreams already" above a list showing far
       * fewer — and deleting more made it worse, because each delete hid a row
       * while keeping it against the limit. The cap became unreachable from
       * the UI with no way out.
       *
       * The duplicate check had the same flaw from the other direction:
       * re-adding something you had deliberately removed was refused with
       * "you already have that one", naming a desire no longer in the list.
       */
      const { data: existing, error: readError } = await supabase
        .from("desires")
        .select("id,title")
        .eq("user_id", userId)
        .eq("is_active", true);
      if (readError) throw readError;

      /**
       * No duplicates.
       *
       * "Loving my own company" appears EIGHT times on the live account and
       * "My own apartment" four. Each copy gets its own stories, affirmations,
       * milestones and daily action — so a duplicate is not clutter in the chip
       * row, it is a second set of everything, competing for the same attention
       * and doubling what the feed costs to generate.
       */
      const already = (existing ?? []).find((row) => desireKey(row.title) === desireKey(clean));
      if (already) {
        throw new Error(`You already have that one — it's in your list as "${already.title}".`);
      }

      // Name the fix rather than just refusing.
      if ((existing ?? []).length >= MAX_DESIRES) {
        throw new Error(
          `That's ${MAX_DESIRES} dreams already. Remove one you're no longer working on first.`,
        );
      }

      const { data, error } = await supabase
        .from("desires")
        .insert({
          user_id: userId,
          title: clean,
          description: description?.trim() || null,
          category: themeFor(clean),
        })
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: (desire) => {
      void queryClient.invalidateQueries({ queryKey: storyKeys.desires });

      /**
       * Affirmations are NOT written here any more. Home writes them.
       *
       * Both did, which is how "My first million" ended up with twelve rather
       * than six: this fired on creation, and Home — which selects a brand new
       * dream the moment it exists — saw zero affirmations for it and fired
       * again before the first call had finished. Two full sets, and the
       * swipe deck showing each line twice.
       *
       * Home is the right owner of the two. It backfills any dream that has
       * none, which covers dreams created before that feature existed as well
       * as new ones, and there is no delay in practice because selecting the
       * new dream is what triggers it.
       */
    },
    onError: (error: Error) => toast.error(error.message || "Couldn't save that desire"),
  });
}

export function useUpdateDesire() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      title,
      description,
    }: {
      id: string;
      title: string;
      description: string;
    }) => {
      const { error } = await supabase
        .from("desires")
        .update({ title: title.trim(), description: description.trim() || null })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Desire updated");
      void queryClient.invalidateQueries({ queryKey: storyKeys.desires });
      void queryClient.invalidateQueries({ queryKey: storyKeys.stories });
    },
    onError: (error: Error) => toast.error(error.message || "Couldn't update that"),
  });
}

export function useDeleteDesire() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("desires").update({ is_active: false }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: storyKeys.desires });
    },
    onError: (error: Error) => toast.error(error.message || "Couldn't remove that"),
  });
}

/**
 * Everything the library and the feed are built from.
 *
 * ## Why this is two queries
 *
 * It used to be one: newest 60 rows, any kind. That was fine at twenty stories
 * and silently wrong at six hundred. Personal stories regenerate every four
 * hours, so they are always the newest rows in the table — and once there were
 * more than sixty of them, they filled the limit completely and pushed the
 * library out of the result entirely.
 *
 * The sleep, meditation, frequency and affirmation tracks were all still in
 * the database. They just hadn't been fetched since the day they were seeded.
 * Reported as "there is no sleep tracks, meditation, frequency" — accurate
 * from the outside, and nothing to do with seeding.
 *
 * Splitting them means a flood of one kind can never hide the other, whatever
 * happens to the volume of either. A shared limit across two things that grow
 * at wildly different rates is a bug waiting for a big enough number.
 *
 * ## Why expiry is no longer a filter
 *
 * "I typed 'I want to buy defender car' and I still don't see it." That dream
 * had thirty-six stories written for it and every one was hidden, because they
 * had all passed `expires_at` and this query asked for unexpired rows only.
 *
 * Expiry was meant to stop yesterday's feed showing up today. It only works if
 * something replaces what it hides, and nothing did: the refresh writes for the
 * two newest dreams, so the third dream down and everything below it expired
 * once and was never written for again. Seven of nine dreams were permanently
 * blank, which is not a subtle degradation — it's the app losing what you typed.
 *
 * A day-old story is worth vastly more than an empty screen, so expiry now only
 * decides SORT ORDER: fresh stories come first, older ones stay underneath.
 * Nothing the user asked for disappears because a timestamp passed.
 */
export function useStories() {
  const userId = useUserId();
  return useQuery({
    queryKey: storyKeys.stories,
    enabled: Boolean(userId),
    queryFn: async () => {
      const [personal, catalogue] = await Promise.all([
        // Every dream's stories, newest first. Deliberately no expiry filter —
        // see above. The limit is generous because it's now shared across all
        // of a person's dreams rather than just today's.
        supabase
          .from("moments")
          .select("*")
          .in("source", ["composed", "ai"])
          .order("created_at", { ascending: false })
          .limit(240),
        // The library. Small, fixed, and grows by a handful a week, so it is
        // fetched whole rather than competing for a slot.
        supabase
          .from("moments")
          .select("*")
          .eq("source", "catalogue")
          .order("created_at", { ascending: false })
          .limit(200),
      ]);

      if (personal.error) throw personal.error;
      if (catalogue.error) throw catalogue.error;

      return [...(personal.data ?? []), ...(catalogue.data ?? [])];
    },
  });
}

/**
 * A feed that gives every dream a turn.
 *
 * Without the expiry filter the list is simply newest-first, and the newest
 * dream is the one that was written for most recently — so all sixteen cards on
 * Home would come from one dream and the other eight would be invisible below a
 * limit again, which is the bug this file just stopped having.
 *
 * Round-robin instead: one story from each dream, then a second from each, and
 * so on. The first row of Home becomes a row of different dreams, which is also
 * what someone with several of them would expect to see.
 */
export function interleaveByDesire<T extends { desire_id: string | null }>(stories: T[]): T[] {
  const byDesire = new Map<string, T[]>();
  for (const story of stories) {
    const key = story.desire_id ?? "none";
    const list = byDesire.get(key);
    if (list) list.push(story);
    else byDesire.set(key, [story]);
  }

  const queues = [...byDesire.values()];
  const out: T[] = [];
  for (let round = 0; out.length < stories.length; round += 1) {
    let added = false;
    for (const queue of queues) {
      const next = queue[round];
      if (next) {
        out.push(next);
        added = true;
      }
    }
    if (!added) break;
  }
  return out;
}

export function useStory(id: string) {
  return useQuery({
    queryKey: storyKeys.story(id),
    queryFn: async () => {
      const { data, error } = await supabase.from("moments").select("*").eq("id", id).single();
      if (error) throw error;
      return data;
    },
  });
}

/**
 * The opening line shown on the card — pulled from the story body so the card
 * and the player agree, rather than being written twice.
 *
 * ## Why it no longer falls back to the dream's title
 *
 * It used to return `fallback` — the raw sentence the user typed — whenever the
 * first sentence fell outside 20 to 120 characters. Eleven of twenty-nine cards
 * were showing "I want to buy defender car" and "My manifestation app taking
 * off and going viral everywhere" where a line of the story should have been.
 *
 * That reads as the app having failed to write anything. And it got worse as
 * the writing got better: the rewritten prompt opens on denser, more specific
 * sentences, and specific sentences are longer — so every improvement to the
 * prose pushed more cards over 120 characters and into showing the label.
 *
 * An inconvenient length is not a reason to hand somebody their own input back.
 * Long openings are cut at a word boundary, short ones borrow the sentence
 * after them, and the title is used only if there is no prose at all.
 */
/**
 * The line to print on a card, worked out at DISPLAY time.
 *
 * `hook` is also stored on the row when a story is written, and for a while
 * that was the only place it was decided. Fixing the writer therefore fixed
 * nothing that already existed: eleven rows had the user's own dream saved as
 * their hook, and they kept showing it after the bug was gone.
 *
 * Deriving it from the body on the way to the screen repairs those rows
 * without touching the database, and means a stored hook can never be worse
 * than the prose it came from. The stored value survives only for catalogue
 * tracks, which are written with a real hand-authored hook.
 */
export function displayHook(story: {
  body: string;
  hook: string | null;
  title: string;
  source: string | null;
}): string {
  if (story.source === "catalogue" && story.hook) return story.hook;
  return hookFrom(story.body, story.hook ?? story.title);
}

export function hookFrom(body: string, fallback: string): string {
  const MAX = 110;

  const sentences = (body.split(/\n\n/)[0] ?? "")
    .split(/(?<=[.!?])\s/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);

  if (sentences.length === 0) return fallback;

  // A four-word opening is a fragment rather than a hook, so it takes the
  // sentence after it as well.
  let hook = sentences[0]!;
  if (hook.length < 30 && sentences[1]) hook = `${hook} ${sentences[1]}`;
  if (hook.length <= MAX) return hook;

  const cut = hook.slice(0, MAX);
  const lastSpace = cut.lastIndexOf(" ");
  const trimmed = lastSpace > 40 ? cut.slice(0, lastSpace) : cut;
  return `${trimmed.replace(/[,;:—-]+$/, "")}…`;
}

/**
 * Generates a batch of stories for the user's desires.
 *
 * On-device composition first so the feed is never empty, then the AI function
 * upgrades each one if it's deployed. Batching means one refresh fills the
 * whole feed rather than the user tapping generate per card.
 */
/**
 * Rewrite one story from a correction the reader typed.
 *
 * The single clearest gap in this category. Stella's reviewers ask for it and
 * report it broken — "when I try to modify the story, it doesn't change" — so
 * the feature exists in their app, doesn't work, and is the thing people say
 * out loud that they want.
 *
 * It matters more than it looks. A story you can correct stops being something
 * a machine produced at you and becomes yours: "make it my sister", "less
 * about the office", "put the dog in it". Nobody types a correction unless they
 * already care about the thing they're correcting.
 *
 * The audio is cleared, deliberately. Keeping the old narration against new
 * words would mean pressing play and hearing the version you just changed —
 * which is a worse bug than having to wait for a re-render.
 */
export function useRewriteStory() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ story, tweak }: { story: Story; tweak: string }) => {
      const note = tweak.trim();
      if (!note) throw new Error("Say what you'd like changed.");

      const { data, error } = await supabase.functions.invoke("ai-moment", {
        body: {
          desireId: story.desire_id,
          tweak: note,
          previous: story.body,
        },
      });
      // Before anything else with `error`: invoke() does not throw on a
      // non-2xx, it resolves with the error in the tuple, and its message is
      // the constant "Edge Function returned a non-2xx status code". Without
      // this the paywall reaches somebody one tap from paying us as a generic
      // failure, and the most valuable message in the product is the one
      // nobody ever sees.
      await rethrowIfPaywalled(error);
      if (error) throw error;

      const rewritten = data as { title?: string; body?: string } | null;
      if (!rewritten?.body?.trim()) throw new Error("Couldn't rewrite that one. Try again.");

      const { error: saveError } = await supabase
        .from("moments")
        .update({
          title: rewritten.title ?? story.title,
          body: rewritten.body,
          hook: hookFrom(rewritten.body, story.title),
          audio_url: null,
          audio_voice: null,
          audio_marks: null,
        })
        .eq("id", story.id);
      if (saveError) throw saveError;
    },
    onSuccess: () => {
      toast.success("Rewritten.");
      void queryClient.invalidateQueries({ queryKey: storyKeys.stories });
    },
    onError: (error: Error) => toast.error(error.message || "Couldn't rewrite that one"),
  });
}

export function useGenerateStories() {
  const userId = useUserId();
  const queryClient = useQueryClient();
  const { data: desires } = useDesires();

  return useMutation({
    /**
     * Six per desire, not three.
     *
     * With three, one desire filled a single row and the "trending" row below
     * it re-showed the same cards — the same sentence twice on one screen with
     * different photographs, which reads as a bug rather than as variety.
     * There are six templates, so six is the number that uses all of them and
     * guarantees every card on the page says something different.
     */
    /**
     * Three stories per dream, not six.
     *
     * Six was chosen to fill two rows on Home. Filling a row is not a reason to
     * write something nobody asked for — and at six per dream across several
     * dreams, six times a day, the feed was generating more in a morning than
     * anyone would read in a month.
     */
    mutationFn: async ({
      perDesire = 3,
      desireIds,
      /** Set only by an explicit press. Writes for every dream, not the daily two. */
      all = false,
    }: { perDesire?: number; desireIds?: string[]; all?: boolean } = {}) => {
      if (!userId) throw new Error("Not signed in");

      /**
       * Read the desires fresh rather than from the hook's cache.
       *
       * This is why tapping a trending suggestion produced a blank screen.
       * `createDesire` then `generate` ran back to back, but `desires` here
       * came from a React Query cache that hadn't refetched yet — so the brand
       * new desire wasn't in the list, no stories were written for it, and
       * selecting its chip showed an empty feed. The story generator was
       * quietly working from a list that was one item out of date.
       */
      const { data: fresh, error: readError } = await supabase
        .from("desires")
        .select("*")
        .eq("is_active", true)
        .order("created_at", { ascending: false });
      if (readError) throw readError;

      const active = fresh ?? desires ?? [];
      if (active.length === 0) {
        throw new Error("Add something you want first — your stories are written from it.");
      }

      /**
       * Make sure each dream has its own artwork.
       *
       * Hooked here rather than onto the insert because there are two places a
       * dream can be created — onboarding and the home input — and a cover set
       * that only appears from one of them is the kind of gap that goes
       * unnoticed for weeks. Everything that writes stories comes through here.
       *
       * Safe to call on every refresh: the function checks storage first and
       * returns without spending anything when the images already exist. Not
       * awaited, because covers arriving a minute later is fine and the stock
       * photograph is showing in the meantime.
       *
       * CAPPED AT THREE DESIRES PER VISIT, and that cap is the important part.
       * Six images at four cents is twenty-four cents per dream — fine once,
       * and not fine multiplied by however many dreams somebody has written.
       * This account has eleven, which without the cap would be $2.64 the
       * first time Home loaded. Three at a time means the whole set is covered
       * within a few visits and no single visit is expensive.
       *
       * Newest first, because a dream someone just added is the one they're
       * looking at.
       */
      /**
       * One dream's artwork per visit, not three.
       *
       * Images are where the money actually goes: a story costs a fraction of
       * a cent to write and a picture costs four cents to draw. Three dreams a
       * visit at six images each is seventy-two cents every time Home loads.
       * The stock photographs are a perfectly good default while these arrive
       * over a few visits.
       */
      /**
       * Find each dream its own photographs.
       *
       * Every active dream, not a capped batch, because this costs nothing per
       * dream — it's one Pexels request returning eighty licensed photographs,
       * against a free allowance of twenty thousand requests a month. The cap
       * existed because the old route generated images at four cents each.
       *
       * Once per dream, ever: the function checks storage first and returns
       * without calling out when the list already exists.
       */
      for (const desire of active) {
        void supabase.functions
          .invoke("find-dream-photos", { body: { desireId: desire.id } })
          .catch(() => undefined);
      }

      const { data: session } = await supabase.auth.getSession();
      const token = session.session?.access_token;
      const supabaseUrl = import.meta.env["VITE_SUPABASE_URL"] as string;

      const rows: Database["public"]["Tables"]["moments"]["Insert"][] = [];

      /**
       * Ask for every story at once instead of one after another.
       *
       * This used to be a nested loop with `await` inside it: one HTTP request
       * per story, each waiting for the last to finish. Three desires at six
       * stories each is eighteen sequential round trips — about sixteen seconds
       * of staring at a spinner, which is what "it's taking too long" was. The
       * work was always parallelisable; it just wasn't parallel.
       *
       * Now every request is started together and awaited as a group, so the
       * total wait is roughly the slowest single call rather than the sum of
       * all of them. `allSettled` rather than `all` because one story failing
       * should not discard the seventeen that succeeded.
       */
      /**
       * A request that has NOT been sent yet.
       *
       * `send` is a function rather than a promise, and that is the whole point.
       * It used to hold `fetch(...)` — the call already made — and the wave loop
       * below then "sent them in small groups" by awaiting them in groups. That
       * does nothing. A fetch starts the moment it is called; awaiting it later
       * only changes when you look at the answer.
       *
       * So the batching that the comment below describes, and that was written
       * specifically to stop mass 429s, has never actually happened: every
       * request in the run went out in the same instant. Pressing "Write new
       * ones now" on this account fired about 240 simultaneous calls and 14
       * survived. The rate limiting was real, the fix for it was real, and it
       * was attached to the wrong end of the operation.
       */
      type Pending = {
        desire: (typeof active)[number];
        variant: number;
        send: (() => Promise<Response | null>) | null;
      };

      const pending: Pending[] = [];

      /**
       * How many dreams the feed is written from in one go.
       *
       * Same problem as the covers, one layer up: this multiplies. Six stories
       * per dream is one AI call each, so eleven active dreams is sixty-six
       * calls fired at once — which is both a rate-limit and a bill nobody
       * asked for. A feed is something you scroll for a minute; it does not
       * need sixty-six cards.
       *
       * Newest first, because the dream someone just typed is the one they're
       * waiting to see.
       */
      const DESIRE_BATCH = 2;

      /**
       * Write for the dream that was asked for, or the newest two if none was.
       *
       * The batch is a budget for the UNPROMPTED refresh — the one that runs
       * because Home opened. It should never apply to a dream the person is
       * looking at, and it did: selecting "I want to buy defender car" and
       * pressing "Write some now" wrote stories for the two newest dreams
       * instead, so the button appeared to do nothing at all. Twice over, since
       * the empty state that offered the button was itself caused by the same
       * cap starving that dream in the first place.
       *
       * An explicit request is not a budget decision. If someone points at a
       * dream, that dream gets written for.
       */
      /**
       * Rotate which dreams the unprompted refresh writes for.
       *
       * It always took the newest two. With eleven dreams that meant nine of
       * them never got a story again, and the two newest happened to be the
       * two Defender ones — so twelve stories arrived and every single one was
       * about a Land Rover. A feed that only ever discusses your most recent
       * thought is not a feed.
       *
       * Offsetting by the day walks the whole list over time, so each dream
       * comes round every few days without any one refresh costing more.
       */
      const day = Math.floor(Date.now() / 86_400_000);
      const offset = active.length > 0 ? (day * DESIRE_BATCH) % active.length : 0;
      const rotated = [...active.slice(offset), ...active.slice(0, offset)];

      /**
       * A button labelled "Write new ones now" has to write new ones. All of them.
       *
       * Reported as "it's not rewiring": pressing it with seven dreams rewrote
       * two, so most of the feed was word for word the same afterwards. From
       * the outside that is indistinguishable from the button not working, and
       * the natural conclusion is that nothing I'd fixed had shipped.
       *
       * The batch is a budget for the UNPROMPTED refresh — the one that runs
       * because Home opened — and it should never have applied to a press. An
       * automatic job rationing itself is prudent; a button rationing itself is
       * broken. Stories cost nothing but Gemini's free tier anyway, and the
       * expensive part of this app is narration, which is paid for separately
       * and only when somebody actually presses play.
       */
      const targets = desireIds?.length
        ? active.filter((desire) => desireIds.includes(desire.id))
        : all
          ? active
          : rotated.slice(0, DESIRE_BATCH);

      /**
       * A ceiling on one run, taken out of DEPTH rather than out of breadth.
       *
       * "All of them" above is right about which dreams get written for, and it
       * left the multiplication unbounded: forty dreams at six stories each is
       * 240 requests for one press. Against Gemini's free tier that is a wall,
       * and it is also more writing than anybody will read.
       *
       * The budget is spent on fewer stories per dream instead of fewer dreams,
       * so the button still keeps its promise — every dream gets something new —
       * while the run stays a size the provider will actually serve. Never below
       * one, or a large enough list would quietly write nothing at all.
       */
      const MAX_STORIES_PER_RUN = 24;
      const depth = Math.max(
        1,
        Math.min(perDesire, Math.floor(MAX_STORIES_PER_RUN / Math.max(1, targets.length))),
      );

      let refused = false;

      for (const desire of targets) {
        for (let variant = 0; variant < depth; variant += 1) {
          pending.push({
            desire,
            variant,
            send: token
              ? () =>
                  fetch(`${supabaseUrl}/functions/v1/ai-moment`, {
                    method: "POST",
                    headers: {
                      Authorization: `Bearer ${token}`,
                      "Content-Type": "application/json",
                    },
                    body: JSON.stringify({ desireId: desire.id, variant }),
                  })
                    // Record a refusal before swallowing. The catch is right
                    // for a flaky network — one failed story out of six should
                    // not sink the batch — but wrong for a 402, where every
                    // call fails the same way and the honest message is
                    // "subscribe", not "the writer didn't answer".
                    .then((r) => {
                      if (r.status === 402) refused = true;
                      return r;
                    })
                    .catch(() => null)
              : null,
          });
        }
      }

      /**
       * In small groups, not all at once.
       *
       * Firing twenty-four chat requests in the same instant is a rate limit
       * waiting to happen, and it was happening: every AI story request in a
       * day came back 429, so every "AI" story in the app is actually the local
       * template. The parallelism was mine, added to fix a slow sequential
       * loop, and I overcorrected from one-at-a-time to all-at-once.
       *
       * Six at a time keeps it fast — a few hundred milliseconds of waves
       * rather than several seconds of queue — without asking a provider to
       * accept a spike it has every right to refuse.
       */
      const WAVE = 3;
      const responses: PromiseSettledResult<Response | null>[] = [];
      for (let start = 0; start < pending.length; start += WAVE) {
        // A beat between waves. Gemini's free tier allows five requests a
        // minute; the edge function retries when it's told to wait, but not
        // spending the allowance in one burst means it mostly doesn't have to.
        if (start > 0) await new Promise((resolve) => setTimeout(resolve, 1500));
        const wave = pending.slice(start, start + WAVE);
        // Called HERE, not when `pending` was built. See the note on `send`.
        responses.push(...(await Promise.allSettled(wave.map((item) => item.send?.() ?? null))));
      }

      /**
       * ONLY REAL WRITING GETS SAVED. No template fallback any more.
       *
       * Every story used to be composed on the device first and then upgraded
       * if the AI answered. It never broke, and that was the problem: when the
       * provider was returning 429 for a whole day, then 404 for another, the
       * app carried on producing stories that looked exactly like working
       * ones. Nobody could tell — including me. It took reading 359 rows in
       * the database to find out that every single one was a template.
       *
       * A fallback that is indistinguishable from success is not resilience.
       * It is a way of hiding an outage from the only people who could act on
       * it, and it cost about a week.
       *
       * So a failed request now writes nothing, and the screen says so. Fewer
       * stories, all of them real, and a visible problem when there is one.
       */
      for (const [index, item] of pending.entries()) {
        const { desire, variant } = item;

        const settled = responses[index];
        const response = settled?.status === "fulfilled" ? settled.value : null;
        if (!response?.ok) continue;

        let written: { title?: string; body?: string } | null = null;
        try {
          written = (await response.json()) as { title?: string; body?: string };
        } catch {
          continue;
        }

        const body = written?.body?.trim();
        if (!body) continue;

        const words = body.split(/\s+/).length;
        rows.push({
          user_id: userId,
          desire_id: desire.id,
          title: written?.title?.trim() || "Today's moment",
          hook: hookFrom(body, desire.title),
          body,
          category: desire.category,
          image_url: coverImage(`${desire.id}-${variant}`, themeFor(desire.title)),
          // A guess, and labelled as one. Sarah reads at roughly 140 words a
          // minute. Replaced by the real duration the first time it's played.
          duration_seconds: Math.max(30, Math.round((words / 140) * 60)),
          kind: "story",
          source: "ai",
          expires_at: nextRefreshAt().toISOString(),
        });
      }

      if (rows.length === 0) {
        // Every call failed. If they all failed with 402 this is a paywall,
        // not an outage, and saying "try again in a moment" sends somebody
        // away to retry something that will never succeed.
        if (refused) {
          throw new PaywallError({
            expired: false,
            message: "Writing new stories is part of the full experience. Choose a plan to carry on.",
          });
        }
        throw new Error(
          "The writer didn't answer just now. Nothing was saved — try again in a moment.",
        );
      }

      const { error } = await supabase.from("moments").insert(rows);
      if (error) throw error;
      return rows.length;
    },
    onSuccess: (count) => {
      toast.success(`${count} new stories ready`);
      void queryClient.invalidateQueries({ queryKey: storyKeys.stories });
    },
    onError: (error: Error) => toast.error(error.message || "Couldn't create stories"),
  });
}

/**
 * Records how long a story's narration actually is.
 *
 * Until the audio exists, the length on a card is a guess from the word count
 * — and the guess had a floor of two minutes, so every short story claimed
 * "2 MIN" while the player counted down from 51 seconds. Same failure as the
 * sleep tracks: a number written by hand and never checked against the thing
 * it describes.
 *
 * Once the audio element reports its real duration there is no reason to keep
 * guessing, so we write it back. The estimate is now only ever used for a
 * story nobody has played yet, and it stops being wrong the first time anyone
 * presses play.
 */
export function useRecordStoryDuration() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ storyId, seconds }: { storyId: string; seconds: number }) => {
      const rounded = Math.round(seconds);
      const { error } = await supabase
        .from("moments")
        .update({ duration_seconds: rounded })
        .eq("id", storyId);
      if (error) throw error;
      return rounded;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: storyKeys.stories });
    },
    // Deliberately silent. This is bookkeeping — if it fails the card keeps
    // the estimate, and telling someone mid-session helps nobody.
    onError: () => {},
  });
}

export function useToggleStoryFavorite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, isFavorite }: { id: string; isFavorite: boolean }) => {
      const { error } = await supabase
        .from("moments")
        .update({ is_favorite: isFavorite })
        .eq("id", id);
      if (error) throw error;
    },
    onMutate: async ({ id, isFavorite }) => {
      await queryClient.cancelQueries({ queryKey: storyKeys.stories });
      const previous = queryClient.getQueryData<Story[]>(storyKeys.stories);
      queryClient.setQueryData<Story[]>(storyKeys.stories, (old) =>
        old?.map((s) => (s.id === id ? { ...s, is_favorite: isFavorite } : s)),
      );
      return { previous };
    },
    onError: (_error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(storyKeys.stories, context.previous);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: storyKeys.stories });
    },
  });
}
