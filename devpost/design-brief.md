---
status: approved
---

# Design brief: SteadyTrace

## The one spatial moment
An adult stroke survivor sits at a table with a pen and a sheet of A4 paper. A bright cyan guide line lies flat on their real page, one part at a time. A small dot travels along the line once to show where to start and which way to go. They draw over it, then say "Next" or pinch the big Next button beside the paper, and the next part lights up.

## Who it's for
- **18+ outpatient stroke survivors with acquired dysgraphia**, rebuilding hand steadiness and pen control at a table.
- **Real-world pitch:** a therapist chooses and orders a series of drawing assignments in a simple web portal (Lovable + Snap Cloud / Supabase). The patient puts on SPECS with zero setup, and the Lens opens on today's assignment. Progress syncs back so the therapist sees it.
- Framed as **practice support assigned by a therapist**, not a treatment. The Lens makes no claims about recovery outcomes.

## Why it belongs on glasses
- Uses: **draws in the world** (the guide sits on the real paper, at real size) and **leaves your body free** (both hands stay on the pen and paper; eyes stay on the page).
- Why it's better than the phone or laptop version: on a screen, the patient has to look up at a reference and back down at the page, and hold the image in memory between glances, which is hard after a stroke. On glasses, the guide sits exactly where the pen goes, so they trace instead of copying from memory. A tablet under tracing paper can't break the drawing into steps, animate stroke direction, or change line width and strength.

## Product or overlay
- Type: **overlay on something real**: the real paper and the patient's own pen strokes.
- What the real version would sense: where the real A4 sheet is on the table, so the guide stays locked to it. It does **not** sense the pen or judge how well the patient traced. Moving forward is always the patient's choice (Next, by voice or pinch). That's a limit of the glasses, not only the preview.
- Stand-in for the preview: a **virtual table with a virtual A4 sheet** at real size. The guide is locked flat onto that sheet. Keep the sheet obvious in the scene as the stand-in for real paper.
- Image capture from a phone or iPad camera is **not** used. Assignments come from a structured config (Layer 1) or Snap Cloud (Layer 2).

## Today's Series (built-in default)
Four original assignments, run in order 1 → 2 → 3 → 4. No copyrighted characters.
1. **Guided Archimedes Spiral**: smooth-curve warm-up, split into parts (for example inner turns → outer turns) (default split).
2. **Geometric Sweep / Trail Path**: a path crossing left-to-right across the A4 sheet, split into segments.
3. **Original Botanical/Bird Line Art & Signature Baseline**: a simple original bird or plant line drawing broken into step-by-step parts (outline → main shapes → details) (default order), ending with a straight signature baseline.

4. **Calm Mandala** (`template_type = image`): a simple generated/original mandala PNG bundled with the Lens, shown as one full-page, adjustable-opacity guide with no parts and no traveling dot. Pressing Next on it finishes it. It's last in the series (default), so it's the final assignment.

## Where things live
The user is **seated** at the table and looks **down at the A4 sheet** for the whole task.
- **Virtual table:** top at 75 cm high (default), at least 80 × 60 cm, in front of the seated user.
- **A4 sheet:** 21 × 29.7 cm, portrait, lying flat on the table, centered about 40–45 cm in front of the user's eyes and well below eye level (default). The Lens opens with the sheet in front of the user.
- **Guide lines:** drawn flat on the sheet, about 1 mm above it so they don't flicker. Current part in bright cyan, done parts in soft grey, future parts hidden.
- **Back button:** big (at least 6 × 6 cm (default)), flat or tilted slightly toward the user, on the table about 5 cm to the **left** of the sheet.
- **Next button:** same size, about 5 cm to the **right** of the sheet.
- **Show me button:** smaller (about 4 cm (default)), right beside Next.
- **Voice hint:** small light text under the buttons: "Say: Next · Back · Show me · Thicker · Fade".
- **Controls strip above the top edge of the paper:**
  - **Assignment switcher** (compact "1 / 2 / 3 / 4") at the **top-left** of the paper.
  - **Opacity slider** and **Guide Width toggle (Wide / Medium / Fine)** side by side at the top-center/right of the paper.
- **Rep counter:** subtle small text near the top-right corner of the sheet (for example "Parts: 3").
- **Transition banner:** small, light text strip just beyond the far edge of the paper, about 15 × 3 cm (default). It's non-blocking and never covers the paper.
- **Session Summary card:** appears standing just beyond the far edge of the paper, about 50 cm from the user, tilted toward them, about 20 × 14 cm (default). It doesn't cover the paper.
- **Sync button (Layer 2):** small, at the end of the controls strip.

## Hands and input
- **Next / Back:** pinch the big buttons beside the paper. Back never goes below Part 1 of the current assignment.
- **Show me:** pinch to replay the traveling dot once along the active part.
- **Opacity:** UI Kit slider, dragged with a pinch.
- **Guide width:** 3-step toggle, Wide → Medium → Fine.
- **Assignment switcher:** pinch 1, 2, 3 or 4 to jump straight to that assignment.
- **Restart:** button on the Session Summary card.
- Targets are big and highlight when aimed at.
- **Voice (via ASR) and the button that does the same job:**
  - "Next" → Next button
  - "Back" → Back button
  - "Show me" → Show me button
  - "Thicker" → width one step wider (Fine → Medium → Wide) (default meaning)
  - "Fade" → opacity one step lower (default meaning: −25%, not below 20%)
  - Buttons always work. Voice is an extra, so the patient doesn't have to lift a hand mid-stroke.

## When things show
- **On open:** no welcome menu. The Lens goes straight into **Assignment 1 (Spiral)**, locked flat on the A4 sheet, with a 2-second "Ready — Assignment 1" banner. Part 1 slowly fades in (about 1 s) in bright cyan, then a single start-dot travels smoothly along the line once and rests at the start point.
- **The start-dot:** travels once when a part starts or on Show me, then stays still at the start point. **It never blinks**, because blinking pulls the eye from the pen tip and can be uncomfortable for people sensitive to visual input.
- **On Next (mid-assignment):** the current part dims to soft grey ("done"), the rep counter goes up by 1, and the next part fades in in cyan with its traveling dot.
- **On Back:** the current part hides, and the previous part fades back to cyan with its dot.
- **On Next from the final part of an assignment (1–3):** the guide fades out to show the paper (and the patient's own drawing), a non-blocking 2-second "Assignment X complete ✓" banner shows, then the next assignment fades in with a 2-second "Ready — Assignment X+1" banner. Nothing needs to be pressed to dismiss a banner.
- **Switching with the switcher:** shows the "Ready — Assignment X" banner for 2 seconds.
- **After the final assignment (4, Mandala):** the guide fades out, the "Assignment 4 complete ✓" banner shows, then the full **Session Summary** card appears: total time, parts completed, assignments completed, Show me replays used, with **Restart** (back to Assignment 1, counters and timer reset). The Summary shows only here.
- **Controls strip, buttons, and voice hint:** always visible, but calm and low-contrast so the cyan guide is the brightest thing in view.
- If something needs attention out of view: **none**. Everything sits on or right around the paper.

## Two-layer build plan

### Layer 1: data-driven assignment queue + local fallback (build and test first)
- All assignments load from one structured queue/config. Each assignment has:
  `id, title, step_order, is_active, template_type ("parts" | "image"), custom_image_url, guide_width ("wide" | "medium" | "fine"), default_opacity (0–1), parts`
- `parts` is an ordered list. Each part is a **polyline of points in paper coordinates** (0–1 across the A4 width and height) plus an optional label. The traveling dot follows these points. A PNG can't be split into parts automatically, so stepped assignments must use polylines.
- `template_type = image` shows `custom_image_url` (or a bundled texture locally) as one full-page guide with opacity control, and no parts or dot.
- A built-in **"Today's Series"** default (the four assignments above, with the mandala PNG bundled as a local texture) is always available, so the preview and LEAF tests work offline.

### Layer 2: Snap Cloud / Supabase sync (add on top once Layer 1 passes)
- Load the active assignments for a `patient_code` from Snap Cloud / Supabase (use the Snap Cloud skill, or the InternetModule REST fallback). Remote PNG outlines load with `RemoteMediaModule.loadResourceAsImageTexture`.
- A small **Sync** button (and optionally a Realtime listener) refreshes the queue. If offline or on error, stay on the local queue without breaking anything, and show a small "Offline – using today's saved series" note.
- On assignment completion, write back `status = completed` plus session rep counts and time, so the therapist portal updates.
- **Shared data spec for the companion portal** (the portal is built separately in Lovable, not by CLAD): an `assignments` table with the fields above plus `patient_code`, and a `sessions` table with `patient_code, assignment_id, status, reps, duration_s, completed_at`.

## Done criteria
Each one can be checked in Lens Studio's preview using the Layer 1 local queue.
1. **Opens working:** when the Lens starts, there's no menu. Assignment 1 (Spiral) is flat on the A4 sheet, Part 1 is bright cyan, and the start-dot travels along it once and rests at the start point.
2. **Replay and help controls:** clicking Show me replays the traveling dot once along the active part. Switching Guide Width (Wide → Medium → Fine) visibly changes the cyan line thickness, and moving the Opacity slider visibly fades the guide.
3. **Part navigation and rep counter:** clicking Next dims Part 1 to soft grey, adds 1 to the rep counter, and lights Part 2 in cyan with its traveling dot. Clicking Back steps back cleanly and never goes below Part 1.
4. **Assignment completion and summary:** clicking Next on the final part of Assignment 1 fades the guide out, shows the "Assignment 1 complete ✓" banner for about 2 seconds, then Assignment 2 fades in with a "Ready — Assignment 2" banner. Finishing Assignment 4 shows the Session Summary card (time, parts, assignments, replays) with Restart, and Restart returns to Assignment 1 with the counters reset.
5. **Assignment switching and full-image mode:** clicking 1 / 2 / 3 / 4 on the switcher jumps to the Spiral, the Trail/Sweep, the stepped Bird/Signature, and the Calm Mandala. The Mandala shows as a full-page PNG guide whose opacity can be changed with the slider, with no traveling dot.

**Checked separately, not done criteria** (may not work in the preview): voice commands through ASR trigger the same actions as the buttons. In Layer 2, Sync refreshes the queue from Snap Cloud and falls back to the local queue cleanly when offline.

## Out of scope
- Seeing or scoring the patient's pen strokes, or any accuracy measurement.
- Capturing reference images with the glasses camera.
- A patient-facing gallery or free choice of images.
- Building the therapist web portal (separate Lovable project, using the shared data spec above).
- Progress saved across sessions in the preview (Layer 2's cloud write-back covers this on real devices).
- Medical or recovery claims.

## Risks and open questions
- **Voice may not work in the preview.** Kept by choice because patients' hands are busy on the paper. Buttons carry the demo.
- **Snap Cloud sync, remote images, and write-back** depend on network access and the Snap Cloud setup. They may not be demonstrable in the preview. The local fallback must always work.
- **Locking the guide to real paper** is faked with a virtual sheet. How steady the overlay stays on real paper while someone draws is "feel unproven".
- **Hand steadiness, comfort over a full session, and whether the guide line reads well on white paper** through an additive display can only be judged on real glasses.
- The Layer 2 scope is large. If time runs short, finish and polish Layer 1 first.

## Build notes for CLAD
- Build for SPECS so it runs and can be demonstrated in Lens Studio's preview. No SPECS device is available.
- Use Spectacles Interaction Kit (SIK) and UI Kit for all interactions, so they work with the mouse in Interactive Preview and with LEAF.
- Build any stand-in exactly as described above, and keep it obvious in the scene.
- Use real-world scale in centimeters. Keep content inside the user's view during the main task.
- The display is additive: black renders as transparent. Don't rely on black or very dark content to be seen; keep text light and readable from where the user stands.
- Get the basic flow working first, then add detail.
- Build Layer 1 completely and pass its LEAF tests before starting Layer 2.
- Write LEAF scenarios for each done criterion, run them in preview, and report which pass. Say which criteria have no test.
- Don't record, identify, or follow people.

## After the build: judge it
This part is for you, after CLAD finishes.

1. **Does it work?** Ask your agent which LEAF tests passed and which done criteria have no test.
2. **Walk around it.** Open the preview in Interactive Preview. Use WASD to move, Q and E to go down and up, and right-drag (or hold Shift) to look around. Clicking acts as a pinch. Stand where a user would and look at the task.
3. **Ask the three questions.**
   - Does it use what I'm looking at?
   - Does it put something in my space, where it belongs?
   - Does it free my hands or let me keep my eyes up?
   - Would it be just as good on a phone? If so, what would make it need the glasses?
4. **Check comfort.**
   - Everything I need is in view while I do the task. Nothing sits at the edges, behind me, or stuck to my face.
   - Every control is within reach of someone standing there.
   - Text reads easily from where I stand. No dark UI disappearing.
   - Things show when needed and get out of the way.
5. **Label what you know.** Write "logic proven" next to anything the tests and preview show working, and "feel unproven" next to anything only real glasses could tell you (comfort over time, real hand tracking, real recognition).
6. **Fix with design notes, not code.** Tell your agent what to change in design terms, for example: "Move the step card 15 cm lower and next to the pan. Make the Next button twice as big. Re-run the tests." If a fix takes under a minute, like nudging a panel, do it yourself in the scene.
7. **Submit.** Record a video under 3 minutes of your Lens in the preview, public on YouTube. Make your repo public with your Lens Studio project and this `devpost/` folder. Details are on the hackathon site: https://learn-specs.devpost.com/resources
