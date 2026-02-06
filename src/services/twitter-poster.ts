import crypto from "crypto";
import { getValidAccessToken, isConnected } from "./x-oauth2";
import { getOAuth1Tokens, isOAuth1Connected } from "./x-oauth1-auth";

const X_API_V2_URL = "https://api.x.com/2/tweets";
const X_API_V1_URL = "https://api.x.com/1.1/statuses/update.json";

interface OAuthParams {
  oauth_consumer_key: string;
  oauth_nonce: string;
  oauth_signature_method: string;
  oauth_timestamp: string;
  oauth_token: string;
  oauth_version: string;
  [key: string]: string;
}

function percentEncode(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function generateNonce(): string {
  return crypto.randomBytes(16).toString("hex");
}

function buildSignatureBaseString(method: string, url: string, params: OAuthParams): string {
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

function buildAuthorizationHeader(params: OAuthParams & { oauth_signature: string }): string {
  const entries = Object.keys(params)
    .filter((k) => k.startsWith("oauth_"))
    .sort()
    .map((k) => `${percentEncode(k)}="${percentEncode(params[k])}"`)
    .join(", ");
  return `OAuth ${entries}`;
}

export interface PostTweetResult {
  success: boolean;
  tweetId?: string;
  tweetUrl?: string;
  text?: string;
  error?: string;
  timestamp: string;
}

async function postWithOAuth2(text: string): Promise<PostTweetResult> {
  const token = await getValidAccessToken();
  if (!token) {
    return {
      success: false,
      error: "OAuth 2.0 token expired or unavailable",
      timestamp: new Date().toISOString(),
    };
  }

  try {
    const response = await fetch(X_API_V2_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text }),
    });

    const data = await response.json();

    if (!response.ok) {
      const errorMsg = data?.detail || data?.title || data?.errors?.[0]?.message || JSON.stringify(data);
      console.error(`[Twitter Poster OAuth2] Failed (${response.status}):`, errorMsg);
      return {
        success: false,
        text,
        error: `HTTP ${response.status}: ${errorMsg}`,
        timestamp: new Date().toISOString(),
      };
    }

    const tweetId = data?.data?.id;
    console.log(`[Twitter Poster OAuth2] Tweet posted! ID: ${tweetId}`);

    return {
      success: true,
      tweetId,
      tweetUrl: tweetId ? `https://x.com/i/status/${tweetId}` : undefined,
      text,
      timestamp: new Date().toISOString(),
    };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    console.error("[Twitter Poster OAuth2] Network error:", errMsg);
    return {
      success: false,
      text,
      error: `Network error: ${errMsg}`,
      timestamp: new Date().toISOString(),
    };
  }
}

async function postWithOAuth1v2(text: string): Promise<PostTweetResult> {
  const apiKey = process.env.X_API_KEY;
  const apiSecret = process.env.X_API_SECRET;
  const accessToken = process.env.X_ACCESS_TOKEN;
  const accessTokenSecret = process.env.X_ACCESS_TOKEN_SECRET;

  if (!apiKey || !apiSecret || !accessToken || !accessTokenSecret) {
    return {
      success: false,
      error: "Missing X/Twitter API credentials (X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_TOKEN_SECRET)",
      timestamp: new Date().toISOString(),
    };
  }

  const oauthParams: OAuthParams = {
    oauth_consumer_key: apiKey,
    oauth_nonce: generateNonce(),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: accessToken,
    oauth_version: "1.0",
  };

  const baseString = buildSignatureBaseString("POST", X_API_V2_URL, oauthParams);
  const signature = signRequest(baseString, apiSecret, accessTokenSecret);

  const authHeader = buildAuthorizationHeader({
    ...oauthParams,
    oauth_signature: signature,
  });

  try {
    const response = await fetch(X_API_V2_URL, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text }),
    });

    const data = await response.json();

    if (!response.ok) {
      const errorMsg = data?.detail || data?.title || data?.errors?.[0]?.message || JSON.stringify(data);
      console.error(`[Twitter Poster OAuth1-v2] Failed (${response.status}):`, errorMsg);
      return {
        success: false,
        text,
        error: `HTTP ${response.status}: ${errorMsg}`,
        timestamp: new Date().toISOString(),
      };
    }

    const tweetId = data?.data?.id;
    console.log(`[Twitter Poster OAuth1-v2] Tweet posted! ID: ${tweetId}`);

    return {
      success: true,
      tweetId,
      tweetUrl: tweetId ? `https://x.com/i/status/${tweetId}` : undefined,
      text,
      timestamp: new Date().toISOString(),
    };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    console.error("[Twitter Poster OAuth1-v2] Network error:", errMsg);
    return {
      success: false,
      text,
      error: `Network error: ${errMsg}`,
      timestamp: new Date().toISOString(),
    };
  }
}

async function postWithOAuth1v1(text: string): Promise<PostTweetResult> {
  const apiKey = process.env.X_API_KEY;
  const apiSecret = process.env.X_API_SECRET;
  const accessToken = process.env.X_ACCESS_TOKEN;
  const accessTokenSecret = process.env.X_ACCESS_TOKEN_SECRET;

  if (!apiKey || !apiSecret || !accessToken || !accessTokenSecret) {
    return {
      success: false,
      error: "Missing X/Twitter API credentials",
      timestamp: new Date().toISOString(),
    };
  }

  const oauthParams: OAuthParams = {
    oauth_consumer_key: apiKey,
    oauth_nonce: generateNonce(),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: accessToken,
    oauth_version: "1.0",
    status: text,
  };

  const baseString = buildSignatureBaseString("POST", X_API_V1_URL, oauthParams);
  const signature = signRequest(baseString, apiSecret, accessTokenSecret);

  const { status: _status, ...oauthOnly } = oauthParams;
  const authHeader = buildAuthorizationHeader({
    ...oauthOnly,
    oauth_signature: signature,
  });

  try {
    const body = `status=${percentEncode(text)}`;
    const response = await fetch(X_API_V1_URL, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    });

    const data = await response.json();

    if (!response.ok) {
      const errorMsg = data?.errors?.[0]?.message || data?.detail || JSON.stringify(data);
      console.error(`[Twitter Poster OAuth1-v1.1] Failed (${response.status}):`, errorMsg);
      return {
        success: false,
        text,
        error: `HTTP ${response.status}: ${errorMsg}`,
        timestamp: new Date().toISOString(),
      };
    }

    const tweetId = data?.id_str || String(data?.id || "");
    console.log(`[Twitter Poster OAuth1-v1.1] Tweet posted! ID: ${tweetId}`);

    return {
      success: true,
      tweetId,
      tweetUrl: tweetId ? `https://x.com/i/status/${tweetId}` : undefined,
      text,
      timestamp: new Date().toISOString(),
    };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    console.error("[Twitter Poster OAuth1-v1.1] Network error:", errMsg);
    return {
      success: false,
      text,
      error: `Network error: ${errMsg}`,
      timestamp: new Date().toISOString(),
    };
  }
}

async function postWithOAuth1UserToken(text: string): Promise<PostTweetResult> {
  const tokens = getOAuth1Tokens();
  const apiKey = process.env.X_API_KEY;
  const apiSecret = process.env.X_API_SECRET;

  if (!tokens || !apiKey || !apiSecret) {
    return {
      success: false,
      error: "OAuth 1.0a user tokens not available",
      timestamp: new Date().toISOString(),
    };
  }

  const oauthParams: OAuthParams = {
    oauth_consumer_key: apiKey,
    oauth_nonce: generateNonce(),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: tokens.accessToken,
    oauth_version: "1.0",
  };

  const baseStringV2 = buildSignatureBaseString("POST", X_API_V2_URL, oauthParams);
  const signatureV2 = signRequest(baseStringV2, apiSecret, tokens.accessTokenSecret);

  const authHeaderV2 = buildAuthorizationHeader({
    ...oauthParams,
    oauth_signature: signatureV2,
  });

  try {
    console.log("[Twitter Poster] Trying OAuth 1.0a user-token + v2...");
    const responseV2 = await fetch(X_API_V2_URL, {
      method: "POST",
      headers: {
        Authorization: authHeaderV2,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text }),
    });

    const dataV2 = await responseV2.json();

    if (responseV2.ok) {
      const tweetId = dataV2?.data?.id;
      console.log(`[Twitter Poster OAuth1-user-v2] Tweet posted! ID: ${tweetId}`);
      return {
        success: true,
        tweetId,
        tweetUrl: tweetId ? `https://x.com/i/status/${tweetId}` : undefined,
        text,
        timestamp: new Date().toISOString(),
      };
    }

    const errV2 = dataV2?.detail || dataV2?.title || dataV2?.errors?.[0]?.message || JSON.stringify(dataV2);
    console.error(`[Twitter Poster OAuth1-user-v2] Failed (${responseV2.status}):`, errV2);
  } catch (error) {
    console.error("[Twitter Poster OAuth1-user-v2] Network error:", error instanceof Error ? error.message : String(error));
  }

  const v1Params: OAuthParams = {
    oauth_consumer_key: apiKey,
    oauth_nonce: generateNonce(),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: tokens.accessToken,
    oauth_version: "1.0",
    status: text,
  };

  const baseStringV1 = buildSignatureBaseString("POST", X_API_V1_URL, v1Params);
  const signatureV1 = signRequest(baseStringV1, apiSecret, tokens.accessTokenSecret);

  const { status: _status, ...v1OauthOnly } = v1Params;
  const authHeaderV1 = buildAuthorizationHeader({
    ...v1OauthOnly,
    oauth_signature: signatureV1,
  });

  try {
    console.log("[Twitter Poster] Trying OAuth 1.0a user-token + v1.1...");
    const responseV1 = await fetch(X_API_V1_URL, {
      method: "POST",
      headers: {
        Authorization: authHeaderV1,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: `status=${percentEncode(text)}`,
    });

    const dataV1 = await responseV1.json();

    if (responseV1.ok) {
      const tweetId = dataV1?.id_str || String(dataV1?.id || "");
      console.log(`[Twitter Poster OAuth1-user-v1.1] Tweet posted! ID: ${tweetId}`);
      return {
        success: true,
        tweetId,
        tweetUrl: tweetId ? `https://x.com/i/status/${tweetId}` : undefined,
        text,
        timestamp: new Date().toISOString(),
      };
    }

    const errV1 = dataV1?.errors?.[0]?.message || dataV1?.detail || JSON.stringify(dataV1);
    console.error(`[Twitter Poster OAuth1-user-v1.1] Failed (${responseV1.status}):`, errV1);
    return {
      success: false,
      text,
      error: `HTTP ${responseV1.status}: ${errV1}`,
      timestamp: new Date().toISOString(),
    };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    console.error("[Twitter Poster OAuth1-user-v1.1] Network error:", errMsg);
    return {
      success: false,
      text,
      error: `Network error: ${errMsg}`,
      timestamp: new Date().toISOString(),
    };
  }
}

export async function postTweet(text: string): Promise<PostTweetResult> {
  if (isOAuth1Connected()) {
    console.log("[Twitter Poster] Using OAuth 1.0a 3-legged user tokens...");
    const result = await postWithOAuth1UserToken(text);
    if (result.success) return result;
    console.log("[Twitter Poster] OAuth 1.0a user-token failed:", result.error);
  }

  const hasOAuth1Creds = !!(
    process.env.X_API_KEY &&
    process.env.X_API_SECRET &&
    process.env.X_ACCESS_TOKEN &&
    process.env.X_ACCESS_TOKEN_SECRET
  );

  if (hasOAuth1Creds) {
    console.log("[Twitter Poster] Trying OAuth 1.0a app credentials + API v2...");
    const v2Result = await postWithOAuth1v2(text);
    if (v2Result.success) return v2Result;

    console.log("[Twitter Poster] OAuth 1.0a v2 failed, trying v1.1...");
    const v1Result = await postWithOAuth1v1(text);
    if (v1Result.success) return v1Result;
  }

  if (isConnected()) {
    console.log("[Twitter Poster] Trying OAuth 2.0 (user login)...");
    const oauth2Result = await postWithOAuth2(text);
    if (oauth2Result.success) return oauth2Result;
    return oauth2Result;
  }

  return {
    success: false,
    error: "No X/Twitter credentials available. Connect via OAuth 1.0a login or set API keys.",
    timestamp: new Date().toISOString(),
  };
}

export function hasTwitterCredentials(): boolean {
  if (isOAuth1Connected()) return true;
  if (isConnected()) return true;
  return !!(
    process.env.X_API_KEY &&
    process.env.X_API_SECRET &&
    process.env.X_ACCESS_TOKEN &&
    process.env.X_ACCESS_TOKEN_SECRET
  );
}
