const rawBaseUrl = (import.meta.env.VITE_API_URL as string | undefined) || 'http://localhost:4000'
export const API_BASE_URL = rawBaseUrl.replace(/\/+$/, '')

const TOKEN_STORAGE_KEY = 'instaflow_auth_token'

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY)
  } catch {
    return null
  }
}

export function setAuthToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token)
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY)
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

let unauthorizedHandler: (() => void) | null = null

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

export class ApiError extends Error {
  public readonly status: number
  public readonly details?: unknown

  constructor(status: number, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.details = details
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getAuthToken()
  const headers = new Headers(init.headers)
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData

  if (!isFormData && init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  })

  if (response.status === 401 && !path.startsWith('/api/auth/login') && !path.startsWith('/api/auth/register')) {
    setAuthToken(null)
    unauthorizedHandler?.()
  }

  const contentType = response.headers.get('content-type') || ''
  const isJson = contentType.includes('application/json')
  const payload = isJson ? await response.json().catch(() => null) : await response.text().catch(() => '')

  if (!response.ok) {
    const errObj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null
    const message =
      (typeof errObj?.message === 'string' && errObj.message) ||
      (typeof errObj?.error === 'string' && errObj.error) ||
      `Request failed (${response.status})`
    throw new ApiError(response.status, message, errObj?.details)
  }

  return payload as T
}

export interface ApiUser {
  id: string
  workspaceId: string
  email: string
  name: string
  role: 'OWNER' | 'ADMIN' | 'AGENT'
  workspace?: {
    id: string
    name: string
    _count?: {
      instagramAccounts: number
      campaigns: number
      assets: number
      leads: number
    }
  }
}

export interface ApiInstagramAccount {
  id: string
  workspaceId: string
  igUserId: string
  username: string
  name: string | null
  profilePicUrl: string | null
  accountType: string | null
  isConnected: boolean
  lastSyncedAt: string | null
  createdAt: string
}

export interface ApiReel {
  id: string
  instagramAccountId: string
  mediaId: string
  mediaType: string
  title: string
  caption: string | null
  permalink: string | null
  thumbnailUrl: string | null
  mediaUrl: string | null
  publishedAt: string | null
}

export interface ApiAsset {
  id: string
  workspaceId: string
  title: string
  type: 'URL' | 'PDF' | 'VIDEO' | 'IMAGE'
  url: string
  mimeType: string | null
  fileSize: number | null
  storageProvider: string
  fileAvailable?: boolean
  createdAt: string
  _count?: { campaigns: number }
}

export interface ApiCampaign {
  id: string
  workspaceId: string
  instagramAccountId: string
  reelId: string | null
  reelTitle: string
  reelThumbnailUrl: string | null
  triggerKeywords: string[]
  matchAnyDm: boolean
  followGateEnabled: boolean
  introMessage: string
  deliveryMessage: string
  retryFollowMessage: string
  assetId: string
  isActive: boolean
  sentCount: number
  createdAt: string
  updatedAt: string
  asset?: ApiAsset
  instagramAccount?: {
    id: string
    username: string
    name: string | null
    isConnected: boolean
  }
}

export interface ApiLead {
  id: string
  workspaceId: string
  instagramAccountId: string
  igScopedId: string
  username: string | null
  fullName: string | null
  isFollowing: boolean
  lastCampaignId: string | null
  campaignTitle?: string | null
  assetDelivered: boolean
  source: 'DM' | 'COMMENT' | 'STORY'
  lastInteractionAt: string
  createdAt: string
  instagramAccount?: { id: string; username: string }
}

export interface ApiMessageLog {
  id: string
  direction: 'INCOMING' | 'OUTGOING'
  eventType: string
  payload: Record<string, unknown>
  status: string
  errorMessage: string | null
  createdAt: string
}

export interface ApiAnalyticsOverview {
  kpis: {
    totalDmsReceived: number
    newFollowersGained: number
    assetsDelivered: number
    failedDeliveries: number
    followConversionRate: number
    activeCampaigns: number
    totalCampaigns: number
    totalLeads: number
  }
  campaigns: Array<{
    id: string
    reelTitle: string
    reelThumbnailUrl: string | null
    isActive: boolean
    sentCount: number
    triggerKeywords: string[]
    matchAnyDm: boolean
    asset?: { id: string; title: string; type: ApiAsset['type'] }
  }>
}

export const authApi = {
  register: (body: { email: string; password: string; name: string; workspaceName?: string }) =>
    request<{ token: string; user: ApiUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: ApiUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  me: () => request<{ user: ApiUser }>('/api/auth/me'),
}

export const instagramApi = {
  connect: () => request<{ authUrl: string; state: string }>('/api/instagram/connect'),
  accounts: () => request<{ accounts: ApiInstagramAccount[] }>('/api/instagram/accounts'),
  syncReels: (accountId: string) =>
    request<{ syncedCount: number; reels: ApiReel[] }>(`/api/instagram/accounts/${accountId}/sync-reels`, {
      method: 'POST',
    }),
  reels: (accountId: string, q?: string) => {
    const params = q ? `?q=${encodeURIComponent(q)}` : ''
    return request<{ reels: ApiReel[] }>(`/api/instagram/accounts/${accountId}/reels${params}`)
  },
  disconnect: (accountId: string) =>
    request<{ disconnected: boolean; id: string }>(`/api/instagram/accounts/${accountId}`, {
      method: 'DELETE',
    }),
}

export const assetsApi = {
  list: () => request<{ assets: ApiAsset[] }>('/api/assets'),
  uploadFile: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return request<{ asset: ApiAsset }>('/api/assets/upload', {
      method: 'POST',
      body: formData,
    })
  },
  reuploadFile: (assetId: string, file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return request<{ asset: ApiAsset }>(`/api/assets/${assetId}/file`, {
      method: 'PUT',
      body: formData,
    })
  },
  createUrl: (body: { title?: string; url: string; type?: ApiAsset['type'] }) =>
    request<{ asset: ApiAsset }>('/api/assets/url', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  remove: (id: string) =>
    request<{ deleted: boolean; id: string }>(`/api/assets/${id}`, {
      method: 'DELETE',
    }),
}

export const campaignsApi = {
  list: () => request<{ campaigns: ApiCampaign[] }>('/api/campaigns'),
  create: (body: {
    instagramAccountId?: string
    reelId?: string | null
    reelTitle: string
    reelThumbnailUrl?: string | null
    triggerKeywords: string[]
    matchAnyDm: boolean
    followGateEnabled: boolean
    introMessage: string
    deliveryMessage: string
    assetId: string
    isActive: boolean
  }) =>
    request<{ campaign: ApiCampaign }>('/api/campaigns', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  update: (
    id: string,
    body: Partial<{
      reelId: string | null
      reelTitle: string
      reelThumbnailUrl: string | null
      triggerKeywords: string[]
      matchAnyDm: boolean
      followGateEnabled: boolean
      introMessage: string
      deliveryMessage: string
      assetId: string
      isActive: boolean
    }>,
  ) =>
    request<{ campaign: ApiCampaign }>(`/api/campaigns/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  publish: (id: string) =>
    request<{ campaign: ApiCampaign }>(`/api/campaigns/${id}/publish`, {
      method: 'POST',
    }),
  remove: (id: string) =>
    request<{ deleted: boolean; id: string }>(`/api/campaigns/${id}`, {
      method: 'DELETE',
    }),
}

export const leadsApi = {
  list: (filters?: { search?: string; isFollowing?: string; assetDelivered?: string }) => {
    const params = new URLSearchParams()
    if (filters?.search) params.set('search', filters.search)
    if (filters?.isFollowing) params.set('isFollowing', filters.isFollowing)
    if (filters?.assetDelivered) params.set('assetDelivered', filters.assetDelivered)
    const qs = params.toString()
    return request<{ leads: ApiLead[] }>(`/api/leads${qs ? `?${qs}` : ''}`)
  },
  exportCsv: async (filters?: { search?: string; isFollowing?: string; assetDelivered?: string }) => {
    const token = getAuthToken()
    const params = new URLSearchParams()
    if (filters?.search) params.set('search', filters.search)
    if (filters?.isFollowing) params.set('isFollowing', filters.isFollowing)
    if (filters?.assetDelivered) params.set('assetDelivered', filters.assetDelivered)
    const qs = params.toString()
    const res = await fetch(`${API_BASE_URL}/api/leads/export${qs ? `?${qs}` : ''}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
    })
    if (!res.ok) {
      throw new ApiError(res.status, 'Failed to export leads CSV')
    }
    return res.blob()
  },
  messages: (leadId: string) =>
    request<{ lead: ApiLead; messages: ApiMessageLog[] }>(`/api/leads/${leadId}/messages`),
  reply: (leadId: string, message: string) =>
    request<{ queued: boolean }>(`/api/leads/${leadId}/reply`, {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),
}

export const analyticsApi = {
  overview: () => request<ApiAnalyticsOverview>('/api/analytics/overview'),
}

