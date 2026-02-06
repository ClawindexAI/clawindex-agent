import crypto from "crypto";

const REQUEST_TOKEN_URL = "https://api.x.com/oauth/request_token";
const AUTHORIZE_URL = "https://api.x.com/oauth/authorize";
const ACCESS_TOKEN_URL = "https://api.x.com/oauth/access_token";

interface OAuth1Tokens {
  accessToken: string;
  accessTokenSecret: string;
}

interface OAuth1User {
  id: string;
  screenName: string;
}

interface OAuth1Connection {
  tokens: OAuth1Tokens;
  user: OAuth1User;
  connectedAt: string;
}

let oauth1Connection: OAuth1Connection | null = null;

const PENDING_EXPIRY_MS = 10 * 60 * 1000;
const pendingRequests = new Map<string, { tokenSecret: string; createdAt: number }>();

function cleanExpired() {
  const now = Date.now();
  Array.from(pendingRequests.entries()).forEach(([token, data]) => {
    if (now - data.createdAt > PENDING_EXPIRY_MS) {
      pendingRequests.delete(token);
    }
  });
}

function percentEncode(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function generateNonce(): string {
  return crypto.randomBytes(16).toString("hex");
}

function buildSignatureBaseString(method: string, url: string, params: Record<string, string>): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${percentEncode(k)}=${percentEncode(params[k])}`)
    .join("&");
  return `${method.toUpperCase()}&${percentEncode(url)}&${percentEncode(sorted)}`;
}

function signRequest(baseString: string, consumerSecret: string, tokenSecret: string): string {
  const signingKey = `${percentEncode(consumerSecret)}&${percentEncode(tokenSecret)}`;
  return crypto.createHmac("sha1", signingKey).update(baseString).digest("base64");
}

function buildAuthHeader(oauthParams: Record<string, string>): string {
  const entries = Object.keys(oauthParams)
    .filter((k) => k.startsWith("oauth_"))
    .sort()
    .map((k) => `${percentEncode(k)}="${percentEncode(oauthParams[k])}"`)
    .join(", ");
  return `OAuth ${entries}`;
}

function getCallbackUrl(): string {
  const domain = process.env.REPLIT_DEV_DOMAIN || process.env.REPLIT_DOMAINS?.split(",")[0];
  if (domain) {
    return `https://${domain}/api/auth/x1/callback`;
  }
  return "http://localhost:5000/api/auth/x1/callback";
}

function getConsumerKeys(): { key: string; secret: string } | null {
  const key = process.env.X_API_KEY;
  const secret = process.env.X_API_SECRET;
  if (!key || !secret) return null;
  return { key, secret };
}

export async function getOAuth1AuthorizeUrl(): Promise<{ url: string; error?: string }> {
  const creds = getConsumerKeys();
  if (!creds) {
    return { url: "", error: "Missing X_API_KEY or X_API_SECRET" };
  }

  cleanExpired();

  const callbackUrl = getCallbackUrl();

  const oauthParams: Record<string, string> = {
    oauth_callback: callbackUrl,
    oauth_consumer_key: creds.key,
    oauth_nonce: generateNonce(),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_version: "1.0",
  };

  const baseString = buildSignatureBaseString("POST", REQUEST_TOKEN_URL, oauthParams);
  const signature = signRequest(baseString, creds.secret, "");

  const authHeader = buildAuthHeader({
    ...oauthParams,
    oauth_signature: signature,
  });

  try {
    const response = await fetch(REQUEST_TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: authHeader,
      },
    });

    const body = await response.text();

    if (!response.ok) {
      console.error(`[X OAuth1] Request token failed (${response.status}):`, body);
      return { url: "", error: `Request token failed: ${body}` };
    }

    const params = new URLSearchParams(body);
    const oauthToken = params.get("oauth_token");
    const oauthTokenSecret = params.get("oauth_token_secret");
    const callbackConfirmed = params.get("oauth_callback_confirmed");

    if (!oauthToken || !oauthTokenSecret) {
      return { url: "", error: "Invalid response from request_token" };
    }

    if (callbackConfirmed !== "true") {
      console.warn("[X OAuth1] Callback not confirmed");
    }

    pendingRequests.set(oauthToken, {
      tokenSecret: oauthTokenSecret,
      createdAt: Date.now(),
    });

    const authorizeUrl = `${AUTHORIZE_URL}?oauth_token=${oauthToken}`;
    console.log(`[X OAuth1] Authorization URL generated, callback: ${callbackUrl}`);
    return { url: authorizeUrl };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    console.error("[X OAuth1] Request token error:", errMsg);
    return { url: "", error: `Network error: ${errMsg}` };
  }
}

export async function handleOAuth1Callback(
  oauthToken: string,
  oauthVerifier: string
): Promise<{ success: boolean; error?: string }> {
  const pending = pendingRequests.get(oauthToken);
  if (!pending) {
    return { success: false, error: "Invalid or expired oauth_token" };
  }

  pendingRequests.delete(oauthToken);

  const creds = getConsumerKeys();
  if (!creds) {
    return { success: false, error: "Missing consumer keys" };
  }

  const oauthParams: Record<string, string> = {
    oauth_consumer_key: creds.key,
    oauth_nonce: generateNonce(),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: oauthToken,
    oauth_verifier: oauthVerifier,
    oauth_version: "1.0",
  };

  const baseString = buildSignatureBaseString("POST", ACCESS_TOKEN_URL, oauthParams);
  const signature = signRequest(baseString, creds.secret, pending.tokenSecret);

  const authHeader = buildAuthHeader({
    ...oauthParams,
    oauth_signature: signature,
  });

  try {
    const response = await fetch(ACCESS_TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: authHeader,
      },
    });

    const body = await response.text();

    if (!response.ok) {
      console.error(`[X OAuth1] Access token failed (${response.status}):`, body);
      return { success: false, error: `Access token failed: ${body}` };
    }

    const params = new URLSearchParams(body);
    const accessToken = params.get("oauth_token");
    const accessTokenSecret = params.get("oauth_token_secret");
    const userId = params.get("user_id");
    const screenName = params.get("screen_name");

    if (!accessToken || !accessTokenSecret) {
      return { success: false, error: "Invalid access token response" };
    }

    oauth1Connection = {
      tokens: { accessToken, accessTokenSecret },
      user: {
        id: userId || "",
        screenName: screenName || "",
      },
      connectedAt: new Date().toISOString(),
    };

    console.log(`[X OAuth1] Connected as @${screenName} (ID: ${userId})`);
    return { success: true };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    console.error("[X OAuth1] Access token error:", errMsg);
    return { success: false, error: `Network error: ${errMsg}` };
  }
}

export function getOAuth1ConnectionStatus(): {
  connected: boolean;
  user?: { id: string; screenName: string };
  connectedAt?: string;
  hasCredentials: boolean;
} {
  return {
    connected: !!oauth1Connection,
    user: oauth1Connection?.user,
    connectedAt: oauth1Connection?.connectedAt,
    hasCredentials: !!getConsumerKeys(),
  };
}

export function getOAuth1Tokens(): OAuth1Tokens | null {
  return oauth1Connection?.tokens || null;
}

export function isOAuth1Connected(): boolean {
  return !!oauth1Connection;
}

export function disconnectOAuth1(): void {
  oauth1Connection = null;
  console.log("[X OAuth1] Account disconnected");
}
