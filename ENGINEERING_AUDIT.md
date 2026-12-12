# DARK GUARD — Engineering Audit

## Baseline (before any change)

- Node 22.23.5: `npm run check` passed; `npm test` 7 tests, 5 pass, 2 test files failed to load (`discord.js` not installed).
- Node 24.22.3 is available, but the package registry is unreachable from the audit environment, so `npm ci` cannot complete.

## Implemented before this work

Slash moderation commands, warnings, XP, tickets, giveaways, stats counters, custom commands, voice restrictions and time-in-channel limit, welcome/goodbye, verification button, message filtering, join protection, Anti-Nuke for channel/role create/delete, role permissions, ban, kick, webhooks, guild update and bot add, emergency lockdown.

## Confirmed defects (found by reading the source)

### Critical
0. `interactionCreate` received `client` instead of the interaction: every slash command, button, menu and modal failed.
1. `GuildWebhooks` intent missing: `webhooksUpdate` is never delivered, so webhook protection is dead.
2. No `channelUpdate` handler: permission overwrite changes are unprotected.
3. Dashboard "members" sends 7 action rows and "voice" sends 6 (Discord allows 5): both sections fail to open.
4. Emergency lockdown calls `permissionOverwrites.edit` on threads (which have none) and aborts part-way.
5. Lockdown restore replaces all overwrites without a type, swallows errors, then deletes the snapshots.
6. Anti-Nuke thresholds are per category, so mixed destructive actions evade them.

### High
7. Dashboard JSON for raid/suspicious-account settings, ticket categories and timeouts is saved but never read.
8. `xp_rewards` has no writer: level rewards cannot be configured.
9. Link allow-list bypass: `https://evil.example?x=.discord.com` is accepted.
10. Attachment-only messages count as duplicates and get members punished.
11. Editing a message bypasses invite/link filtering.
12. Wrong default command permissions: timeout uses EmbedLinks, lock/slowmode use ViewChannel.
13. Any Manage Server holder can disable protection; any Administrator can trust themselves.
14. Dashboard can set an Administrator role as auto/verification role (privilege escalation).
15. Custom command replies can ping @everyone.
16. Trusted *roles* are ignored when the executor is not cached (false punishment).

### Medium
17. `/unlock` grants an explicit SendMessages allow instead of clearing it.
18. Verification reports success with no role configured.
19. Ticket close writes an empty transcript if fetching fails; no status checks; double-open race.
20. `/reroll` works on a running giveaway; unknown channel is retried forever; runs can overlap.
21. `/stats` duplicates channels on each run; join handler stops at the first missing channel.
22. `/warnings` shows anyone's warnings to everyone.
23. Voice timers are lost on restart.
24. Non-numeric `threshold` makes Anti-Nuke trigger on the first action.

## Missing tests
No tests executed any event handler, the dashboard, lockdown, tickets or giveaways.

## Runtime requirements
Node >= 24 (`node:sqlite`); discord.js 14, dotenv, node-cron, zod (zod is declared but not imported anywhere).

## Repair plan
Critical, then high, then medium, in the phase order of the handover brief, each with regression tests.

Found while testing or checking library behaviour:
25. The server owner was refused `/warn`, `/kick` and `/ban` on members whose top role was level with or above the owner's.
26. `delete_days` was passed to Discord as seconds.
27. Webhook channel matching read `newValue`/`oldValue`; discord.js exposes `new`/`old`.

## Status
All items 0-27 are fixed in code. Phases 1-10 are done except real-dependency verification (below).

| System | Implementation | Automated coverage (stand-in library) |
|---|---|---|
| Anti-Nuke overwrites, matching, trust, thresholds, webhooks | Fixed | Yes |
| Emergency lockdown and restore | Fixed | Yes |
| Message filtering | Fixed | Partial (filter, duplicates, everyone) |
| Join protection | Fixed | Raid threshold only |
| Moderation and escalation | Fixed | Warn escalation and default permissions only |
| Welcome, goodbye, verification, auto role | Fixed | Verification refusal only |
| XP and rewards | Fixed | Reward configuration only |
| Tickets | Fixed | Full lifecycle |
| Voice | Fixed | Timer tracker and limit settings only |
| Giveaways | Fixed | End, reroll guard, deleted channel |
| Statistics, custom commands | Fixed | No direct handler tests |
| Dashboard | Rebuilt paging and validation | Row limits, saving, permissions |

## Test results (Node 24.22.3)
- `npm ci`: **failed**, registry unreachable (network access off). Not passed.
- `npm run check`: passed (syntax only).
- `npm test` without dependencies: 10 entries, 5 pass, 5 fail (test files cannot load `discord.js`/`dotenv`).
- `npm test` with a temporary stand-in for discord.js, dotenv and node-cron (not shipped): 45 pass, 0 fail.

The stand-in does not validate builders or API payloads. **Nothing here has run against the real discord.js or a Discord server.**

## Remaining limitations
- Detection happens after the action; deleted channels and roles are not recreated.
- Members with Administrator cannot be timed out; see `strip_roles` (off by default).
- Lockdown denies only @everyone SendMessages; role/member allows still apply, and the bot's role needs its own send permission.
- Anti-Nuke counters and join/spam windows are in memory and reset on restart.
- Voice limit is time in channel, not inactivity; timers restart from zero after a restart.
- A crash between saving giveaway winners and announcing them leaves them unannounced (use `/reroll`).
- Member counts and statistics are refreshed at most every five minutes.
- `zod` is an unused dependency (left in place).
- One language: advanced settings are edited as JSON with English keys.

## Needs live testing in a disposable server
1. `npm ci && npm run check && npm test` with network access, then `npm run deploy`.
2. Every command, and every `/config` page and modal.
3. Delete/create channels and roles, edit overwrites, create/delete webhooks, ban/kick and add a bot from a second untrusted account.
4. Lockdown then `/restorelockdown` on private and read-only channels.
5. Ticket, giveaway, verification, welcome, XP reward, voice restriction/limit/timer and statistics flows.
