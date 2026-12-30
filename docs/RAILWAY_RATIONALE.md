# Why Arcanos Uses Railway for Cloud Deployment

This document explains the rationale for deploying Arcanos on Railway so the team can evaluate trade-offs and align operational decisions.

## Summary

Railway is the preferred deployment target because it offers a low-friction path from repository to production while preserving the operational controls we need for Arcanos (environment management, logs, health checks, and predictable runtime configuration).

## Key Reasons

### 1) Source-controlled deployment configuration
- The [Railway TypeScript partial](../.railway/railway.ts) versions build, start and health checks. An operator reviews and applies a pinned plan separately from code promotion.
- The historical `Procfile` is retained in the repository but bypasses the canonical startup path; Railway deployments should use `node scripts/start-railway-service-with-integrity.mjs` from the [application settings](../.railway/settings.json), which gates the six runtime-owned protected digests before invoking the role launcher.
- This improves auditability and reduces drift between local, staging, and production environments.

### 2) Runtime environment consistency
- Railway injects required runtime variables like `PORT` and can manage database connections through Railway-managed services.
- This matches Arcanos runtime expectations and reduces custom bootstrapping logic.

### 3) Health checks and observability
- Railway's configured deployment activation probe uses Arcanos `GET /readyz`.
  In the normal web application, `GET /health` and `GET /healthz` share the
  public registry/lifecycle projection; missing required GPT registry entries
  can return `503`. The separate worker launcher uses its own liveness handler.
  See [startup resilience](STARTUP_RESILIENCE.md).
- Centralized logs streamline incident response and reduce the need for bespoke log aggregation in early stages.

### 4) Operational simplicity
- The repository owns a coordinated worker-first, web-second promotion workflow
  with exact deployment observation and a fail-closed migration hold. Follow
  [the deployment guide](RAILWAY_DEPLOYMENT.md); repository linkage alone does
  not establish a safe rollout, and independent production GitHub triggers must
  remain disabled when the paired workflow owns promotion.
- This reduces operational overhead and lets the team focus on product features rather than infrastructure maintenance.

### 5) Environment isolation and safety
- Railway environment variables and per-environment configuration help keep production, staging, and development settings isolated.
- This supports safer releases and easier rollback strategies.

### 6) Cost and velocity alignment
- Railway’s managed service approach optimizes for rapid iteration without requiring a dedicated platform engineering effort.
- It provides a good balance between cost and deployment velocity for the current stage of Arcanos.

## When to Re-evaluate

Revisit this decision if any of the following become primary constraints:
- Need for deeper network customization, advanced multi-region routing, or specialized compliance requirements.
- Cost structure changes that make self-managed infrastructure materially more efficient.
- Operational needs that exceed Railway’s deployment primitives.

## Related Documents

- [Railway Deployment Guide](RAILWAY_DEPLOYMENT.md)
- [Configuration Guide](CONFIGURATION.md)
- [API Guide](API.md)
