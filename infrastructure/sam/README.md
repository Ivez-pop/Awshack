# SAM deployment (serverless gate flow)

`template.yaml` defines: HTTP API → one Lambda (Fastify via `@fastify/aws-lambda`) → DynamoDB single table, plus Cognito user pool + groups, an Ed25519 KMS signing key, an SES sender identity, a private S3 bucket and a least-privilege function role.
**Nothing has been deployed.** Static checks done: `sam validate --lint` (valid), and the Lambda bundle builds and was invoked locally. Not done: `sam build`/`sam deploy` or any real AWS call.

## Deploy (review, then run yourself)

```bash
npm ci
npm run build:lambda            # -> backend/dist-lambda/index.mjs (single bundle)
npm run build:triggers          # -> backend/dist-triggers/ (Cognito pre sign-up and post confirmation)
sam validate --lint -t infrastructure/sam/template.yaml
sam deploy \
  --template-file infrastructure/sam/template.yaml \
  --stack-name campus-events-gate-flow \
  --region <your-region> \
  --capabilities CAPABILITY_IAM \
  --resolve-s3 \
  --parameter-overrides \
      CollegeEmailDomains=example.edu \
      "CorsOrigins=https://app.example.edu,https://scanner.example.edu" \
      SesFromAddress=tickets@example.edu \
      BedrockExtractionModelId=<vision model or inference profile id, optional> \
      BedrockAssistantModelId=<model or inference profile id, optional> \
      CampusTimezone=Asia/Kolkata
```

Enable access to the chosen Bedrock models in the account and region first.

## After deploying

1. **SES:** open the verification email sent to `SesFromAddress`. In the SES sandbox you can only mail verified addresses; request production access before real use.
2. **Users:** self sign-up is on, limited server side to `CollegeEmailDomains` (exact domain match) and always yields `student` only. Grant more roles (a user may hold several) with the admin script, using your own AWS credentials:
   `cd backend && COGNITO_USER_POOL_ID=<UserPoolId> AWS_REGION=<region> npx tsx scripts/manage-roles.ts grant organizer@example.edu organizer faculty` (also `revoke`, `list`). Admin-created users (`admin-create-user`) skip the domain check and sign in with a temporary password, then choose a new one.
3. **Clients:** the API expects a Cognito **access token** (`Authorization: Bearer …`). The web app signs in, signs up, verifies email and resets passwords directly against Cognito (SRP).
4. **Web and scanner:** set `VITE_API_BASE_URL` to the `ApiUrl` output and host the built static sites over HTTPS (the camera needs HTTPS).

## Things to confirm before deploying

- **KMS Ed25519:** the template uses `KeySpec: ECC_NIST_EDWARDS25519` and the code signs with `ED25519_SHA_512`. `cfn-lint`'s schema accepts the key spec, but availability in your region and the exact KMS signature format have **not** been tested against real KMS. If unavailable, switch to ECDSA P-256 (needs changes in `backend/src/shared/ticket-token.ts` and `kms-signer.ts`).
- **Cost/limits:** Lambda 29 s timeout; a participant import is capped at 200 rows because each row signs (KMS) and sends an email (SES) in the same invocation.
- Deletion protection and `Retain` policies are on for the table, pool, key and bucket: deleting the stack leaves them behind on purpose.
