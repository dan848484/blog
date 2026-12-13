# Image Optimization

> **Implementation status (checked 2026-12-13):** Not implemented. The blog still serves unoptimized images (`images.unoptimized` in `apps/blog/next.config.mjs`). Prices and measurements below are from 2026-11 and have not been re-checked.

## Status

Proposed. Nothing in this document is implemented. Facts about prices and limits were checked against the official Cloudflare documentation on 2026-11-23 (R2 read costs re-checked on 2026-11-24) (sources are listed at the end).

## Context

The blog (`apps/blog`) is moving from Vercel to Cloudflare Workers (vinext). Vercel's image optimization (the automatic resizing done by `next/image`) will not be available after the move. It has already been decided that **the migration ships with no optimization (`unoptimized`)**. This document compares the options for optimizing images afterward, so that we can choose one before reaching for paid Cloudflare Images.

Fixed constraints: infrastructure is unified on Cloudflare, backend code is TypeScript on Workers, and the budget for the whole blog is about 5 USD per month in total (Workers plan plus R2 and everything else). The Workers plan is decided as: start on Free, move to Paid (5 USD per month) only if Free is not enough. Any image cost therefore has to be judged against what is left after the Workers plan: about 5 USD while on Free, about 0 USD once on Paid.

### Current state

**Storage and delivery.** Images live in the R2 bucket `blog` and are served from `https://blog-images.dan-dev.me/` (`IMAGE_BASE_URL` in `apps/blog/app/constant.ts`; `images.domains` in `apps/blog/next.config.mjs`). The custom domain is on Cloudflare.

**Size and format** (measured on 2026-11-23 with `HEAD` requests against the 28 distinct image URLs referenced from the four posts):

| Item | Value |
| --- | --- |
| Distinct images referenced | 28 |
| Format | all `image/jpeg` (`.jpg` / `.jpeg`) |
| Total size | about 86.8 MB |
| Per image | average 3.1 MB, smallest 0.39 MB, largest 8.9 MB |
| Declared dimensions in the MDX | `width={3020}` `height={4030}` for every image (about 12.2 MP) |

The declared dimensions are the default of `BlogImage`, not measured values. The real pixel sizes were not checked (unverified). The images look like unprocessed phone photos.

**Caching (measured once).** On 2026-11-24 the CoS sent two consecutive `GET` requests for `https://blog-images.dan-dev.me/2025-12-31-looking-back-on-december/IMG_5987.jpeg` (a JPEG, `content-length: 948603`). The first returned `cf-cache-status: MISS`, the second `cf-cache-status: HIT` with `age: 0`. Both carried `cache-control: max-age=14400` (4 hours). So the R2 custom domain is edge-cached for at least this file, and browsers are told to cache for 4 hours. This is **one image from one location, two requests**; other images, formats (WebP/AVIF), locations, and the real hit rate over time are not measured. The edge TTL, and whether the 4-hour value comes from a Cache Rule, a zone setting or the object metadata, were not checked (unverified). The `DYNAMIC` status seen earlier on 2026-11-23 came from `HEAD` requests (the cache status of `HEAD` is not representative of `GET`) and is superseded by this measurement.

**How images are embedded.**

- `apps/blog/app/components/mdx.tsx` maps the MDX tag `<Image>` to `BlogImage` and `<Carousel>` to `BlogImageCarousel`. A `RoundedImage` that uses `next/image` is defined in the same file.
- `apps/blog/app/components/blog-image.tsx` wraps `next/image` with `width`/`height`, a fade-in on load, `max-h-[600px]` and `object-cover`. It always passes `priority={true}`, so every image on a page is preloaded and none is lazy-loaded.
- `BlogImageCarousel` renders `BlogImage` for every slide, so all slides are loaded up front.
- Posts reference absolute R2 URLs directly. The post front matter `image:` (used for OG and thumbnails) also points at R2.
- 4 posts use 16 `<Image>` tags in total (7 + 7 + 1 + 1), plus carousels.
- Each image is displayed at a maximum height of 600 CSS px, so a few hundred to about 1,000 px wide is enough on most screens, while the original is about 3,000 px wide.

**Upload procedure.** No upload command or script was found in this repository or in `~/Documents/Projects/blog-ops-tool/` (that tool only handles `session` and `account` commands). How images get into R2 today (dashboard, `wrangler r2 object put`, S3 API, etc.) is **unverified** and needs to be confirmed with the author. The recommended option below depends on it.

**Problem.** With `unoptimized`, every visitor downloads the original JPEG (about 3.1 MB on average). A post with 7 images, all marked `priority`, can transfer more than 20 MB. This hurts LCP and mobile data use. Concrete LCP numbers have not been measured (unverified). Phase 0 measures them.

### Options

Evaluation criteria: cost within the 5 USD blog-wide budget (Workers plan + R2 + image services), effort, effect on loading speed (LCP and transferred bytes), and fit with vinext on Workers.

#### (a) Generate variants at upload time and store them in R2

When an image is uploaded, a script creates several widths (for example 480 / 960 / 1600 px) in AVIF/WebP (and a JPEG fallback), and puts them next to the original in R2. The site serves them through `srcset` and `sizes`, using a custom `loader` for `next/image` (or a plain `<picture>`/`<img srcset>` inside `BlogImage`).

- **Cost.** R2 storage plus R2 operations. Cloudflare publishes the R2 free tier (Standard storage) as 10 GB-month storage, 1 million Class A and 10 million Class B operations per month, with free egress. Beyond the free tier: storage 0.015 USD per GB-month, Class A 4.50 USD per million, Class B 0.36 USD per million. Class B includes `GetObject` and `HeadObject`, so **every image request that reaches R2 is a billable read once the 10 million free reads are used**. Storage is not the concern: 28 images x about 7 variants stay well below 1 GB. Reads are the variable cost; see "R2 read cost estimate" below. Expected cost at current scale: 0 USD, because the edge cache works for the one image measured (see Caching; other images and the real hit rate are unmeasured).
- **Effort.** Medium. We need a build-time script (for example Node.js with `sharp`, in the style of `blog-ops-tool`), a naming convention for variants, an update to `BlogImage`, and a backfill of the 28 existing images. The author's upload flow has to include the script. Because this runs on a local machine or CI and not in a Worker, there are no Worker CPU or memory limits to worry about.
- **Effect.** Largest and most predictable. Transferred bytes drop by roughly 90% or more (an estimate, to be measured in Phase 0), and the result is the same for every request because files are static and cacheable.
- **Fit with vinext/Workers.** Good. Only static files from R2 are involved, and the Worker does no image work. A custom `loader` is a plain function on the Next side. **Whether vinext honors `next/image` custom loaders and `srcset` generation is unverified** and must be checked in Phase 0. If it does not, `BlogImage` can emit `<img srcset sizes>` itself, with no dependency on vinext.
- **Downsides.** Extra files to manage. Changing the size set later means regenerating everything. Mistakes in the upload flow produce missing variants (mitigated by falling back to the original).

#### (b) Cloudflare Images transformations

Cloudflare resizes and re-encodes images on demand, either through URLs (`/cdn-cgi/image/<options>/<source>` on a zone with transformations enabled) or through the Images binding in a Worker. Source images can stay in R2.

- **Cost.** Free plan: 5,000 unique transformations per month at no charge. After the limit, new transformations return error 9422 (existing cached ones keep being served) and there is no overage charge on the Free plan. The `onerror` parameter can redirect to the original when the source is on the same domain. Paid plan: first 5,000 unique transformations included, then 0.50 USD per 1,000 unique transformations. A "unique transformation" is one combination of source image and parameters, counted once per calendar month regardless of how many times it is requested. For this blog: 28 images x 3 widths x 2 formats = 168 unique transformations a month, far below 5,000. Expected cost: 0 USD. Even 10x more images would stay within the free amount. Hosted storage in Images (5 USD per 100,000 images stored) is not needed because R2 stays the source.
- **Effort.** Low to medium. Enable transformations on the zone, then write a loader that builds `/cdn-cgi/image/...` URLs, and update `BlogImage`. No upload-flow change and no backfill.
- **Effect.** Same order as (a). `format=auto` selects AVIF/WebP from the `Accept` header. Cloudflare recommends maximum widths of 1920 / 960 / 640 px.
- **Limits that matter here.** For images stored outside Images: maximum file size 100 MB, maximum area 100 MP, maximum dimension 12,000 px, and 1,200 px for AVIF. Our images (up to 8.9 MB, about 12 MP) are inside these limits. The AVIF dimension limit means large AVIF output needs a check (see unknowns). The binding's own limits were not checked (unverified). Responses from the Images binding are not cached automatically, so Workers Cache must be enabled when using the binding.
- **Fit with vinext/Workers.** Good. It is Cloudflare's own service, and a Worker can call it through the binding or `fetch` with `cf.image`. **Whether the `/cdn-cgi/image/` URL form works for the custom domain `blog-images.dan-dev.me` (an R2 custom domain) and in which zone the transformations must be enabled was not verified.** Also unverified: whether the free allowance can later change. Dashboard and Cloudflare terms should be read before depending on it.
- **Downsides.** Vendor-specific URLs in the HTML. The first request for each variant is slower. If traffic or image count grows, cost grows (0.50 USD per 1,000 unique variants). When the free 5,000 is exhausted, new variants fail (the original can still be served via `onerror`).

#### (c) Resize inside a Worker (wasm)

A Worker reads the original from R2, decodes it with a wasm codec (for example jSquash or Photon), resizes, re-encodes and returns the result, optionally caching it.

- **Cost.** Workers Paid is 5 USD per month and includes 10 million requests and 30 million CPU-milliseconds, then 0.02 USD per additional million CPU-ms and 0.30 USD per additional million requests. Cached results cost little. The first request per variant costs CPU time.
- **Limits.** CPU time per request: 10 ms on Free, up to 5 minutes on Paid (default 30 seconds). Memory: 128 MB on both plans. Worker size: 64 MiB on both plans. Decoding a 12 MP JPEG into RGBA takes about 49 MB (12.2 million pixels x 4 bytes, my calculation), and resizing or encoding needs more buffers. With 128 MB total this is tight (not tested). AVIF encoding in wasm is CPU-heavy (not measured).
- **Effort.** High. We would own codec selection, wasm bundling with vinext, caching, error handling, memory tuning, and security (limits on parameters so the endpoint cannot be abused).
- **Effect.** Same as (a)/(b) once cached, but first-hit latency is worse and failures are possible on large originals.
- **Fit with vinext/Workers.** Possible but the least comfortable. The Worker bundle and wasm loading are extra moving parts on top of an already new runtime.
- **Downsides.** Highest risk and maintenance for a blog with 28 images. It re-implements what (b) provides.

#### (d) No optimization (the migration baseline)

Keep `unoptimized` and the original JPEGs.

- **Cost.** 0 USD, no effort, no risk.
- **Effect.** None. About 3.1 MB per image on average continues, all images preloaded.
- **Fit.** Perfect, since this is the starting point.
- **Downsides.** Poor LCP and heavy data use, especially on mobile. Also, `priority` on every image and the carousel loading all slides are problems that no image format change fixes.

### Comparison

| | (a) Pre-generated variants in R2 | (b) Cloudflare Images transformations | (c) Resize in a Worker | (d) None |
| --- | --- | --- | --- | --- |
| Extra monthly cost (this blog) | 0 USD (R2 free tier) | 0 USD (under 5,000 unique transformations) | Uses Workers Paid CPU; likely 0 USD extra but untested | 0 USD |
| Cost growth | R2 reads (Class B, 0.36 USD per million beyond 10 million free); small if edge-cached | 0.50 USD per 1,000 unique transformations | CPU time | None |
| Effort | Medium (script, loader, backfill, upload flow) | Low to medium (loader, zone setup) | High | None |
| Transfer reduction | Large (estimated; not measured) | Large (estimated; not measured) | Large after caching | None |
| First-request latency | None (static) | Extra on first request per variant | Highest, may fail on 12 MP originals | None |
| New moving parts at runtime | None | Cloudflare service | wasm, memory, caching | None |
| Dependence on vinext image support | Low (can use plain `srcset`) | Low to medium (loader) | Medium | None |
| Vendor lock-in | None | Yes (URL format) | None | None |
| Main risk | Upload flow not updated | Free-plan terms or limits change; unverified setup on the R2 custom domain | Memory and CPU limits | Poor LCP |

### R2 read cost estimate

Checked 2026-11-24: R2 Standard pricing is 0.36 USD per million Class B operations with 10 million free per month, 4.50 USD per million Class A, and free egress (https://developers.cloudflare.com/r2/pricing/, page last updated 2026-10-30). `GetObject` and `HeadObject` are Class B.

**Current page views are unknown.** The blog uses `@vercel/analytics`, which cannot be read from here, and no PV figure was provided (unverified). The table therefore shows scenarios, not measurements. Assumptions (mine): a post page loads about 8 images; with variants (option (a)) the browser fetches one variant per image, so about 8 R2-bound requests per page view when nothing is cached; with `unoptimized` it is also about 8 requests per page view. Adding more sizes per image does not multiply the reads, because `srcset` makes the browser pick one. It increases stored objects, not requests per view. The worst case below assumes **no edge cache at all** (every request reaches R2), which is an upper bound; the one-image measurement above suggests the cache is active, so the real figure should be lower.

| Page views per month | R2 reads, no cache (8 per PV) | Class B cost, no cache | Class B cost, edge cache hit rate 95% (est.) |
| --- | --- | --- | --- |
| 10,000 | 80,000 | 0 USD (free tier) | 0 USD |
| 100,000 | 800,000 | 0 USD | 0 USD |
| 1,000,000 | 8 million | 0 USD | 0 USD |
| 3,000,000 | 24 million | about 5.04 USD ((24 - 10) x 0.36) | 0 USD (1.2 million reads) |
| 10,000,000 | 80 million | about 25.2 USD | 0 USD (4 million reads) |

**Budget judged for the whole blog.** The budget is about 5 USD per month in total, so the R2 read cost is added to the Workers plan, not compared with 5 USD alone. Workers prices below were checked on 2026-11-23 (https://developers.cloudflare.com/workers/platform/limits/ and https://developers.cloudflare.com/workers/platform/pricing/): Free allows 100,000 requests per day and 10 ms CPU per request; Paid is 5 USD per month and includes 10 million requests. Image requests go from the browser straight to `blog-images.dan-dev.me` and do not pass through the blog Worker (assumption, consistent with the current setup), so images do not consume Worker requests. Assumption: about 1 Worker request per page view (the HTML); other routes, RSC requests and bots add more, so the Free limit may be reached at fewer page views than shown (the real count is unknown).

| Scenario | Workers | R2 reads (Class B) | Total for the blog | Page views per month where the 5 USD budget is exceeded |
| --- | --- | --- | --- | --- |
| No edge cache, Workers Free | 0 USD | (reads - 10 million) x 0.36 USD per million | 5 USD reached at 24 million reads | about 3 million (R2 reads alone reach 5.04 USD). The Free Workers limit (100,000 requests per day, about 3 million per month at 1 request per page view) is reached at about the same point, so a move to Paid would also be needed there. |
| No edge cache, Workers Paid | 5 USD | the same | 5 USD already used; every read beyond the 10 million free ones adds cost | about 1.25 million (10 million reads at 8 per page view). At 3 million page views the total is about 10 USD (5 + 5.04). |
| Edge cache hit rate 95% (assumed), Workers Free | 0 USD | 0.4 reads per page view | 0 USD | beyond about 25 million page views for the R2 free reads, but the Workers Free limit comes first (about 3 million, or fewer). |
| Edge cache hit rate 95% (assumed), Workers Paid | 5 USD | 0.4 reads per page view | 5 USD | R2 reads stay free until about 25 million page views per month; the Paid plan's 10 million included requests are reached first (about 10 million at 1 request per page view). |

Reading the table: **without an edge cache, R2 reads alone would use the whole budget at about 3 million page views per month on Free Workers, and would break the budget from about 1.25 million page views once Workers is on Paid.** The earlier statement that the budget holds without a cache up to a few million page views per month was wrong, because it ignored the Workers plan. **With a working edge cache, image reads stay inside the R2 free tier up to roughly 25 million page views per month, and the Workers plan alone decides the total.** The edge cache measurement above (one image) indicates the cache is working, but the 95% hit rate and the page views are unmeasured, so Phase 0 must measure both before this conclusion is relied on.

**Edge cache.** Cloudflare's documentation says a custom domain on an R2 bucket can use Cloudflare Cache, that by default only certain file types are cached, and that caching all files needs a Cache Everything rule (https://developers.cloudflare.com/r2/buckets/public-buckets/, page last updated 2026-11-12, checked 2026-11-24). Which extensions are cached by default (JPEG, WebP, AVIF) was not verified. The `GET` measurement on 2026-11-24 (one image, one location) showed MISS then HIT with `max-age=14400`, so a Cache Everything rule is not known to be needed for JPEG; for WebP/AVIF variants it is unverified. Setting a longer `Cache-Control` on the R2 objects would reduce repeat downloads by returning visitors (variants are immutable if the file name carries the width), whereas the current 4 hours means a browser re-validates or re-fetches after 4 hours. The edge TTL is a separate setting and was not measured. The 95% hit rate in the table is an assumption, not a measurement. Smart Tiered Cache, which the same page mentions, further reduces reads for misses (effect unmeasured).

**Safeguards.** Phase 0 measures the real hit rate (`cf-cache-status` on `GET`) and PV. Phase 1 decides whether to lengthen `Cache-Control` (see below). A Cloudflare billing notification and a review of the R2 Class B metric after the first month can catch drift early (configuration not done here).

## Decision

We recommend **(a) generating variants at upload time and storing them in R2**, rolled out in phases, with **(b) kept as the fallback** if the upload-flow change turns out to be unworkable.

Reasons:

1. **Cost is low and has no per-image-variant fee, as long as the edge cache holds.** Storage is far below the free tier. R2 reads are billed (Class B), so the result depends on the edge cache: with a working cache the image reads stay free up to roughly 25 million page views per month and the blog-wide total is just the Workers plan (0 USD on Free, 5 USD on Paid). Without a cache the blog-wide budget is exceeded at about 3 million page views per month on Free Workers, and from about 1.25 million on Paid (see "Budget judged for the whole blog"). The cache was measured as working for one image only, which is why Phase 0 measures the hit rate and the page views. (b) is also free at this scale, but its pricing and free-plan terms are controlled by the vendor and the setup on the R2 custom domain is unverified. Note that (b) also reads the original from R2 (cached by Cloudflare), so it is not free of R2 reads either.
2. **No runtime work on Workers.** This keeps the migration simple: the Worker only serves HTML and the images are static files, avoiding the CPU/memory limits of (c) and the first-hit latency of (b).
3. **Smallest dependency on vinext.** If vinext does not support custom image loaders, a plain `srcset` in `BlogImage` still works.
4. **The cost of (a) is mostly one-time effort** (a script and 28 backfills), which is small for a blog of this size.

(b) would win if we want zero changes to the upload flow, or if the author prefers not to maintain variants. That is a reasonable choice and the decision below is mainly about the upload flow, which is unknown today.

### Rollout

**Phase 0: prerequisites (no code change to the product).**

- Confirm how images are uploaded to R2 today and who runs it.
- Measure the real pixel sizes of the 28 images. Extend the one-image `GET` cache measurement (MISS then HIT, `max-age=14400`) to a few more images and to WebP/AVIF test files once they exist, and from more than one location if possible.
- Measure the baseline for one post (LCP and transferred bytes) after the migration, using the `unoptimized` build.
- Check whether vinext supports `next/image` custom loaders and `srcset`. If not, plan to emit `<img srcset sizes>` in `BlogImage`.

**Phase 1: quick wins that do not need new files.**

- Stop passing `priority={true}` to every image. Keep it only for the first image of a post (the LCP candidate) and let the rest lazy-load. In the carousel, load only the current slide and the next.
- Decide on a longer `Cache-Control` for images. The current `max-age=14400` (4 hours) is acceptable for correctness, but a long value (for example one year with `immutable`) is safe for variants whose names include the width and never change. It cuts repeat downloads and revalidation for returning visitors. Setting it on R2 objects or through a Cache Rule is optional and does not block the later phases. Confirm that WebP/AVIF variants are also edge-cached (default cached file types were not verified) once Phase 2 produces them.

**Phase 2: variant generation script.**

- Add a script (Node.js + TypeScript, `sharp`) that takes an original and writes widths such as 480 / 960 / 1600 px as AVIF and WebP, plus a 960 px JPEG fallback, using a fixed naming scheme (for example `<name>.<width>.<ext>`). It could live next to `blog-ops-tool` or in `apps/blog`; place it where the author's upload flow already runs (decided after Phase 0).
- Resolve the open question about the number of widths and quality values by comparing file sizes on a sample of 3 to 5 images.
- The script only writes new objects. It never overwrites or deletes originals.

**Phase 3: use the variants in the blog.**

- Update `BlogImage` to build `srcset` and `sizes` from the naming scheme (a custom `loader`, or `<picture>`), falling back to the original `src` when a variant is missing. Keep the declared `width`/`height` to avoid layout shift, and replace the default 3020x4030 with real dimensions.
- Backfill the 28 existing images, then switch posts over. Existing posts keep working because the original URL stays valid.

**Phase 4: verify.**

- Re-measure LCP and transferred bytes for the same post as in Phase 0 and record the result in this document.
- If the upload flow cannot absorb Phase 2, revisit (b): enable transformations on the zone, replace the loader with `/cdn-cgi/image/` URLs, and keep the same `BlogImage` interface.

### Unknowns to resolve

- How images are uploaded to R2 today. (unverified)
- Real pixel sizes of the originals, the actual edge hit rate and edge TTL over time, edge caching of WebP/AVIF, and current monthly page views. (unverified; one JPEG was measured as cached on 2026-11-24)
- vinext support for `next/image` custom loaders and `srcset`. (unverified)
- For (b): whether `/cdn-cgi/image/` works with the R2 custom domain, which zone must have transformations enabled, and the Images binding limits. (unverified)
- For (c): the real memory and CPU use of wasm decoding a 12 MP JPEG on Workers. (not tested)
- LCP and transfer size numbers in this document are estimates until Phase 0 measures them.

## References

All checked on 2026-11-23.

- Cloudflare Images pricing (page last updated 2026-10-19): https://developers.cloudflare.com/images/pricing/
- Cloudflare Images limits and formats: https://developers.cloudflare.com/images/get-started/limits/
- Cloudflare Images troubleshooting (error 9413, 9422 and limits): https://developers.cloudflare.com/images/reference/troubleshooting/
- Transform via URL: https://developers.cloudflare.com/images/transform-images/transform-via-url/
- Images binding (page last updated 2026-11-18): https://developers.cloudflare.com/images/transform-images/bindings/
- Workers limits (page last updated 2026-11-19): https://developers.cloudflare.com/workers/platform/limits/
- Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/
- R2 pricing (page last updated 2026-10-30; re-checked 2026-11-24): https://developers.cloudflare.com/r2/pricing/
- R2 public buckets and custom domain caching (page last updated 2026-11-12; checked 2026-11-24): https://developers.cloudflare.com/r2/buckets/public-buckets/
