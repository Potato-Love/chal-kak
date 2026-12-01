# Chal-Kak — AI Agent Development Guide

This file provides repository-wide instructions for AI coding agents and contributors. Follow the project's agreed product and architecture decisions, not assumptions based on an older prototype.

## 1. Sources of truth

Read the relevant sources before editing code:

| Source | Authority |
| --- | --- |
| [`docs/PROJECT.md`](docs/PROJECT.md) | Product requirements, user experience, acceptance criteria |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System responsibilities, architecture, module boundaries, data flow |
| [`docs/DATABASE.md`](docs/DATABASE.md) | Logical storage model, access control, migration and data lifecycle |
| [`docs/PROTOTYPE_INTEGRATION.md`](docs/PROTOTYPE_INTEGRATION.md) | Verified prototype behavior and migration references; **not** the target UX |
| [`README.md`](README.md) | Project overview, setup instructions, documented current status |
| `package.json`, actual source files, and migrations | Commands, dependencies, interfaces, and implementation that **actually exist** |

If a document and code disagree, report the discrepancy; do not silently assume an unimplemented feature is available. Do not reference a nonexistent file or invent test scripts, API routes, components, or database tables. GitHub Issues/Projects manage tasks and priorities; this file is not a backlog.

## 2. Product behavior — Reference-first (mandatory)

1. `/` is the **Reference Library**, not the camera page. Users browse, upload, preview, and select a reference here.
2. **Do not request camera permission or start a camera stream on the initial Library screen.** Static reference-image analysis can run without a camera.
3. On reference selection, reuse valid cached analysis or validate/analyze the reference. If successful, **navigate directly to `/camera`** without an additional start confirmation. On failure, stay in the Library and explain the error.
4. `/camera` requires an active, valid `ReferenceSelection` in the capture session. Direct visits or reloads without that state must return safely to `/`. Request camera access only upon entering the valid Camera flow.
5. `/review` requires a captured result. Retake preserves the selected reference and capture mode; completion after a successful save, or completion without saving, returns to the Library. **Device download is independent of cloud save and should not automatically end Review.**
6. Changing the reference or leaving Camera stops the MediaStream tracks, inference, speech, and pending auto-capture timers; handle stale async camera requests. Background/visibility transitions must not trigger accidental capture.
7. A remembered Library preview or locally cached reference does **not** activate a new camera session. Do not add a reference-free, automatically launched camera path unless product requirements change.

Keep the Library → Camera → Review path consistent across routes, state, UI, and tests.

### Reference Library and publication (mandatory)

- The three primary tabs are Public References, Saved References, and My Photos (`공개 레퍼런스`, `저장된 레퍼런스`, `내 사진`). Public includes built-in and currently published user references. Saved includes imports, explicit bookmarks, and successfully used references. My Photos contains saved capture results only and reuses existing gallery functionality.
- Imported images belong to Saved References. Authenticated imports are automatically saved to the account after validation; guest imports and guest bookmark/usage relations stay in IndexedDB. Member bookmark/usage relations are account-scoped. Do not silently upload existing guest data on login; migration of guest data requires an approved policy.
- Record usage only after a successful manual or automatic capture result is accepted by the current capture session (ready → review), regardless of match grade or subsequent download/gallery save. Selection, failed/cancelled capture and stale/duplicate results do not count. Keep reducers pure and persistence outside matching algorithms.
- Deduplicate by stable reference/asset identity within a tab. The same asset may appear in multiple tabs without unnecessary file copies. Separate ownership, publication state, bookmark and last-used relations. All sources go through common access checks, validation, analysis and capture contracts.
- User-owned captured and imported images are private by default. Automatic account storage is not publication. Only an authenticated owner with the right to publish may explicitly publish a valid reference. Saving another user's reference grants no ownership or republishing right.
- Revocation removes the reference from public and other users' saved/used lists and prevents new access. Preserve the owner's original and own relations; deletion also cleans up the owner's relations. Revalidate public references before new selection and on list refresh; a stale cache is not an access credential.
- URL-token sharing is retired in the target design. Do not introduce or restore share-token flows; disable existing tokens during migration without auto-publishing any photos.
- Pending decisions in PROJECT.md section 10 (guest migration, bookmark/history removal UX, usage retry, in-flight capture revocation, publication-rights UX) require human approval. Do not silently treat recommendations as requirements.

## 3. Technology and execution boundaries

- Use **Next.js App Router, React, TypeScript, and Tailwind CSS** for the production web app.
- Run live camera processing and MediaPipe Pose/Face Landmarker inference **on the device in the browser**. Camera frames should not be continuously sent to a server for analysis.
- Use browser APIs (`navigator.mediaDevices`, `window`, `document`, Canvas, IndexedDB, SpeechSynthesis) only in client-side code and lifecycle-safe handlers; never call them during server rendering.
- Use **Supabase Auth, PostgreSQL, and Storage** for account-based authentication, photos, references, publication, and bookmark/usage relations. Next.js server-side functionality may support authorization and public image delivery. Do not introduce a separate Python inference server or unrelated backend architecture.
- Keep OpenCV.js optional; add it only when a specific requirement justifies the dependency.
- Preserve the distinction between **logical HCI / PD / DM layers** and physical browser / Next.js server / Supabase execution locations.

## 4. Ownership of source code

| Directory | Responsibility |
| --- | --- |
| `src/app/` | Routes, page composition, server entry points; **not** matching algorithms |
| `src/features/reference/` | Reference Library, resolution, selection, validation, analysis, publication and bookmark/usage domain behavior |
| `src/features/camera/` | Camera stream, camera switching, geometry, camera-specific UI |
| `src/features/session/` | Shared reference selection and capture-result lifecycle, when introduced |
| `src/features/pose/` | Pose normalization, 2D joint/segment comparison, optional body-local 3D helper |
| `src/features/composition/` | Subject bounding box, frame and margin comparison |
| `src/features/matching/` | Shared match policy, tolerances, mode-specific matching rules |
| `src/features/orientation/` | Torso/head/face/eyes orientation with reliability checks |
| `src/features/guidance/` | Guidance candidates, One Cue policy, voice and overlay adapters |
| `src/features/capture/` | Manual/automatic capture, immutable snapshot, post-capture diagnosis |
| `src/features/auth/`, `gallery/` | Account, owned capture photo management and My Photos |
| `src/components/` | Reusable, feature-independent UI components |
| `src/lib/` | MediaPipe, Supabase, IndexedDB and other external technology adapters |
| `src/types/` | Shared domain contracts and consistent units / coordinate definitions |
| `supabase/migrations/` | Versioned database schema changes |
| `tests/` | Automated tests and reusable test fixtures |

Some directories are architectural destinations and may not exist in the current checkout. Create only what the assigned work needs. Prefer feature-local components/hooks and small pure functions rather than a single large application controller.

## 5. Matching, guidance, and capture invariants

- **Pose Matching** compares posture using visible 2D joint angles and limb/segment directions. Absolute screen position, person scale, and margins are **not** pose-match requirements.
- **Composition Matching** separately checks subject position, size, bounding-box edges, framing, and margins. The full-composition mode combines the required pose and composition conditions; pose-only mode must not require composition success.
- MediaPipe monocular world/depth estimates are **advisory**: body-centric 3D may refine guidance, but must not silently invalidate a trustworthy 2D hard match or be treated as ground-truth depth.
- Check landmark visibility, missing data, mirroring, crop, and coordinate-system conventions. Distinguish visual mirroring from anatomical left/right labels.
- `MatchPolicy` is the single source for match thresholds and the meaning of **hard match**. A captured match snapshot should preserve the same `일치` semantics in Review.
- `GuidanceEngine` produces prioritized corrective actions; `OneCueController` selects a stable, non-spammy cue; speech and overlay rendering are side effects managed separately. The overlay is a target skeleton and composition frame, **not** a translucent reference photo.
- Manual capture remains available. Auto Shoot uses required match, reliability, motion stability, hold time, and countdown/cancellation policy; avoid duplicate or delayed captures after navigation.
- `PostCaptureDiagnosis` evaluates the frozen capture snapshot and may produce supplementary quality scores. **Do not replace real-time match gating with an arbitrary 0–100 similarity score.**
- UI toggles must change the actual relevant guidance/capture policy, not merely CSS or `aria-pressed` values.

## 6. Prototype migration rules

The reference implementation is [`feature/jiyun-web-prototype/web`](https://github.com/Potato-Love/chal-kak/tree/feature/jiyun-web-prototype/web). Its Camera-first startup is **historical prototype behavior**, not a production requirement.

- Inspect original input/output contracts, failure behavior, thresholds, and tests before porting algorithms.
- Reuse verified math, matching rules, reference validation, One Cue logic, and regression scenarios where appropriate; port them to small TypeScript modules and test their behavior.
- Do **not** paste `web/app.js` wholesale into a React page. Replace direct DOM mutation, global mutable state, and scattered event listeners with React components, hooks, and explicit session ownership.
- Keep external effects (camera, Canvas, speech, IndexedDB) behind adapters where feasible.
- Remove version numbers such as `_v4_6` from newly named production modules; use Git history to track changes.
- Do not claim that a prototype test suite passed or that hardware performance was verified unless those checks were actually executed.

## 7. Privacy and security

- Camera and face/pose analysis stay local by default. Do not upload live video or sensitive landmark data without an explicit, justified product requirement.
- Store private user photos and personal references behind ownership checks, Supabase RLS, and suitable Storage policies.
- Never expose service-role or other privileged Supabase secrets to the browser, `NEXT_PUBLIC_*` variables, logs, or commits.
- Validate uploads and access permissions. Do not make private Storage buckets public. Resolve a currently published reference against its immutable Storage object identity and verify access on every new image request; apply equivalent controls to thumbnails. Avoid durable public URLs or caches that bypass revocation.
- Derive ownership from trusted authentication and Storage metadata; do not trust user-supplied owner IDs or object paths. Keep account-specific requests and results isolated across login/logout. A client-side rights confirmation is not proof of legal permission.
- Preserve applied migrations and existing private images. Use new migrations for URL-token retirement and the new data model; do not expose legacy shared photos automatically. See DATABASE.md for the migration/authorization invariants.
- Do not commit `.env` secrets, large generated caches, `node_modules`, or `.next` artifacts.

## 8. Development workflow and validation

1. Inspect the assigned Issue, existing code, and relevant docs; make the smallest scoped change that satisfies the task.
2. Work on a task branch and open a Pull Request; **do not develop or push directly to `main`**. Do not discard or overwrite unrelated local changes.
3. Preserve existing behavior during refactoring and add regression tests for changes to comparison rules, mode gating, session transitions, capture, and storage authorization.
4. Use these commands **when the corresponding dependencies and scripts exist**:

   ```bash
   npm ci
   npm run lint
   npx tsc --noEmit
   npm run build
   ```

5. Check `package.json` before invoking `npm test`, Vitest, or Playwright. The presence of a `tests/` directory does not mean a test runner is configured.
6. For camera/voice/inference work, supplement automated tests with actual supported mobile-browser checks. Report what was tested and what was not.
7. Update `docs/PROJECT.md`, `docs/ARCHITECTURE.md`, `docs/DATABASE.md`, shared types, and related docs in the same PR when their contracts or design decisions change.
8. In the PR, summarize the behavior change, files touched, tests run/results, known limitations, and related Issue.

## 9. Communication rules

- Distinguish **confirmed implementation**, **agreed target behavior**, and **unverified assumptions**.
- Ask for clarification only when an essential product decision cannot be inferred from the current task or canonical docs.
- Keep code and documentation concise, consistent, and reviewable; do not add unrelated features, infrastructure, or speculative abstractions.
- Never represent a proposed implementation, unexecuted test, or unwritten PR as completed work.

## Multi-Agent Development Workflow

The main agent coordinates implementation, architectural decisions, shared interfaces, and integration.

The project defines three specialized subagents in `.codex/agents/`:

| Agent | Responsibility |
|---|---|
| `requirements_auditor` | Requirements traceability and architectural conformance |
| `ui_developer` | Figma-based UI/UX implementation |
| `qa_reviewer` | Correctness, security, stability, testing, and regression review |

### Delegation Rules

- Delegate substantial requirements analysis to `requirements_auditor`.
- Delegate UI implementation to `ui_developer` when the relevant design and interfaces are available.
- Delegate independent code review and testing to `qa_reviewer` after substantial implementation changes.
- Run independent requirements and QA reviews in parallel when appropriate.
- Do not delegate trivial tasks unnecessarily.
- Do not allow multiple agents to edit the same files concurrently.
- Define task scope, allowed files, expected deliverables, and acceptance criteria before delegation.
- Wait for relevant subagents to finish before finalizing the task.

### Authority and Responsibilities

- The main agent owns core business logic, algorithms, shared contracts, and integration.
- The UI agent must preserve existing behavior and agreed interfaces.
- Requirements and QA agents must not modify application source code.
- QA agents may add tests only when explicitly authorized.
- No agent may change official requirements merely to match existing implementation.
- Requirements and architectural changes require human approval.

### Completion Criteria

Before completing a substantial feature:

1. Implementation is complete within the agreed scope.
2. Applicable requirements have been reviewed.
3. Relevant tests and static checks have been executed.
4. Review findings have been addressed or explicitly documented.
5. Remaining limitations and unverified behavior have been reported.

The human developer retains final approval authority for commits, merges, and deployment.
