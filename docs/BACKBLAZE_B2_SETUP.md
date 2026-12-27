# Backblaze B2 Storage Setup for DSP SMART

This guide configures Backblaze B2 as DSP SMART's primary S3-compatible object-storage provider. Supabase remains the database/authentication layer and Vercel remains the application host.

## 1. Confirm the Backblaze account region before creating the bucket

Backblaze B2 accounts are region-bound. The S3 endpoint must match the region selected for the account; the region cannot be changed for an existing account. For DSP SMART's initial deployment, EU Central (Amsterdam) is the recommended starting region for serving users in Africa.

If the account is already created, confirm its region in the Backblaze console and use the endpoint shown for that region. Do not copy an endpoint from an example or another account.

Official endpoint format:

`https://s3.<region>.backblazeb2.com`

For example, an EU Central account commonly uses `https://s3.eu-central-003.backblazeb2.com`. Use the exact endpoint in the bucket details page.

## 2. Create the production bucket

Create a bucket named `dsp-smart-media` (or another unique bucket name of your choice) with these settings:

- Bucket type: **Private**
- Default encryption: **Enable Backblaze-managed encryption (SSE-B2)** if the setting is offered during creation
- Object Lock: **Disabled on the primary media bucket** so application deletions and lifecycle cleanup are not blocked
- Keep the bucket private; do not enable public access for the production media bucket

## 2a. Configure S3-compatible CORS for browser multipart uploads

DSP SMART uploads large videos using pre-signed S3 multipart part URLs directly from the browser. The B2 bucket therefore needs a CORS rule on its **S3-Compatible API**. Backblaze supports the S3 `PutBucketCors` operation; configure it against the same regional S3 endpoint used by DSP SMART.

Use these values (add any additional trusted production domain only when required):

```json
{
  "CORSRules": [
    {
      "AllowedOrigins": [
        "https://app.dsp-smart.com.ng",
        "https://sandbox-app.dsp-smart.com.ng",
        "https://dsp-crm-theta.vercel.app",
        "http://localhost:5173"
      ],
      "AllowedMethods": ["GET", "HEAD", "PUT"],
      "AllowedHeaders": ["*"],
      "ExposeHeaders": ["ETag"],
      "MaxAgeSeconds": 3600
    }
  ]
}
```

DSP SMART's canonical browser origins are `https://app.dsp-smart.com.ng` (Production) and `https://sandbox-app.dsp-smart.com.ng` (Sandbox). Both must be listed because large videos are uploaded directly from the browser to B2. The former `dsp-crm-theta.vercel.app` alias is retained during migration. The Platform Admin → Object storage health → Browser upload access → **Configure & verify** action manages the application-owned rule and preserves unrelated bucket rules.\n\nApply this using the AWS CLI S3 API command `aws s3api put-bucket-cors --bucket <bucket-name> --endpoint-url <B2_ENDPOINT> --cors-configuration file://cors.json`. Use a restricted B2 application key in your local AWS CLI profile; do not place its secret in the command, source code or chat. Verify the rule with `aws s3api get-bucket-cors` against the same endpoint. Backblaze's native B2 CORS settings and S3-compatible CORS settings are managed through different APIs, so use the S3-compatible API for the presigned S3 uploads.

Backblaze B2 buckets are versioned. A normal S3 DeleteObject can hide the current version while older versions remain stored. Configure a lifecycle rule to permanently remove older file versions after a recovery window (30 days is a reasonable starting point), and review that rule against your retention requirements before enabling it.

## 3. Create a restricted application key

In **B2 Cloud Storage → Application Keys**, create a new standard application key:

- Name: `DSP-SMART-PRODUCTION`
- Bucket access: **Only the DSP SMART production bucket**
- Access: **Read and Write**
- File name prefix: leave blank unless you have deliberately designed a prefix restriction
- Expiration: set a controlled expiry and record its renewal date; use a long enough period for production operations

Do not use the master application key. Backblaze shows the application key secret only once. Copy both values and store them securely.

For the S3-compatible API:
- Access Key ID = Backblaze `keyID`
- Secret Access Key = Backblaze `applicationKey`

The key needs file-list, read, write and delete capabilities because DSP SMART's storage health check and media workflows exercise PutObject, GetObject, ListObjectsV2 and DeleteObject.

## 4. Configure Vercel Production environment variables

In Vercel, open the permanent production project **dsp-crm** → Settings → Environment Variables.

Add or update these variables for **Production only** during the first rollout:

| Variable | Value |
| --- | --- |
| `STORAGE_PROVIDER` | `backblaze-b2` |
| `B2_BUCKET_NAME` | Exact bucket name |
| `B2_ENDPOINT` | Exact S3 endpoint from Backblaze bucket details, including `https://` |
| `B2_REGION` | Region code from the endpoint (for example `eu-central-003`) |
| `B2_ACCESS_KEY_ID` | Application key `keyID` |
| `B2_SECRET_ACCESS_KEY` | Application key `applicationKey` |
| `B2_FORCE_PATH_STYLE` | `true` |

Do not add the secret values to GitHub, source code, browser variables, screenshots, tickets or chat messages. Never prefix these variables with `VITE_`.

Keep the existing `R2_*` variables in place for the rollback window. Do not delete or change them until B2 has passed production verification and the media migration plan is complete.

## 5. Deploy and verify

After the provider-aware storage change is deployed:

1. Open DSP SMART → Platform Admin → Overview → **Object storage health**.
2. Run the storage health check.
3. Confirm PutObject, GetObject, ListObjectsV2 and DeleteObject all succeed.
4. Upload a real image and a representative video from the media workflow.
5. Confirm signed downloads work from the relevant workspace and that one workspace cannot access another workspace's private media.
6. Verify that deletion and failed-upload cleanup behave as expected.

The diagnostic only writes and deletes a small temporary object under the private `_r2-diagnostics/` prefix. It does not migrate existing media.

## 6. Rollback

To roll back without changing existing media records, set `STORAGE_PROVIDER=r2` in Vercel Production and redeploy while the legacy R2 environment variables and bucket remain available. Do not remove the old provider credentials until the rollback window has closed.

## Official Backblaze references

- [S3-Compatible API](https://www.backblaze.com/docs/cloud-storage-s3-compatible-api)
- [S3 endpoint format and addressing styles](https://www.backblaze.com/docs/cloud-storage-call-the-s3-compatible-api)
- [Application keys and capabilities](https://www.backblaze.com/docs/cloud-storage-application-keys)
- [Create and manage application keys](https://www.backblaze.com/docs/cloud-storage-create-and-manage-app-keys)
