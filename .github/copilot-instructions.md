# GitHub Copilot Instructions

This is the **UGRC (Utah Geospatial Resource Center)** website at [gis.utah.gov](https://gis.utah.gov) — a static site serving Utah's GIS community with data, documentation, and blog content.

## Tech Stack

- **Framework**: [Astro](https://astro.build) with MDX, React islands, and Tailwind CSS
- **Content**: Astro Content Collections — blog posts in `src/content/blog/`, podcast episodes in `src/pages/collaboration/knowledge/podcast/`
- **Components**: Astro components in `src/components/`, React components in `src/components/react/`
- **Styling**: Tailwind CSS utility classes; base styles in `src/styles/`
- **Testing**: Vitest (`pnpm test`)
- **Deployment**: Netlify

## Project Conventions

### Commits

- Follow [Conventional Commits](https://www.conventionalcommits.org/) (e.g., `feat:`, `fix:`, `chore:`, `docs:`)
- Commit messages must start with a capital letter and must **not** end with a period
- Commits should be signed

### Code Style

- TypeScript is used throughout; run `pnpm ts-check` to validate types
- Format only files you directly edit with `pnpm exec prettier --write <file...>`; `pnpm format` rewrites the entire `src/` tree and can modify unrelated files
- Comment only code that genuinely needs clarification; avoid redundant comments
- This repo uses pnpm v11. Root and nested standalone package roots keep pnpm settings in a local `pnpm-workspace.yaml` file even when they are not part of a multi-package workspace.
- `scripts/` and `migrations/` are separate pnpm projects with their own lockfiles and `pnpm-workspace.yaml` files; do not treat them as workspace members of the root site.
- pnpm v11 build approvals and release-age policy are configured in `pnpm-workspace.yaml`, not in `package.json`.

### Styling

- Shared UGRC color tokens for Utah Design System overrides are defined in `tailwind.config.mjs`
- Keep shared color values in `tailwind.config.mjs`; `src/styles/tailwind.css` maps them to UDS variables outside cascade layers because UDS defaults are unlayered
- Import `@utahdts/utah-design-system-header/css` before `src/styles/tailwind.css` so the unlayered overrides load after the UDS defaults

### Content

Blog posts live in `src/content/blog/` as `.md` or `.mdx` files. Each post requires:

```yaml
author: string
category: API | Collaboration | Developer | Discover | Guest Blog | SGID | SGID Updates | Surveyor | TURN | UGRC
cover_image: (image reference)
cover_image_alt: string
date: YYYY-MM-DD
title: string
published: boolean # optional, defaults to true
tags: string[] # optional
```

### Pages

- Astro pages live in `src/pages/`
- New content pages follow the pattern in `.github/collaborating.md`
- Data download pages are in `src/downloads/`

## Key Concepts

- **SGID** (State Geographic Information Database): Utah's authoritative GIS data repository — many pages and blog posts reference SGID data layers
- **TURN GPS**: Utah Reference Network GPS — a statewide high-accuracy GPS network
- The site uses the Utah Design System (UDS) header/footer via `<UtahHeader>` component

## Scripts

```bash
pnpm start    # local dev server at http://localhost:4321/
pnpm build    # production build
pnpm format   # format all supported files under src/; may rewrite unrelated files
pnpm ts-check # TypeScript check
pnpm test     # run Vitest tests
```

## After Every Code Change

After making any code change, format only the files you directly edited, then run the type check and tests. Fix any errors before committing.

```bash
pnpm exec prettier --write <edited-files> # format directly edited files
pnpm ts-check # check for type errors
pnpm test     # run tests
```

## Keeping These Instructions Up to Date

When you discover something new about this codebase — a pattern, constraint, convention, or useful context — that would help future interactions, propose an update to this file (`.github/copilot-instructions.md`) as part of your response.
