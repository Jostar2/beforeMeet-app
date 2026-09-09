# beforeMeet actual development

- Work only in this repository. The sibling `../repo` and `../beforemeet-release-20260909` are preserved legacy workspaces. Never modify or deploy them.
- GitHub owner must be `Jostar2`; origin is `https://github.com/Jostar2/beforeMeet-app.git`. Confirm `gh api user --jq .login` before remote writes.
- Read `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, and `docs/ROADMAP.md` before changing behavior.
- Read relevant Next.js 16 guides in `node_modules/next/dist/docs/` before writing framework code.
- No mock output in real workflows. AI generation, human confirmation, and approval are separate events.
- The user requires no new monetary cost and no external AI API connection. Do not request provider login/keys, enable metered inference, upgrade plans, or add billable resources. Evaluate existing local models or explicit user-mediated exchange first; see docs/decisions/2026-09-09-no-cost-ai.md.
- Source evidence pins an immutable source version and actual line range. A material edit invalidates prior approval.
- Do not copy legacy environment variables, personal application materials, uploaded user files, or provider keys.
- Keep approved coral/ink SVG geometry and outlined wordmark. Never substitute a font for the logo.
- Validate via public module interfaces; test user-visible failures and version consistency. Run `npm run check`, `npm run build`, and relevant e2e tests.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
