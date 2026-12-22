import { env } from '../config/env.js';

export class MetaApiError extends Error {
  public readonly statusCode: number;
  public readonly metaCode?: number;
  public readonly metaSubcode?: number;
  public readonly isRetryable: boolean;

  constructor(
    message: string,
    statusCode: number,
    metaCode?: number,
    metaSubcode?: number,
  ) {
    super(message);
    this.name = 'MetaApiError';
    this.statusCode = statusCode;
    this.metaCode = metaCode;
    this.metaSubcode = metaSubcode;
    // Retry on 5xx, 429 rate limits, or Meta transient error codes (1, 2, 4, 17, 32, 613)
    this.isRetryable =
      statusCode === 429 ||
      statusCode >= 500 ||
      metaCode === 1 ||
      metaCode === 2 ||
      metaCode === 4 ||
      metaCode === 17 ||
      metaCode === 32 ||
      metaCode === 613;
  }
}

export interface MetaTemplateButton {
  type: 'postback' | 'web_url';
  title: string;
  payload?: string;
  url?: string;
}

export interface MetaRecipient {
  id?: string;
  comment_id?: string;
}

export interface MetaProfileResponse {
  id: string;
  user_id?: string;
  username: string;
  name?: string;
  account_type?: string;
  profile_picture_url?: string;
}

export interface MetaFollowCheckResponse {
  id: string;
  name?: string;
  username?: string;
  isFollowing: boolean;
}

export interface MetaMediaItem {
  id: string;
  caption?: string;
  media_type: string;
  media_product_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
}

export interface MetaSendMessageResponse {
  recipient_id?: string;
  message_id?: string;
}

const INSTAGRAM_SCOPES = [
  'instagram_business_basic',
  'instagram_business_manage_messages',
  'instagram_business_manage_comments',
  'instagram_business_content_publish',
].join(',');

function getGraphOrigin(): string {
  return new URL(env.META_GRAPH_BASE_URL).origin;
}

async function metaFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const text = await response.text();
  let json: Record<string, unknown> = {};

  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (!response.ok) {
        throw new MetaApiError(`Meta API HTTP ${response.status}: ${text}`, response.status);
      }
    }
  }

  if (!response.ok) {
    const errorObj = (json.error as Record<string, unknown> | undefined) ?? json;
    const message =
      (typeof errorObj.message === 'string' && errorObj.message) ||
      (typeof json.error_message === 'string' && json.error_message) ||
      `Meta API request failed with status ${response.status}`;
    const metaCode = typeof errorObj.code === 'number' ? errorObj.code : undefined;
    const metaSubcode =
      typeof errorObj.error_subcode === 'number' ? errorObj.error_subcode : undefined;

    throw new MetaApiError(message, response.status, metaCode, metaSubcode);
  }

  return json as T;
}

export function buildInstagramOAuthUrl(state: string): string {
  const clientId = env.META_APP_ID || '3294725427384165';
  const redirectUri =
    env.META_REDIRECT_URI ||
    'https://stopwatch-thickness-pecan.ngrok-free.dev/api/instagram/callback';
  const configId = env.META_LOGIN_CONFIG_ID || '1153184350677690';

  const params = new URLSearchParams({
    client_id: clientId,
    config_id: configId,
    display: 'popup',
    override_default_response_type: 'true',
    redirect_uri: redirectUri,
    response_type: 'code',
    state,
    prompt: 'login',
  });

  return `${env.META_OAUTH_URL}?${params.toString()}`;
}

export async function exchangeCodeForShortLivedToken(code: string): Promise<{
  accessToken: string;
  expiresInSeconds: number;
  userId?: string;
}> {
  const clientId = env.META_APP_ID || '3294725427384165';
  const clientSecret = env.META_APP_SECRET;
  const redirectUri =
    env.META_REDIRECT_URI ||
    'https://stopwatch-thickness-pecan.ngrok-free.dev/api/instagram/callback';
  const tokenEndpoint =
    env.META_TOKEN_URL || 'https://graph.facebook.com/v27.0/oauth/access_token';

  const url =
    `${tokenEndpoint}?client_id=${encodeURIComponent(clientId)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&client_secret=${encodeURIComponent(clientSecret)}` +
    `&code=${encodeURIComponent(code)}`;

  const res = await fetch(url, { method: 'GET' });
  const rawText = await res.text();
  let json: Record<string, unknown> = {};

  if (rawText) {
    try {
      json = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      console.error('[metaApi] OAuth token exchange returned non-JSON response:', res.status, rawText);
      throw new MetaApiError(`Meta OAuth token exchange HTTP ${res.status}: ${rawText}`, res.status);
    }
  }

  if (!res.ok || typeof json.access_token !== 'string' || !json.access_token) {
    console.error('[metaApi] OAuth token exchange failed:', {
      status: res.status,
      response: json,
    });
    const errorObj = (json.error as Record<string, unknown> | undefined) ?? json;
    const message =
      (typeof errorObj.message === 'string' && errorObj.message) ||
      'Meta OAuth token exchange did not return an access_token';
    const metaCode = typeof errorObj.code === 'number' ? errorObj.code : undefined;
    const metaSubcode =
      typeof errorObj.error_subcode === 'number' ? errorObj.error_subcode : undefined;
    throw new MetaApiError(message, res.ok ? 400 : res.status, metaCode, metaSubcode);
  }

  return {
    accessToken: json.access_token,
    expiresInSeconds:
      typeof json.expires_in === 'number' ? json.expires_in : 60 * 60 * 24 * 60,
    userId: json.user_id !== undefined ? String(json.user_id) : undefined,
  };
}

export async function exchangeFacebookLongLivedToken(shortLivedToken: string): Promise<{
  accessToken: string;
  expiresInSeconds: number;
}> {
  const clientId = env.META_APP_ID || '3294725427384165';
  const clientSecret = env.META_APP_SECRET;
  const tokenEndpoint =
    env.META_TOKEN_URL || 'https://graph.facebook.com/v27.0/oauth/access_token';

  const url =
    `${tokenEndpoint}?grant_type=fb_exchange_token` +
    `&client_id=${encodeURIComponent(clientId)}` +
    `&client_secret=${encodeURIComponent(clientSecret)}` +
    `&fb_exchange_token=${encodeURIComponent(shortLivedToken)}`;

  const res = await fetch(url, { method: 'GET' });
  const rawText = await res.text();
  let json: Record<string, unknown> = {};

  if (rawText) {
    try {
      json = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      console.error(
        '[metaApi] Facebook long-lived token exchange returned non-JSON response:',
        res.status,
        rawText,
      );
      throw new MetaApiError(
        `Meta long-lived token exchange HTTP ${res.status}: ${rawText}`,
        res.status,
      );
    }
  }

  if (!res.ok || typeof json.access_token !== 'string' || !json.access_token) {
    console.error('[metaApi] Facebook long-lived token exchange failed:', {
      status: res.status,
      response: json,
    });
    const errorObj = (json.error as Record<string, unknown> | undefined) ?? json;
    const message =
      (typeof errorObj.message === 'string' && errorObj.message) ||
      'Meta long-lived token exchange did not return an access_token';
    const metaCode = typeof errorObj.code === 'number' ? errorObj.code : undefined;
    const metaSubcode =
      typeof errorObj.error_subcode === 'number' ? errorObj.error_subcode : undefined;
    throw new MetaApiError(message, res.ok ? 400 : res.status, metaCode, metaSubcode);
  }

  return {
    accessToken: json.access_token,
    expiresInSeconds:
      typeof json.expires_in === 'number' ? json.expires_in : 60 * 60 * 24 * 60,
  };
}

async function fetchJsonSafe(url: string): Promise<{
  ok: boolean;
  status: number;
  json: Record<string, unknown>;
  rawText: string;
}> {
  const res = await fetch(url, { method: 'GET' });
  const rawText = await res.text();
  let json: Record<string, unknown> = {};

  if (rawText) {
    try {
      json = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return { ok: false, status: res.status, json: { rawText }, rawText };
    }
  }

  return { ok: res.ok, status: res.status, json, rawText };
}

export async function resolveInstagramAccountFromFacebookToken(userAccessToken: string): Promise<{
  accessToken: string;
  profile: MetaProfileResponse;
}> {
  // 1. First try /me/accounts (Facebook Page -> linked Instagram Business Account)
  const accountsFields =
    'id,name,access_token,instagram_business_account{id,username,name,profile_picture_url}';
  const accountsUrl =
    `https://graph.facebook.com/v27.0/me/accounts` +
    `?fields=${encodeURIComponent(accountsFields)}` +
    `&access_token=${encodeURIComponent(userAccessToken)}`;

  const accountsRes = await fetchJsonSafe(accountsUrl);
  if (accountsRes.ok && Array.isArray(accountsRes.json.data)) {
    const pages = accountsRes.json.data as Array<{
      id: string;
      name?: string;
      access_token?: string;
      instagram_business_account?: {
        id: string;
        username?: string;
        name?: string;
        profile_picture_url?: string;
      };
    }>;

    const pageWithIg = pages.find((page) => Boolean(page.instagram_business_account?.id));
    if (pageWithIg?.instagram_business_account) {
      const ig = pageWithIg.instagram_business_account;
      return {
        accessToken: pageWithIg.access_token || userAccessToken,
        profile: {
          id: ig.id,
          user_id: ig.id,
          username: ig.username || pageWithIg.name || ig.id,
          name: ig.name || ig.username || pageWithIg.name,
          account_type: 'BUSINESS',
          profile_picture_url: ig.profile_picture_url,
        },
      };
    }
  }

  // 2. Fallback: Business Portfolio directly attached Instagram accounts (/me/businesses)
  const businessFields = 'id,name,instagram_accounts{id,username,name,profile_picture_url}';
  const businessesUrl =
    `https://graph.facebook.com/v27.0/me/businesses` +
    `?fields=${encodeURIComponent(businessFields)}` +
    `&access_token=${encodeURIComponent(userAccessToken)}`;

  const businessesRes = await fetchJsonSafe(businessesUrl);
  if (businessesRes.ok && Array.isArray(businessesRes.json.data)) {
    const businesses = businessesRes.json.data as Array<{
      id: string;
      name?: string;
      instagram_accounts?: {
        data?: Array<{
          id: string;
          username?: string;
          name?: string;
          profile_picture_url?: string;
        }>;
      };
    }>;

    for (const business of businesses) {
      const ig = business.instagram_accounts?.data?.find((acc) => Boolean(acc.id));
      if (ig) {
        return {
          accessToken: userAccessToken,
          profile: {
            id: ig.id,
            user_id: ig.id,
            username: ig.username || business.name || ig.id,
            name: ig.name || ig.username || business.name,
            account_type: 'BUSINESS',
            profile_picture_url: ig.profile_picture_url,
          },
        };
      }
    }
  }

  // 3. Fallback: Inspect granular_scopes via /debug_token to extract granted IG account target_ids
  const clientId = env.META_APP_ID || '3294725427384165';
  const clientSecret = env.META_APP_SECRET;
  const appToken = `${clientId}|${clientSecret}`;
  const debugUrl =
    `https://graph.facebook.com/v27.0/debug_token` +
    `?input_token=${encodeURIComponent(userAccessToken)}` +
    `&access_token=${encodeURIComponent(appToken)}`;

  const debugRes = await fetchJsonSafe(debugUrl);
  let igNodeRes: Awaited<ReturnType<typeof fetchJsonSafe>> | null = null;

  if (debugRes.ok && debugRes.json.data && typeof debugRes.json.data === 'object') {
    const debugData = debugRes.json.data as {
      granular_scopes?: Array<{ scope?: string; target_ids?: string[] }>;
    };
    const scopes = Array.isArray(debugData.granular_scopes) ? debugData.granular_scopes : [];
    console.info('[metaApi] /debug_token granular_scopes:', JSON.stringify(scopes, null, 2));

    // Check ALL granular_scopes entries with non-empty target_ids (prioritizing instagram_* scopes first)
    const prioritizedScopes = [
      ...scopes.filter((s) => s.scope?.startsWith('instagram_')),
      ...scopes.filter((s) => !s.scope?.startsWith('instagram_')),
    ];
    const candidateTargetIds = Array.from(
      new Set(
        prioritizedScopes.flatMap((s) =>
          Array.isArray(s.target_ids)
            ? s.target_ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
            : [],
        ),
      ),
    );

    for (const igId of candidateTargetIds) {
      const igNodeUrl =
        `https://graph.facebook.com/v27.0/${encodeURIComponent(igId)}` +
        `?fields=id,username&access_token=${encodeURIComponent(userAccessToken)}`;
      igNodeRes = await fetchJsonSafe(igNodeUrl);

      if (igNodeRes.ok && typeof igNodeRes.json.id === 'string') {
        const username =
          typeof igNodeRes.json.username === 'string' && igNodeRes.json.username
            ? igNodeRes.json.username
            : igNodeRes.json.id;
        return {
          accessToken: userAccessToken,
          profile: {
            id: igNodeRes.json.id,
            user_id: igNodeRes.json.id,
            username,
            name: username,
            account_type: 'BUSINESS',
          },
        };
      }
    }
  }

  // 4. Fallback: System User assigned Instagram accounts (/me/assigned_instagram_accounts)
  const assignedUrl =
    `https://graph.facebook.com/v27.0/me/assigned_instagram_accounts` +
    `?fields=id,username,name,profile_picture_url&access_token=${encodeURIComponent(userAccessToken)}`;
  const assignedRes = await fetchJsonSafe(assignedUrl);

  if (assignedRes.ok && Array.isArray(assignedRes.json.data) && assignedRes.json.data.length > 0) {
    const first = assignedRes.json.data[0] as {
      id?: string;
      username?: string;
      name?: string;
      profile_picture_url?: string;
    };
    if (typeof first?.id === 'string' && first.id) {
      const username =
        typeof first.username === 'string' && first.username ? first.username : first.id;
      return {
        accessToken: userAccessToken,
        profile: {
          id: first.id,
          user_id: first.id,
          username,
          name: first.name || username,
          account_type: 'BUSINESS',
          profile_picture_url: first.profile_picture_url,
        },
      };
    }
  }

  // 5. Final fallback: Direct IG Business Account lookup for System User token
  const fallbackIgId =
    process.env.IG_BUSINESS_ACCOUNT_ID || env.IG_BUSINESS_ACCOUNT_ID || '17841474207597008';
  const directIgUrl =
    `https://graph.facebook.com/v27.0/${encodeURIComponent(fallbackIgId)}` +
    `?fields=id,username,name,profile_picture_url&access_token=${encodeURIComponent(userAccessToken)}`;
  const directIgRes = await fetchJsonSafe(directIgUrl);

  if (directIgRes.ok && typeof directIgRes.json.id === 'string' && directIgRes.json.id) {
    const username =
      typeof directIgRes.json.username === 'string' && directIgRes.json.username
        ? directIgRes.json.username
        : directIgRes.json.id;
    const name =
      typeof directIgRes.json.name === 'string' && directIgRes.json.name
        ? directIgRes.json.name
        : username;
    const profilePic =
      typeof directIgRes.json.profile_picture_url === 'string'
        ? directIgRes.json.profile_picture_url
        : undefined;

    return {
      accessToken: userAccessToken,
      profile: {
        id: directIgRes.json.id,
        user_id: directIgRes.json.id,
        username,
        name,
        account_type: 'BUSINESS',
        profile_picture_url: profilePic,
      },
    };
  }

  console.error(
    '[metaApi] Failed to resolve Instagram Business Account from Meta responses:\n' +
      JSON.stringify(
        {
          meAccounts: { status: accountsRes.status, response: accountsRes.json },
          meBusinesses: { status: businessesRes.status, response: businessesRes.json },
          debugToken: { status: debugRes.status, response: debugRes.json },
          igNode: igNodeRes ? { status: igNodeRes.status, response: igNodeRes.json } : null,
          assignedAccounts: { status: assignedRes.status, response: assignedRes.json },
          directIgNode: { status: directIgRes.status, response: directIgRes.json },
        },
        null,
        2,
      ),
  );

  throw new MetaApiError(
    'Could not find an Instagram Business Account via /me/accounts, /me/businesses, /debug_token, /me/assigned_instagram_accounts, or direct IG node lookup',
    400,
  );
}

export async function exchangeForLongLivedToken(shortLivedToken: string): Promise<{
  accessToken: string;
  expiresInSeconds: number;
}> {
  const params = new URLSearchParams({
    grant_type: 'ig_exchange_token',
    client_secret: env.META_APP_SECRET,
    access_token: shortLivedToken,
  });

  const data = await metaFetch<{ access_token: string; expires_in?: number }>(
    `${getGraphOrigin()}/access_token?${params.toString()}`,
  );

  return {
    accessToken: data.access_token,
    expiresInSeconds: data.expires_in ?? 60 * 60 * 24 * 60, // default 60 days
  };
}

export async function refreshLongLivedToken(longLivedToken: string): Promise<{
  accessToken: string;
  expiresInSeconds: number;
}> {
  const params = new URLSearchParams({
    grant_type: 'ig_refresh_token',
    access_token: longLivedToken,
  });

  const data = await metaFetch<{ access_token: string; expires_in?: number }>(
    `${getGraphOrigin()}/refresh_access_token?${params.toString()}`,
  );

  return {
    accessToken: data.access_token,
    expiresInSeconds: data.expires_in ?? 60 * 60 * 24 * 60,
  };
}

export async function getInstagramProfile(accessToken: string): Promise<MetaProfileResponse> {
  const params = new URLSearchParams({
    fields: 'id,user_id,username,name,account_type,profile_picture_url',
    access_token: accessToken,
  });

  return metaFetch<MetaProfileResponse>(`${env.META_GRAPH_BASE_URL}/me?${params.toString()}`);
}

function getGraphBaseUrlForToken(accessToken: string): string {
  // Facebook Unified Login tokens begin with "EAA" and must use graph.facebook.com
  if (accessToken.startsWith('EAA')) {
    return 'https://graph.facebook.com/v27.0';
  }
  return env.META_GRAPH_BASE_URL;
}

export async function listInstagramMedia(
  igUserId: string,
  accessToken: string,
  limit = 50,
): Promise<MetaMediaItem[]> {
  const params = new URLSearchParams({
    fields: 'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp',
    limit: String(limit),
    access_token: accessToken,
  });

  const baseUrl = getGraphBaseUrlForToken(accessToken);
  const result = await metaFetch<{ data?: MetaMediaItem[] }>(
    `${baseUrl}/${encodeURIComponent(igUserId)}/media?${params.toString()}`,
  );

  return result.data ?? [];
}

/**
 * Checks whether the viewer (IGSID) follows the creator's Instagram business/creator account:
 * GET /{IGSID}?fields=name,username,is_user_follow_business
 */
export async function checkUserFollowStatus(
  igsid: string,
  accessToken: string,
): Promise<MetaFollowCheckResponse> {
  const params = new URLSearchParams({
    fields: 'name,username,is_user_follow_business',
    access_token: accessToken,
  });

  const baseUrl = getGraphBaseUrlForToken(accessToken);
  const data = await metaFetch<{
    id: string;
    name?: string;
    username?: string;
    is_user_follow_business?: boolean;
  }>(`${baseUrl}/${encodeURIComponent(igsid)}?${params.toString()}`);

  return {
    id: data.id ?? igsid,
    name: data.name,
    username: data.username,
    isFollowing: Boolean(data.is_user_follow_business),
  };
}

async function postInstagramMessage(
  igUserId: string,
  accessToken: string,
  payload: Record<string, unknown>,
): Promise<MetaSendMessageResponse> {
  const baseUrl = getGraphBaseUrlForToken(accessToken);
  const url = `${baseUrl}/${encodeURIComponent(igUserId)}/messages`;

  console.info(
    '[metaApi] Meta messages API request:\n' +
      JSON.stringify({ url, payload }, null, 2),
  );

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const text = await response.text();
  let json: Record<string, unknown> = {};

  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      console.error(
        '[metaApi] Meta messages API non-JSON response:\n' +
          JSON.stringify({ url, payload, status: response.status, body: text }, null, 2),
      );
      if (!response.ok) {
        throw new MetaApiError(`Meta API HTTP ${response.status}: ${text}`, response.status);
      }
      return {};
    }
  }

  if (!response.ok) {
    console.error(
      '[metaApi] Meta messages API error response:\n' +
        JSON.stringify({ url, payload, status: response.status, response: json }, null, 2),
    );
    const errorObj = (json.error as Record<string, unknown> | undefined) ?? json;
    const message =
      (typeof errorObj.message === 'string' && errorObj.message) ||
      (typeof json.error_message === 'string' && json.error_message) ||
      `Meta API request failed with status ${response.status}`;
    const metaCode = typeof errorObj.code === 'number' ? errorObj.code : undefined;
    const metaSubcode =
      typeof errorObj.error_subcode === 'number' ? errorObj.error_subcode : undefined;

    throw new MetaApiError(message, response.status, metaCode, metaSubcode);
  }

  console.info(
    '[metaApi] Meta messages API success response:\n' +
      JSON.stringify({ url, status: response.status, response: json }, null, 2),
  );

  return json as MetaSendMessageResponse;
}

export async function sendTextMessage(
  igUserId: string,
  accessToken: string,
  recipient: MetaRecipient,
  text: string,
): Promise<MetaSendMessageResponse> {
  return postInstagramMessage(igUserId, accessToken, {
    recipient,
    message: { text },
  });
}

/**
 * Sends an Instagram Button Template message (text + up to 3 buttons).
 * Works with both `{ id: igsid }` and `{ comment_id: commentId }` private replies.
 */
export async function sendButtonTemplateMessage(
  igUserId: string,
  accessToken: string,
  recipient: MetaRecipient,
  text: string,
  buttons: MetaTemplateButton[],
): Promise<MetaSendMessageResponse> {
  return postInstagramMessage(igUserId, accessToken, {
    recipient,
    message: {
      attachment: {
        type: 'template',
        payload: {
          template_type: 'button',
          text,
          buttons,
        },
      },
    },
  });
}

/**
 * Sends an Instagram Generic Template card (useful for asset delivery with CTA link).
 */
export async function sendGenericTemplateMessage(
  igUserId: string,
  accessToken: string,
  recipient: MetaRecipient,
  element: {
    title: string;
    subtitle?: string;
    imageUrl?: string;
    buttons: MetaTemplateButton[];
  },
): Promise<MetaSendMessageResponse> {
  return postInstagramMessage(igUserId, accessToken, {
    recipient,
    message: {
      attachment: {
        type: 'template',
        payload: {
          template_type: 'generic',
          elements: [
            {
              title: element.title.slice(0, 80),
              ...(element.subtitle ? { subtitle: element.subtitle.slice(0, 80) } : {}),
              ...(element.imageUrl ? { image_url: element.imageUrl } : {}),
              buttons: element.buttons,
            },
          ],
        },
      },
    },
  });
}

export async function sendFollowGateMessage(params: {
  igUserId: string;
  accessToken: string;
  recipient: MetaRecipient;
  introText: string;
  isFollowing: boolean;
  campaignId: string;
  creatorHandle: string;
}): Promise<MetaSendMessageResponse> {
  const cleanHandle = params.creatorHandle.replace(/^@/, '');
  const buttonTitle = params.isFollowing ? "I'm following" : 'Do follow';

  const buttons: MetaTemplateButton[] = [
    {
      type: 'postback',
      title: buttonTitle,
      payload: `CHECK_FOLLOW:${params.campaignId}`,
    },
    {
      type: 'web_url',
      title: 'Visit profile',
      url: `https://instagram.com/${cleanHandle}`,
    },
  ];

  return sendButtonTemplateMessage(
    params.igUserId,
    params.accessToken,
    params.recipient,
    params.introText,
    buttons,
  );
}

export const PUBLIC_COMMENT_REPLIES: readonly string[] = [
  'Sent you a DM! 📩 Check your message requests.',
  'Just slid into your DMs with it! ✨',
  'Check your inbox! Just sent it over 🚀',
  "DM sent! 💌 Let me know if you don't see it in requests.",
  'On its way to your DMs right now! 🙌',
  'Just messaged you! Check your Instagram DMs 👋',
];

export function pickRandomPublicCommentReply(): string {
  const index = Math.floor(Math.random() * PUBLIC_COMMENT_REPLIES.length);
  return PUBLIC_COMMENT_REPLIES[index] ?? PUBLIC_COMMENT_REPLIES[0]!;
}

/**
 * Posts a public reply directly under an Instagram comment:
 * POST https://graph.facebook.com/v27.0/{commentId}/replies?access_token={accessToken}
 */
export async function sendPublicCommentReply(
  commentId: string,
  accessToken: string,
  message: string,
): Promise<{ id?: string }> {
  const baseUrl = accessToken.startsWith('EAA')
    ? 'https://graph.facebook.com/v27.0'
    : env.META_GRAPH_BASE_URL;
  const safePath = `${baseUrl}/${encodeURIComponent(commentId)}/replies`;
  const url = `${safePath}?access_token=${encodeURIComponent(accessToken)}`;
  const payload = { message };

  console.info(
    '[metaApi] Meta public comment reply request:\n' +
      JSON.stringify({ url: `${safePath}?access_token=[REDACTED]`, payload }, null, 2),
  );

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const text = await response.text();
  let json: Record<string, unknown> = {};

  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      console.error(
        '[metaApi] Meta public comment reply non-JSON response:\n' +
          JSON.stringify(
            { url: safePath, payload, status: response.status, body: text },
            null,
            2,
          ),
      );
      if (!response.ok) {
        throw new MetaApiError(`Meta API HTTP ${response.status}: ${text}`, response.status);
      }
      return {};
    }
  }

  if (!response.ok) {
    console.error(
      '[metaApi] Meta public comment reply error response:\n' +
        JSON.stringify(
          { url: safePath, payload, status: response.status, response: json },
          null,
          2,
        ),
    );
    const errorObj = (json.error as Record<string, unknown> | undefined) ?? json;
    const errMsg =
      (typeof errorObj.message === 'string' && errorObj.message) ||
      (typeof json.error_message === 'string' && json.error_message) ||
      `Meta public comment reply failed with status ${response.status}`;
    const metaCode = typeof errorObj.code === 'number' ? errorObj.code : undefined;
    const metaSubcode =
      typeof errorObj.error_subcode === 'number' ? errorObj.error_subcode : undefined;

    throw new MetaApiError(errMsg, response.status, metaCode, metaSubcode);
  }

  console.info(
    '[metaApi] Meta public comment reply success response:\n' +
      JSON.stringify({ url: safePath, status: response.status, response: json }, null, 2),
  );

  return json as { id?: string };
}

