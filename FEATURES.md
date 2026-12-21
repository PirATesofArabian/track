# Gym & Food Tracker — features

A private, free, single-user workout and Indian food tracker. A personal rebuild of the features of Macrotrophy (https://macrotrophy.in/), made from their public static bundle only. No paywall. It works fully on its own; an optional server on your own Raspberry Pi adds logins, sync between devices, and sharing with a coach (sections below).

**Where your data lives:** in this browser (IndexedDB database `gym-food-tracker`), on this device. Nothing is sent anywhere unless you sign in to your own Pi server. Clearing site data deletes it, and another device or browser starts empty. Back up with **Progress → Data → Export JSON**.

**Legend**
- **Ported**: logic, constants or data taken from Macrotrophy's public bundle.
- **Built**: written for this project, not ported.
- **Estimate**: values I back-solved or assumed. Replace them with real ones where you can.

---

## Tabs

| Tab | Route | What it does |
|---|---|---|
| Lift | `/workout` | Log workouts, routines, exercise library, history |
| Food | `/food` | Food log, meal plan, insights |
| Steps | `/activity` | Steps and cardio, calories burned |
| Body | `/body` | Weight, measurements, targets, supplements, sleep, photos |
| Progress | `/progress` | Overview, weekly review, plan, goals, badges, Wrapped, lifts, data |

---

## Lift

- **Exercise library:** 120 exercises (Ported), with muscle, equipment, compound or isolation, how it's tracked and per-hand or total load. You can add custom exercises (Built).
- **Tracking types:** weight × reps, bodyweight reps, added weight, assisted, time, distance, cardio. One-sided exercises log left and right reps (Ported).
- **Logger:** sets with weight, reps and RIR, set types (working, warm-up, back-off, drop), swap exercise, discard, finish, session RPE, notes (Ported).
- **Up next, earlier days and editing (Built):** the Lift start screen suggests the plan day that follows the one you did last, in plan order, not by weekday, so a missed or swapped day does not push the wrong session at you. "Log a workout for an earlier day" starts a workout on any past date (no timer, no rest timer, you type the minutes; last-time numbers come only from sessions on or before that date). A finished workout has an **Edit** button that reopens it, and its date and minutes can be changed. The **Plan** tab can add, remove, reorder and edit exercises (sets, reps, rest) and set weekdays. A workout left open for over 3 hours is counted as 4 minutes per working set.
- **Rest days (Built):** "Rest day today" on the Lift screen (hidden once you have trained today) and "Mark this day as a rest day" in the earlier-day sheet or on the Day tab for any past date. A rest day is not counted as a missed planned session in adherence, does not move your plan (the same day stays Up next), and syncs like the rest of your data. One tap undoes it.
- **Rest timer** with 60 / 90 / 120 / 180 s presets, ±15 s, vibration, and a default of 120 s for compounds and 90 s for isolation (Ported). The logger also suggests what to do next time (Built): fill the rep range, then add one step to each weight you used (the smallest jump you have made on that lift, else 2.5 kg; 5 kg for beginners on lower-body barbell lifts). Two steps if every set had 2 or more reps in hand, hold the weight if RIR was below target, a step lighter if half the sets missed the bottom of the range, otherwise add a rep per set. Works for weighted, assisted and bodyweight lifts. The hold, step-back, two-step and own-step-size rules are this app's own, not published (Estimate).
- **Tools** (Ported): plate calculator, warm-up ladder, supersets, voice input for sets. Voice never guesses and rejects 3 or more numbers.
- **Routines:** a six-day "V-Taper" plan from your PDF mapped to library exercises (Built), plus a plan view.
- **History** of past sessions, and a pain report ("Something hurts") that adapts the plan.
- **Workout summary** when you finish: duration, total volume, estimated calories and any new personal records (Ported record detection). There are no alerts mid-workout.

## Food

- **Food database:** 10,774 foods (Ported): 449 curated base foods, 1,206 regional dishes, 862 INDB (Indian Nutrient Databank) foods and 8,257 USDA foods. Each has units such as piece, g, ml, katori, glass or serving.
- **Katori and cup sizes** (small, medium, large) and **light / normal / rich** cooking oil (Ported).
- **Logging** by meal (Breakfast, Lunch, Snacks, Dinner), with search, your usual meals and "same as last time" one-tap relog.
- **Custom foods** per serving (Built). The app treats one serving as 100 g. The Add food sheet has an **All foods / My foods** switch: My foods lists only the foods you made (the ones you log most first), with its own search. Each food in My foods has an **Edit** button (name, serving, calories, protein, carbs, fat, fibre). An edit changes the same food, syncs to your other devices, and applies to foods you log from then on; meals already logged keep the numbers they had. **Fibre** is an optional field (0 if left empty), counted in the day's fibre and in the meal planner. Tried in Chrome, and the edit sync against a real server (`scripts/custom-check.ts`). Custom foods belong to your account: they sync to your other devices, and are not shared with other users on the server.
- **Water log** with a goal.
- **Daily goals** for calories, protein, carbs, fat, water and steps. **A change counts from the day you make it (Built).** Earlier days keep the goals they had: the Food and Steps screens, the Day tab, Insights (the day check and protein hit-days), and the weekly review (calorie and protein days, the planned deficit and the fuel pattern) all use the goals in force on that day. Tomorrow's notes use tomorrow's goals. Undo puts the earlier goals and their history back. Tested (`scripts/targets-check.ts`) and in Chrome: change calories today, today shows the new number and yesterday the old. **Goals set before this change have no history, so every day before today is judged by the goals you have now** (nothing is known about what they were). Not changed: the Body tab's target card, the meal planner and the adaptive plan use your current goals, which is what they are for. Sync: the history travels with the settings row, and the later edit of the whole row wins, so two devices that change goals on the same day keep one device's history.
- **Next meal** (Built): a card on Food that says how many calories and how much protein to aim for at the next meal, and a version of your usual meal that gets there (more rice or chicken than last time, or an egg, paneer or yogurt). The calorie share comes from how you really split your day over the last 4 weeks. If that meal is already logged it becomes **Top up**: a few small additions, never another main dish. Suggestions use only foods you have logged. Fat is a hard limit: no card suggests more fat than the day has left. Eggs stop at 3 whole and 6 whites a day. Oats, muesli, poha and the like are not repeated in a day; chicken, rice, roti, dal and eggs can be. Checked with `scripts/nextmeal-check.ts` on made-up eating histories, including your own day; **not tried on your real log or in a browser yet**.
- **Left for your goal** (Built): what's left of calories, protein, carbs and fat. When short, it picks foods and amounts to close the gap, from foods you log (never ones you have not logged), and has an "Add all" button. It follows the same egg limit and no-repeat rules. The scoring is my own, not a published rule.
- **Eat next** (Ported scorer, rewritten to use your log): suggestions only from foods you log, falling back to generic protein foods if you have logged fewer than 3. It follows the same egg limit and no-repeat rules.
- **Food pairing** (Built): Yogabar protein oats are always suggested and logged with milk.
- **Plan my day** (Built): on Food > Meal plan, pick the foods you have today (your usual foods are shown as chips, or search) and it splits them over breakfast, lunch, snacks and dinner with an amount for each, aiming at what is left of your calories, protein and carbs and fibre. Fat is a hard limit. Meals already logged are skipped, eggs stop at 3 whole and 6 whites across the whole day, oats-type foods and fruit appear once, and each meal has a "Log this meal" button. If your foods cannot reach the goals it says what is short. The times shown are a typical spread, not from research. Checked with `scripts/dayplan-check.ts` on made-up histories; **not tried on your real log or in a browser yet**.
- **Meal plan:** a week plan generator with grocery list, plus a "From what I eat" mode that builds the week from your last 28 days, with no new foods. Also a menu checker for eating out (Ported generator, "From what I eat" Built).
- **Insights** (Ported): your day analysed against published ranges, protein trend, real maintenance from your logs and weight, and a check on whether your targets are right.

## Steps

- **Steps** as a day total or at a time of day, **cardio and runs**, and a burned-calories summary (Ported estimators).
- **Estimators:** ACSM walking, running and cycling equations, MET compendium values, steps to distance to kcal (stride about 0.414 × height).
- A number you type always replaces the estimate.

## Body

- **Weight** log with a 7-day average trend and weekly rate of change, shown against the pace suggested for your goal.
- **Why did my weight change? (Built, Estimate):** pick two weigh-ins (the latest two by default). It splits the change into what your logged calories explain (average kcal against maintenance, 7,700 kcal per kg) and what is left (water, food in the gut, glycogen), and lists what differed from your usual: calories, carbs, steps, heavy training. Under 7 days it never calls a change fat. It only reads your logs, so it cannot see salt, sleep or stress. Checked on your real Pi data; not tried on a phone.
- **Body numbers:** BMI (with Asian cut-offs), US Navy body-fat estimate, lean mass, FFMI, waist-to-height (Ported).
- **Measurements:** waist, neck, chest, arm, thigh, calf, hips.
- **Energy and targets** (Ported formulas):
  - Mifflin-St Jeor BMR × activity factor + lifting allowance gives maintenance (TDEE).
  - Goal picker: lose fat, build muscle, recomp, strength + size, strength, general fitness.
  - Protein by goal: 1.6–2.2 g/kg to build, 2.0–2.4 to lose fat or recomp, 1.2–1.6 for general fitness. Fat is the larger of 0.8 g/kg and 25% of calories; carbs are the rest.
  - The weekly rate is a 4-week slope of the trend. Only the Fat Loss goal gets a target and verdict; other goals show the rate alone.
- **Daily calories slider** (Built): drag the calories and see the difference from maintenance and the expected weekly pace, with a check against your goal's suggested range. You can save the number as your goal. The 7,700 kcal per kg rule is a first-weeks guide.
- **Supplements** (Built): log name, quantity, unit and date, one-tap relog, 7-day list, days taken in the last 30.
- **Sleep** (Built): bed and wake time (works past midnight), a 1–5 "rested" score, a 7-night average and bars.
- **Progress photos** (Built): pick a day (date box, or tap one of the days that have photos) and the card shows that day's front, side and back, with an add slot for each pose still missing. Photos you add go on the chosen day. JPEG and PNG are accepted and saved as JPEG (a PNG with see-through parts gets a white background). iPhone photos: HEIC is opened only where the browser can decode it (Safari yes, Chrome no). A **Live Photo** is saved as its still picture; the movement is not kept, and picking the video part is refused with a message. Compare has its own Front/Side/Back choice, and side-by-side and slider views. Stored in the browser, and sent to your Pi when you are signed in (one file per photo, 500 MB per account). JPEG, PNG and the per-day view were tried in Chrome with made-up images; **HEIC and Live Photos were not tried on an iPhone**.

## Progress

- **Overview:** workouts per week and month, adherence to your planned days, a load-ratio warning above 1.5, balance cards (sets and ratio, no verdict), sets per muscle, weekly volume, stalled lifts (3, 4 or 6 weeks by experience; shown as *holding* while in a deficit), strength levels with a DOTS score (Ported + Built).
- **Day:** one day next to your last 14 and 30 days (calories, protein, carbs, fat, fibre, water, steps, active calories burned, sets, volume, minutes), then tomorrow: your targets, notes on what to fix (fat over, protein short, water, steps), and for the routine day planned tomorrow each lift's last session and what to change (add weight, add reps, hold, step back), with a stalled-lift note after 3 sessions with no gain. All rules are this app's own (Estimate). Not tried on a phone.
- **Week:** the weekly report, with nutrition, sets, strength and bodyweight read together (Ported). The weight card now says why when it cannot compare (this week or last week had fewer than 3 weigh-ins). It opens on the week you are in, marked "This week so far", and updates as you log. That week is not saved or graded until Sunday 18:00; use ‹ for the last finished report (Built).
- **Plan:** the adaptive plan, which proposes changes to calories, protein and sets each week. Nothing changes until you apply it. Also an 8-week "Try a different plan" what-if (Ported).
- **Goals:** body weight and lift goals with milestones, plus rest-between-sets analysis (Ported).
- **Badges** across workouts, streaks, medals, total lifted, plates and habits, and **Wrapped** by month or year with share cards: Stats, Rings and Receipt (Ported, 3 of their 7 designs).
- **Lifts:** per-exercise history, e1RM (Epley, RIR-adjusted, best set of 1–10 reps), personal records, set records (heaviest weight per rep count), relative strength (e1RM ÷ body mass and ÷ mass^0.67), a real-change test (5% and 3 sessions), and what the exercise works by muscle region (Ported + Built).
- **Lift home:** weekly rings (sessions, working sets, minutes against your plan) and a weekly streak. Session load (RPE × minutes) shows after you rate a workout (Built).
- **Muscle regions** (Ported): an EMG-based share of work by region for 111 exercises (not cardio), with confidence, a note and sources. Shown in the Library sheet and on the Lifts tab.
- **Data:** see below. It links to **How every number is calculated** (`/how`): the formulas, thresholds and sources for targets, body numbers, burn, strength, relative strength, progression, consistency, regions, food checks, the weekly review and the adaptive plan, each naming its file (Built). Its figures follow the science page in `The science behind every number _ Macrotrophy.html`. Not covered yet: Eat next, meal plan generator, food search, badges and Wrapped thresholds, sleep averages.

## Data and safety

- **Export JSON:** full backup, including photos.
- **Import JSON:** restores a backup. **It replaces everything**, with an Undo.
- **Add entries from file** (Built): adds rows from a JSON file without clearing anything. It skips rows that already exist, so running it twice adds nothing, and has an Undo. Used for the Nov 12–15 data.
- **Undo** for deletes and imports.

## Data from your Nov 12–15 notes

Imported with the additive importer: food, two workouts (Legs A and Push B), body weight, steps and supplements. Mapping notes:
- **Yogabar protein oats**, **wheat bread** and **The Whole Truth whey** use your label values (custom foods).
- Ragi ball was logged as ragi mudde, the 3-egg omelette as boiled eggs, peanut butter as a generic entry.
- Belt squat and lying leg raise are custom exercises.
- Seated leg curl and triceps rope extension used the lower end of your reported weight range; rep ranges used the lower number.
- RIR and rest times were not recorded.

---

## Pi server (Built)

- `server/server.py`: one Python file, standard library and SQLite, no install. Logins only; people create their own account in the app (a taken name is refused with a note to contact the admin; `SIGNUP=0` closes it), and a default `admin` user is created on first start. It also serves the built app, so the app and API share an address. See `server/README.md`.
- **First screen and Account tab (Built).** On first open the app shows a **welcome page** instead of the app: **Client | Admin** tabs; for clients Sign in or Create account; username, password with Show/Hide, an optional server address; and **"Try the app without an account"** to look around. Every address (even a deep link like `/food`) shows it until you sign in or choose to try. A new client lands on About me, a returning client on Lift, an admin who signs in on the Admin tab on Account → Users. Trying without an account keeps everything on the device; the **Account tab** then offers "Sign in or create an account", and what was logged is kept and merged on sign-in (the same merge as any first sync). If a session ends (expired, or the server forgot it) you are returned to the welcome page with a note. Signing out also returns to it. Signed in, the Account tab has a header with your initial, name, a role badge (Admin, Coach once someone shares with you, otherwise Client), the server and Sign out; then Home (sync, coaching summary, a prompt to fill in About me), About me, My coach, Clients, Log, and for admins Users (joined, last login, devices signed in). **The Admin tab is only a way in: the server decides who is an admin.** Choosing Admin with a normal account signs you out again with a message; admin accounts are made on the Pi (`makeadmin`). **An admin sees only Home, Users and Password while on "Admin tools"** (no About me, My coach, Clients or Log). A switch at the top of Account, **Admin tools | My own data**, moves between that and the normal client and coach tabs for their own data. Signing in on the Admin tab opens Admin tools; on the Client tab, My own data. A session from before the switch existed opens Admin tools, so an admin never loses the user list. This is a choice of what is shown, not a permission: the server does not stop an admin from using the coaching calls. **The app re-reads your admin and must-change status from the server when it opens and when you return to it**, so `makeadmin` or `forcechange` take effect without signing in again (my choice, not from Macrotrophy; tried in headless Chrome with a stale session). The layout is my own design, not from Macrotrophy. Someone already signed in on a device is not shown the welcome page; a device that has only ever used the app without an account sees it once and taps "Try the app without an account". Progress → Data keeps backup, restore and a link to Account. **Tried in headless Chrome at phone size (first open, deep link, try without account and reload, wrong and short passwords, create account, sign out and in, admin refused for a normal user, admin lands on Users, session ended); not tried on a real phone.**
- Plain HTTP by design: use Tailscale or your home network.

## Cross-device sync (Built)

- **Latest edit wins, per record.** Every row has a unique id and an edit time. If the same entry is changed on two devices, the later edit is kept on both. Different entries never conflict: both are kept. A delete is an edit too, so an older change made offline cannot bring a deleted entry back.
- **When it runs:** on sign-in, 2 seconds after you change something, every 5 seconds while the app is open, when the app comes back to the front, and when the network returns (after a failed attempt it waits 30 seconds before retrying). **Sync now** and the last-synced time are in Account → Home.
- **Synced:** workouts, food, custom foods and exercises, routines, body weight, measurements, steps and cardio, water, sleep, supplements, goals, events, pain, notes, reports, meal plans, settings and profile.
- **Custom foods and exercises are kept safe** (Built): they get large unique ids, so two devices never clash. A backup restore now renumbers them too (and every log entry, workout and routine that points at them). If the browser empties this device's database but keeps the sync position, a new empty database now resets that position, so the next sync pulls everything back from the Pi (before, nothing came back). A synced food or exercise whose id matches a different local one is now kept next to it under a new id, instead of overwriting it. The app also asks the browser to keep its storage; that request only works on a secure page (https or localhost), so over plain `http://` to the Pi it is probably ignored. Checked with `scripts/custom-check.ts` against a real server; **the cause of the data you lost on your device is not confirmed**.
- **Photos:** the record syncs; the JPEG is uploaded as a file (`PUT /api/photo/<uid>`) before its record, and downloaded by other devices. A photo is never changed after it is saved, so "latest edit wins" only matters for deleting it. Checked with a real server and two-device test (`scripts/sync-e2e.ts`) using tiny made-up images; **not tried with real photos or a phone**.
- **First sync on a device that already has data** merges both sides; nothing is dropped. Signing into a different account or server does the same.
- **Needs the clock to be roughly right.** "Later" is decided by each device's clock; the server ignores edit times more than 2 minutes in the future.
- **Honest limits:** if you edit one entry on two devices at nearly the same moment, one edit is lost (the later one wins; there is no field-level merge). The whole entry is replaced, so a workout edited on two phones keeps one phone's version of the whole workout. Restoring a backup or undoing a clear counts as a new edit of every row.
- **Tested** against the real server with a scripted two-device run (`scripts/sync-e2e.ts`) and the server tests. **Not tested in a real browser or on a phone yet.**

## Coaching (Built)

Where: the **Account** tab at the bottom (the old Coach tab moved in; `/coach` still opens Account → Clients). Section tabs once signed in: **Home**, **About me**, **My coach** (who you share with), **Clients** (people who shared with you), **Log**, and **Users** (admins only). Needs the Pi server and a sign-in.

- **Two levels of sharing, chosen by the person sharing.** *View*: the coach reads weight, food, workouts, steps and cardio, water, measurements, plan, goals, settings and profile. *Manage*: the same, plus the coach sets the goal, calories, protein, carbs, fat, steps, water and weight goal. **Never** photos, notes, pain log, reports, sleep or supplements. A coach never writes to food or workout logs. Only the client can grant or change the level, and can stop at any time; a coach can drop a client. Up to 20 coaches per account.
- **Coach sets (Built).** On a client with Manage: pick the goal, then "Fill in these numbers" puts in the app's own calculation for that goal (same formulas as the Body tab: needs the client's weight, height, birth date and sex), or type your own. Editing calories refills carbs and fat from the app's split. Weight goal and date are set too. A note is optional. The server checks every number against a range (calories 800 to 6,000, steps up to 60,000, and so on) and refuses anything else. A change counts **from today**: their earlier days keep the goals they had (the dated-goals fix above). Setting a goal needs the client to have a profile; if not, nothing is changed and you are told.
- **Change log (Built).** Per account, on the server: who, when, old to new values, an optional note. It records only goal, targets and weight goal. Food, workouts and weigh-ins are never in it. Changes the person makes themselves are logged too ("by themselves"), so the log is complete. The client sees the same log; only the coach sees "Put this back". Keeps the latest 1,000 changes.
- **Put this back (Built).** Restores the values that change replaced, as a new change (so it is also in the log), and marks the old entry. It is offered only while those values are still what that change set; if they have moved on, set them directly. A change cannot be put back twice. A weight goal the client set themselves cannot be put back from the log.
- **What a coached client loses (Built).** While at least one coach has Manage: "Edit goals" (Food), "Apply to my goals", the calorie slider and "Use calculated" (Body), the goal picker and step goal (Profile), "Use calculated" and "Set X kcal" (Insights), and editing the body-weight goal. The weekly review keeps adjusting sets and swaps, but no longer changes calories or protein. The client still sees all their own data and can stop sharing. **This lock is in the app, and the server applies the coach's edits as newer edits. A technically skilled client could still change a target by editing the database in their browser or by calling the server themselves; it is not a security wall. Their change would show in the log as "by themselves".** The lock is remembered on the device and refreshed on every sync, so it holds offline.
- **Client card (Built):** advice line (wait, keep, add 150 kcal, take off 150 kcal, then wait 2 weeks), current goal and targets, weight (7-day average), last weigh-in, rate, the app's usual pace for the goal, what the weight goal needs, 7-day food and protein against target, training in 14 days, steps, plan days. It names thin food logging (under 4 of 7 days). The 150 kcal step and the 2-week wait are **my choice, not from Macrotrophy**.
- **The pace band is the app's own** (`targetRate` in `lib/body.ts`). A weight goal that needs a faster pace than that is shown as "faster than usual, so some will be fat", and the band is widened to the pace the goal needs.
- **Starter plan (Built):** Lift → Plan → "Add a beginner 3-day full-body plan" (Mon, Wed, Fri). Library exercises only. The choice of exercises, sets and ranges is mine for a beginner, not from the saved Macrotrophy page.
- **Tested:** 23 server tests (sharing levels, set, ranges, log, put back, own changes, the lock flag, old-database upgrade checked separately), 12 coach-rule checks (`scripts/coach-check.ts`), and in headless Chrome against a local server: the client shares with Manage, the coach fills in the calculation and saves, the client's other browser receives it within its normal sync, its edit tools are gone, the log shows the coach and the note on both sides, only the coach has Put this back, and putting it back returns the client to the earlier number. **Not tried on a phone, and not tried against the Pi in a browser.**
- **Birth date (Built).** Must be a real date: not in the future (9999 and 2027 are refused), not a day that does not exist (30 Feb), a four-digit year of 1900 or later, and an age of 10 to 100. A half-typed date also blocks Save. The message shows under the box and Save stays off until it is fixed. It is still optional. Checked in `scripts/bca-check.ts` and in Chrome. Older saved dates are not re-checked; an impossible one already read as "no age".
- **Body composition (BCA) report (Built).** Body tab → "Body composition report" → + Add. Typed in by hand, by choice: reading numbers off a photo of a printout misreads digits, and a wrong body-fat number would look right. Fields: body fat %, skeletal muscle mass, body fat mass, weight on the report, visceral fat level, body water %, BMR, metabolic age, bone mass, and the device or clinic. All optional but at least one is needed. Each has a believable range that catches slipped decimals and wrong units (for example body fat 3 to 60%, BMR 600 to 4,000, metabolic age a whole number); the report date cannot be in the future or before 2000. Those ranges only catch typos, they are not medical limits and not from Macrotrophy. A report's body fat % is also stored as your measured body fat, so the Body tab uses it for 60 days instead of the tape estimate. The coach's client card shows the newest report. It travels as a measurement row, so it syncs and the coach can read it under the existing share. Tested in `scripts/bca-check.ts` (13 checks) and in Chrome (a bad value is refused and nothing is stored; a good one is listed; the coach sees it). **Not tried on a phone.** The app does not compare your numbers with any norm.
- **About me, the client intake form (Built; my choice, not from Macrotrophy).** Account → About me. The client fills it in; the coach reads it on the client card and never types it for them, and it never sets a goal or targets. Required: sex (female or male), height (100 to 250 cm), birth date (same rules as the profile: real date, not in the future, age 10 to 100), weight today (20 to 300 kg; optional once there is a weigh-in, and it adds or updates today's weigh-in), lifting experience, days a week (a whole number 1 to 7), where they train, how they eat, how they get lunch. Optional free text, 300 characters each: injuries or pain, health conditions or medicines, foods avoided, and what they want. A bad answer is shown under its box, Save reports how many need fixing, and nothing is stored until all are fine. Sex, experience and days start empty (the app's defaults are not treated as answers). It is stored inside the profile record, so it syncs and is read by any coach under the existing share; **health notes are therefore visible to every coach the client shares with, and the form says so.** Saving never changes the goal a coach set. The ranges only catch typing mistakes (1700 cm, 5 kg), they are not medical limits. Tested in `scripts/intake-check.ts` (12 checks) and in headless Chrome (empty save shows 9 errors and stores nothing; 1700 cm, birth year 9999, 5 kg, 9 days and a 301-character note are each refused; a good form saves the profile and one weigh-in; saving again adds no second weigh-in; the coach sees every answer, and "none given" for blanks). **Not tried on a phone.**
- **Users, passwords and sign-up (Built; my choice, not from Macrotrophy).**
  - **Admin adds users in the app.** Account → Users → Add a user: username and a temporary password (8+ characters). It works with self sign-up closed (`SIGNUP=0`, set on the Pi). A bad or taken name, or a short password, is refused before and after it reaches the server. The list marks anyone who still has a temporary password.
  - **Forced password change.** A person made by an admin (in the app, or with `adduser` on the Pi) is shown only a "Choose your password" page after signing in: no app, tabs or sync until they have set their own (8+ characters, different from the temporary one, typed twice). The server enforces it too: until then every call except sign-in, sign-out and the password change is refused. Choosing a password signs out their other devices. People who sign up themselves, and accounts that already existed, are not asked.
  - **Change your own password** any time: Account → Password. It needs the current password (5 wrong tries lock that name for 15 minutes, like sign-in) and signs your other devices out.
  - **Welcome page when sign-up is closed:** "Create account" is hidden and a note says the admin makes accounts. A server that is unreachable or older counts as open, and the server's own answer decides.
  - **Still done on the Pi:** resetting someone's password (`passwd`, which does not force a change), deleting a user, making an admin. `python3 server.py forcechange NAME` makes an existing account choose a new password at its next sign-in (used on 21 Dec for `monisha`, `venu` and `hemanth`, who were made before the rule existed and had not signed in).
  - Tested in 24 server tests (the new one covers admin only, sign-up closed, the gate on sync, shares, photos and the user list, wrong, short and same passwords, the other device signed out, an old database upgrading) and in headless Chrome (add a user, the forced page on a deep link and after a reload, each refusal, the new password working, the old one not, an admin on each tab). **Not tried on a phone.**
- **Nightly backup (Built; my choice, not from Macrotrophy).** On the Pi, `tracker-backup.timer` runs `server.py backup` every night at **00:00** (the Pi's time, IST; if it was off at midnight it runs when it next starts). It copies the **whole database in one file, so every user, including ones added later**, to `/mnt/ssd/backups/tracker-nightly/db/app-YYYY-MM-DD.db`, using SQLite's online backup (safe while the app is in use), and checks the copy before keeping it: SQLite's integrity check, and no fewer users than the live database. A copy that fails the check is thrown away and the earlier good file stays. It also mirrors every photo to `.../photos/<account id>/`; a photo is copied once and a deleted photo or user is **never** removed from the backup. **Nothing is ever deleted from the backup folder, so it grows** (a day's database is about 0.5 MB now; photos about 0.3 MB each), and old days must be cleared by you. Restoring is manual: stop the tracker, copy a day's `.db` over `/mnt/tracker/data/app.db`, copy photos back, start it. **Not tested: an actual restore, and the 00:00 run itself** (the service was run by hand once through systemd: 6 users, 797 records, 42 photos, integrity ok). The backup lives on the same SSD as the live data, so it protects against mistakes and a damaged database, not against losing the SSD. Tested in 26 server tests (users added later appear, photos copied once, deletions kept, a damaged copy refused).
- **Not built yet:** reading a BCA report from a photo (typed entry is built), the coach assigning or editing a training plan, and notes visible only to the coach.

## Not built

- **AI chat and "Explain", plus AI photo, label and menu food logging.** These need a server. You decided against AI image features, and AI chat is deferred.
- **Groups, leaderboards and duels** (social, server-side).
- **Not matched to the science page yet:** routine effort cues by goal (more reps in reserve for size, heavier for strength); live record alerts during a workout; the Macrotrophy Score (server-side). Not checked line by line against the page: the adaptive plan's set-change rules and the food-day checks.
- Only 3 of their 7 share-card designs, without their brand fonts or photo editor.

## Approximate, not exact

- Formulas are estimates for healthy adults, not medical advice. Your own weight trend over 2–3 weeks is the real test.
- Home-cooked dish values are usually within 10–20%. A label in your hand beats the database.
- Some Indian foods use the closest USDA food.
- The first-weeks pace uses 7,700 kcal per kg and overstates change as the body adapts.

---

## Tech

React 19, TypeScript, Vite, Tailwind CSS 4, Dexie 4 (IndexedDB), React Router 7, PWA (installable, works offline). Hosted as static files, with `netlify.toml` for Netlify.

```
src/pages/   one file per screen
src/lib/     calculation and storage logic (perf, weekly, adaptive, mealplan, body, ...)
src/data/    exercise and food databases (db/*.json)
```

Run it:

```
npm install
npm run dev      # http://localhost:5173
npm run build    # output in dist/
```

## Admin accounts and the public Funnel (Built, my choice, not from Macrotrophy)

- **An admin account cannot be used through the public Tailscale Funnel.** Funnel adds a `Tailscale-Funnel-Request` header to every request it forwards; the server treats a request from `127.0.0.1` with that header as public. For those requests: signing in as an admin is refused (403) **before the password is checked**, so nobody can guess an admin password from the internet; and an admin session token is not accepted (401). The Pi's own address (`http://192.168.1.13:8787`) and the Tailscale address (`100.x`) do not carry the header, so admin works there as before. Clients are unaffected. Turn it off with `ADMIN_PRIVATE_ONLY=0` in the service. Which accounts are admins is still decided only on the Pi (`makeadmin`, `rmadmin`).
- **The wrong-password limit is now per visitor, not per username.** Behind Funnel it uses the visitor address Funnel puts in `X-Forwarded-For` (the last entry, the one Funnel adds), so one person's wrong guesses no longer lock `admin` or anyone else for everybody. The sign-up limit uses the same address.
- **Tested** in `server/test_server.py` with requests that carry the Funnel header (a different visitor address is not locked out, an admin is refused on the public side and fine at home, a client still signs in, the switch turns it off) and by looking at what Funnel really sends to a small test server on the Pi. **Not tested: a real admin sign-in attempt from outside the tailnet through the live Funnel.**
