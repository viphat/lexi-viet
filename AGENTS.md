# LexiViet contributor rules

Before handoff, run:

```bash
npm run typecheck
npm run test:run
npm run build
```

- Only the entry-store accessed by background writes to `chrome.storage.local`.
- Do not add Phase 1 network code or extra permissions.
- All visible strings must be in English for Phase 1.
