# Jarvis proactivity plan

26 December 2026. Status: phases 1 and 2 built, in silent trial (nothing is sent). Phases 3 to 5 not built.

Built differently from the plan below:
- Not collected yet: sent mail without reply (phase 4), Slack (returns free text, not items), CRM (needs the Airtable key). So no early sweep when a known client writes.
- Notion: the 8 best matches for "client prospect devis relance", not the most recent pages.
- Extra reads are limited to a mail thread or Notion page already in the collected data.
- The mail watch and fixed briefs keep running as before during the trial.
- `loops` and `reminders` tables come with their phases.
- Gate thresholds (`apps/server/src/gate.ts`) are provisional until Gabriel has rated ideas.

Goal: Jarvis writes to Gabriel first, at irregular times, with one thing worth knowing and the next step ready.

## 1. What Dots and Duet do

"Official" = published by OpenAI or Anthropic. "Third party" = press or blog, not confirmed.

| | Dots (OpenAI) | Duet (Anthropic) | Jarvis takes |
|---|---|---|---|
| Waking up | "Proactive research" in the background when you aren't using it. Frequency not published. [1] | Morning brief, then checks connected accounts "every few hours". Exact interval not published. [4] | Free checks every 30 min, model sweeps about every 3 h with random offset |
| Rights in background | Read-only tools, enforced in code: no sending, no app changes, no browser control. Findings go to private notes. [2] | May make small changes alone, such as saving a draft. [4] | Dots' rule: read-only, enforced in code |
| Deciding to write | Not published | "Only when something needs your attention"; you set topics and frequency. Criteria not published. [5] | Our own explicit gate (section 4) |
| Memory | Private notes per dot. Notes cannot be viewed or deleted one by one. [3] | One main thread, channels share the same memory. Disconnecting an app doesn't erase what was learned. [4][6] | One memory for all channels, but every note visible and deletable |
| Acting | A separate reviewer model checks actions; custom rules allow, ask or block. [2] | Approval card shows action, destination, content and recipients. It sits outside the model, so nothing it reads can click it. [6] | Already built: orange card tied to the content's fingerprint |
| Control | Activity view, stop, redirect, reset | Task list, pause everything, standing rules | Activity log, pause, feedback buttons |
| Weak spots | Can still make mistakes [1] | Can misjudge urgency; urgent items may wait for the next check. [4] In one third-party test it caught 12 of 47 items, Hermes 24. [7] | Log what was dropped and why, and measure what was missed |

Neither company publishes how it decides to interrupt. Section 4 is our design, based on two published engineering write-ups [8][9], not a copy of theirs.

## 2. What the current code gets wrong for this

1. **Items can be lost.** The mail watch marks an item "seen" before the model has judged it. If the call fails or Gabriel interrupts, it never comes back.
2. **It sees too little.** Only unread mail Gmail marks "important", plus GitHub. Not sent mail with no reply, calendar changes, Notion or past chats.
3. **Now or never.** It speaks or stays silent. It cannot hold something for the next brief.
4. **No record of what was said**, so no protection against repeating a topic in other words, and no feedback.
5. **A forgotten browser tab silences the phone.** Telegram is skipped whenever a page is connected, even in the background.
6. **The quota brake is off with Hermes.** Hermes reports no quota, so the "stop scheduled jobs above 80 %" rule never triggers.
7. **Background turns use the main chat thread and every tool.** Writes do wait for a click, but Hermes also keeps its own memory, which text in a hostile email could try to influence.

## 3. Architecture

```
30 min, no model        ~3 h, one model call, no tools        code only
COLLECT --> DIFF -----> THINK (candidates as JSON) ---------> GATE --> now / hold for brief / drop
   ^                       |                                            |
   |                  private notes, open loops                  Telegram or page, with buttons
   +---------------------- LEARN <---------------- useful / not useful / tomorrow / do it
```

- **Collect.** Code calls level 0 tools only: inbox, sent mail without reply, calendar for 7 days, recent Notion pages, Slack, GitHub, CRM when connected. A connector failure is recorded, never read as "nothing new".
- **Diff.** Each item is compared with its last snapshot. Nothing changed and no loop due: no model call.
- **Think.** A separate Codex process with no gateway, no web search and no other tool, never Hermes. It receives the changes, open loops, notes and the last 14 days of messages sent. It returns at most 5 candidates. It may ask once for up to 3 extra reads, which code checks against a read-only list.
- **Gate.** Plain code, tested, no model.
- **Deliver.** One message: the fact, its source and date, one next step. A draft becomes the existing approval card.
- **Learn.** Buttons and later behaviour adjust the gate.

An item is marked handled only once the gate has decided.

### Candidate format

`kind` (money, client, deadline, waiting, personal), `entity`, `fact`, `source_ids`, `deadline`, `value` 1-5, `confidence` 0-1, `next_step`, `draft`.

Code rejects a candidate whose `source_ids` are not in the collected data, or whose text looks like a password, key or card number.

### New tables

| Table | Holds |
|---|---|
| `snapshots` | last known state per item |
| `notes` | private findings: text, source, date, expiry. Visible and deletable in the page |
| `loops` | promises made, replies awaited, quotes sent: who, what, since when, due date, state |
| `surfaced` | every candidate: decision, reason, time, outcome |
| `preferences` | muted topics or people, with expiry |
| `reminders` | what Gabriel asked for, exact time, state |

## 4. The gate

In this order:

1. Muted topic or person: drop.
2. Already told and nothing material changed: drop.
3. Confidence under 0.6: drop, or keep as a note.
4. Score = `value` x how often he acts on this kind (starts at 0.5) x priority weight (money and client 1.5, deadline 1.3, waiting 1.2, personal 0.8).
5. **Send now** if the score passes the threshold and waiting for the next brief would cost something (deadline, live offer, client waiting today).
6. **Hold** for the 8:00 brief or 18:00 review if it is useful but can wait.
7. Otherwise drop, with the reason logged.

Limits on "send now": 3 per day, 90 minutes apart, never 22:00-8:00, never during a calendar event or while he is talking to Jarvis. Reminders he asked for ignore the daily limit.

The threshold is set from the trial (phase 2), not guessed in advance.

## 5. Learning

- **Useful / Do it:** raises that kind's rate.
- **Not useful:** asks "this topic, this person or just today?" and mutes accordingly for 30 days.
- **Tomorrow:** comes back at 9:00.
- **No answer:** lowers the rate slightly. Silence is not a refusal.
- **A written instruction** ("never tell me about GitHub") beats anything inferred.
- After 7 days without any reaction, Jarvis asks once whether to continue, then sends briefs only.

## 6. Schedule

| When | What |
|---|---|
| 08:00 | Brief, including held items |
| about 09:30, 12:00, 14:30, 17:00, 20:00, each shifted by up to 25 min | Sweep, may produce a message |
| every 30 min, 8:00-22:00 | Collect and diff. An early sweep if a known client or prospect writes |
| 15 min before a call | Prep note (exists) |
| 18:00 | Review, including held items |

The 10:00 follow-up list and 15:00 sales check become open loops: same content, sent when it matters rather than by the clock.

Cost: at most 8 background model calls a day, stopped above 80 % of ChatGPT quota. Codex reports that quota even when Hermes answers the chat.

## 7. Build order

| Phase | Content | Done when |
|---|---|---|
| 1. Foundations | Tables, collect, diff, fixes 1, 5 and 6 | A failed model call loses nothing; a background tab no longer silences Telegram |
| 2. Sweep and gate, silent | Think and gate run for 2 days without sending; an "Initiative" panel shows what Jarvis would have said and why | Gabriel marks each one yes or no; the threshold is set from that |
| 3. Messages | Telegram and page, feedback buttons, limits, pause | No repeats, never over the limits, in tests with a simulated clock |
| 4. Open loops | Unanswered sent mail, promises, quotes; follow-up drafts as cards | Finds the unanswered threads in a labelled sample |
| 5. Reminders | "Remind me Thursday to call Paul" | Fires once, on time, and survives a restart |

Tests in every phase: a hostile email cannot trigger a write or change a preference; a sweep has no write tool; a replayed week measures useful messages, missed urgent items and repeats.

Success after one week: at least half of the messages marked useful, no urgent client item missed, and 5 follow-ups really sent.

## 8. Needed from Gabriel

1. A Telegram bot, so messages arrive when the page is closed.
2. Yes or no on the messages shown during the two silent days.
3. Optional: an Airtable key, so Jarvis knows who is a client or prospect.

## Sources

Official
- [1] https://openai.com/index/introducing-dots/
- [2] https://openai.com/index/how-we-build-safety-security-and-privacy-into-dots/
- [3] https://help.openai.com/articles/20001529
- [4] https://support.claude.com/en/articles/17631495-get-started-with-claude-duet
- [5] https://claude.com/resources/articles/claude-duet
- [6] https://claude.com/resources/articles/claude-duet-safety-privacy-and-security

Third party
- [7] https://aimultiple.com/always-on-agents (single test run)
- [8] https://www.maximem.ai/blog/proactive-ai-agents-memory
- [9] https://dev.to/krish_verma_77e28d3fd63ca/how-i-built-a-quiet-heartbeat-for-my-ai-assistant-heartbeatok-exact-match-silence-and-a-12de
