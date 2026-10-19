-- How many lifetime passes are actually gone.
--
-- Scarcity on the sales pages has to be read from the subscriptions table
-- rather than typed into the HTML, for two reasons. The obvious one is that a
-- hardcoded "2 seats left" is false, and the UK (CPUTRs) and Australia (ACL
-- s18) — the two markets this sells into — treat invented scarcity as
-- misleading conduct. The less obvious one is that a number nobody maintains
-- stops being true within a week even if it started honest.
--
-- This counts the real thing. When it reaches the cap the offer genuinely
-- closes, which is what makes saying so defensible.
--
-- SECURITY DEFINER with a fixed search_path because the pages calling this are
-- public: the stack page is static HTML with the anon key, and the landing
-- page runs before anyone signs in. The function returns a single integer and
-- touches nothing else, so exposing it leaks only the count — which is the
-- number being advertised anyway.

create or replace function public.lifetime_seats_claimed()
returns integer
language sql
security definer
stable
set search_path = public, pg_temp
as $fn$
  select count(*)::int
    from public.subscriptions
   where plan in ('lifetime', 'standard_lifetime')
     -- Complimentary grants are not sales. Counting the founder's own
     -- comped row would overstate demand to the first real customer.
     and coalesce(store, '') <> 'comp'
     and status = 'active';
$fn$;

-- Readable by anyone, including visitors who have never signed in.
grant execute on function public.lifetime_seats_claimed() to anon, authenticated;

-- Check:
--
--   select public.lifetime_seats_claimed();
--
-- Should be 0 until the first lifetime purchase lands, then climb by one per
-- sale. If it jumps unexpectedly, look for a comped row missing store='comp'.
