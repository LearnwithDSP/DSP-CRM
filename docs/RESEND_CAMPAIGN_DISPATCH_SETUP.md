# Resend campaign dispatch setup

Email campaigns are sent by the scheduled dispatcher, not directly from the browser. The dispatcher is triggered by the GitHub Actions workflow at .github/workflows/email-campaign-dispatch.yml.

## Required configuration

1. In Vercel, open the dsp-crm project → Settings → Environment Variables.
2. Add CRON_SECRET with a long random secret value for Production (and Preview if you intend to test there). Redeploy after adding it.
3. In GitHub, open LearnwithDSP/DSP-CRM → Settings → Secrets and variables → Actions → Secrets.
4. Create a repository secret named CRON_SECRET with exactly the same value used in Vercel.
5. The workflow defaults DSP_SMART_PUBLIC_URL to https://dsp-crm-theta.vercel.app. If production uses another domain, add a repository Actions variable named DSP_SMART_PUBLIC_URL with the correct public origin.
6. Open Actions → DSP Smart Email Campaign Dispatcher and run it manually once. Confirm the workflow succeeds.
7. In DSP SMART, connect the user's own Resend account, verify the sender domain, create the sender profile, select opted-in contacts, and submit the campaign.
8. An authorized approver must approve the campaign before the dispatcher sends it.

## Generate a shared secret

PowerShell:

```powershell
$secret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$secret
```

Use the same value in Vercel and GitHub Actions. Do not commit it to the repository or paste it into source code.

## Delivery checks

- Confirm the GitHub Actions dispatcher run succeeds.
- Confirm the campaign is approved and due.
- Confirm the creator's Resend connection and sender domain are valid.
- Review the campaign's recipient consent and suppression rules.
- Check Resend logs for provider rejections, bounces or rate limits.
