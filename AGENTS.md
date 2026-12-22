# AGENTS.md

Applies to all files in ParseDock. Follow task-specific instructions within this scope.

- Respond in Simplified Chinese. Preserve technical identifiers and commands.
- Read only the relevant sections of README.md, contracts/ and existing code before editing. Treat the README as the implementation plan, not evidence of completed work.
- Implement the assigned task end to end. Resolve routine issues independently; seek approval before changing requirements, architecture, public contracts or another member's scope.
- Default to a single agent. Do not launch Agent Teams, subagents or external coding agents unless explicitly requested. Use relevant skills and tools when useful.
- Inspect Git status and diffs. Preserve unrelated changes. Respect module ownership and coordinate shared-file edits.
- Treat contracts/openapi.json, ir.schema.json and examples.json as authoritative. Update affected contracts, examples, validation and consumers together after approval.
- Preserve the existing stack, module boundaries and desktop-only scope. Use docs/prototypes/prototype.html for UI behavior; reuse shared components and styles. Never ship prototype mock data or demo credentials.
- Prefer simple, maintainable implementations. Avoid redundant code, speculative abstractions, unnecessary dependencies and unrelated refactoring. Use clear names and concise Chinese comments explaining non-obvious intent; omit decorative comments and trailing Chinese full stops.
- Keep Java responsible for business state, authentication, authorization and persistence; keep Python responsible for parsing and orchestration. Preserve source anchors and quality flags in real IR results. Respect configured model permissions; never hardcode credentials.
- Run targeted builds, tests and contract checks for changed behavior. Add tests for important logic. Do not weaken assertions, fabricate evidence or claim unrun checks passed. Mock checks do not certify real integration.
- Do not commit secrets, sensitive documents, private settings, model weights or generated caches. Do not push, publish or submit without authorization.
- Keep durable implementation decisions in README.md. Report only changes, verification, blockers and handoff details; avoid duplicate documents and verbose status reports.

## Project conventions

- Honor .editorconfig: UTF-8, LF, final newline, spaces; indent 2 for web/config and 4 for Java/Python.
- Web: React/TypeScript, Tailwind CSS 4, shadcn/ui primitives as needed, Motion for purposeful interaction feedback. Centralize tokens and API calls. Support keyboard/focus and reduced motion; do not invent new visual systems or mobile scope.
- Server: Java 21, Maven Wrapper, Spring Boot, Spring Security Session, MyBatis-Plus, versioned SQL migrations. Keep validation, authorization and transactions server-side. Use `org.parsedock` packages.
- Agent: Python/FastAPI, LangChain and LangGraph. Keep deterministic parsing separate from bounded exception handling; use versioned IR and the approved internal API, not direct business DB writes.
- Match API names, request/response fields, error codes and versions exactly to contracts/. Keep test fixtures synthetic. Use existing lockfiles and documented commands; do not require WSL or Docker for isolated development.

## Skill routing

Read the relevant installed SKILL.md before implementation and apply its concrete guidance. Use only skills relevant to the task; do not load all skills or install new ones automatically. If unavailable, continue using the project conventions and report the gap.

- Product UI / dashboard: `interface-design` first; use `frontend-design` for new visual work and `ui-ux-pro-max` for targeted UX/design decisions. Follow the approved prototype over generic skill recommendations.
- React implementation / performance: `vercel-react-best-practices` (may be installed as `react-best-practices`); UI/accessibility audit: `web-design-guidelines`.
- Domain or module design: `domain-modeling` for terminology and entities; `codebase-design` for service boundaries and interfaces.
- Critical features / regression tests: `tdd`; nontrivial bugs: `diagnosing-bugs`; before claiming completion: `verification-before-completion`.
- Review changes against requirements and standards. Use `code-review` only if its subagent execution is expressly authorized; otherwise review directly. Do not invoke architecture overhaul or extra design exploration for routine implementation.
