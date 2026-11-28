# Deploy

Completed in Phase 3 (MASTER-PLAN §15, §20).

Planned flow: merging to `main` runs CI, then "Deploy backend (Lightsail)" takes a backup, applies migrations, restarts the containers and checks `/ready`, rolling back on failure. "Deploy frontend (Cloudflare)" publishes `frontend/out` to the `leadbase-frontend` Worker.
