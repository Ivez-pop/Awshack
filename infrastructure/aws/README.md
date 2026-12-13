# AWS infrastructure

Nothing here is deployed or deployable yet: this folder holds design inputs only.
The service-by-service rationale is in [`docs/architecture/AWS_ARCHITECTURE.md`](../../docs/architecture/AWS_ARCHITECTURE.md).

- `policies/*.template.json` — least-privilege IAM/KMS policy templates. `${...}` placeholders are filled by the IaC tool chosen later; no account ids, ARNs or secrets are committed.
- Infrastructure-as-code (CDK or Terraform) is intentionally not started; see `docs/development/IMPLEMENTATION_ROADMAP.md`.
