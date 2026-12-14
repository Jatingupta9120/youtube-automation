# YouTube publishing: setup and changes

How reels get from the app to YouTube, and how to change the channel, the Google project, the privacy, or who can publish.

---

## 1. How it works

There are **two separate copies** of the app. Each has its **own YouTube connection**, so each can post to a different channel.

| | Website | Local mode |
|---|---|---|
| Address | https://reels.kiwileaf.online | http://localhost:5173 (this laptop only) |
| Settings file | `.env.tunnel` | `.env` |
| Google Cloud project | `creator-autopilot-516219` | `gen-lang-client-0819043563` |
| Who can publish | Admin accounts only | Anyone using it (no login) |
| Uploads go to | The channel connected for the website | The channel connected for local mode |

Each connection consists of three settings in that file:

- `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`: which Google Cloud app is asking for access.
- `YOUTUBE_REFRESH_TOKEN`: the saved "Allow" for one Google account and channel. It doesn't expire with normal use.

Plus one shared preference:

- `YOUTUBE_DEFAULT_PRIVACY`: which privacy the review panel preselects (`public`, `unlisted` or `private`).

> The settings files contain secrets. Never commit them, share them, or paste them in chat. Git already ignores them.

---

## 2. Switch the YouTube channel

Use this when you want reels to go to a different channel, or after access stops working.

Run one command, from the project folder in the Ubuntu terminal:

```bash
cd ~/youtube-automation
bash scripts/youtube-connect.sh site     # the website
bash scripts/youtube-connect.sh local    # local mode
```

A Google page opens in your browser. Then:

1. Sign in with the account that owns the channel. Use **"Use another account"** to pick a different one.
2. If the account manages several channels or Brand Accounts, pick the channel.
3. If you see "Google hasn't verified this app", click **Advanced → Go to … (unsafe)**. It's your own app.
4. Click **Allow** and wait for **"Authorized! You can close this tab."**

The script then:

- backs up the settings file to `deploy/backups/`
- saves the new access
- checks it with Google
- restarts the website, if you chose `site`

For local mode, restart it yourself afterwards: press Ctrl+C in the window running `npm start`, then run `npm start` again.

---

## 3. Use a different Google Cloud project (new client JSON)

Only needed if you want a different Google Cloud project. Otherwise use section 2.

1. Go to https://console.cloud.google.com and select (or create) the project.
2. **APIs & Services → Library → YouTube Data API v3 → Enable.**
3. **Google Auth Platform / OAuth consent screen:**
    - Fill in the app name and support email.
    - Under **Audience**, click **Publish app**, so that access doesn't expire after 7 days.
    - Or, while you're testing, add the channel's Google account under **Test users**.
4. **Clients → Create client → Application type: Desktop app → Create → Download JSON.**
5. Run the script with the file's path. Windows paths look like `/mnt/c/Users/<you>/Downloads/...` from Ubuntu:

```bash
bash scripts/youtube-connect.sh site  "/mnt/c/Users/jatin/Downloads/client_secret_XXXX.json"
bash scripts/youtube-connect.sh local "/mnt/c/Users/jatin/Downloads/client_secret_XXXX.json"
```

> Only **Desktop app** clients work with this script. A "Web application" client is rejected with a clear message.

---

## 4. Change the default privacy

1. Edit `YOUTUBE_DEFAULT_PRIVACY` in `.env.tunnel` (website) or `.env` (local), using `public`, `unlisted` or `private`.
2. Restart:
    - **Website:** `bash deploy/tunnel.sh up`
    - **Local:** restart `npm start`

You can still choose a different privacy for each reel in the review panel before clicking **Approve & upload**.

> **YouTube's rule:** while the Google Cloud project hasn't passed YouTube's API audit, YouTube locks **every** upload to **Private**, whatever you choose. See section 6.

---

## 5. Who can publish on the website

On the website, only **admin** accounts can click **Approve & upload**. Everyone else can only **Download** reels. All admins publish to the **same** channel, the one connected for the website.

To make someone admin, they must have signed in to the website at least once first:

```bash
docker exec shorts-tunnel-mongo-1 mongosh -quiet youtube_automation \
  --eval 'db.users.updateOne({email:"person@example.com"},{$set:{role:"admin"}})'
```

To remove admin, run the same command with `role:"user"`.

After any change, the person signs out and back in.

> An admin can also see every user's jobs. Only give admin to people you trust.

Letting each user publish to **their own** channel ("Connect YouTube") isn't built yet.

---

## 6. Public uploads and more daily uploads (YouTube audit)

Two YouTube limits apply until your project is audited:

1. **Every upload is locked to Private.**
2. **Upload quota:** 10,000 units a day per project. One upload costs about 1,600, so that's **about 6 uploads a day**.

To lift both, apply for the free audit:

- **Form:** https://support.google.com/youtube/contact/yt_api_form → *Audit and Quota Extension*
- **Project:** the one used for the website (`creator-autopilot-516219`, project number `909354257354`).
- **Website / privacy policy / terms:** https://reels.kiwileaf.online, https://reels.kiwileaf.online/privacy and https://reels.kiwileaf.online/terms. These pages already include the YouTube wording reviewers look for.
- **Describe the app honestly:** it turns long videos you own into Shorts and uploads them to your own channel after a person reviews each one.

The review usually takes a few days to a few weeks. Until it's approved, either download reels and post them in YouTube Studio, or upload them and change their privacy in Studio where allowed.

---

## 7. Troubleshooting

| Problem | Cause | Fix |
|---|---|---|
| "Publishing to YouTube is not available yet" | Your account isn't admin on the website | Section 5, then sign out and back in |
| Upload fails with `invalid_grant` | Access was revoked, the password changed, or the consent screen was still in Testing mode (7-day expiry) | Publish the consent screen (section 3, step 3), then re-run section 2 |
| "Access blocked" / `access_denied` on the Google page | The consent screen is in Testing mode and the account isn't a test user | Publish the app, or add the account under **Test users** |
| "YouTube Data API has not been used in project …" | The API isn't enabled in that project | Section 3, step 2 |
| Upload fails with `quotaExceeded` / `uploadLimitExceeded` | The daily quota is used up | Wait until the next day (Pacific time), or apply for more quota (section 6) |
| A video shows "Private (locked)" | The project isn't audited | Section 6 |
| Google page shows "400. That's an error" | The link was cut off when copied from the terminal | Use the browser tab the script opens, or copy the whole link |
| Reel shows "HTTP Error 403: Forbidden" | YouTube refused a download temporarily | Retried automatically. If it keeps failing, upload the video file instead of a link |
| Website shows Cloudflare error 1033 | The laptop or WSL was off | Turn the laptop on and log in. The site comes back by itself |

**To remove the app's access to a Google account:** go to https://myaccount.google.com/permissions and remove the app. Then connect again with section 2 if needed.

---

## 8. Useful commands

```bash
cd ~/youtube-automation

# Website
bash deploy/tunnel.sh ps        # status
bash deploy/tunnel.sh logs      # live logs (Ctrl+C to stop)
bash deploy/tunnel.sh up        # rebuild + restart after code or settings changes

# Local mode
npm start                       # start (dashboard: http://localhost:5173)
npm run db:down                 # stop its database

# YouTube connection
bash scripts/youtube-connect.sh site|local [client_secret.json]
```
