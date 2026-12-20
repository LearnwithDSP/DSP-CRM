# AI Video Generation setup

DSP SMART's AI Video Generation module uses the Runway Developer API. It does not use the credits or subscription in the consumer Runway web app.

## 1. Create a Runway Developer project and API key

1. Open https://dev.runway.com and sign in or create a Runway Dev account.
2. Create a project for DSP SMART.
3. Open the project's **API Keys** tab.
4. Create a descriptive key, for example **DSP SMART production**.
5. Copy the key immediately and store it in a password manager. Runway displays the plaintext key only once. If it is lost, disable it and create another key.
6. Add API credits in the Developer Portal's **Billing** area. Runway documents a $10 minimum initial payment. API credits are separate from credits or plans in the consumer Runway app.

Official Runway setup guide: https://docs.dev.runwayml.com/guides/setup/

## 2. Connect the key inside DSP SMART

1. Sign in to DSP SMART and select one workspace.
2. Open **AI Video Generation** in the left navigation.
3. In **Runway API connection**, paste the full key and enter a project label.
4. Select **Connect Runway**. DSP SMART validates the key and stores it server-side in Supabase Vault. The browser does not receive the saved key.
5. After connection, the key field clears. Do not paste the key into a chat, source file, GitHub issue or public support ticket.

## 3. Generate a video

1. Write a specific prompt describing the subject, action, camera movement, lighting, setting and visual style.
2. Choose Seedance 2.5 Flash for faster, lower-cost generation, or Seedance 2.5 for standard generation.
3. Choose landscape (16:9) or portrait (9:16) and a supported duration.
4. Select **Generate video**. The task runs asynchronously; its status refreshes in Generation History.
5. Completed videos are copied into the workspace's Cloudflare R2 media library and can be reused in Content Studio.

## Billing and safety

- Runway bills the connected Developer project for generation. DSP SMART does not include Runway generation credits in its subscription.
- Runway's published Seedance 2.5 price varies by output resolution and duration. Check the live pricing page before production use: https://dev.runway.com/pricing
- The application currently offers the Seedance 2.5 and Seedance 2.5 Flash models. Do not select a model that is not listed in the module.
- Disconnecting the Runway project removes the saved credential from Supabase Vault. Previously generated videos remain in the workspace media library.
- Keep the R2 bucket private. DSP SMART uses server-side storage credentials and short-lived signed requests.
