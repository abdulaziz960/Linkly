# Website visit analytics

The admin page `/linkly-admin007/analytics` counts visits to the public website. Permission: content or tech.

- `app/VisitCounter.tsx` sends a beacon to `POST /api/visit` when a public page opens. Nothing is stored on the visitor's device. Visitors who rejected analytics are skipped.
- `lib/visits.ts` lists the pages that count. Addresses that carry private codes (quotes, orders, invitations) are never saved, and the sign-in page is not counted.
- `lib/visit-store.ts` keeps one `site_visits` row per page view. `visitor` is a hash of the network address and browser made with a random secret that is replaced daily and deleted, so it cannot be traced back. The address itself is never stored. Rows older than 760 days are deleted.
- `lib/visit-guard.ts` limits how much can be recorded per address, per minute and per day, for each server instance.
- "On the website now" is everyone who opened a page in the last 5 minutes, once each. The page asks `/api/admin/visits/now` every 15 seconds while it is on screen.
- Days begin at midnight in Riyadh. A period is compared with the same length of time just before it.

## City and country

They come from two request headers that the Google load balancer can add. Until they are set up, visits show as "غير معروف".
Run once, after `gcloud auth login`. The update command **replaces** every custom request header on the backend service, so look first and repeat any that are already there.

```bash
gcloud compute backend-services list --global --project=linkly-prod --format="table(name,customRequestHeaders)"
```

```bash
gcloud compute backend-services update BACKEND_SERVICE --global --project=linkly-prod --custom-request-header='X-Linkly-Country:{client_region}' --custom-request-header='X-Linkly-City:{client_city}'
```

The load balancer overwrites these headers if a visitor sends them. The place is estimated from the network, so it is approximate.
