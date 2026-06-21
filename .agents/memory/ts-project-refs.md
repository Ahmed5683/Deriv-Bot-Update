---
name: TypeScript project reference fix for publish
description: How to fix TS6305 "output file has not been built" errors that break Replit deployment
---

## Rule
`lib/api-client-react` exports raw TypeScript source (no dist build). The dashboard uses `allowImportingTsExtensions + moduleResolution: bundler` so Vite resolves it directly from `.ts` files. But if `lib/api-client-react/tsconfig.json` has `composite: true`, TypeScript demands a pre-built dist for project-reference checks, causing TS6305 errors that break `pnpm tsc --noEmit` and therefore deployment.

**Fix applied:**
- `lib/api-client-react/tsconfig.json`: removed `composite`, `declarationMap`, `emitDeclarationOnly`, `outDir`, `rootDir`; added `noEmit: true`
- `artifacts/dashboard/tsconfig.json`: removed the `references` array entirely

**Why:** The lib doesn't need to emit declarations since the dashboard imports it as raw TS via bundler resolution. Removing composite removes the requirement for a built dist.

**How to apply:** Any time a new lib is added to the workspace with `composite: true` but no build step, apply the same pattern.
