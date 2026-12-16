# desloppify — setup, decisions, next steps

Tool: https://github.com/peteromallet/desloppify (v1.0). Language plugin used: **javascript** (`--lang typescript` finds 0 files and gives a meaningless score).

## Install (on your machine)
    pip install --upgrade "desloppify[full]"      # Python 3.11+
    desloppify setup                              # installs the skill for Claude Code globally (~/.claude)
    # this project already carries the per-project skill: .claude/skills/desloppify/SKILL.md

## Scan
    desloppify exclude js/p css blog dist node_modules     # generated / not-ours (js/p = scripts extracted from inline <script> by the CSP build)
    desloppify --lang javascript scan --path . --no-badge  # --no-badge: do not drop scorecard.png into the site root
    desloppify next

`.desloppify/` is local state (git-ignored). The decisions below are NOT in it, so they are recorded here.

## Security findings reviewed (9) — read in context, not trusted blindly
| Where | Verdict |
|---|---|
| functions/api/subscription.js (demo branch) | REAL: activated a paid subscription for free when FAWATERAK_API_KEY was missing, with no ALLOW_SIMULATED_PAYMENTS check (every other payment path has it). Fixed + tests/subscription-no-free-activation.test.mjs |
| functions/api/fawaterak-webhook.js:72 | REAL (minor): logged the whole gateway payload. Now logs key names only |
| functions/_shared/gcp.js:41 | false positive: regex that strips the PEM header |
| fawaterak-webhook.js:47,55 / seed-blog.js:15,227 / admin-ai.js:18 | false positive: log text names an env var, no value |
| scripts/gen-vapid.mjs:10 | false positive: local key generator, printing is its job |

## Lint (ESLint, config: eslint.config.mjs — bug rules only, no style rules)
40 -> 26 findings. Removed ~165 lines of dead code from functions/api/ai-generate.js (callGemini/callOpenAI/fetchImage/saveToFirestore/slug/excerpt were replaced by _shared/seo-writer.js and never called), unused imports, dead helper multiInc. `no-undef` over functions/ = 0 errors.
Left on purpose: functions/api/kashier-webhook.js (deliberate 501 scaffold), locals in js/*.js that need a manual look because removing an assigned-but-unused `await db...get()` also changes Firestore reads.

## Not done (needs a decision) — in this order
1. **Subjective review (75% of the score)**: it launches 20 parallel subagents, so run it in Claude Code:
       desloppify review --prepare
       desloppify review --run-batches --dry-run     # then one subagent per prompt file
       desloppify review --import-run <run-dir> --scan-after-import
2. **Duplication (score 8%)**: 71 clusters, mostly the same CORS / OPTIONS / body-parse / auth prelude in ~45 handlers in functions/api. Fix = one shared wrapper in functions/_shared, migrated in phases (read-only handlers first, payment handlers last, a test per phase).
3. Flat directories (js/, functions/api) and the 4 homepage designs inside index.html (see CHANGES_V20.md).
