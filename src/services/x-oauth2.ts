import crypto from "crypto";

const X_AUTH_URL = "https://x.com/i/oauth2/authorize";
const X_TOKEN_URL = "https://api.x.com/2/oauth2/token";
const X_USERINFO_URL = "https://api.x.com/2/users/me";

interface OAuth2Tokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  scope: string;
}

interface XUserProfile {
  id: string;
  name: string;
  username: string;
  profileImageUrl?: string;
}

interface ConnectedAccount {
  tokens: OAuth2Tokens;
  user: XUserProfile;
  connectedAt: string;
}

let connectedAccount: ConnectedAccount | null = null;

const PENDING_EXPIRY_MS = 10 * 60 * 1000;
const pendingFlows = new Map<string, { codeVerifier: string; createdAt: number }>();

function cleanExpiredFlows() {
  const now = Date.now();
  Array.from(pendingFlows.entries()).forEach(([state, flow]) => {
    if (now - flow.createdAt > PENDING_EXPIRY_MS) {
      pendingFlows.delete(state);
    }
  });
}

function generateCodeVerifier(): string {
  return crypto.randomBytes(32).toString("base64url");
}

function generateCodeChallenge(verifier: string): string {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}

function generateState(): string {
  return crypto.randomBytes(16).toString("hex");
}

function getCallbackUrl(): string {
  const domain = process.env.REPLIT_DEV_DOMAIN || process.env.REPLIT_DOMAINS?.split(",")[0];
  if (domain) {
    return `https://${domain}/api/auth/x/callback`;
  }
  return "http://localhost:5000/api/auth/x/callback";
}

function getOAuth2Credentials(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.X_OAUTH2_CLIENT_ID;
  const clientSecret = process.env.X_OAUTH2_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function getAuthorizationUrl(): { url: string; error?: string } {
  const creds = getOAuth2Credentials();
  if (!creds) {
    return { url: "", error: "Missing X_OAUTH2_CLIENT_ID or X_OAUTH2_CLIENT_SECRET in environment" };
  }

  cleanExpiredFlows();

  const state = generateState();
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = generateCodeChallenge(codeVerifier);

  pendingFlows.set(state, { codeVerifier, createdAt: Date.now() });

  const params = new URLSearchParams({
    response_type: "code",
    client_id: creds.clientId,
    redirect_uri: getCallbackUrl(),
    scope: "tweet.read tweet.write users.read offline.access",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });

  return { url: `${X_AUTH_URL}?${params.toString()}` };
}

export async function handleCallback(code: string, state: string): Promise<{ success: boolean; error?: string }> {
  const pendingFlow = pendingFlows.get(state);
  if (!pendingFlow) {
    return { success: false, error: "Invalid or expired state parameter" };
  }

  pendingFlows.delete(state);

  const creds = getOAuth2Credentials();
  if (!creds) {
    return { success: false, error: "Missing OAuth 2.0 credentials" };
  }

  const callbackUrl = getCallbackUrl();
  const codeVerifier = pendingFlow.codeVerifier;

  try {
    const basicAuth = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString("base64");

    const tokenRes = await fetch(X_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basicAuth}`,
      },
      body: new URLSearchParams({
        code,
        grant_type: "authorization_code",
        redirect_uri: callbackUrl,
        code_verifier: codeVerifier,
      }).toString(),
    });

    const tokenData = await tokenRes.json() as Record<string, unknown>;

    if (!tokenRes.ok) {
      const errMsg = (tokenData as Record<string, string>).error_description || (tokenData as Record<string, string>).error || JSON.stringify(tokenData);
      console.error("[X OAuth2] Token exchange failed:", errMsg);
      return { success: false, error: `Token exchange failed: ${errMsg}` };
    }

    const tokens: OAuth2Tokens = {
      accessToken: tokenData.access_token as string,
      refreshToken: (tokenData.refresh_token as string) || null,
      expiresAt: Date.now() + ((tokenData.expires_in as number) || 7200) * 1000,
      scope: (tokenData.scope as string) || "",
    };

    const userRes = await fetch(X_USERINFO_URL, {
      headers: {
        Authorization: `Bearer ${tokens.accessToken}`,
      },
    });

    const userData = await userRes.json() as Record<string, unknown>;

    if (!userRes.ok) {
      console.error("[X OAuth2] User fetch failed:", JSON.stringify(userData));
      return { success: false, error: "Failed to fetch user profile" };
    }

    const userDataInner = userData.data as Record<string, string>;
    const user: XUserProfile = {
      id: userDataInner.id,
      name: userDataInner.name,
      username: userDataInner.username,
      profileImageUrl: userDataInner.profile_image_url,
    };

    connectedAccount = {
      tokens,
      user,
      connectedAt: new Date().toISOString(),
    };

    console.log(`[X OAuth2] Connected as @${user.username} (${user.name})`);
    return { success: true };

  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    console.error("[X OAuth2] Callback error:", errMsg);
    return { success: false, error: `OAuth callback error: ${errMsg}` };
  }
}

async function refreshAccessToken(): Promise<boolean> {
  if (!connectedAccount?.tokens.refreshToken) return false;

  const creds = getOAuth2Credentials();
  if (!creds) return false;

  try {
    const basicAuth = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString("base64");

    const res = await fetch(X_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basicAuth}`,
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: connectedAccount.tokens.refreshToken,
      }).toString(),
    });

    const data = await res.json() as Record<string, unknown>;

    if (!res.ok) {
      console.error("[X OAuth2] Token refresh failed:", JSON.stringify(data));
      return false;
    }

    connectedAccount.tokens = {
      accessToken: data.access_token as string,
      refreshToken: (data.refresh_token as string) || connectedAccount.tokens.refreshToken,
      expiresAt: Date.now() + ((data.expires_in as number) || 7200) * 1000,
      scope: (data.scope as string) || connectedAccount.tokens.scope,
    };

    console.log("[X OAuth2] Token refreshed successfully");
    return true;
  } catch (error) {
    console.error("[X OAuth2] Token refresh error:", error);
    return false;
  }
}

export async function getValidAccessToken(): Promise<string | null> {
  if (!connectedAccount) return null;

  if (Date.now() >= connectedAccount.tokens.expiresAt - 60000) {
    const refreshed = await refreshAccessToken();
    if (!refreshed) {
      console.error("[X OAuth2] Could not refresh token, disconnecting");
      connectedAccount = null;
      return null;
    }
  }

  return connectedAccount.tokens.accessToken;
}

export function getConnectionStatus(): {
  connected: boolean;
  user?: { id: string; name: string; username: string; profileImageUrl?: string };
  connectedAt?: string;
  callbackUrl: string;
  hasCredentials: boolean;
} {
  return {
    connected: !!connectedAccount,
    user: connectedAccount?.user,
    connectedAt: connectedAccount?.connectedAt,
    callbackUrl: getCallbackUrl(),
    hasCredentials: !!getOAuth2Credentials(),
  };
}

export function disconnectAccount(): void {
  connectedAccount = null;
  console.log("[X OAuth2] Account disconnected");
}

export function isConnected(): boolean {
  return !!connectedAccount;
}
