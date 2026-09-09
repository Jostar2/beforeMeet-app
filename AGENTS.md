# beforeMeet actual development

- Work only in this repository. The sibling `../repo` and `../beforemeet-release-20260909` are preserved legacy workspaces. Never modify or deploy them.
- GitHub owner must be `Jostar2`; origin is `https://github.com/Jostar2/beforeMeet-app.git`. Confirm `gh api user --jq .login` before remote writes.
- Read `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, and `docs/ROADMAP.md` before changing behavior.
- Read relevant Next.js 16 guides in `node_modules/next/dist/docs/` before writing framework code.
- No mock output in real workflows. AI generation, human confirmation, and approval are separate events.
- Source evidence pins an immutable source version and actual line range. A material edit invalidates prior approval.
- Do not copy legacy environment variables, personal application materials, uploaded user files, or provider keys.
- Keep approved coral/ink SVG geometry and outlined wordmark. Never substitute a font for the logo.
- Validate via public module interfaces; test user-visible failures and version consistency. Run `npm run check`, `npm run build`, and relevant e2e tests.
