# BunWa UI/UX + API quality audit — 2026-12-02

## Sources used

- Vercel Web Interface Guidelines (`vercel-labs/web-interface-guidelines`): accessibility, focus, forms, motion, typography, content handling, touch, safe areas, dark mode, navigation state.
- WCAG 2.2 AA: 4.5:1 contrast for normal text, 3:1 for large text/non-text UI, 24×24 minimum target (44×44 comfort floor), visible focus, reduced motion.
- OWASP API Security Top 10 (2023): object-level auth, broken authentication, property-level exposure, resource consumption, function-level auth, SSRF, misconfiguration, inventory, third-party consumption.
- React 19 guidance on effects and derived state.

## Method

- CDP route audit of 15 routes at 1440×900 and key routes at 390×844, with touch emulation.
- Computed-style pass over visible text/controls: contrast, target size, labels, `alt`, headings, horizontal overflow.
- Console and network capture on every route.
- Manual code review of the shell, login, sidebar, agents/knowledge UI, error handling, auth middleware, SSRF guard and upload paths.

## Results

- 15 routes: **0 console errors, 0 failed requests, 0 horizontal overflow**.
- One `h1` per page; heading order valid; no unlabeled icon buttons, unlabeled form controls or images without `alt` in the audited routes.
- Contrast: **0 low-contrast text** across tested light, dark and mobile routes after token fixes.
- Mobile: **0 targets under 44×44** on tested mobile pages; sidebar is correctly absent at 390px and the shell does not overflow.
- Initial JS: **~1.65 MB → ~531 KB** after route-level lazy loading; CSS remains ~233 KB.

## Changes made

- `frontend/src/index.css`: accessible primary tokens (`#15803d`, `#166534`, `#14532d`), skip-link deep background + 44px height, dark skip-link text override.
- `frontend/src/components/ui/chat/chat.css`: dark enough chat secondary/tertiary text and accent for 4.5:1 on white/light grey.
- `frontend/src/pages/login-page.tsx`: removed mobile `autoFocus`, replaced the credential-revealing `admin` placeholder, correct ellipsis, kept the password reveal toggle.
- `frontend/src/pages/agents-page.tsx`: agent title now exposes its full name via `title` when truncated.
- `frontend/src/App.tsx`: route-level lazy loading with a status fallback; initial bundle reduced.
- `src/api/agents.routes.ts`: knowledge validation continues to reject empty/whitespace content with **400**, and agent errors now include `statusCode`/`message` while retaining backward-compatible `error`.

## Residual issues — not 10/10

1. **API contract is consistent** for errors (`statusCode`/`message`/`error`) and mutating routes accept `Idempotency-Key`; no automated contract test against the published OpenAPI document yet.
2. **Idempotency is process-local**: a retry after a restart can send twice. A durable key store belongs behind a shared database for multi-instance deployments.
3. **No automated axe/visual-regression/e2e suite**; this audit is CDP + computed-style evidence, not a permanent gate.
4. **Residual logic risks**: WEBJS document direction is fixed and live-verified, but a real-phone document test and long-call/reconnect test are still outstanding; the supervisor handles process exits, not a hung socket.
5. **Production security posture**: TLS/reverse proxy is handled by the hosting layer and is excluded from this app-layer score. Remaining app-level gaps: plaintext WhatsApp session files (now owner-only), unofficial engines, prompt-injection defense-in-depth, and no MFA/key-rotation drill.
6. **Mobile chat** was not part of the touch audit; dense WhatsApp-style controls may still be under 44px.
7. **Breaking rename**: every runtime env var is now `BUNWA_*` and webhook headers are `X-BUNWA-*`; deployments that still set the old prefix or verify `X-WAHA-*` must update.
8. **Residual dependencies**: 9 advisories remain (4 high, 5 moderate), mostly inside Puppeteer's browser-download tooling and a Zod 3 copy pinned by Chromium Bidi; the direct Zod/Hono packages were updated.

## Scorecard

| Area | Score | Why |
|---|---|---|
| Visual design | 8.5/10 | Strong, coherent glass/green system; contrast now passes; some density/icon inconsistencies remain. |
| UX | 8/10 | Fast shell, zero broken routes, lazy loading; no permanent e2e/visual gates; deep-link state varies by page. |
| UI accessibility | 8.5/10 | Contrast/touch/labels pass audited routes; chat and automated accessibility gates remain. |
| API | 8.5/10 | Good auth/policies/OpenAPI coverage/rate limits; consistent error envelope and send idempotency; durable/shared idempotency still missing. |
| Logic | 8.5/10 | WEBJS document direction fixed and live-verified; RAG relevance gate and prompt boundaries added; residual real-phone/long-call coverage. |
| Security | 8/10 app-layer | Security headers, separate encryption secret, rotated dashboard password, owner-only session files and dependency fixes are in place; TLS/reverse proxy is host-managed. Unofficial engines, no MFA and residual advisories remain. |

**Overall: ~8.4/10, not 10/10.** A 10/10 claim would require closing the residual issues above and adding automated accessibility, API contract and e2e gates.
