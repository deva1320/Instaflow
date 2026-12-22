import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildInstagramOAuthUrl,
  exchangeCodeForShortLivedToken,
  exchangeFacebookLongLivedToken,
  resolveInstagramAccountFromFacebookToken,
} from '../services/metaApi.js';

describe('Meta Unified Login OAuth Flow', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds Facebook Login for Business authorization URL with required parameters', () => {
    const urlStr = buildInstagramOAuthUrl('csrf_state_123');
    const url = new URL(urlStr);

    expect(`${url.origin}${url.pathname}`).toBe('https://www.facebook.com/dialog/oauth');
    expect(url.searchParams.get('client_id')).toBe('3294725427384165');
    expect(url.searchParams.get('config_id')).toBe('1153184350677690');
    expect(url.searchParams.get('display')).toBe('popup');
    expect(url.searchParams.get('override_default_response_type')).toBe('true');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://stopwatch-thickness-pecan.ngrok-free.dev/api/instagram/callback',
    );
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('state')).toBe('csrf_state_123');
    expect(url.searchParams.get('prompt')).toBe('login');
  });

  it('exchanges code via GET https://graph.facebook.com/v27.0/oauth/access_token', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ access_token: 'EAAshort123', expires_in: 3600 }), {
        status: 200,
      }),
    );

    const res = await exchangeCodeForShortLivedToken('auth_code_xyz');

    expect(res.accessToken).toBe('EAAshort123');
    expect(res.expiresInSeconds).toBe(3600);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [calledUrl, init] = fetchSpy.mock.calls[0]!;
    const parsed = new URL(String(calledUrl));
    expect(`${parsed.origin}${parsed.pathname}`).toBe(
      'https://graph.facebook.com/v27.0/oauth/access_token',
    );
    expect(parsed.searchParams.get('code')).toBe('auth_code_xyz');
    expect(parsed.searchParams.get('client_id')).toBe('3294725427384165');
    expect((init as RequestInit)?.method).toBe('GET');
  });

  it('exchanges short-lived token via Facebook fb_exchange_token endpoint', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ access_token: 'EAAlong456', expires_in: 5184000 }), {
        status: 200,
      }),
    );

    const res = await exchangeFacebookLongLivedToken('EAAshort123');
    expect(res.accessToken).toBe('EAAlong456');

    const [calledUrl] = fetchSpy.mock.calls[0]!;
    const parsed = new URL(String(calledUrl));
    expect(`${parsed.origin}${parsed.pathname}`).toBe(
      'https://graph.facebook.com/v27.0/oauth/access_token',
    );
    expect(parsed.searchParams.get('grant_type')).toBe('fb_exchange_token');
    expect(parsed.searchParams.get('fb_exchange_token')).toBe('EAAshort123');
  });

  it('resolves connected Instagram Business Account from https://graph.facebook.com/v27.0/me/accounts', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'page_1',
              name: 'Alex Studio Page',
              access_token: 'EAApage789',
              instagram_business_account: {
                id: '17841400000000001',
                username: 'alexframes',
                name: 'Alex Rivera',
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const res = await resolveInstagramAccountFromFacebookToken('EAAlong456');
    expect(res.accessToken).toBe('EAApage789');
    expect(res.profile.id).toBe('17841400000000001');
    expect(res.profile.username).toBe('alexframes');

    const [calledUrl] = fetchSpy.mock.calls[0]!;
    const parsed = new URL(String(calledUrl));
    expect(`${parsed.origin}${parsed.pathname}`).toBe(
      'https://graph.facebook.com/v27.0/me/accounts',
    );
    expect(parsed.searchParams.get('access_token')).toBe('EAAlong456');
  });

  it('falls back to /me/businesses when /me/accounts returns empty', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              {
                id: 'biz_1',
                name: 'Creator Portfolio',
                instagram_accounts: {
                  data: [{ id: '17841474207597008', username: 'hey_subbu_' }],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );

    const res = await resolveInstagramAccountFromFacebookToken('EAAlong456');
    expect(res.accessToken).toBe('EAAlong456');
    expect(res.profile.id).toBe('17841474207597008');
    expect(res.profile.username).toBe('hey_subbu_');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String(fetchSpy.mock.calls[1]![0])).toContain(
      'https://graph.facebook.com/v27.0/me/businesses',
    );
  });

  it('falls back to /debug_token granular_scopes when /me/accounts and /me/businesses are empty', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              granular_scopes: [
                { scope: 'instagram_basic', target_ids: ['17841474207597008'] },
              ],
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: '17841474207597008', username: 'hey_subbu_' }),
          { status: 200 },
        ),
      );

    const res = await resolveInstagramAccountFromFacebookToken('EAAlong456');
    expect(res.accessToken).toBe('EAAlong456');
    expect(res.profile.id).toBe('17841474207597008');
    expect(res.profile.username).toBe('hey_subbu_');
    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(String(fetchSpy.mock.calls[2]![0])).toContain(
      'https://graph.facebook.com/v27.0/debug_token',
    );
    expect(String(fetchSpy.mock.calls[3]![0])).toContain(
      'https://graph.facebook.com/v27.0/17841474207597008?fields=id,username',
    );
  });

  it('checks all granular_scopes entries with non-empty target_ids regardless of scope name', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              granular_scopes: [
                { scope: 'public_profile' },
                { scope: 'custom_unified_scope', target_ids: ['17841474207597008'] },
              ],
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: '17841474207597008', username: 'hey_subbu_' }),
          { status: 200 },
        ),
      );

    const res = await resolveInstagramAccountFromFacebookToken('EAAlong456');
    expect(res.profile.id).toBe('17841474207597008');
    expect(res.profile.username).toBe('hey_subbu_');
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it('falls back to /me/assigned_instagram_accounts for System User tokens', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { granular_scopes: [] } }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: '17841474207597008', username: 'hey_subbu_', name: 'Subbu' }],
          }),
          { status: 200 },
        ),
      );

    const res = await resolveInstagramAccountFromFacebookToken('EAASystemToken');
    expect(res.profile.id).toBe('17841474207597008');
    expect(res.profile.username).toBe('hey_subbu_');
    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(String(fetchSpy.mock.calls[3]![0])).toContain(
      'https://graph.facebook.com/v27.0/me/assigned_instagram_accounts',
    );
  });

  it('falls back directly to IG_BUSINESS_ACCOUNT_ID when assigned_instagram_accounts is empty', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { granular_scopes: [] } }), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: '17841474207597008', username: 'hey_subbu_', name: 'Subbu' }),
          { status: 200 },
        ),
      );

    const res = await resolveInstagramAccountFromFacebookToken('EAASystemToken');
    expect(res.profile.id).toBe('17841474207597008');
    expect(res.profile.username).toBe('hey_subbu_');
    expect(fetchSpy).toHaveBeenCalledTimes(5);
    expect(String(fetchSpy.mock.calls[4]![0])).toContain(
      'https://graph.facebook.com/v27.0/17841474207597008?fields=id,username,name,profile_picture_url',
    );
  });
});
