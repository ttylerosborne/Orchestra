// The demo workspace. Everything here is made up. Keep it that way: this repo is public.
//
// To extend it, add entries below. Text can point at other entries by key: {key} becomes a task's number (#12),
// {doc:key} a doc link, and {owner} the owner's handle. What it points at has to be created earlier.
import type { ListColor, Priority, RequestKind, Status } from "../../src/lib/schemas";

export type Who = "me" | "claude" | "gemini";
/** Days ago and the time that day, in the owner's time zone, or a number of minutes ago. */
export type When = [daysAgo: number, time: string] | number;
/** due is in days from today, so the workspace looks current whenever it is seeded. */
type Patch = { title?: string; notes?: string; status?: Status; priority?: Priority | null; due?: number | null };
/** What happened to a task after it was added: a change, a comment, or it was deleted. */
type TaskEvent = [When, Who, Patch | string | "DELETE"];

export type SeedList = { key: string; name: string; color?: ListColor; at: When; archivedAt?: When };
export type SeedTask = {
  key: string;
  /** Left out on a subtask, which lives in its parent's list. */
  list?: string;
  under?: string;
  by?: Who;
  at: When;
  title: string;
  notes?: string;
  priority?: Priority;
  due?: number;
  log?: TaskEvent[];
};
export type SeedDoc = { key: string; title: string; list?: string; by?: Who; at: When; body: string; edits?: [When, Who, string][] };
export type SeedMessage = { key: string; by?: Who; at: When; body: string; replyTo?: string; readAt?: When };
export type SeedRequest = {
  by: Exclude<Who, "me">;
  at: When;
  kind: RequestKind;
  question: string;
  choices?: string[];
  about: { task: string } | { doc: string };
  answer?: [When, string];
};

export const AGENTS = [
  { handle: "claude", name: "Claude", via: "mcp" },
  { handle: "gemini", name: "Gemini", via: "api" },
] as const;

/** Before anything else happens. */
export const AGENTS_JOINED: When = [40, "08:00"];

// The first list is where quick-add puts new tasks.
export const LISTS: SeedList[] = [
  { key: "inbox", name: "Inbox", at: [40, "08:30"] },
  { key: "home", name: "House and garden", color: "green", at: [40, "08:32"] },
  { key: "trip", name: "Lisbon trip", color: "orange", at: [30, "19:10"] },
  { key: "birds", name: "Birdwatching app", color: "blue", at: [28, "10:00"] },
  { key: "old-flat", name: "Old apartment", color: "pink", at: [40, "08:35"], archivedAt: [12, "09:00"] },
];

export const TASKS: SeedTask[] = [
  // Inbox
  { key: "passport-photo", list: "inbox", at: [29, "20:28"], title: "Get new passport photos", priority: "urgent", due: -2 },
  { key: "library", list: "inbox", at: [6, "17:40"], title: "Return the library books", due: 0 },
  { key: "podcast", list: "inbox", at: [5, "08:05"], title: "Listen to the tidal power episode Maya sent", priority: "low" },
  {
    key: "dentist", list: "inbox", at: [8, "09:20"], title: "Book a dentist checkup", priority: "normal", due: -4,
    log: [[[3, "10:05"], "me", { status: "waiting" }], [[3, "10:06"], "me", "Left a voicemail. They call back within two days."]],
  },
  {
    key: "bike", list: "inbox", at: [14, "18:00"], title: "Fix the squeaky bike brakes",
    log: [[[11, "16:30"], "me", { status: "done" }]],
  },
  {
    key: "duplicate", list: "inbox", at: [6, "17:41"], title: "Library books",
    log: [[[5, "09:00"], "claude", "This looks like the same thing as {library}, so I'm removing it. It stays in the trash."], [[5, "09:01"], "claude", "DELETE"]],
  },

  // House and garden
  {
    key: "gutters", list: "home", at: [21, "09:10"], title: "Clean the gutters before the next storm", priority: "high", due: 1,
    notes: "The back corner overflowed last time.\n\n- [x] Borrow the long ladder\n- [ ] Clear the leaves\n- [ ] Rinse the downpipes",
    log: [[[2, "08:45"], "me", { status: "doing" }], [[2, "08:50"], "me", "Ladder is in the garage until the weekend."]],
  },
  {
    key: "shed", list: "home", at: [25, "11:00"], title: "Build the garden shed", priority: "normal", due: 24,
    notes: "Plan and cut list are in {doc:shed-plan}. Paint comes last, see {shed-paint}.",
    log: [
      [[18, "10:00"], "me", { status: "doing" }],
      [[16, "14:20"], "gemini", "The cut list in the plan needs two more 8 ft boards than the store order has. I added them."],
      [[10, "17:30"], "me", "Base is level. Walls next weekend."],
    ],
  },
  { key: "shed-base", under: "shed", at: [25, "11:02"], title: "Level the ground and lay the base", log: [[[17, "09:30"], "me", { status: "doing" }], [[10, "17:25"], "me", { status: "done" }]] },
  { key: "shed-order", under: "shed", at: [25, "11:03"], title: "Order the timber", priority: "high", log: [[[16, "14:30"], "gemini", { status: "done" }]] },
  { key: "shed-walls", under: "shed", at: [25, "11:04"], title: "Put up the walls", priority: "normal", due: 5, log: [[[1, "13:10"], "me", { status: "doing" }]] },
  { key: "shed-roof", under: "shed", at: [25, "11:05"], title: "Felt the roof", due: 17 },
  { key: "boiler", list: "home", at: [12, "07:50"], title: "Get the boiler serviced", priority: "urgent", due: 0, log: [[[4, "09:15"], "me", { status: "waiting" }], [[4, "09:16"], "me", "Engineer comes between 1 and 5."]] },
  {
    key: "energy", list: "home", by: "claude", at: [7, "07:00"], title: "Compare energy tariffs before the fixed deal ends", priority: "high", due: 9,
    notes: "The fixed deal ends in about six weeks.\n\n| Plan | Per month | Exit fee |\n|---|---|---|\n| Stay put | $142 | none |\n| Greenleaf 12 | $121 | $50 |\n| Brightside Flex | $128 | none |",
    log: [[[7, "07:02"], "claude", { status: "waiting" }], [[7, "07:03"], "claude", "Three plans are in the notes. Brightside Flex is the cheapest one you can leave at any time."]],
  },
  { key: "tomatoes", list: "home", at: [15, "18:20"], title: "Start tomato seeds indoors", priority: "low", due: 40 },
  { key: "smoke-alarms", list: "home", at: [20, "20:00"], title: "Replace the smoke alarm batteries", priority: "urgent", log: [[[19, "18:40"], "me", { status: "done" }]] },
  { key: "bookshelf", list: "home", at: [13, "21:00"], title: "Sand and oil the bookshelf", priority: "low", log: [[[3, "15:00"], "me", { status: "doing" }]] },
  { key: "shed-paint", list: "home", at: [25, "10:55"], title: "Pick a paint color for the shed", priority: "low", log: [[[6, "19:00"], "me", { status: "waiting" }], [[6, "19:01"], "me", "Waiting on the sample pots."]] },

  // Lisbon trip
  {
    key: "flights", list: "trip", at: [30, "19:12"], title: "Book flights", priority: "urgent",
    notes: "Morning flight out, evening flight back.",
    log: [
      [[29, "08:10"], "gemini", "Cheapest morning flight is $412 with one short stop. Direct is $468."],
      [[29, "12:30"], "me", "Direct is worth it."],
      [[29, "20:15"], "me", { status: "done" }],
    ],
  },
  {
    key: "hotel", list: "trip", at: [30, "19:14"], title: "Choose a place to stay", priority: "high", due: 3,
    notes: "Must have: walkable to a metro stop, quiet at night, under $160.",
    log: [
      [[26, "09:00"], "claude", { status: "doing" }],
      [[26, "09:30"], "claude", "Shortlist:\n\n1. **Casa do Pátio**, Alfama, $138, on a quiet lane\n2. **Hotel Miradouro**, Graça, $151, best view\n3. **Rossio Rooms**, Baixa, $119, busy street"],
      [[4, "08:00"], "claude", { status: "waiting" }],
    ],
  },
  { key: "hotel-reviews", under: "hotel", by: "claude", at: [26, "09:05"], title: "Read the recent reviews for noise", priority: "normal", log: [[[25, "09:00"], "claude", { status: "done" }]] },
  { key: "hotel-cancel", under: "hotel", by: "claude", at: [26, "09:06"], title: "Check the cancellation terms", log: [[[4, "07:55"], "claude", { status: "waiting" }]] },
  { key: "passport", list: "trip", at: [29, "20:30"], title: "Renew passport", priority: "urgent", due: 12, notes: "Blocked by {passport-photo}.", log: [[[9, "12:14"], "me", { status: "doing" }]] },
  { key: "phrases", list: "trip", at: [22, "21:15"], title: "Learn 20 useful Portuguese phrases", priority: "low", due: 30, log: [[[8, "21:00"], "me", { status: "doing" }]] },
  { key: "itinerary", list: "trip", by: "gemini", at: [20, "10:00"], title: "Draft a four day itinerary", priority: "normal", notes: "Goes in {doc:lisbon}.", log: [[[20, "10:05"], "gemini", { status: "doing" }], [[19, "10:00"], "gemini", { status: "done" }]] },
  { key: "tram", list: "trip", at: [18, "13:00"], title: "Work out whether the transit card is worth it", due: 2, log: [[[1, "09:40"], "gemini", { status: "doing" }]] },
  { key: "cat-sitter", list: "trip", at: [11, "08:40"], title: "Ask Priya to feed the cat", priority: "high", due: 0 },
  { key: "adapter", list: "trip", at: [11, "08:41"], title: "Buy a travel adapter", priority: "low", log: [[[2, "18:30"], "me", { status: "done" }]] },

  // Birdwatching app
  {
    key: "offline", list: "birds", at: [28, "10:05"], title: "Save sightings while offline", priority: "high", due: 0,
    notes: "There is no signal in most of the good spots. Queue sightings on the phone and send them later. Design notes: {doc:birds-notes}.",
    log: [
      [[20, "09:00"], "me", { status: "doing" }],
      [[15, "11:10"], "claude", "The queue works. Two sightings saved in the same second overwrite each other, so I split that out as a subtask."],
      [240, "claude", "Fixed and tested with 200 sightings in a row. Ready for you to try."],
    ],
  },
  { key: "offline-queue", under: "offline", by: "claude", at: [20, "09:10"], title: "Queue sightings on the phone", priority: "high", log: [[[16, "15:00"], "claude", { status: "done" }]] },
  { key: "offline-clash", under: "offline", by: "claude", at: [15, "11:12"], title: "Two sightings in the same second overwrite each other", priority: "urgent", log: [[[2, "10:00"], "claude", { status: "doing" }], [250, "claude", { status: "done" }]] },
  { key: "offline-badge", under: "offline", at: [14, "10:00"], title: "Show how many sightings are waiting to send", priority: "normal", due: 4 },
  { key: "crash", list: "birds", by: "gemini", at: [3, "06:30"], title: "App closes when a photo is larger than 20 MB", priority: "urgent", due: 1, notes: "Seen twice in the crash reports, both on older phones.", log: [[[2, "11:00"], "gemini", { status: "doing" }]] },
  { key: "map", list: "birds", at: [27, "16:00"], title: "Group nearby sightings on the map", priority: "normal", due: 11 },
  { key: "sounds", list: "birds", at: [26, "20:20"], title: "Try bird call recognition", notes: "Only an idea for now." },
  { key: "store-text", list: "birds", by: "gemini", at: [10, "09:00"], title: "Write the app store description", priority: "normal", due: 6, log: [[[8, "09:00"], "gemini", { status: "waiting" }], [[8, "09:01"], "gemini", "Draft is in {doc:store-draft}."]] },
  { key: "icon", list: "birds", at: [24, "14:00"], title: "Redraw the app icon", priority: "normal", log: [[[13, "16:45"], "me", { status: "done" }]] },
  { key: "beta", list: "birds", at: [2, "10:45"], title: "Invite five friends to the beta", priority: "high", due: 8, notes: "After {crash} is fixed." },
  { key: "accessibility", list: "birds", at: [17, "11:30"], title: "Check every screen with VoiceOver", priority: "high", log: [[[6, "14:00"], "me", { status: "done" }]] },

  // Old apartment, archived
  { key: "deposit", list: "old-flat", at: [40, "08:40"], title: "Get the deposit back", priority: "high", log: [[[14, "12:00"], "me", { status: "done" }]] },
  { key: "mail", list: "old-flat", at: [40, "08:41"], title: "Forward the mail", priority: "low", log: [[[33, "12:00"], "me", { status: "done" }]] },
];

export const DOCS: SeedDoc[] = [
  {
    key: "shed-plan", title: "Garden shed plan", list: "home", at: [26, "20:00"],
    body: "# Garden shed plan\n\n8 by 6 ft, door facing the house.\n\n## Cut list\n\n| Part | Length | Count |\n|---|---|---|\n| Floor joists | 6 ft | 5 |\n| Wall studs | 6 ft | 16 |\n| Roof boards | 8 ft | 8 |\n",
    edits: [[[16, "14:15"], "gemini", "# Garden shed plan\n\n8 by 6 ft, door facing the house.\n\n## Cut list\n\n| Part | Length | Count |\n|---|---|---|\n| Floor joists | 6 ft | 5 |\n| Wall studs | 6 ft | 16 |\n| Roof boards | 8 ft | 10 |\n\nTwo spare roof boards, because the ends split easily.\n"]],
  },
  {
    key: "lisbon", title: "Lisbon in four days", list: "trip", by: "gemini", at: [21, "10:00"],
    body: "# Lisbon in four days\n\nOutline to fill in.\n",
    edits: [[[19, "09:58"], "gemini", "# Lisbon in four days\n\n1. **Alfama:** the castle early, then lunch by the river.\n2. **Belém:** the tower and the monastery. Custard tarts.\n3. **Sintra:** day trip by train. Book the palace ahead.\n4. **Slow day:** the tile museum, then the flea market.\n"]],
  },
  { key: "birds-notes", title: "Birdwatching app: design notes", list: "birds", at: [28, "10:02"], body: "# Design notes\n\n- One tap to log a bird, details later.\n- Everything works with no signal.\n- Never share the exact place of a rare nest.\n" },
  { key: "store-draft", title: "App store description, draft", list: "birds", by: "gemini", at: [8, "08:55"], body: "**Know what you saw.**\n\nLog a bird in one tap, even with no signal. Your sightings sync when you are back in range.\n" },
  { key: "memory", title: "Claude memory", by: "claude", at: [18, "07:00"], body: "# What I know so far\n\n- Short answers first, details after.\n- Trips: direct flights beat cheap ones.\n- House jobs happen at the weekend.\n" },
];

export const MESSAGES: SeedMessage[] = [
  { key: "week", at: [4, "08:10"], body: "@claude what should I get done this week?" },
  { key: "week-reply", by: "claude", at: [4, "08:12"], replyTo: "week", readAt: [4, "08:30"], body: "Three things matter most: book a place to stay ({hotel}), clear the gutters before the storm ({gutters}), and get passport photos ({passport-photo}), because the renewal is waiting on them." },
  { key: "week-thanks", at: [4, "08:31"], replyTo: "week-reply", body: "Good list. Gutters first." },
  { key: "crash-ask", at: [2, "10:40"], body: "@gemini can you look into {crash}? It should be fixed before the beta." },
  { key: "crash-reply", by: "gemini", at: [2, "11:05"], replyTo: "crash-ask", readAt: [2, "12:00"], body: "On it. The photo is loaded at full size before it is shrunk. I'll shrink it while loading instead." },
  { key: "tram-ask", at: [1, "09:30"], body: "@gemini is the Lisbon transit card worth it for four days?" },
  { key: "tram-reply", by: "gemini", at: 180, replyTo: "tram-ask", body: "Only if you ride at least four times a day. The Sintra day covers it on its own, the slow day doesn't. Numbers are going into {tram}." },
  { key: "offline-done", by: "claude", at: 235, body: "@{owner} offline sightings are ready to try: {offline}. Turn on airplane mode, log a few birds, then turn it off again." },
  { key: "sitter-ask", at: 25, body: "@claude draft a short note to Priya about feeding the cat, for {cat-sitter}" },
];

export const REQUESTS: SeedRequest[] = [
  { by: "gemini", at: [16, "14:00"], kind: "decide", question: "Add two spare roof boards to the timber order for $18?", about: { task: "shed-order" }, answer: [[16, "14:10"], "Yes"] },
  { by: "claude", at: [4, "08:01"], kind: "decide", question: "Which place should I hold for the Lisbon trip?", choices: ["Casa do Pátio", "Hotel Miradouro", "Rossio Rooms"], about: { task: "hotel" } },
  { by: "gemini", at: [3, "09:00"], kind: "review", question: "Is this app store description ready to use?", about: { doc: "store-draft" } },
  { by: "claude", at: [1, "07:05"], kind: "answer", question: "How much power do you use in a normal month? It is on the last bill.", about: { task: "energy" } },
];
