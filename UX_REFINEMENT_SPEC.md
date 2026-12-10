# Saint Angels Stories: premium UI/UX refinement specification

This specification defines the refinement work needed to make Saint Angels Stories feel like a high-value consumer product. It preserves the current magical Saint Angels visual direction. It focuses on consistency, clarity, speed, emotional warmth, and trust.

## 1. Product feel

The app should feel calm, intentional, and responsive. Every tap should produce visible feedback within 100 milliseconds. Every screen should have one obvious primary action. Secondary actions should remain available without competing with the bedtime journey.

Use the existing deep-night, aurora, glass, and warm-gold visual language throughout the app. Use one spacing system, one corner-radius system, and one button hierarchy. Do not introduce unrelated colours, icons, card shapes, or typography styles.

Recommended interaction timings:

- Tap response: 100–160 ms.
- Small state change: 180–240 ms.
- Card entrance: 260–360 ms with ease-out motion.
- Page transition: 220–280 ms.
- Story reveal: 400–650 ms per section, with reduced-motion support.
- Never delay a tap simply to play an animation.

## 2. Authentication and first launch

Replace the feeling of a technical login screen with a warm welcome. Keep the Saint Angels Stories wordmark centred above a single sentence explaining the benefit: “A beautiful new adventure, made especially for your child.”

Use one primary button for email login and one clearly separated option for account creation. Add password visibility, inline validation, a disabled state while submitting, and a progress label such as “Signing you in…”. Preserve the entered email when a password error occurs.

Error messages must appear beside the relevant field. Use plain language: “That email or password did not match. Try again or reset your password.” Avoid generic “invalid” messages for valid user actions.

On first successful login, show a three-step progress indicator: child, preferences, first story. The user should always know how many steps remain. Allow back navigation without losing entered data.

## 3. Child profile creation

Make the child form feel like a keepsake setup rather than an administration form. Group fields into three short sections:

1. About your child: name, age, gender preference.
2. What they love: interests, pets, favourite objects.
3. How their hero is represented: optional appearance choices.

Use friendly helper text under the appearance section. Make clear that appearance is optional and parent-selected. Never infer appearance from country.

After saving, show a short confirmation card: “A new hero has joined Saint Angels Stories.” Display the child name, selected gender, and representation avatar. The home hero should update immediately without requiring a reload.

When four children already exist, replace the form’s save action with a calm explanation: “You can create up to four child profiles on this account. Remove one profile to add another.” Do not allow a confusing failed submission.

## 4. Home screen

The home screen should answer three questions immediately:

- Who is tonight’s hero?
- What can I do now?
- What story should I continue?

Keep the selected child hero card visually dominant. Add a small “Switch child” control that opens a bottom sheet with the four profiles. Each profile needs name, age, gender, appearance avatar, and selected state. Switching should update the hero card in under 200 ms.

The primary action should be “Create tonight’s story”. Secondary actions should be “Tell us an idea”, “Family Stories”, and “Story From Today”. Keep the number of visible choices low. Put less-used actions behind a secondary surface.

Add a subtle success pulse to the hero profile after a child is changed. Never use bouncing or continuous motion that distracts from bedtime.

## 5. Story mode cards

Each story card needs a clear title, one-line explanation, and expected result. Example: “Family Stories — Bring the people they love into the adventure.” Use a consistent icon treatment and equal card heights.

On tap, the card should enter a selected state immediately. The primary action should change to “Start this story”. If generation begins, keep the selected card visible and replace its icon with a compact progress indicator.

Avoid showing a full-screen spinner for ordinary generation. Use a warm progress scene with rotating short messages: “Choosing a magical setting”, “Finding a gentle challenge”, “Making your child the hero”.

## 6. Family Stories

Open Family Stories as a focused bottom sheet with four sections:

- Hero: the selected child, locked and clearly labelled.
- Other children: up to three additional child profiles.
- Family companions: Mum, Dad, grandparents, siblings, or another trusted person.
- Cozy details: blanket, teddy, night-light, place, or bedtime feeling.

The selected child must be preselected and disabled from removal. Add a short line: “Your selected child stays at the heart of the story.”

After saving, show a summary before generation: “Tonight’s adventure stars Maya, with Leo and Nana beside her.” Let the parent edit this summary. Never make the parent reconstruct the selection after an error.

## 7. Story reading experience

Treat every story as a premium bedtime object. Use a quiet reading surface, strong text contrast, generous line height, and a comfortable maximum line length. Keep controls hidden until the reader taps once, then fade them out again after three seconds.

Add:

- section progress such as “3 of 5”;
- a save-to-library action;
- a continue-tomorrow action;
- a discreet share action for parent-controlled private sharing;
- a “new story” action only after the story ends.

At the ending, use a soft visual change rather than a loud success animation. The final action should be “Save this memory”.

## 8. Library

The library needs a polished empty state, filtering by child, and clear story metadata. Each saved story card should show title, hero name, date, story type, and a small representation avatar. Add swipe-safe delete confirmation with an undo window rather than immediate destructive removal.

Loading should use skeleton cards. Errors should offer “Try again” without clearing the current library view.

## 9. Settings, trust, and compliance

Group settings under Account, Children, Story Experience, Privacy, and Help. Make privacy controls easy to find. Keep anonymous theme sharing off by default and explain it in one sentence.

Use a permanent “Privacy and safety” entry in Settings. Compliance pages should use the same typography and spacing as the app rather than appearing as an unrelated web page.

Add a compact support route with “Report a problem”, app version, and a diagnostic reference that contains no child content.

## 10. Performance and failure states

Show cached profile data immediately while Firestore refreshes in the background. Do not block navigation on a non-critical refresh. Preserve the last selected child locally and restore it after reload.

Every network action needs four states: ready, submitting, success, and recoverable failure. A failed story generation must restore the user’s claim or credit and explain what happened without exposing technical details.

Use optimistic UI only for reversible local actions. Use confirmation for deletion, account changes, and privacy changes.

## 11. Quality gate for release

The refinement is complete only when:

- Login succeeds quickly on a clean install and a returning install.
- Every primary button has visible pressed, disabled, loading, success, and error states.
- No screen has clipped text at small Android widths.
- Back navigation never loses entered profile or family data.
- Four child profiles can be created, edited, switched, and deleted reliably.
- Family Stories always retains the selected child as hero.
- Appearance selections persist after reload and update the hero representation.
- Story generation failures restore credits and leave the user with a clear retry action.
- Reduced-motion mode removes non-essential animation.
- The app remains usable on slow connections and after temporary API failure.
- No dead controls, placeholder labels, duplicate branding, or Dreamtalez/Bedtalez references remain.

A premium product is created by making every ordinary moment feel deliberate. The most valuable work is consistency, speed, recoverability, and trust across the complete bedtime journey—not adding more screens for their own sake.
