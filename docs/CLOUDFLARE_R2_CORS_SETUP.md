# Cloudflare R2 CORS for DSP SMART media uploads

DSP SMART uploads large Content Studio videos directly from the browser to a private R2 bucket using short-lived multipart part URLs. The browser must be allowed to send PUT requests and read the ETag response header so the server can complete the multipart upload.

In Cloudflare Dashboard:

1. Open R2 Object Storage and select the bucket configured by R2_BUCKET_NAME in Vercel.
2. Open the bucket's Settings → CORS Policy.
3. Add the rule below. Keep the production origin exact. Add your own preview/custom domain origins if you use them.
4. Save the policy and wait briefly for it to take effect.
5. Retry a Content Studio video upload. If the browser reports that ETag is not exposed, verify ExposeHeaders contains ETag.

```json
[
  {
    "AllowedOrigins": [
      "https://dsp-crm-theta.vercel.app",
      "http://localhost:5173"
    ],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

Notes:
- Do not make the bucket public to enable browser uploads. DSP SMART uses presigned URLs and authenticated server routes.
- Do not add POST or DELETE unless a separate integration explicitly requires them.
- For Vercel preview deployments, add the exact preview origin used for that deployment.
- The R2 API credentials remain server-side in Vercel. Never place R2_SECRET_ACCESS_KEY in a VITE_ variable.
