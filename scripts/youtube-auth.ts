/**
 * One-time setup: run `npm run youtube:auth` from the repo root.
 * Opens a URL for you to grant YouTube upload access, catches the OAuth2
 * redirect on a temporary local server, and prints the refresh token to
 * paste into YOUTUBE_REFRESH_TOKEN in your .env. This only needs to run
 * once — the refresh token doesn't expire under normal use.
 */
import 'reflect-metadata';
import http from 'node:http';
import { google } from 'googleapis';
import { loadEnv } from '@youtube-automation/core';

const SCOPES = ['https://www.googleapis.com/auth/youtube.upload'];

async function main() {
  const env = loadEnv();
  if (!env.YOUTUBE_CLIENT_ID || !env.YOUTUBE_CLIENT_SECRET) {
    throw new Error(
      'Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in .env first ' +
        '(create an OAuth 2.0 Client ID of type "Desktop app" in Google Cloud Console, ' +
        'with the YouTube Data API v3 enabled).',
    );
  }

  const redirectUri = new URL(env.YOUTUBE_REDIRECT_URI);
  const oauth2Client = new google.auth.OAuth2(
    env.YOUTUBE_CLIENT_ID,
    env.YOUTUBE_CLIENT_SECRET,
    env.YOUTUBE_REDIRECT_URI,
  );

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline', // required to get a refresh_token
    prompt: 'consent', // forces a refresh_token even on repeat runs
    scope: SCOPES,
  });

  console.log('\nOpen this URL in your browser and approve access:\n');
  console.log(authUrl);
  console.log(`\nWaiting for the redirect on ${env.YOUTUBE_REDIRECT_URI} ...\n`);

  const code = await waitForAuthCode(Number(redirectUri.port) || 80, redirectUri.pathname);
  const { tokens } = await oauth2Client.getToken(code);

  if (!tokens.refresh_token) {
    throw new Error(
      'No refresh_token returned. If you have authorized this app before, revoke access at ' +
        'https://myaccount.google.com/permissions and run this script again.',
    );
  }

  console.log('\nSuccess! Add this to your .env:\n');
  console.log(`YOUTUBE_REFRESH_TOKEN=${tokens.refresh_token}\n`);
}

function waitForAuthCode(port: number, expectedPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '', `http://localhost:${port}`);
      if (url.pathname !== expectedPath) {
        res.writeHead(404).end();
        return;
      }

      const code = url.searchParams.get('code');
      const error = url.searchParams.get('error');

      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(error ? `Authorization failed: ${error}. You can close this tab.` : 'Authorized! You can close this tab.');
      server.close();

      if (error) reject(new Error(error));
      else if (code) resolve(code);
      else reject(new Error('No code or error in callback query params'));
    });
    server.listen(port);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
