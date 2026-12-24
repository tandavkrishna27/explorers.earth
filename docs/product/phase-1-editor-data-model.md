# Phase 1 · How the editors store and share information

**15 December 2026 · Product fields and editor behavior**

See the [technical architecture](phase-1-architecture.md), [relational model](phase-1-data-design.md), [Guide and Trip contract](phase-1-itinerary-contract.md) and [schema review](phase-1-architecture-review.md). Exact endorsement targets use the shared recommendation subject relation. Experience context adds only the specific editorial fields.

[Walkthrough](phase-1-walkthrough.html#hub) · [Experience journeys](experience-journeys.md) · [Guide field audit](guide-field-audit.md) · [Product requirements](product-direction-draft.md) · [UAT findings](phase-1-uat-review.md)

**One Experience can have many recommendations, many organizers and many dates.** Each author owns their recommendation. Each organizer controls their own offering and dates. A Guide can refer to any of these. Each Trip owns a separate, editable copy of its itinerary.

**Review by journey** · [Experience catalog and images](#experience-catalog-and-images) · [Who controls a record](#ownership-and-claims) · [Sharing and QR](#sharing-and-qr) · [Itinerary, schedule and tips](#itinerary-schedule-and-tips) · [Budget](#planning-estimates-and-future-prices) · [Public Explore](#public-explore) · [Contract checks](#contract-checks)

| Decision | Where the information lives |
|---|---|
| What is Hampta Pass? | One shared activity, with reusable descriptions, locations and artwork. Five operators each control their own version. |
| What does Maya recommend? | A recommendation in her Experience list points to the exact activity, course, operator’s version or dated event she chose. |
| What happens on Day 3? | The Guide sets the itinerary. Creating a Trip copies it once. The Trip supplies calendar dates and participant arrangements. |
| What does it cost? | Keep optional planning estimates and item costs in the Guide and its Trip copy. A future seller sets a separate price for a dated offer. |
| Who can open a QR code? | The same people who can open the current viewing link. The QR cannot give editing rights or reserve a spot. |

## Existing database boundaries

The evidence below comes from the locally cached [4 November main revision](https://github.com/MeteoriteLabs/explorers.earth/tree/24d3b2c806867bd20dc4349dad12743f009c9fbe/). The [checked-out app](../../explorers-earth/CLAUDE.md) describes an older Strapi integration. The deployed revision needs confirmation. The following sections propose changes to the PostgreSQL design. No migration has been applied.

The [walkthrough](phase-1-walkthrough.html#experiences) uses local examples. Switching roles, sending an invitation, changing attendance or reviewing a future purchase in the demo has no effect on a real account, email, booking or payment. Treat the checks below as requirements for the target build.

| Existing contract | Implication for the editors |
|---|---|
| [Entities, identifiers, lists and recommendations](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/migrations/0029_explorers_recommendations.sql#L2-L105) separate the shared item from each account’s note. List membership requires the same account and category. | Add `experience` as an entity kind and `experiences` as a category. Update category checks, the kind guard, [category revisions](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/migrations/0031_explorers_content_revision.sql#L10-L15), editor contracts and public readers together. |
| The [write path](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/server/repositories/explorersRecommendationRepository.ts#L339-L350) requires a matching list and revision. [Public reads](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/server/publicProfile/publicPlacesProjection.ts#L45-L55) check account, category, list and recommendation. | Prefill the list when known. Otherwise offer pick or create. A draft list stays a draft. Hosting needs its own publication path so it can exist independently of any endorsement. |
| [Links between lists](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/migrations/0070_explorers_list_links.sql#L9-L20) distinguish the host and linked categories. The current checks omit Experiences. | Extend both ends of the link contract. Maya can connect her Bali Places list to her Bali Experiences list. Each list keeps its own membership, revision and audience. |
| The [checked-out Guide queries](../../explorers-earth/src/features/Guides/api/queries.ts#L16-L45) request a Guide estimate and day budgets. The [newer Guide contract](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/shared/explorersGuideContract.ts#L345-L373) has optional estimate, currency, basis and tier. | Preserve optional planning information on both the Guide and the Trip copy. A future ticket price belongs on the seller’s dated offer. |
| [Place facts](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/migrations/0046_explorers_places_catalog.sql#L24-L55) and the [location snapshot](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/shared/explorersPlaceContract.ts#L126-L136) separate identity, display values and private details. | Preserve the selected place ID when available. Store manual locations with their own ID. Keep coordinates as a pair or leave both empty. |

### Contract checks

Run `node --test docs/product/ux/check-model.cjs` from the repository with the pinned Git revision and the existing `tunes` development dependencies available. The [read-only checks](ux/check-model.cjs) load that revision’s actual [Guide contract](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/shared/explorersGuideContract.ts) and currency rules in memory. **All six checks reproduced the expected behavior on 14 December.** Three deliberately demonstrate gaps. They exercise sample data at the contract boundary. They do not certify PostgreSQL, the deployed application or the proposed extensions.

| Checked | Observed | Required before release |
|---|---|---|
| Budget, repeated visit and pagination | An omitted estimate, a zero cost and a separate tier all validate. Two visits to a café can carry different tips. An owner response can include at most 20 sections, so the 25-day sample needed two pages. | Keep precision and visit IDs. Use a single consistent source revision for the entire copy, including the final page. |
| Public itinerary conversion | Of four ordered entries, only the two places survived the [legacy public conversion](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/server/publicProfile/publicGuidesProjection.ts#L48-L68). It omitted the schedule note and the linked book and lost the exact 06:15 time. | Return the complete ordered set of permitted entries and exact labels to the reader. Use the same result for a direct URL and a scanned QR. |
| Experience and expenses | The v2 editor rejects a direct Experience entry and a budget entry without a provider place ID. | Introduce typed references and expense rows before allowing these writes. Never invent a Google place ID for a trek or an online class. |
| Validation gaps | The shared schema alone accepted duplicate budget rows for one visit and the string `2027-02-30`. This does not establish that the database would commit either. | Validate real calendar dates on write. Reject duplicate base costs, keep separately entered expenses distinct and flag existing conflicts before summing. |

## Experience catalog and images

Use the existing **entity ID** as the catalog ID. Put one row of Experience-specific facts under it and keep repeatable data in related records. The catalog can include a shared trail or a school’s original course. Only a shared activity explicitly approved for reuse can prefill a new organizer’s offering. Continue to show eligible originals in Recommend.

| Proposed record | Fields and checks |
|---|---|
| `entities` + `experience_entity_details` | One-to-one by entity ID, guarded by `kind = experience`. Store title, shared activity or original, primary family, optional summary, delivery and format, optional typed duration, season, reusable flag, revision, source and archive state. An original may cite a related shared activity. Keep a private contribution out of public lookup until it qualifies for publication. |
| Family, tags and aliases | One stable family ID, localized display name, icon key and default artwork key. Store many searchable tags and aliases with locale, normalized text and source. Hamta and Hampta can resolve to one reviewed ID. Allow identical names for different works, places and providers. Use reviewed provider identifiers where available. Normalize search strings only for finding candidates. |
| Locations, steps and practical details | Reference the main place or area, ordered route stops, outline, language, level, accessibility, requirements, equipment and packing links where known. Preserve the distinction between an unspecified value and an explicit answer. Each step keeps its own position, day, location and optional photo. |
| `experience_media` and default artwork | Each attachment has an exact parent, slot, order, asset reference, uploader or source, permission to display and to reuse, credit, alt text and version. Allow one active cover per parent and ordered gallery and step images. Keep product-owned illustration and icon keys in an approved registry, separate from account uploads. |
| Provider, offering, run and session | Reference the catalog ID and keep stable IDs for each narrower target. The provider can customize their description, imagery and plan for their offering. Run and session records hold time, capacity scope, assigned team and changes. Recommending an offering keeps that operator’s ID through an edit or reschedule. |

**Example.** A new host selects Surfing in Canggu. Suggest the title, Outdoor family, area, estimated two hours, permitted outline and cover. Show these as editable suggestions. Start the owner’s dates empty, audience private and participation view-only. No other operator’s name, terms, guests or exact meeting details transfer. A student selecting a school’s 25-day course in Recommend sees the course and school together. They can add their own photos to their recommendation. Their upload never replaces the school’s cover.

### Image selection and reuse

1. Choose the visible photo attached to the record being displayed. An organizer’s cover belongs on their offering. A personal photo belongs beside the author’s recommendation. A shared trail card never adopts the first operator’s image.
2. Otherwise use an eligible catalog cover for that activity, then the family’s illustration and icon. Cover all [eight families](product-direction-draft.md#candidate-experience-families). Use the generic compass when the family or artwork is unknown. An optional step with no photo can omit its image.
3. A loading failure, unavailable attachment, withdrawn permission or archived source falls through to the next eligible option. A missing private image must reveal no URL, caption or hidden count. Include accessible text for meaningful images and hide decorative icons from screen readers. Never imply that an illustration depicts a particular venue.
4. Store a referenced catalog revision and the organizer’s own edits. Never silently replace an edited title, plan or uploaded cover when defaults change. Resolve permitted fallback artwork at read time. Clearing an override returns to the current eligible fallback. Recheck visibility and reuse rights for thumbnails, detail views, Explore, public share previews and copies.

**Storage gap.** The existing [media asset and variant tables](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/migrations/0024_explorers_profile_media.sql#L1-L43) provide account, purpose, status, dimensions and alt text. Extend purpose checks, attachment ownership, cleanup and [public media reads](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/server/repositories/mediaRepository.ts#L94-L140) for Experiences. Resolve each requested size from a ready asset. Avoid storing a second copy of the image or an expiring URL on every draft. Treat viewing eligibility and permission to publish a copy as separate decisions.

## Recommend and Host

Both actions start with a search of the curated catalog. Keep the entered name, source screen and selected list when a match is missing. Allow incomplete private drafts. **Recommend** adds a personal endorsement. **Host** lets an authorized organizer manage their own offering and dates. Selecting a match never grants management or booking rights.

The two searches share catalog IDs. **Host** suggests only reusable activities, with organizer management under **Hosted by me**. **Recommend** also returns specific programs and offerings. Resolve known spelling variants such as Hamta and Hampta by alias. Require stable IDs to identify a program and provider, since names can collide.

| Decision | Rule for the editor and saved record |
|---|---|
| Which list? | An Experience list is a collection of that profile’s Experience recommendations. Search or create within the active account and Experiences category. Prefill only when entered from a specific eligible list. Otherwise require a deliberate choice, even if the first result is public. New lists start private. Show the intended audience before saving. Retain the draft if the list disappears or its visibility changes and ask the author to confirm the destination again. |
| Who ran a shared activity? | On an existing or missing activity, offer provider lookup by name, handle or place and an option to suggest someone missing. Skipping the provider keeps a shared route recommendation general. Choosing an operator targets their offering when known. An unmatched name stays a reported association, with source and contributor. Never overwrite another operator, assign the shared route or transfer an attendee list. A managed course keeps its assigned provider. |
| What can prefill? | Use [eligible catalog facts and artwork](#experience-catalog-and-images). An unknown host or self-guided label alone cannot authorize reuse of a creator’s program. Never copy another host’s dates, roster, credit, invitations, private instructions, access links, consent, price or booking permissions. |
| What do tabs save? | **Details → Plan → Dates → Access → Preview** operates on one hosted draft. Plan is optional. Preserve valid edits across tabs, flag incomplete fields where they belong and recheck the full draft at publication. A missing date keeps joining off. A recommendation never needs a hosting draft or attendance record. |

| Editor control | When required | Proposed storage and behavior |
|---|---|---|
| Recommend an existing item | Target, signed-in profile and list | Autofill the selected record and show suggested places. Write `recommendations` and `collection_items` together. Keep the author’s optional note, photos and source or reel separate from shared facts. `recommendation_subjects` points to the selected activity, offering, run or session. `experience_recommendation_context` holds an optional place, suggested provider, source link and self-guided hint without changing the catalog. |
| Recommend a missing item | Only title and category for the new record | Preserve `entities.title`. Suggest a category and allow correction. Store it in `experience_entity_details` keyed by entity ID. Summary, place and provider are optional. Optional details can indicate a self-guided activity. Omit delivery, attendance and booking controls. Keep the same author and list requirements as an existing item. |
| Find a provider | Optional for a shared or missing activity | A venue can suggest several providers. Require an explicit selection. Only a reliably identified provider from a public contribution can produce an unclaimed public profile. Restricted contributions stay within their audience. |
| Host an Experience | Responsible account, title, category, summary, public place or online delivery, and audience | Start from scratch or from an eligible shared activity. Manage existing offerings from Hosted by me. Keep the host’s description and optional format on their offering. Guided, instructor-led, group outing or a custom label describe the activity. They have no effect on who can join. |
| Main location | Optional on a recommendation. Supply a public area or online access method before enabling participation. | Start with one place search and manual entry. Store selected or manual name, address, optional place reference and coordinates in `experience_locations`. Allow optional stops, an area and date-specific venue changes. Keep the main location when a date changes. Online events need no physical pin. |
| Typical duration | Optional | Store quantity, unit, optional extra minutes and flexible status. Preserve “25 days” as entered. An omitted estimate stays unknown. A flexible duration never creates a calendar date. |
| What you’ll do | Optional. Require a title for each added step. | Ordered `experience_steps` hold a stable step ID, title, description, optional photo asset, stop reference, day and duration. Use the same editor for route, agenda or curriculum. Moving a step preserves its photo and stop. |
| Things to know | Optional | Keep language, skill, intensity, age, accessibility, preparation, inclusions and exclusions individually editable. Packing rows can be plain text or link to a Product or list. Check each link’s audience at display time. |
| Profile claims | When a provider takes control | A shared trail has no exclusive owner. Claiming a profile immediately unlocks clearly assigned originals and offerings, with optional bulk review. A venue, mention or recommendation confers no control. An unknown provider can remain unresolved. |

Validate that each specific offering, run or session belongs to the chosen Experience. Allow one active endorsement per list and exact target. Repeating the action opens the existing note. A different list can carry a different note through a separate recommendation row. Count distinct visible authors once per target. A connection from **Add Place** preserves the Place draft and creates a reference only. [Connection and attribution rules](category-linking-matrix.md) apply across categories.

### Rules that keep the fields consistent

- Keep descriptive format, delivery details and scheduling independent and nullable. A self-guided walk can appear as a recommendation with no dates. A community suggestion with unknown geography stays unpinned. A suggested place becomes a saved link only when selected.
- Use one duration value with a positive integer amount and unit or a flexible flag. Extra minutes are 0–59 for an hours estimate. Omission means unknown. An optional seasonal or recurring description never creates attendance slots. Store actual scheduled times independently.
- Each step belongs to a single outline owner, either the shared activity or the organizer’s version. Give each step a stable ID and a unique position within that outline. Keep route stops in the same order as the steps by linking a stop’s location to its step. Require a place on each route stop. Day numbers are positive and ordered. Validate a dated run against its final day, with the timezone determining the calendar day. Agenda minutes are estimates and may omit breaks.
- Give cover, step and recommendation photos separate media links. A contributor can change their photo without changing the host’s cover. Apply the relevant visibility check before returning the file, thumbnail or URL. Keep private meeting fields out of those responses.
- In the mock, the related link is a URL. For production, represent internal packing links by their typed IDs. A link to a Product does not create an endorsement or make a private list public.

### Ownership and claims

Keep the login, public profile, provider relationship and contribution separate. Use the login for private Saved and attendance records, the profile for publishing, and scoped permissions for invited editors. A signed-in account can save or join before it has a public username. Personal, Creator and Business follow the same publishing rules.

| Situation | Management rule |
|---|---|
| Five companies run Hampta Pass | One shared activity remains unowned. Each operator’s profile controls only its own offering and assigned dates. Naming an operator on a recommendation creates no rights over the activity. |
| A student recommends an original course before the school joins | Store the course’s responsible profile, source of the association and its status. A successful, uncontested profile claim unlocks the clearly assigned course immediately. Bulk review is optional. The student keeps their endorsement and photos. |
| Two schools have the same name, share a venue or dispute the association | Keep the association pending. A handle, venue or name alone never transfers control. A conflict about one program leaves unrelated assignments intact. Preserve both public URLs and QR destinations when the claimant already has a separate public profile. |
| Someone is an editor, instructor or co-host | Retain credit and a scoped permission with an acceptance record. Editing the plan leaves dates, attendance, access and cancellation under owner control. Removing the editor ends their access within that scope. |

**Implementation dependency.** The [current binding](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/migrations/0022_explorers_identity.sql#L105-L119) pairs one login with one account. [Initial account creation](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/server/auth/initialAccount.ts#L9-L33) can run on sign-in. Resolve a pending claim before that step creates an extra publisher. Distinguish a login with only private activity from an existing published profile. Apply a successful claim once, in place, preserving IDs, visibility, history and participant commitments. If the binding cannot be resolved safely, leave the claim pending for [admin review](super-admin-v1-application-review.md). Claiming never activates verification or Sync.

## Dates, team and attendance

For Experiences and Trips, require the [explicit local start and named zone](../superpowers/plans/2026-12-15-phase-1.md#shared-clock) before accepting participants. Show the departure time first and a viewer-local conversion when different. Date-only Trips remain available for planning.

| Proposed record | Required fields and rules |
|---|---|
| `experience_offerings` | Link an Experience to its organizer. Allow optional format, outline changes, inclusions and usual logistics. A one-off outing can skip the offering and refer directly to a shared activity. |
| `experience_runs` and `experience_sessions` | A run references its Experience, organizer and optional matching offering. A session belongs to one run. Store local dates, times and timezone, with optional instructor and venue overrides. Keep an undated listing view-only. Show real calendar dates. The prototype converts day offsets into dates for display. When the start moves, preview each shifted date and flag sessions outside the range. A course can have many sessions and a single cohort roster. |
| Restricted logistics | Keep meeting point, pickup, access instructions and online joining URL separate from public geography. Support **Same as activity location** and date-specific overrides. Show visitors how details will be shared. Reveal restricted details only to authorized viewers. |
| Invitations and access | Scope roles to the particular record. Store recipient, purpose, expiry and acceptance separately from public credits. [Account memberships](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/migrations/0022_explorers_identity.sql#L105-L118) currently support owner only. Accepted editors can change content. The owner controls audience, roster, cancellation and changes affecting participants. |
| `participation_targets` and `participations` | Attach each target to exactly one dated run, independently joinable session or Trip. Only its owner sets participation and capacity. Default to **View only**. Enable **Join free** or **Request to join** for a published public date with organizer, timezone, location or online arrangements and access instructions. Allow **Invites only** on eligible dates shared with invited people. Store one attendance row per target and attendee, shared by co-hosts. |

### Who can share, invite or join?

- **Owner.** Open a hosted date or Trip to manage people and invite by email. Describe the visitor’s sign-up setting as a status. Never offer the owner a button to request a seat from themselves. A preview must have no effect on attendance. The Trip’s Share and Manage people controls refer to the same invitations and audience.
- **Viewer or editor.** A share URL carries only its permitted viewing access. Private stays owner-only. Before inviting someone to owner-only content, explicitly change the audience. An accepted editor invitation grants scoped content access. Neither the URL nor editing access creates attendance or grants control over participants.
- **Invited participant.** Store one pending invitation per target, intended recipient and purpose. Use the earlier of 14 days after sending and the activity start as the deadline. Allow resend and revocation. Require the matching signed-in identity and explicit acceptance. An owner’s direct participant invitation can confirm a place even on a request-based date. Recheck eligibility and remaining seats. Declining, forwarding, opening the link or accepting an editor invitation consumes no seats. Accepted access survives the invitation deadline.
- **Traveler.** Check access, status and the optional positive capacity limit in the same transaction at join, invitation acceptance or approval. Pending requests and invitations hold no seats. Resolve repeat attempts and overlapping requests against the same attendance row. Withdrawal releases a confirmed place. Rescheduling retains existing places and triggers notifications. Cancellation closes joining and outstanding invites. Timeline shows private participation status.

**Recommended cutoff.** Date-only Trips can be planned and shared for viewing. Require an explicit local start time and IANA time zone for participation. New joins, requests, approvals and participant invitation acceptance close at the resolved start instant, just as for a hosted Experience. Same-day arrivals can join before that time. Never infer a time from midnight or the first stop. See the [shared clock](../superpowers/plans/2026-12-15-phase-1.md#shared-clock).

See [invitation and link rules](product-direction-draft.md#email-invitations-and-share-links) for expiry, wrong-account handling and access after acceptance.

For a 25-day cohort, connect attendance to the run and show the sessions within it. For a weekly drop-in class assign an independent target to each joinable date. Prevent the same capacity pool from being sold or joined twice through both levels. Track dates in local calendar time with an explicit timezone and resolve the start instant for deadlines. Check leap days, midnight crossings, missing or ambiguous local times and earlier starts after rescheduling. An invitation cannot outlive the new start or be revived by moving it later.

Write the state change and its notification record together. Deduplicate on event, recipient and channel. Timeline reads the current participation status. Repeated delivery of an email cannot approve, reserve or restore attendance. Review a proposed reduction below confirmed capacity before saving. Never silently drop attendees when restricting access, cancelling a public link or changing a date. Handle an owner-only transition with active participants explicitly before removing anyone’s view of their commitments.

### Future paid bookings for Experiences and Trips

**Paid booking stays disabled in Phase 1.** No prices, checkout, payment holds or payouts are active. The following lifecycle is a proposal for a later review. [Compare the two proposed booking journeys](phase-1-walkthrough.html#bookingPreview).

| Choice on a dated Experience or Trip | What a visitor sees | What consumes a spot |
|---|---|---|
| View only or missing date | Details for authorized visitors only | No public sign-ups. An undated plan allows viewer or editor invitations only. A dated Trip can still invite specific participants separately. |
| Invites only | An eligible recipient can review the specific invitation and accept or decline | One accepted participant, subject to the date’s limit |
| Join free | Join free, confirmation, then Going in Timeline | One confirmed participant |
| Request to join | Request to join, then Pending | One approved request |
| Paid booking, future | Price, availability, policy, then Book and review | A temporary hold followed by a confirmed booking, counted once |
| Full, cancelled or unavailable | Accurate status and no active join or purchase action | No new places |

The signup mode is an owner decision for a specific date. Derive the visible action from that mode, publication, access, schedule, inventory and the viewer’s current status. Keep the activity format independent. A recommendation, a Guide and a Trip’s linked itinerary entries cannot open checkout on their own.

1. **Owner prepares a date.** Attach terms to one eligible participation target. Record seller, currency, price, inclusions, capacity, cancellation terms and who handles support and refunds. A Trip’s itinerary never creates separate bookings for its stops. Preserve existing free confirmations without charging attendees.
2. **Traveler reviews and pays.** Show the exact date, organizer, total, terms and remaining capacity before checkout. A future `bookings` record links buyer, target, quantity and a snapshot of the accepted price and terms. Reserve seats briefly against the same limit used by free attendance. Release expired or failed holds.
3. **Confirm once.** Verify payment before confirming a booking. Convert the hold to confirmed seats once, link attendees to the existing roster and show the receipt in private Timeline. Count each seat once across bookings and attendance. Repeated payment messages must never duplicate seats or charges.
4. **Manage changes.** Notify affected travelers. Track cancellations, released seats and refund status separately. A change to a Guide, recommendation or linked itinerary cannot alter a purchase. If incentives are introduced later, keep at most one eligible direct recommendation ID per referral. No commission chains or automatic credit to earlier recommenders.

## Guide and Trip editor

To publish an itinerary Guide require a mapped stop visible to the intended audience. A note-only itinerary stays editable as a draft. Theme Guides and personal Trip planning remain independent of this rule.

| Editor area | Existing storage and proposed extension |
|---|---|
| Create Guide or Create Trip | Preserve `collections`, `guide_collection_details` and `guide_sections`. Add `trips` with owner, unique itinerary collection ID, optional source Guide ID and source revision, dates, local departure time, zone, resolved instant, logistics, audience and status. Each departure gets its own Trip. A blank Trip creates a private itinerary. Keep that copy off the Guides tab until explicitly saved as a new Guide. |
| Share a Trip | Read the same audience and invitations in Share, Manage and Manage people. Distinguish Viewer, Editor and Participant. Enabling a guest’s participation requires dates, local start time and named zone. An itinerary link grants no access to a restricted Experience. |
| Journey | Extend [ordered day items](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/shared/explorersGuideContract.ts#L140-L180) with a versioned Experience reference, optional offering or date, local ID, position, time label and permitted display snapshot. Keep legacy place-based activities intact. Use a separate manual-place variant when a Google ID is absent. |
| Stay, transport, budget, tips and packing | Preserve the [full day blocks](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/shared/explorersGuideContract.ts#L249-L274). Keep costs tied to local entries, including Experiences without a place ID. Pair exact amounts with currency. Remap transport endpoints, costs and checklist IDs when copying. Flag invalid routes or date conflicts for review. |

Copy all accessible days from a consistent source revision once. Preserve source credit where visible. Exclude restricted notes, restricted media, permissions and attendees. Later edits stay independent. A public Trip exposes only its permitted itinerary. Record reuse internally without listing other people’s Trips on the Guide author’s profile. Joining a Trip reserves no places in its linked Experiences.

### Sharing and QR

In [Share](phase-1-walkthrough.html#tripShare), derive **Copy link**, **QR code** and **Download QR** from the same saved viewing URL. Render the QR locally. An unsaved audience change cannot expose a link or change the QR. Handle a Guide and a Trip separately, even when one was created from the other.

| Saved audience | Link and QR | What a scan does |
|---|---|---|
| Public and published | Canonical public viewing URL | Opens the current public itinerary. When access is restricted later, the same URL must enforce the new rules. |
| Anyone with the link | Current forwardable viewing URL. Warn the owner that a photo of the code is sufficient to share access. | Validates the active share and its target. Disabling the link or leaving this mode revokes it. Returning to link access issues a new URL. Old printed codes remain disabled. |
| Shared with invited people | No general link or QR | Invite named recipients through the invitation flow. An old code grants no additional access. |
| Private, draft or archived | No general link or QR | The owner can reopen their workspace. Other viewers receive no record details. |

The pinned [collection visibility constraint](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/migrations/0029_explorers_recommendations.sql#L23-L34) currently allows only public or private. Model the four audiences explicitly and separately from draft or published status. Store a revocable link against the specific resource ID with its version, issue time and disabled time. Never encode an email invitation, personal data, edit credentials, meeting directions or the source Guide’s URL in a Trip QR. Check current access at every open, including after a rename, profile claim and link change. A completed share gives no automatic spot. Recipients cannot be made to delete screenshots, so a protected document must never be embedded directly in a code.

### Itinerary, schedule and tips

| User intent | Source of truth | Behavior during an edit or copy |
|---|---|---|
| “Day 3, meet at 06:15” | Local day, ordered entry ID, exact time or period and optional schedule note | Show in Journey and the authorized itinerary. A change to the start date shifts the local day label. A schedule note stays out of Tips. Store restricted instructions separately. |
| “Ask for the garden table” | Optional tip on this visit, stay, linked item or Experience | Tips reads the same field beside the stop name. Editing it updates that one visit in Journey. Reordering preserves the association. Removing the stop removes its tip from the summary. |
| “Carry small notes for the markets” | General advice on this Guide or Trip copy | Show once under general tips. Never infer this field by concatenating the itinerary. |
| What to pack or prepare | Ordered packing rows and preparation tasks, each with its own local ID | Keep checklist text, order and permitted links. A new traveler can start with unchecked tasks. Do not change completion state in the original Guide. |

The [existing contract](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/shared/explorersGuideContract.ts#L83-L100) already carries place tips. Preserve them on migration. Keep ordinary notes, day descriptions and legacy free text in their own fields. Add optional tips for other eligible entries when extending the strict [ordered block version](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/migrations/0069_explorers_guide_day_items.sql#L36-L72). Read existing v2 blocks during rollout, teach all readers the expanded format before enabling new writes and refuse lossy saves from older clients.

### Planning estimates and future prices

Keep **Budget** optional in the itinerary. A traveler planning an independent visit can estimate spending without hosting or buying anything. Copy permitted Guide estimates, their basis and day entries into the Trip’s own itinerary once. Later edits affect only that copy. A missing amount stays unknown. A zero estimate never opens free joining.

**Public visibility.** A new Guide estimate starts hidden. An explicit organizer setting can publish the overall amount, currency and per-person or whole-plan basis. Itemized expenses stay private. The Trip public read model omits itinerary estimates, cost summaries and itemized expenses. Public departure and inclusions remain available according to Trip access. Future paid participation uses its separately configured booking price.

For example, a Bali Guide estimates ₹30,000 per person for the week. Maya copies it into her Trip and revises the estimate to ₹32,000. In a future paid flow, an organizer could charge ₹20,000 for specified accommodation and transport. Show the price beside its inclusions and terms. Never prefill the seller’s price from the Guide, treat the difference as an amount due, or add the full estimate to the checkout total. Changing the estimate cannot modify a quote, accepted price or refund.

**Calculation.** Store exact nonnegative decimal amounts with their currency. Apply the [existing minor unit rules](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/shared/currency.ts#L24-L65) to each currency. For example, preserve three digits for KWD and whole amounts for JPY. The overall estimate, optional per-person or total basis and spending tier stay distinct. Keep legacy descriptions such as a price range readable without inferring a number. Show unpriced entries as unknown.

**Cost identity.** Keep at most one base cost for each itinerary entry, overnight stay or transport leg. Both Journey and Budget edit that same value. A separate expense has its own ID and can exist without a place. Retain a budget-only value if the visit has no amount. On migration, count identical copies once. If the timeline and budget disagree, preserve both for review outside totals. Never add the overall estimate or a ticket listing to itemized costs. Hide a restricted row’s amount, tip, dependent fare and contribution to totals together.

### Copy and cost invariants

A Trip gets a new itinerary ID and a reference to the source revision. A reusable Guide can produce many Trips. Each Trip uses exactly one private working itinerary. The working itinerary stays out of the Guides list. A participant can see only the permitted parts of the Trip. Saving it as a new reusable Guide strips private logistics, attendance, invitations and specific departures.

| Change | Expected result |
|---|---|
| Move a visit or add another visit to the same café | Preserve each visit’s own local ID, note and cost. Recompute travel links using consecutive endpoints. If an old leg no longer fits, retain its fare for review, outside totals and shared views. The owner can restore it as an expense or discard it. |
| Add an overnight stay | Check-out is later than check-in and within the plan. Repeated labels on subsequent days reference one stay. Count the total once. |
| Set a budget tier and enter an estimate | Keep the comparison estimate and its per-person or whole-plan basis separate from the sum of itemized costs. Group totals by currency. Store exact amounts, preserving a zero cost as distinct from unknown. |
| Edit a Trip day or change dates | Scope edits to the Trip’s own revision. Never truncate out-of-range stops. Let the owner adjust the copied plan or extend the dates. Recheck selected hosted dates. A date mismatch does not book or cancel anything. |
| Publish an itinerary | Return ordered authorized entries and allowed costs. Exclude internal fare reviews, private links, hidden notes, rosters and exact meeting instructions. Owner-only data must stay out of public responses, including previews and counts. |

**Copy boundary.** Read and validate the source on the server at the requested revision. Copy all permitted sections, even empty days, before making the new Trip visible. A Theme starts with unassigned ideas. A blank Trip gets a fresh private itinerary. Allocate new IDs for visits, stays, legs, tasks and expenses. Remap endpoints and cost references together, using the original section ID and local entry ID as the lookup pair. Keep source subject IDs and allowed credits. Preserve a different Trip’s team, dates and roster by excluding all three from reuse. A stale revision or missing page aborts the copy, retaining the draft for retry. The same submitted operation must return the existing Trip if retried. Count Guide reuse once per successful Trip, privately.

**Date boundary.** Derive Day N from the Trip start plus N−1 local calendar days. A seven-day Trip starts and ends six dates apart. Pending dates are valid for planning. Keep them out of Upcoming and disable participation. Changing dates never shortens a seven-day itinerary without review. Check an Experience’s start, end and timezone as well as its duration. If a hosted date changes, display the conflict without moving the Trip or altering attendance automatically.

## Public Explore

Build the map, list and detail panel from the same permitted public data. Preserve the visitor’s query, selected category IDs, recommending profile, area, Items or Lists, sort and current selection. Back also restores scroll and zoom. Signing in adds personal actions and statuses separately. It must never expand the public result set with the visitor’s private records.

### What appears on the map

| Category | Result identity and default geography | Example of a protected boundary |
|---|---|---|
| Places | One confirmed venue or branch at its own location | Multiple recommendations of the same café share a pin. Saving a dish records the selected dish under that restaurant bookmark. |
| Experiences | A shared activity or original at its permitted location, public route or area. Compare public organizers and dates inside the activity. | Five providers on one trek can produce one activity card and five organizer choices. Hosting does not count as an endorsement. Keep private pickup points and online access out of markers. |
| Guides & Trips | A reusable Guide or a separate public Trip at its permitted destinations or route | Never expose a Trip’s working Guide as a second search result. Hide another traveler’s reuse from the original author’s page. |
| People | The recommended person’s opted-in region | A person as a subject is distinct from the author filter. Link their public profile only after an explicit match. |
| Books, Movies & Shows, Games, Apps & Tools, Products | The shared item ID grouped by the **public region of the recommender** | An app recommended from Sweden need not be available there. A book’s setting, a filming location or a stockist belongs to its own explicit connection. |

Support **Recommended from** for any category with an actual endorsement. Use the precision the author chose for publication. Never infer a street, city, region or country from a private address, a device position or a venue’s coordinates. Worldwide lists retain results with no public geography. They have no marker or proximity score. In mixed results expose the meaning of each marker. Place, route and profile geography are different facts.

The [Guide contract](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/shared/explorersGuideContract.ts#L280-L318) uses flat destination coordinates, a separate route structure with `Geometry` and nested `geometry.location` for a day visit. Adapt each at the map boundary. Preserve the original stored shapes. Require both coordinates within range, allowing zero. For a missing point keep a readable list. A renderer failure must not erase the itinerary.

### Profile lookup at scale

Start Explore with the active profile ID unset. Use the shared search field to query permitted public names and handles. The initial page never needs the account directory. Return a small ranked group with profile ID, display name, current handle and permitted thumbnail. Resolve duplicate names by handle. Use a stable ID for the chosen profile even when the handle changes. Personal, Creator and Business profiles share this lookup. The People category is independent.

For the live service, index normalized handles and searchable name tokens. Limit the first group to four suggestions and support further matches with a cursor. Ignore stale responses, recheck visibility when a suggestion opens and preserve the previous search on errors. Keep typed text separate from the last submitted item query. Previewing a profile preserves that query. Applying or removing the profile changes only the author restriction. The offline example simulates the first group with a short local fixture.

### How to compute a result

1. **Eligibility first.** Check active public profile, enabled category, publication, archive status and audience. Exclude samples, blocked records, unlisted URLs and restricted links before calculating suggestions, counts or thumbnails. For a hosted item, check the activity, offering and selected date independently. Carry a precise target type and ID into actions.
2. **Filter before grouping.** Match any selected category, then apply the remaining filters together. A profile preview leaves filters alone. Applying Maya’s map limits results to her endorsements. Other profiles can appear in a separate expandable row on the same item. Include only their public contributions to the precise target. Opening the row leaves the map and Saved unchanged.
3. **Group by identity.** Count distinct matching items or distinct matching lists for each group, independently of pagination. On cards count distinct public authors once per item across their lists. Count public operators separately. Asha and Aditi recommending Swiggy in Delhi and one person recommending it in Mumbai produce one app in India, two authors in Delhi and three in India. Recompute the parent total instead of summing child counts. Repeated route stops and duplicate membership in lists follow the same rule.
4. **Preserve context.** A list opens in its published order, with inaccessible children omitted. An item can open within it and Back returns to that list. A profile’s public area can split into smaller regions only as far as its published precision. At the same point, show a chooser for distinct items. Keep a selected off-screen card separate from counts after a pan. Bind pagination to the active query and ignore responses from older searches.
5. **Save the exact choice.** A private bookmark is unique per login and selected target. Add a live recommendation reference only when the reader saves that tip. A whole list or Guide gets its own bookmark. Save no other members automatically. Recheck visibility when reading, including media, annotations and the source’s identity. If one endorsement disappears, preserve other accessible sources and the reader’s own notes. Only an eligible dated target can open a participation action.

The [existing search request](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/shared/explorersSearchContract.ts#L7-L11) takes a single category and [reads recommendation rows](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/server/application/searchQuery.ts#L30-L43). Extend public reads for multiple categories, hosted work, Guides, Trips, geographic scope, grouped counts and stable pagination. Do not build a world map by combining the first page from each category. Reuse [eligibility checks at both ends of a connection](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/server/publicProfile/publicListLinkProjection.ts#L4-L27) for list-to-item, item-to-list and item-to-item links. Prevent self-links and avoid recursive expansion. The owner’s [existing Guide item lookup](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/server/application/guides.ts#L213-L232) needs a separate access-checked reference for a third party’s public item.

### Implementation boundaries

- **Category registration.** Add the ninth category to account settings for existing and new profiles, category ordering, revisions, public projection, publication, links, media and search together. Keep it hidden until the profile publishes. Extend the [curated category rules](https://github.com/MeteoriteLabs/explorers.earth/blob/24d3b2c806867bd20dc4349dad12743f009c9fbe/tunes/migrations/0067_explorers_curated_taxonomy_catalogs.sql#L17-L48) where applicable. Preserve Guides as structured collections. Do not convert an existing Guide of type `experience` into a catalog activity.
- **References and duplicate prevention.** Enforce a valid parent chain from session to run, optional offering and Experience. Give each exact target a stable key, including the base activity when no narrower target applies. Uniqueness covers active list membership and exact endorsement identity separately. An accidental resubmission cannot generate a second account, list entry, Trip or confirmed place.
- **Rollback and review.** Preserve unsaved edits on a stale revision or partial response. Reject malformed references before changing the stored itinerary. Recheck access to linked children and invalidate public images, search, map counts and share previews on visibility changes. Claims, permissions, concurrent attendance, cross-account copying and revocation require integration tests against the actual target build.

## Checks before implementation

- **Quick recommendation.** Select an existing program and inspect suggested places. Add a missing course using just title and category in a selected list. Skip provider, location and note. Both paths preserve attribution and leave scheduling controls unavailable.
- **Destination.** Try same-name Bali lists in Places and Experiences. Only the latter can receive an Experience. Start without a list, create a private one inline, then reopen from it and verify preselection.
- **Invitation.** Invite one person to an outing and another to edit. Confirm both links twice, try the wrong account and test a full date. Expect at most one new attendee. Verify a separate Trip made from the same Guide has neither invitation.
- **Budget.** Change a copied estimate and move a priced stop. The source Guide and future purchase terms stay unchanged. A Trip with no budget can still accept eligible participants.
- **Schedule and tips.** Add a note at 06:15 and a separate café tip. Only the tip appears in the summary. Edit the tip, move the visit and compare the source, Trip copy and public reader.
- **QR and permissions.** Decode the QR and downloaded image and compare each payload to the viewing link. Restrict the Trip and scan again using a signed-out browser. Re-enable unlisted access. Only the newly issued link should work. Check an independent Guide QR separately.
- **Artwork.** Exercise all eight families, an unknown family, a broken cover, a removed private attachment and a recommendation with a personal photo. Replace the shared default after an organizer uploads a cover. The organizer’s image stays in place.
- **Explore.** Repeat the Delhi and Mumbai app example in both Items and Lists. Toggle Maya’s map and return to everyone. Inspect a public Trip and confirm its working Guide, restricted costs and pickup directions are absent. Repeat with denied location, a failed map and Back after sign-in.
- **Owner control.** An editor adds a route stop. Only the owner can change a qualifying date from View only to Join free or Request to join. Confirm the same behavior for a Trip. No Phase 1 action starts checkout.
- **Shared trek.** Five organizers create five offerings. The trek appears once in Explore. Each profile manages only its own version. A route edit preserves ordered stops.
- **Changing surf venue.** Two dates use different beaches. Changing the second meeting point leaves the first date and public area intact. An online-only session exposes no joining URL in previews.
- **25-day course.** One join covers all sessions. Copy all 25 days into two Trips. Edit Day 25 in one copy. The source, other Trip and course roster stay unchanged.
- **Public and private views.** Filter inaccessible targets before generating cards, photos, pins, counts or search results. Recheck after access changes. Test concurrent final-seat requests, duplicate saves, stale revisions and recovery on the target build.

## Guide editor review follow-up

The [Guide review](guide-editor-review.md#revised-demo-and-architecture-review) compares the proposed editor with current code and storage. The versioned writer, access model and lifecycle operations exist. The current Guide editor opens versioned plans read-only, and production verification of the sharing feature remains an acceptance requirement. Plan and Map use the same stored entries and stable visit identifiers.

The [day ordering follow-up](guide-editor-review.md#focused-date-changes-and-day-ordering) separates Trip rescheduling from a move or swap of itinerary day content. Dates are derived by position. Preserve stable section and entry IDs and validate fixed sessions, stay bounds, linked costs and transport, and guest impact before applying.
