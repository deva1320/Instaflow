import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import {
  analyticsApi,
  ApiError,
  assetsApi,
  authApi,
  campaignsApi,
  getAuthToken,
  instagramApi,
  leadsApi,
  setAuthToken,
  setUnauthorizedHandler,
  type ApiAnalyticsOverview,
  type ApiAsset,
  type ApiCampaign,
  type ApiInstagramAccount,
  type ApiLead,
  type ApiMessageLog,
  type ApiReel,
  type ApiUser,
} from './lib/api'

const icons: Record<string, ReactNode> = {
  flow: <><path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z" /></>,
  grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
  reel: <><rect x="3" y="3" width="18" height="18" rx="4" /><path d="M3 9h18M8 3l4 6m2-6 4 6m-8 3v6l5-3-5-3Z" /></>,
  folder: <path d="M3 6a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />,
  chat: <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l1.5-4A8.5 8.5 0 1 1 21 11.5Z" />,
  users: <><circle cx="9" cy="7" r="3" /><path d="M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2m1-17a3 3 0 0 1 0 6m5 11v-2a5 5 0 0 0-4-5" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="m10 2-.7 3-2 .9-2.7-1.5L2.5 8l2.2 2v4l-2.2 2 2.1 3.6 2.7-1.5 2 .9.7 3h4l.7-3 2-.9 2.7 1.5 2.1-3.6-2.2-2v-4l2.2-2-2.1-3.6-2.7 1.5-2-.9-.7-3Z" /></>,
  instagram: <><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><path d="M17.5 6.5h.01" /></>,
  down: <path d="m6 9 6 6 6-6" />, updown: <path d="m8 9 4-4 4 4m-8 6 4 4 4-4" />, right: <path d="m9 6 6 6-6 6" />, back: <path d="m15 6-6 6 6 6" />,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4m0 3h.01" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></>,
  eye: <><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.5" /></>,
  play: <path d="m8 5 12 7-12 7Z" />, check: <path d="m5 12 4 4L19 6" />, close: <path d="m6 6 12 12M6 18 18 6" />,
  key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 8-8 2 2-3 3 2 2m-5-1 2 2" /></>,
  shield: <><path d="M12 22s8-3 8-11V5l-8-3-8 3v6c0 8 8 11 8 11Z" /><path d="m9 12 2 2 4-4" /></>,
  gift: <><rect x="3" y="8" width="18" height="4" rx="1" /><path d="M5 12v8h14v-8m-7-4v12m0-12H8a2.5 2.5 0 1 1 2-4l2 4Zm0 0h4a2.5 2.5 0 1 0-2-4l-2 4Z" /></>,
  file: <><path d="M6 3h8l4 4v14H6Z" /><path d="M14 3v5h4m-9 5h6m-6 4h6" /></>,
  link: <><path d="m10 13 4-4m-6 6-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m2 10a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-1 1" transform="translate(1 0) scale(.9)" /></>,
  external: <path d="M13 5h6v6m0-6-9 9m7-1v6H5V7h6" />,
  phone: <><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M11 18h2" /></>,
  call: <path d="M8 3H4c-2 8 9 19 16 17v-4l-5-2-2 2a13 13 0 0 1-5-5l2-2Z" />,
  video: <><rect x="3" y="6" width="13" height="12" rx="2" /><path d="m16 10 5-3v10l-5-3" /></>,
  arrow: <path d="M12 4v16m-5-5 5 5 5-5" />, send: <path d="m22 2-7 20-4-9-9-4 20-7ZM11 13 22 2" />,
  plus: <path d="M12 5v14M5 12h14" />, upload: <><path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5" /></>,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />, camera: <><path d="M3 7h4l2-3h6l2 3h4v13H3Z" /><circle cx="12" cy="13" r="3" /></>,
  trash: <><path d="M3 6h18M8 6V4h8v2m-1 0v14H9V6" /></>,
  refresh: <><path d="M21 12a9 9 0 0 1-15.5 6.3L3 16m0 5v-5h5M3 12a9 9 0 0 1 15.5-6.3L21 8m0-5v5h-5" /></>,
  logout: <><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4m7 14 5-5-5-5m5 5H9" /></>,
  download: <><path d="M12 3v12m-5-5 5 5 5-5M4 17v3h16v-3" /></>,
}

function Icon({ name, size = 18, className = '' }: { name: string; size?: number; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {icons[name]}
    </svg>
  )
}

const nav = [
  ['Dashboard', 'grid'],
  ['Reel Campaigns', 'reel'],
  ['Uploaded Assets', 'folder'],
  ['Live Inbox', 'chat'],
  ['Leads CRM', 'users'],
  ['Settings', 'settings'],
]

const defaultIntro =
  "Hey! I'm [Creator Name] 👋 Glad you enjoyed the content! Follow for more updates, then tap below to unlock your [product/video/PDF]."
const defaultDelivery = "You're in! 🎬 Here's the resource you requested. Enjoy!"

const card = 'rounded-xl border border-line bg-white shadow-[0_1px_2px_#0f172a08]'
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-line bg-white px-4 font-semibold hover:bg-slate-50 disabled:opacity-60'
const primary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-brand px-4 font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60'
const field = 'min-h-11 min-w-0 rounded-lg border border-line bg-white px-3 text-sm'
const label = 'text-[12px] font-bold tracking-[.11em] uppercase text-muted'
const dot = 'inline-block size-1.5 shrink-0 rounded-full'

function AvatarOrThumb({
  src,
  fallbackId = 0,
  className = '',
  alt = '',
}: {
  src?: string | null
  fallbackId?: number
  className?: string
  alt?: string
}) {
  const [failed, setFailed] = useState(false)
  const effectiveSrc = !failed && src ? src : `${import.meta.env.BASE_URL}instaflow-${fallbackId % 6}.webp`
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden bg-slate-800 text-white ${className}`}
    >
      {failed && !src ? (
        <Icon name={fallbackId === 3 ? 'users' : 'reel'} />
      ) : (
        <img
          className="size-full object-cover"
          src={effectiveSrc}
          alt={alt}
          onError={() => setFailed(true)}
        />
      )}
    </span>
  )
}

function Toggle({
  on,
  change,
  name,
  disabled = false,
}: {
  on: boolean
  change: () => void
  name: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={name}
      aria-checked={on}
      disabled={disabled}
      onClick={change}
      className="group inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg"
    >
      <span
        className={`flex h-[22px] w-10 items-center rounded-full p-[3px] transition-colors ${
          on ? 'bg-brand' : 'bg-slate-300'
        }`}
      >
        <span
          className={`size-4 rounded-full bg-white shadow-sm transition-transform ${
            on ? 'translate-x-[18px]' : ''
          }`}
        />
      </span>
    </button>
  )
}

function Step({
  icon,
  step,
  title,
  children,
}: {
  icon: string
  step: string
  title: string
  children: ReactNode
}) {
  return (
    <section className={`${card} p-3.5`}>
      <div className="mb-2.5 flex items-center gap-2.5">
        <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-indigo-50 text-brand">
          <Icon name={icon} size={17} />
        </div>
        <h2 className="font-bold">{title}</h2>
        <span className={`ml-auto text-right ${label}`}>{step}</span>
      </div>
      {children}
    </section>
  )
}

function Connector() {
  return (
    <div className="flex h-5 justify-center text-indigo-500">
      <Icon name="arrow" size={15} />
    </div>
  )
}

function Status({ on, yes = 'Active', no = 'Draft' }: { on: boolean; yes?: string; no?: string }) {
  const pending = !on && no === 'Pending Follow'
  return (
    <span
      className={`inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-[12px] font-semibold ${
        on
          ? 'bg-emerald-50 text-emerald-800'
          : pending
            ? 'bg-amber-50 text-amber-900'
            : 'bg-slate-100 text-slate-700'
      }`}
    >
      <i className={`${dot} ${on ? 'bg-emerald-500' : pending ? 'bg-amber-500' : 'bg-slate-400'}`} />
      {on ? yes : no}
    </span>
  )
}

function assetIcon(asset?: ApiAsset) {
  if (!asset) return 'file'
  if (asset.type === 'VIDEO') return 'video'
  if (asset.type === 'URL') return 'link'
  if (asset.type === 'IMAGE') return 'camera'
  return 'file'
}

function formatFileSize(bytes: number | null | undefined, fallback = 'URL') {
  if (!bytes) return fallback
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function formatPreviewIntro(template: string, creatorName: string, asset?: ApiAsset) {
  const assetLabel =
    asset?.type === 'PDF'
      ? 'PDF'
      : asset?.type === 'VIDEO'
        ? 'video'
        : asset?.type === 'IMAGE'
          ? 'image'
          : 'product link'
  return template
    .replace(/\[Creator Name\]|\{\{creator_name\}\}/gi, creatorName)
    .replace(/\[product\/video\/PDF\]|\{\{asset_type\}\}/gi, assetLabel)
}

type CampaignDraft = {
  id: string | null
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
}

type ContentSelectionItem = {
  key: string
  reelId: string | null
  title: string
  thumbnailUrl: string | null
  campaign: ApiCampaign | null
}

function AuthScreen({ onAuthenticated }: { onAuthenticated: (user: ApiUser) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [workspaceName, setWorkspaceName] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const result =
        mode === 'login'
          ? await authApi.login({ email, password })
          : await authApi.register({
              email,
              password,
              name,
              ...(workspaceName.trim() ? { workspaceName: workspaceName.trim() } : {}),
            })
      setAuthToken(result.token)
      onAuthenticated(result.user)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to authenticate')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-paper px-4 py-10">
      <div className={`${card} w-full max-w-md p-6`}>
        <div className="mb-6 flex items-center gap-2.5">
          <span className="grid size-10 place-items-center rounded-[10px] bg-linear-to-br from-[#6257fb] to-[#4338ca] text-white shadow-sm">
            <Icon name="flow" size={22} />
          </span>
          <div>
            <p className="text-[20px] font-extrabold leading-none tracking-[-.05em]">
              Kreactive Konect<span className="text-brand">.</span>
            </p>
            <p className="mt-1 text-xs text-muted">Creator Follow-Gate Automation</p>
          </div>
        </div>

        <div className="mb-5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login')
              setError('')
            }}
            className={`min-h-10 rounded-md text-sm font-semibold ${
              mode === 'login' ? 'bg-white text-brand shadow-sm' : 'text-muted'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register')
              setError('')
            }}
            className={`min-h-10 rounded-md text-sm font-semibold ${
              mode === 'register' ? 'bg-white text-brand shadow-sm' : 'text-muted'
            }`}
          >
            Create account
          </button>
        </div>

        <form className="grid gap-3" onSubmit={handleSubmit}>
          {mode === 'register' && (
            <>
              <label className="grid gap-1">
                <span className="text-xs font-semibold text-muted">Your name</span>
                <input
                  className={field}
                  required
                  placeholder="Alex Rivera"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="grid gap-1">
                <span className="text-xs font-semibold text-muted">Workspace name (optional)</span>
                <input
                  className={field}
                  placeholder="Alex Rivera Studio"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                />
              </label>
            </>
          )}

          <label className="grid gap-1">
            <span className="text-xs font-semibold text-muted">Email</span>
            <input
              className={field}
              type="email"
              required
              placeholder="alex@instaflow.dev"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>

          <label className="grid gap-1">
            <span className="text-xs font-semibold text-muted">Password</span>
            <input
              className={field}
              type="password"
              required
              minLength={mode === 'register' ? 8 : 1}
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          {error && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">
              {error}
            </p>
          )}

          <button className={`${primary} mt-1 w-full`} type="submit" disabled={submitting}>
            {submitting
              ? 'Please wait…'
              : mode === 'login'
                ? 'Sign in to workspace'
                : 'Create creator workspace'}
          </button>
        </form>

        {mode === 'login' && (
          <div className="mt-4 border-t border-line pt-4">
            <button
              type="button"
              className={`${button} w-full text-xs`}
              onClick={() => {
                setEmail('alex@instaflow.dev')
                setPassword('InstaflowDemo123!')
              }}
            >
              Fill seeded demo credentials (alex@instaflow.dev)
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function App() {
  const [authChecked, setAuthChecked] = useState(false)
  const [user, setUser] = useState<ApiUser | null>(null)
  const [loadingWorkspace, setLoadingWorkspace] = useState(false)
  const [workspaceError, setWorkspaceError] = useState('')

  const [page, setPage] = useState('Reel Campaigns')
  const [mobile, setMobile] = useState(false)
  const [toast, setToast] = useState('')

  const [accounts, setAccounts] = useState<ApiInstagramAccount[]>([])
  const [reels, setReels] = useState<ApiReel[]>([])
  const [assets, setAssets] = useState<ApiAsset[]>([])
  const [campaigns, setCampaigns] = useState<ApiCampaign[]>([])
  const [analytics, setAnalytics] = useState<ApiAnalyticsOverview | null>(null)

  const [leads, setLeads] = useState<ApiLead[]>([])
  const [leadsLoading, setLeadsLoading] = useState(false)
  const [leadSearch, setLeadSearch] = useState('')
  const [leadFollowingFilter, setLeadFollowingFilter] = useState('')
  const [leadDeliveredFilter, setLeadDeliveredFilter] = useState('')

  const [selectedContentKey, setSelectedContentKey] = useState<string>('')
  const [draft, setDraft] = useState<CampaignDraft>({
    id: null,
    reelId: null,
    reelTitle: '',
    reelThumbnailUrl: null,
    triggerKeywords: ['LINK'],
    matchAnyDm: false,
    followGateEnabled: true,
    introMessage: defaultIntro,
    deliveryMessage: defaultDelivery,
    assetId: '',
    isActive: false,
  })
  const [savingCampaign, setSavingCampaign] = useState(false)
  const [sim, setSim] = useState(true)
  const [keyword, setKeyword] = useState('')
  const [search, setSearch] = useState('')

  const [assetUrl, setAssetUrl] = useState('')
  const [assetName, setAssetName] = useState('')
  const [uploadError, setUploadError] = useState('')
  const [uploadingAsset, setUploadingAsset] = useState(false)

  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null)
  const [inboxMessages, setInboxMessages] = useState<ApiMessageLog[]>([])
  const [reply, setReply] = useState('')
  const [sendingReply, setSendingReply] = useState(false)

  const [syncingReels, setSyncingReels] = useState(false)
  const [connectingIg, setConnectingIg] = useState(false)

  const modal = useRef<HTMLDialogElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const reuploadInput = useRef<HTMLInputElement>(null)
  const reuploadAssetId = useRef<string | null>(null)
  const attachOnUpload = useRef(false)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const notify = useCallback((message: string) => {
    setToast(message)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 3500)
  }, [])

  const primaryAccount = useMemo(
    () => accounts.find((a) => a.isConnected) ?? accounts[0] ?? null,
    [accounts],
  )

  const loadWorkspaceData = useCallback(async () => {
    setLoadingWorkspace(true)
    setWorkspaceError('')
    try {
      const [accRes, campRes, assetRes, analyticsRes] = await Promise.all([
        instagramApi.accounts(),
        campaignsApi.list(),
        assetsApi.list(),
        analyticsApi.overview(),
      ])

      setAccounts(accRes.accounts)
      setCampaigns(campRes.campaigns)
      setAssets(assetRes.assets)
      setAnalytics(analyticsRes)

      const activeAcc = accRes.accounts.find((a) => a.isConnected) ?? accRes.accounts[0]
      if (activeAcc) {
        const reelsRes = await instagramApi.reels(activeAcc.id)
        setReels(reelsRes.reels)
      } else {
        setReels([])
      }
    } catch (err) {
      setWorkspaceError(err instanceof ApiError ? err.message : 'Failed to load workspace data')
    } finally {
      setLoadingWorkspace(false)
    }
  }, [])

  const loadLeads = useCallback(async () => {
    if (!user) return
    setLeadsLoading(true)
    try {
      const res = await leadsApi.list({
        search: leadSearch.trim() || undefined,
        isFollowing: leadFollowingFilter || undefined,
        assetDelivered: leadDeliveredFilter || undefined,
      })
      setLeads(res.leads)
      if (res.leads.length > 0 && !selectedLeadId) {
        setSelectedLeadId(res.leads[0]!.id)
      }
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Failed to load leads')
    } finally {
      setLeadsLoading(false)
    }
  }, [user, leadSearch, leadFollowingFilter, leadDeliveredFilter, selectedLeadId, notify])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null)
      notify('Session expired. Please sign in again.')
    })
    return () => setUnauthorizedHandler(null)
  }, [notify])

  useEffect(() => {
    const token = getAuthToken()
    if (!token) {
      setAuthChecked(true)
      return
    }
    authApi
      .me()
      .then((res) => {
        setUser(res.user)
      })
      .catch(() => {
        setAuthToken(null)
        setUser(null)
      })
      .finally(() => setAuthChecked(true))
  }, [])

  useEffect(() => {
    if (!user) return
    void loadWorkspaceData()

    const params = new URLSearchParams(window.location.search)
    if (params.get('instagram') === 'connected') {
      notify('Instagram account connected!')
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [user, loadWorkspaceData, notify])

  useEffect(() => {
    if (!user) return
    const timer = setTimeout(() => {
      void loadLeads()
    }, 150)
    return () => clearTimeout(timer)
  }, [user, loadLeads])

  useEffect(() => {
    if (!user || !selectedLeadId || page !== 'Live Inbox') return
    leadsApi
      .messages(selectedLeadId)
      .then((res) => setInboxMessages(res.messages))
      .catch(() => setInboxMessages([]))
  }, [user, selectedLeadId, page])

  const contentItems = useMemo<ContentSelectionItem[]>(() => {
    const items: ContentSelectionItem[] = []
    const usedCampaignIds = new Set<string>()

    for (const r of reels) {
      const linked = campaigns.find((c) => c.reelId === r.mediaId) ?? null
      if (linked) usedCampaignIds.add(linked.id)
      items.push({
        key: `reel:${r.mediaId}`,
        reelId: r.mediaId,
        title: r.title,
        thumbnailUrl: r.thumbnailUrl,
        campaign: linked,
      })
    }

    for (const c of campaigns) {
      if (!usedCampaignIds.has(c.id)) {
        items.push({
          key: `cmp:${c.id}`,
          reelId: c.reelId,
          title: c.reelTitle,
          thumbnailUrl: c.reelThumbnailUrl,
          campaign: c,
        })
      }
    }

    return items
  }, [reels, campaigns])

  const selectContentItem = useCallback(
    (item: ContentSelectionItem) => {
      setSelectedContentKey(item.key)
      setKeyword('')
      setSim(true)
      if (item.campaign) {
        setDraft({
          id: item.campaign.id,
          reelId: item.campaign.reelId,
          reelTitle: item.campaign.reelTitle,
          reelThumbnailUrl: item.campaign.reelThumbnailUrl,
          triggerKeywords: item.campaign.triggerKeywords,
          matchAnyDm: item.campaign.matchAnyDm,
          followGateEnabled: item.campaign.followGateEnabled,
          introMessage: item.campaign.introMessage,
          deliveryMessage: item.campaign.deliveryMessage,
          assetId: item.campaign.assetId,
          isActive: item.campaign.isActive,
        })
      } else {
        setDraft({
          id: null,
          reelId: item.reelId,
          reelTitle: item.title,
          reelThumbnailUrl: item.thumbnailUrl,
          triggerKeywords: ['LINK'],
          matchAnyDm: false,
          followGateEnabled: true,
          introMessage: defaultIntro,
          deliveryMessage: defaultDelivery,
          assetId: assets[0]?.id ?? '',
          isActive: false,
        })
      }
    },
    [assets],
  )

  // Initialize builder selection when workspace data loads
  useEffect(() => {
    if (contentItems.length > 0 && !selectedContentKey) {
      selectContentItem(contentItems[0]!)
    }
  }, [contentItems, selectedContentKey, selectContentItem])

  const visibleContent = contentItems.filter((item) =>
    item.title.toLowerCase().includes(search.toLowerCase()),
  )

  const selectedAsset = assets.find((a) => a.id === draft.assetId)
  const ready = Boolean(
    draft.reelTitle.trim() &&
      draft.assetId &&
      draft.introMessage.trim() &&
      draft.deliveryMessage.trim() &&
      (draft.matchAnyDm || draft.triggerKeywords.length > 0),
  )

  const creatorHandle = primaryAccount?.username || 'alexframes'
  const creatorName = primaryAccount?.name || user?.name || 'Alex Rivera'
  const profileUrl = `https://www.instagram.com/${creatorHandle.replace(/^@/, '')}/`

  const navigate = (next: string) => {
    setPage(next)
    setMobile(false)
  }

  const addWord = () => {
    const word = keyword.trim().toUpperCase().replace(/,$/, '').trim()
    if (word && !draft.triggerKeywords.includes(word)) {
      setDraft((prev) => ({ ...prev, triggerKeywords: [...prev.triggerKeywords, word] }))
    }
    setKeyword('')
  }

  const openUpload = (attach: boolean) => {
    attachOnUpload.current = attach
    setAssetName('')
    setAssetUrl('')
    setUploadError('')
    modal.current?.showModal()
  }

  const handleFileUpload = async (file?: File, attach = attachOnUpload.current) => {
    if (!file) return
    setUploadingAsset(true)
    setUploadError('')
    try {
      const res = await assetsApi.uploadFile(file)
      setAssets((prev) => [res.asset, ...prev])
      if (attach) {
        setDraft((prev) => ({ ...prev, assetId: res.asset.id }))
      }
      modal.current?.close()
      notify(attach ? 'Asset uploaded and attached.' : 'Asset uploaded to library.')
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Upload failed.'
      if (modal.current?.open) setUploadError(msg)
      else notify(msg)
    } finally {
      setUploadingAsset(false)
    }
  }

  const handleAddUrl = async (e: FormEvent) => {
    e.preventDefault()
    setUploadingAsset(true)
    setUploadError('')
    try {
      const res = await assetsApi.createUrl({
        title: assetName.trim() || undefined,
        url: assetUrl.trim(),
      })
      setAssets((prev) => [res.asset, ...prev])
      if (attachOnUpload.current) {
        setDraft((prev) => ({ ...prev, assetId: res.asset.id }))
      }
      modal.current?.close()
      notify(attachOnUpload.current ? 'Link added and attached.' : 'Link added to library.')
    } catch (err) {
      setUploadError(err instanceof ApiError ? err.message : 'Enter a valid HTTP or HTTPS URL.')
    } finally {
      setUploadingAsset(false)
    }
  }

  const handleDeleteAsset = async (assetId: string) => {
    try {
      await assetsApi.remove(assetId)
      setAssets((prev) => prev.filter((a) => a.id !== assetId))
      notify('Asset deleted.')
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not delete asset.')
    }
  }

  const handleReuploadFile = async (file?: File) => {
    const targetId = reuploadAssetId.current
    reuploadAssetId.current = null
    if (!file || !targetId) return
    setUploadingAsset(true)
    try {
      const res = await assetsApi.reuploadFile(targetId, file)
      setAssets((prev) => prev.map((a) => (a.id === targetId ? res.asset : a)))
      notify('Asset file restored and persisted to database.')
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not re-upload file.')
    } finally {
      setUploadingAsset(false)
    }
  }

  const saveCampaign = async (activate: boolean) => {
    if (!draft.assetId) {
      notify('Please select or upload an asset first.')
      return
    }
    if (activate && !ready) {
      notify('Add a trigger keyword, intro message, delivery message, and asset before publishing.')
      return
    }

    setSavingCampaign(true)
    try {
      const payload = {
        instagramAccountId: primaryAccount?.id,
        reelId: draft.reelId,
        reelTitle: draft.reelTitle.trim() || 'Instagram Reel Campaign',
        reelThumbnailUrl: draft.reelThumbnailUrl,
        triggerKeywords: draft.triggerKeywords,
        matchAnyDm: draft.matchAnyDm,
        followGateEnabled: draft.followGateEnabled,
        introMessage: draft.introMessage,
        deliveryMessage: draft.deliveryMessage,
        assetId: draft.assetId,
        isActive: activate,
      }

      const res = draft.id
        ? await campaignsApi.update(draft.id, payload)
        : await campaignsApi.create(payload)

      setDraft((prev) => ({ ...prev, id: res.campaign.id, isActive: res.campaign.isActive }))
      setCampaigns((prev) => {
        const exists = prev.some((c) => c.id === res.campaign.id)
        return exists
          ? prev.map((c) => (c.id === res.campaign.id ? res.campaign : c))
          : [res.campaign, ...prev]
      })

      const refreshedAnalytics = await analyticsApi.overview()
      setAnalytics(refreshedAnalytics)
      notify(activate ? 'Campaign published and active!' : 'Campaign draft saved.')
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Failed to save campaign.')
    } finally {
      setSavingCampaign(false)
    }
  }

  const toggleCampaignLive = async (campaign: ApiCampaign) => {
    try {
      const res = await campaignsApi.update(campaign.id, { isActive: !campaign.isActive })
      setCampaigns((prev) => prev.map((c) => (c.id === campaign.id ? res.campaign : c)))
      if (draft.id === campaign.id) {
        setDraft((prev) => ({ ...prev, isActive: res.campaign.isActive }))
      }
      const refreshedAnalytics = await analyticsApi.overview()
      setAnalytics(refreshedAnalytics)
      notify(res.campaign.isActive ? 'Campaign activated.' : 'Campaign paused.')
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Failed to update campaign status.')
    }
  }

  const handleConnectInstagram = async () => {
    setConnectingIg(true)
    try {
      const res = await instagramApi.connect()
      window.location.href = res.authUrl
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Meta OAuth is not configured on backend.')
      setConnectingIg(false)
    }
  }

  const handleSyncReels = async () => {
    if (!primaryAccount) return
    setSyncingReels(true)
    try {
      const res = await instagramApi.syncReels(primaryAccount.id)
      setReels(res.reels)
      notify(`Synced ${res.syncedCount} Reels from Instagram.`)
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Failed to sync Reels from Meta API.')
    } finally {
      setSyncingReels(false)
    }
  }

  const handleDisconnectAccount = async (accountId: string) => {
    try {
      await instagramApi.disconnect(accountId)
      await loadWorkspaceData()
      notify('Instagram account disconnected.')
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Failed to disconnect account.')
    }
  }

  const handleExportCsv = async () => {
    try {
      const blob = await leadsApi.exportCsv({
        search: leadSearch.trim() || undefined,
        isFollowing: leadFollowingFilter || undefined,
        assetDelivered: leadDeliveredFilter || undefined,
      })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'kreactive-konect-leads.csv'
      a.click()
      URL.revokeObjectURL(url)
      notify('Leads CSV downloaded.')
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Failed to export CSV.')
    }
  }

  const handleSendReply = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedLeadId || !reply.trim()) return
    setSendingReply(true)
    try {
      await leadsApi.reply(selectedLeadId, reply.trim())
      setReply('')
      const msgRes = await leadsApi.messages(selectedLeadId)
      setInboxMessages(msgRes.messages)
      notify('Reply queued for Instagram DM delivery.')
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Failed to send reply.')
    } finally {
      setSendingReply(false)
    }
  }

  const handleLogout = () => {
    setAuthToken(null)
    setUser(null)
    setAccounts([])
    setCampaigns([])
    setAssets([])
    setLeads([])
    setReels([])
    setAnalytics(null)
  }

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper text-muted">
        Loading workspace…
      </div>
    )
  }

  if (!user) {
    return <AuthScreen onAuthenticated={(u) => setUser(u)} />
  }

  const kpis = analytics?.kpis ?? {
    totalDmsReceived: 0,
    newFollowersGained: 0,
    assetsDelivered: 0,
    failedDeliveries: 0,
    followConversionRate: 0,
    activeCampaigns: campaigns.filter((c) => c.isActive).length,
    totalCampaigns: campaigns.length,
    totalLeads: leads.length,
  }

  return (
    <div className="min-h-screen">
      {mobile && (
        <button
          aria-label="Close navigation"
          onClick={() => setMobile(false)}
          className="fixed inset-0 z-40 bg-slate-950/35 lg:hidden"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-60 flex-col border-r border-line bg-white px-4 py-5 ${
          mobile ? 'flex' : 'hidden lg:flex'
        }`}
      >
        <button
          className="mb-7 flex min-h-11 items-center gap-2.5 self-start rounded-lg px-2"
          onClick={() => navigate('Dashboard')}
        >
          <span className="grid size-9 place-items-center rounded-[10px] bg-linear-to-br from-[#6257fb] to-[#4338ca] text-white shadow-sm">
            <Icon name="flow" size={20} />
          </span>
          <span className="text-[17px] font-extrabold leading-tight tracking-[-.04em]">
            Kreactive Konect<span className="text-brand">.</span>
          </span>
        </button>

        <button
          onClick={() => navigate('Settings')}
          className="flex min-h-15 w-full items-center gap-2.5 rounded-xl border border-line bg-paper p-2.5 text-left hover:border-indigo-300"
          aria-label="Manage Instagram account"
        >
          <AvatarOrThumb
            src={primaryAccount?.profilePicUrl}
            fallbackId={3}
            className="size-8 rounded-full"
          />
          <span className="min-w-0 flex-1">
            <strong className="block truncate font-semibold">{creatorName}</strong>
            <span className="block truncate text-muted">
              {primaryAccount ? `@${primaryAccount.username}` : user.email}
            </span>
          </span>
          <Icon name="updown" size={15} className="text-muted" />
        </button>

        <p className={`${label} mb-2 mt-8 px-2`}>Workspace</p>
        <nav aria-label="Workspace" className="space-y-1">
          {nav.map(([name, icon]) => (
            <button
              key={name}
              onClick={() => navigate(name)}
              aria-current={page === name ? 'page' : undefined}
              className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left font-medium ${
                name === page
                  ? 'bg-indigo-50 font-semibold text-brand'
                  : 'text-muted hover:bg-paper hover:text-ink'
              }`}
            >
              <Icon name={icon} />
              {name}
              {name === page && <i className={`${dot} ml-auto bg-brand`} />}
            </button>
          ))}
        </nav>

        <div className="mt-auto border-t border-line pt-3">
          <button
            onClick={handleLogout}
            className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left font-medium text-muted hover:bg-paper hover:text-ink"
          >
            <Icon name="logout" /> Sign out
          </button>
          <p className="px-3 pt-2 text-[12px] font-semibold text-muted">
            {user.workspace?.name || 'KREACTIVE KONECT WORKSPACE'}
          </p>
        </div>
      </aside>

      <div className="min-w-0 lg:ml-60">
        <header className="flex min-h-16 items-center justify-between gap-3 border-b border-line bg-white px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              className="grid size-11 shrink-0 place-items-center rounded-lg lg:hidden"
              onClick={() => setMobile(true)}
              aria-label="Open navigation"
            >
              <Icon name="menu" />
            </button>
            <span className="hidden text-muted sm:inline">Workspace</span>
            <Icon name="right" size={13} className="hidden text-muted sm:block" />
            <span className="truncate font-semibold">{page}</span>
          </div>
          <button
            onClick={() => navigate('Settings')}
            className="flex min-h-11 shrink-0 items-center gap-2 rounded-lg text-muted"
          >
            <Icon name="instagram" size={17} className="text-[#ac3273]" />
            <span className="hidden font-medium sm:inline">Meta API</span>
            <span
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-bold ${
                primaryAccount?.isConnected
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'bg-amber-50 text-amber-900'
              }`}
            >
              <i
                className={`${dot} ${
                  primaryAccount?.isConnected ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              {primaryAccount?.isConnected ? 'Connected · Live' : 'Not connected'}
            </span>
          </button>
        </header>

        {workspaceError && (
          <div className="mx-4 mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-900 sm:mx-6">
            {workspaceError}
          </div>
        )}

        {page === 'Reel Campaigns' ? (
          <>
            <main className="px-4 pb-6 pt-5 sm:px-6">
              <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="mb-1.5 flex items-center gap-2 text-[12px] font-bold uppercase tracking-[.13em] text-brand">
                    <Icon name="flow" size={15} /> Automation studio
                  </p>
                  <h1 className="text-[30px] font-extrabold leading-tight tracking-[-.055em] sm:text-[34px]">
                    Campaign Builder
                  </h1>
                  <p className="mt-1.5 text-muted">
                    Turn Reel engagement into followers and deliver your content on autopilot.
                  </p>
                </div>
                <Status
                  on={draft.isActive}
                  yes="Live automation"
                  no={draft.id ? 'Paused / Draft' : 'New campaign'}
                />
              </div>

              <div className="grid items-start gap-4 md:grid-cols-[minmax(210px,.75fr)_minmax(0,1.45fr)] xl:grid-cols-[minmax(220px,.77fr)_minmax(0,1.58fr)_minmax(280px,1fr)]">
                <section className={`${card} min-w-0 p-3.5`}>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Icon name="reel" size={18} className="text-brand" />
                      <h2 className="text-base font-bold tracking-[-.025em]">Select content</h2>
                    </div>
                    {primaryAccount && (
                      <button
                        type="button"
                        onClick={handleSyncReels}
                        disabled={syncingReels}
                        title="Sync Reels from Instagram"
                        aria-label="Sync Reels from Instagram"
                        className="grid size-8 place-items-center rounded-lg text-muted hover:bg-paper hover:text-brand"
                      >
                        <Icon name="refresh" size={15} />
                      </button>
                    )}
                  </div>
                  <p className="text-muted">Choose a Reel to automate.</p>
                  <label className="relative mt-3 flex items-center">
                    <Icon
                      name="search"
                      size={16}
                      className="pointer-events-none absolute left-3 text-muted"
                    />
                    <input
                      className={`${field} w-full pl-9`}
                      placeholder="Search Reels…"
                      aria-label="Search Reels"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </label>
                  <div className="mb-2 mt-4 flex justify-between gap-2">
                    <p className={label}>Instagram Reels</p>
                    <span className="text-[12px] font-semibold text-muted">
                      {visibleContent.length} Reels
                    </span>
                  </div>
                  <div className="max-h-[470px] space-y-2 overflow-y-auto pr-0.5">
                    {loadingWorkspace && !visibleContent.length ? (
                      <p className="py-4 text-center text-muted">Loading Reels…</p>
                    ) : (
                      visibleContent.map((item, idx) => {
                        const isSelected = item.key === selectedContentKey
                        const active = Boolean(item.campaign?.isActive)
                        const sent = item.campaign?.sentCount ?? 0
                        return (
                          <button
                            key={item.key}
                            onClick={() => selectContentItem(item)}
                            aria-pressed={isSelected}
                            className={`w-full rounded-[10px] border text-left ${
                              isSelected
                                ? 'border-brand bg-indigo-50/70 p-1.5 ring-1 ring-brand/20'
                                : 'flex min-h-[73px] items-center gap-2.5 border-line p-1.5 hover:border-indigo-300 hover:bg-paper'
                            }`}
                          >
                            {isSelected ? (
                              <>
                                <span className="relative block">
                                  <AvatarOrThumb
                                    src={item.thumbnailUrl}
                                    fallbackId={idx}
                                    className="h-[105px] w-full rounded-md [&>img]:object-[center_60%]"
                                  />
                                  <span className="absolute left-2 top-2 grid size-6 place-items-center rounded-md bg-slate-950/65 text-white">
                                    <Icon name="play" size={12} />
                                  </span>
                                </span>
                                <span className="flex items-center justify-between gap-1 px-1 pb-0.5 pt-1">
                                  <span className="truncate font-bold tracking-[-.02em]">
                                    {item.title}
                                  </span>
                                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-brand text-white">
                                    <Icon name="check" size={12} />
                                  </span>
                                </span>
                                <span className="flex items-center justify-between gap-1 px-1 pb-0.5">
                                  <span className="flex items-center gap-1 text-muted">
                                    <Icon name="send" size={13} />
                                    {sent.toLocaleString()} sent
                                  </span>
                                  <Status on={active} />
                                </span>
                              </>
                            ) : (
                              <>
                                <AvatarOrThumb
                                  src={item.thumbnailUrl}
                                  fallbackId={idx}
                                  className="size-[53px] rounded-md"
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate font-semibold tracking-[-.02em]">
                                    {item.title}
                                  </span>
                                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                                    <span className="flex items-center gap-1 text-muted">
                                      <Icon name="send" size={12} />
                                      {sent.toLocaleString()}
                                    </span>
                                    <Status on={active} />
                                  </span>
                                </span>
                              </>
                            )}
                          </button>
                        )
                      })
                    )}
                    {!loadingWorkspace && !visibleContent.length && (
                      <div className="py-4 text-center text-muted">
                        <p>No Reels synced yet.</p>
                        {!primaryAccount && (
                          <button
                            className={`${button} mt-2 text-xs`}
                            onClick={() => navigate('Settings')}
                          >
                            Connect Instagram
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </section>

                <div className="min-w-0">
                  <Step icon="key" step="01 / Trigger" title="Trigger keywords">
                    <div className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-lg border border-line bg-paper px-2 py-1">
                      {draft.triggerKeywords.map((word) => (
                        <span
                          className="inline-flex items-center rounded-md bg-indigo-100 pl-2 font-bold text-indigo-800"
                          key={word}
                        >
                          {word}
                          <button
                            className="grid min-h-11 w-8 place-items-center rounded"
                            aria-label={`Remove ${word} keyword`}
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                triggerKeywords: prev.triggerKeywords.filter((w) => w !== word),
                              }))
                            }
                          >
                            <Icon name="close" size={13} />
                          </button>
                        </span>
                      ))}
                      <input
                        className="min-h-9 min-w-24 flex-1 rounded pl-1 placeholder:text-muted"
                        aria-label="Add a trigger keyword"
                        placeholder="Add keyword…"
                        value={keyword}
                        onChange={(e) => setKeyword(e.target.value)}
                        onBlur={addWord}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ',') {
                            e.preventDefault()
                            addWord()
                          }
                        }}
                      />
                    </div>
                    <div className="-mb-2 flex items-center justify-between gap-2">
                      <span className="font-medium text-muted">Trigger on any DM</span>
                      <Toggle
                        name="Trigger on any DM"
                        on={draft.matchAnyDm}
                        change={() =>
                          setDraft((prev) => ({ ...prev, matchAnyDm: !prev.matchAnyDm }))
                        }
                      />
                    </div>
                  </Step>
                  <Connector />
                  <Step icon="chat" step="02 / Message 1" title="Follow-gate intro">
                    <textarea
                      aria-label="Follow-gate intro message"
                      className="block min-h-[66px] w-full resize-y rounded-lg border border-line bg-paper px-3 py-2 leading-[1.45]"
                      value={draft.introMessage}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, introMessage: e.target.value }))
                      }
                      maxLength={500}
                    />
                  </Step>
                  <Connector />
                  <Step icon="shield" step="03 / Condition" title="Follow check">
                    <div className="-my-2 flex items-center justify-between gap-2">
                      <span className="font-medium">Require follow before sending</span>
                      <Toggle
                        name="Require follow before sending"
                        on={draft.followGateEnabled}
                        change={() =>
                          setDraft((prev) => ({
                            ...prev,
                            followGateEnabled: !prev.followGateEnabled,
                          }))
                        }
                      />
                    </div>
                    {draft.followGateEnabled ? (
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        {[
                          {
                            name: 'If not following',
                            action: 'Do follow',
                            color: 'bg-amber-50 text-amber-900',
                            dot: 'bg-amber-500',
                            sim: false,
                          },
                          {
                            name: 'If following',
                            action: "I'm following",
                            color: 'bg-emerald-50 text-emerald-900',
                            dot: 'bg-emerald-500',
                            sim: true,
                          },
                        ].map((rule) => (
                          <button
                            key={rule.name}
                            aria-pressed={sim === rule.sim}
                            onClick={() => setSim(rule.sim)}
                            className={`flex min-h-11 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg px-2 py-1 text-left ${rule.color}`}
                          >
                            <span className="flex items-center gap-1.5 text-[12px] font-bold">
                              <i className={`${dot} ${rule.dot}`} />
                              {rule.name}
                            </span>
                            <span className="text-[12px] font-medium">
                              {rule.action} · Visit profile
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-muted">
                        Everyone who triggers this automation gets the asset.
                      </p>
                    )}
                  </Step>
                  <Connector />
                  <Step icon="gift" step="04 / Message 2" title="Instant asset delivery">
                    <div
                      className="flex items-center gap-2 rounded-lg border border-dashed border-indigo-200 bg-indigo-50/40 px-2"
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault()
                        void handleFileUpload(e.dataTransfer.files[0], true)
                      }}
                    >
                      <span className="grid size-7 shrink-0 place-items-center rounded-md bg-white text-brand">
                        <Icon name={assetIcon(selectedAsset)} size={16} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <select
                          className="block min-h-11 w-full rounded text-sm font-semibold"
                          aria-label="Select delivery asset"
                          value={draft.assetId}
                          onChange={(e) =>
                            setDraft((prev) => ({ ...prev, assetId: e.target.value }))
                          }
                        >
                          <option value="">Choose an asset</option>
                          {assets.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.title} · {formatFileSize(a.fileSize, a.type)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        className="grid size-11 shrink-0 place-items-center rounded-lg text-brand hover:bg-indigo-100"
                        onClick={() => openUpload(true)}
                        aria-label="Upload a PDF, video, image, or URL"
                        title="Upload asset"
                      >
                        <Icon name="upload" size={17} />
                      </button>
                    </div>
                    <textarea
                      aria-label="Final delivery message"
                      className="mt-2 block min-h-11 w-full resize-y rounded-lg border border-line bg-paper px-3 py-2 leading-[1.4]"
                      rows={1}
                      value={draft.deliveryMessage}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, deliveryMessage: e.target.value }))
                      }
                      maxLength={500}
                    />
                  </Step>
                </div>

                <section className={`${card} min-w-0 overflow-hidden md:col-span-2 xl:col-span-1`}>
                  <div className="p-3.5">
                    <div className="flex items-center gap-2">
                      <Icon name="phone" className="text-brand" />
                      <h2 className="text-base font-bold tracking-[-.025em]">Live DM preview</h2>
                      <span className="ml-auto flex shrink-0 items-center gap-1 rounded-full bg-indigo-50 px-2 py-1 text-[12px] font-bold text-brand">
                        <i className={`${dot} bg-brand`} /> Simulation
                      </span>
                    </div>
                    <p className="mt-1 text-muted">See what your audience will receive.</p>
                    <div
                      className="mt-3 flex items-stretch gap-1 rounded-lg bg-slate-100 p-1"
                      aria-label="Simulate follow status"
                    >
                      {[true, false].map((on) => (
                        <button
                          key={String(on)}
                          className={`min-h-11 flex-1 rounded-md px-1 text-sm font-semibold ${
                            sim === on
                              ? 'bg-white text-brand shadow-sm'
                              : 'text-muted hover:text-ink'
                          }`}
                          onClick={() => setSim(on)}
                          aria-pressed={sim === on}
                        >
                          {on ? 'Following' : 'Not following'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex justify-center border-y border-line bg-[#f1f3fc] bg-[radial-gradient(#cbd2e6_1px,transparent_1px)] bg-[size:13px_13px] px-3 py-4">
                    <div className="flex h-[450px] w-full max-w-[242px] flex-col overflow-hidden rounded-[30px] border-[5px] border-[#151b2b] bg-white shadow-[0_10px_24px_#18254726]">
                      <div className="relative flex h-7 shrink-0 items-center justify-between px-4 text-[12px] font-bold">
                        <span>9:41</span>
                        <span className="absolute left-1/2 top-1.5 h-[13px] w-[65px] -translate-x-1/2 rounded-full bg-[#151b2b]" />
                        <svg
                          aria-label="Full signal and battery"
                          width="29"
                          height="12"
                          viewBox="0 0 29 12"
                          fill="currentColor"
                        >
                          <path d="M0 10V7h2v3zm3 0V5h2v5zm3 0V3h2v7zm3 0V1h2v9z" />
                          <rect
                            x="15"
                            y="3"
                            width="12"
                            height="6"
                            rx="1"
                            fill="none"
                            stroke="currentColor"
                          />
                          <rect x="16.5" y="4.5" width="9" height="3" rx=".5" />
                          <path d="M28 4.5h1v3h-1z" />
                        </svg>
                      </div>
                      <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-line px-2">
                        <Icon name="back" size={16} />
                        <AvatarOrThumb
                          src={primaryAccount?.profilePicUrl}
                          fallbackId={3}
                          className="size-7 rounded-full ring-1 ring-pink-600 ring-offset-1"
                        />
                        <div className="min-w-0 flex-1 pl-0.5">
                          <p className="truncate font-bold leading-4">{creatorName}</p>
                          <p className="truncate text-[12px] text-muted">@{creatorHandle}</p>
                        </div>
                        <Icon name="call" size={14} />
                        <Icon name="video" size={15} />
                      </div>
                      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2.5 pb-2 pt-2">
                        <p className="text-center text-[12px] font-medium text-muted">
                          Today, 9:41 AM
                        </p>
                        <p className="ml-auto w-fit max-w-full rounded-xl rounded-br bg-[#7439d0] px-2.5 py-1 text-sm font-semibold break-words text-white">
                          {draft.matchAnyDm ? 'Hey!' : draft.triggerKeywords[0] || 'LINK'}
                        </p>
                        <div className="max-w-[96%] overflow-hidden rounded-xl rounded-tl bg-[#f1f2f5]">
                          <p className="px-2.5 py-2 text-sm leading-[1.23] break-words">
                            {formatPreviewIntro(draft.introMessage, creatorName, selectedAsset) ||
                              'Your intro message will appear here.'}
                          </p>
                          {draft.followGateEnabled && (
                            <>
                              <button
                                className="min-h-11 w-full border-t border-slate-300 px-2 font-bold text-[#5531aa] hover:bg-indigo-100 focus-visible:outline-offset-[-3px]"
                                onClick={() => {
                                  if (!sim) {
                                    window.open(profileUrl, '_blank', 'noopener,noreferrer')
                                  } else {
                                    notify('Follow confirmed in the simulation.')
                                  }
                                }}
                              >
                                {sim ? "I'm following" : 'Do follow'}
                              </button>
                              <a
                                href={profileUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="flex min-h-11 items-center justify-center gap-1 border-t border-slate-300 font-bold text-[#5531aa] hover:bg-indigo-100 focus-visible:outline-offset-[-3px]"
                              >
                                Visit profile <Icon name="external" size={12} />
                              </a>
                            </>
                          )}
                        </div>
                        {sim || !draft.followGateEnabled ? (
                          <div className="max-w-[96%] overflow-hidden rounded-xl rounded-tl bg-[#f1f2f5]">
                            <p className="px-2.5 py-2 text-sm leading-[1.23] break-words">
                              {draft.deliveryMessage || 'Your delivery message will appear here.'}
                            </p>
                            {selectedAsset && (
                              <a
                                href={selectedAsset.url}
                                target="_blank"
                                rel="noreferrer"
                                className="flex min-h-11 w-full items-center gap-1.5 border-t border-slate-300 px-2 text-left font-bold text-[#5531aa] hover:bg-indigo-100"
                              >
                                <Icon name={assetIcon(selectedAsset)} size={15} />
                                <span className="min-w-0 flex-1 truncate">
                                  {selectedAsset.type === 'PDF'
                                    ? 'Open PDF'
                                    : selectedAsset.type === 'VIDEO'
                                      ? 'Watch video'
                                      : selectedAsset.type === 'IMAGE'
                                        ? 'View image'
                                        : 'Open link'}
                                </span>
                                <Icon name="external" size={12} />
                              </a>
                            )}
                          </div>
                        ) : (
                          <p className="rounded-lg bg-amber-50 px-2 py-1.5 text-sm leading-tight text-amber-900">
                            Asset held until they follow.
                          </p>
                        )}
                      </div>
                      <div className="mx-2 mb-1 flex shrink-0 items-center gap-2 rounded-full border border-line px-1.5 py-1 text-muted">
                        <span className="grid size-5 place-items-center rounded-full bg-[#7439d0] text-white">
                          <Icon name="camera" size={12} />
                        </span>
                        <span className="flex-1 text-sm">Message…</span>
                        <Icon name="plus" size={15} />
                      </div>
                      <div className="mx-auto mb-1 h-1 w-[75px] shrink-0 rounded-full bg-ink" />
                    </div>
                  </div>
                  <p className="flex items-center justify-center gap-1.5 px-2 py-3 text-center text-muted">
                    <Icon name="help" size={15} /> Live preview synced with campaign editor
                  </p>
                </section>
              </div>
            </main>
            <footer className="sticky bottom-0 z-20 flex min-h-[68px] flex-wrap items-center justify-between gap-2 border-t border-line bg-white px-4 py-2 sm:px-6">
              <p className="flex items-center gap-2 text-muted">
                <Icon name="shield" size={16} className="text-brand" /> Connected to PostgreSQL
                backend.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  className={button}
                  disabled={savingCampaign}
                  onClick={() => void saveCampaign(false)}
                >
                  Save Draft
                </button>
                <button
                  aria-disabled={!ready}
                  disabled={savingCampaign}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-linear-to-r from-[#4f46e5] to-[#8734bb] px-4 font-bold text-white shadow-sm hover:brightness-95 aria-disabled:opacity-70"
                  onClick={() => void saveCampaign(true)}
                >
                  <Icon name="send" size={16} />
                  {savingCampaign ? 'Saving…' : 'Publish Automation'}
                </button>
              </div>
            </footer>
          </>
        ) : (
          <main className="px-4 py-7 sm:px-6">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className={`${label} mb-2 text-brand`}>Creator workspace</p>
                <h1 className="text-[34px] font-extrabold tracking-[-.055em]">
                  {page === 'Uploaded Assets'
                    ? 'Asset Library'
                    : page === 'Leads CRM'
                      ? 'Leads & Audience Activity'
                      : page === 'Dashboard'
                        ? 'Campaign Overview'
                        : page}
                </h1>
                <p className="mt-1 text-muted">
                  {page === 'Dashboard'
                    ? 'Track your Reel automations and see how your audience converts.'
                    : page === 'Uploaded Assets'
                      ? 'Manage the guides, videos, images, and links you deliver in DMs.'
                      : page === 'Leads CRM'
                        ? 'See who interacted with your Reels and what they received.'
                        : page === 'Live Inbox'
                          ? 'Review conversations from your Reel automations and reply directly.'
                          : 'Manage your creator workspace and Instagram connection.'}
                </p>
              </div>
              {page === 'Dashboard' && (
                <button
                  className={primary}
                  onClick={() => {
                    if (contentItems[0]) selectContentItem(contentItems[0])
                    navigate('Reel Campaigns')
                  }}
                >
                  <Icon name="plus" /> Create Reel Automation
                </button>
              )}
              {page === 'Uploaded Assets' && (
                <button className={primary} onClick={() => openUpload(false)}>
                  <Icon name="upload" /> Upload New Asset
                </button>
              )}
              {page === 'Leads CRM' && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    className={field}
                    aria-label="Search leads"
                    placeholder="Search username…"
                    value={leadSearch}
                    onChange={(e) => setLeadSearch(e.target.value)}
                  />
                  <select
                    className={field}
                    aria-label="Filter by follow status"
                    value={leadFollowingFilter}
                    onChange={(e) => setLeadFollowingFilter(e.target.value)}
                  >
                    <option value="">All follow statuses</option>
                    <option value="true">Following</option>
                    <option value="false">Pending Follow</option>
                  </select>
                  <select
                    className={field}
                    aria-label="Filter by delivery status"
                    value={leadDeliveredFilter}
                    onChange={(e) => setLeadDeliveredFilter(e.target.value)}
                  >
                    <option value="">All deliveries</option>
                    <option value="true">Asset Delivered</option>
                    <option value="false">Not Delivered</option>
                  </select>
                  <button className={button} onClick={() => void handleExportCsv()}>
                    <Icon name="download" size={16} /> Export CSV
                  </button>
                </div>
              )}
            </div>

            {page === 'Dashboard' && (
              <>
                <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {[
                    {
                      name: 'Total DMs Received',
                      value: kpis.totalDmsReceived.toLocaleString(),
                      icon: 'chat',
                    },
                    {
                      name: 'New Followers Gained',
                      value: kpis.newFollowersGained.toLocaleString(),
                      icon: 'users',
                    },
                    {
                      name: 'Assets Delivered',
                      value: kpis.assetsDelivered.toLocaleString(),
                      icon: 'gift',
                    },
                    {
                      name: 'Follow Conversion Rate',
                      value: `${kpis.followConversionRate.toFixed(1)}%`,
                      icon: 'shield',
                    },
                  ].map((metric) => (
                    <div className={`${card} p-4`} key={metric.name}>
                      <span className="mb-3 grid size-9 place-items-center rounded-lg bg-indigo-50 text-brand">
                        <Icon name={metric.icon} />
                      </span>
                      <p className="text-muted">{metric.name}</p>
                      <p className="mt-1 text-3xl font-extrabold tracking-tight">{metric.value}</p>
                    </div>
                  ))}
                </div>
                <section className={card}>
                  <div className="flex items-center justify-between gap-3 p-4">
                    <h2 className="text-base font-bold">Reel campaigns</h2>
                    <span className="text-muted">
                      {kpis.activeCampaigns} active · {kpis.totalCampaigns} total
                    </span>
                  </div>
                  <DataTable headers={['Reel', 'Trigger', 'Asset', 'Total sent', 'Live']}>
                    {campaigns.map((c, idx) => (
                      <tr key={c.id}>
                        <td>
                          <button
                            className="flex min-h-11 items-center gap-2 text-left font-semibold hover:text-brand"
                            onClick={() => {
                              const match = contentItems.find(
                                (item) => item.campaign?.id === c.id,
                              )
                              if (match) selectContentItem(match)
                              navigate('Reel Campaigns')
                            }}
                          >
                            <AvatarOrThumb
                              src={c.reelThumbnailUrl}
                              fallbackId={idx}
                              className="size-9 rounded-md"
                            />
                            {c.reelTitle}
                          </button>
                        </td>
                        <td>{c.matchAnyDm ? 'Any DM' : c.triggerKeywords.join(', ') || '—'}</td>
                        <td>
                          <span className="flex items-center gap-1.5">
                            <Icon name={assetIcon(c.asset)} size={16} />
                            {c.asset?.type || '—'}
                          </span>
                        </td>
                        <td>{c.sentCount.toLocaleString()}</td>
                        <td>
                          <Toggle
                            on={c.isActive}
                            change={() => void toggleCampaignLive(c)}
                            name={`Live automation for ${c.reelTitle}`}
                          />
                        </td>
                      </tr>
                    ))}
                    {!campaigns.length && (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-muted">
                          No campaigns yet. Create one in Reel Campaigns.
                        </td>
                      </tr>
                    )}
                  </DataTable>
                </section>
              </>
            )}

            {page === 'Uploaded Assets' && (
              <>
                <input
                  ref={reuploadInput}
                  hidden
                  type="file"
                  accept="application/pdf,video/*,image/*,.pdf,.mp4,.mov,.webm,.png,.jpg,.jpeg,.webp,.gif,.docx,.xlsx,.txt,.csv,.zip"
                  onChange={(e) => {
                    void handleReuploadFile(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {assets.map((item) => (
                    <article className={`${card} min-w-0 p-4`} key={item.id}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="grid size-10 place-items-center rounded-lg bg-indigo-50 text-brand">
                          <Icon name={assetIcon(item)} size={20} />
                        </span>
                        <div className="flex items-center gap-1.5">
                          {item.fileAvailable === false && (
                            <span className="rounded-full bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-900">
                              File missing · Re-upload
                            </span>
                          )}
                          <span className="rounded-full bg-slate-100 px-2 py-1 text-[12px] font-bold text-muted">
                            {item.type}
                          </span>
                        </div>
                      </div>
                      <h2 className="mt-4 break-words font-bold">{item.title}</h2>
                      <p className="mt-1 text-muted">
                        {formatFileSize(item.fileSize, item.type)} · {item._count?.campaigns ?? 0}{' '}
                        linked campaigns
                      </p>
                      <div className="mt-4 flex items-center gap-2">
                        {item.fileAvailable === false ? (
                          <button
                            type="button"
                            disabled={uploadingAsset}
                            className={`${primary} flex-1`}
                            onClick={() => {
                              reuploadAssetId.current = item.id
                              reuploadInput.current?.click()
                            }}
                          >
                            <Icon name="upload" size={15} /> Re-upload file
                          </button>
                        ) : (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noreferrer"
                            className={`${button} flex-1`}
                          >
                            Open asset <Icon name="external" size={15} />
                          </a>
                        )}
                        <button
                          type="button"
                          aria-label={`Delete ${item.title}`}
                          className={`${button} px-3 text-red-700 hover:bg-red-50`}
                          onClick={() => void handleDeleteAsset(item.id)}
                        >
                          <Icon name="trash" size={16} />
                        </button>
                      </div>
                    </article>
                  ))}
                  {!assets.length && (
                    <p className="text-muted">No assets uploaded yet. Click Upload New Asset above.</p>
                  )}
                </div>
              </>
            )}

            {page === 'Leads CRM' && (
              <section className={card}>
                <DataTable
                  headers={[
                    'Instagram username',
                    'Reel interacted with',
                    'Follow status',
                    'Asset delivered',
                    'Timestamp',
                  ]}
                >
                  {leads.map((lead) => (
                    <tr key={lead.id}>
                      <td className="font-bold">
                        {lead.username ? `@${lead.username}` : lead.igScopedId}
                      </td>
                      <td>{lead.campaignTitle || lead.source}</td>
                      <td>
                        <Status on={lead.isFollowing} yes="Following" no="Pending Follow" />
                      </td>
                      <td>{lead.assetDelivered ? 'Yes' : 'No'}</td>
                      <td>
                        {new Date(lead.lastInteractionAt).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </td>
                    </tr>
                  ))}
                  {!leadsLoading && !leads.length && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-muted">
                        No leads match your current filter.
                      </td>
                    </tr>
                  )}
                </DataTable>
              </section>
            )}

            {page === 'Live Inbox' && (
              <section className={`${card} grid md:grid-cols-[240px_1fr]`}>
                <div className="border-b border-line p-3 md:border-r md:border-b-0">
                  {leads.map((lead) => (
                    <button
                      className={`block min-h-11 w-full rounded-lg px-3 text-left font-semibold ${
                        selectedLeadId === lead.id ? 'bg-indigo-50 text-brand' : 'hover:bg-paper'
                      }`}
                      aria-pressed={selectedLeadId === lead.id}
                      key={lead.id}
                      onClick={() => {
                        setSelectedLeadId(lead.id)
                        setReply('')
                      }}
                    >
                      {lead.username ? `@${lead.username}` : lead.igScopedId}
                    </button>
                  ))}
                  {!leads.length && <p className="p-2 text-muted">No conversations yet.</p>}
                </div>
                <div className="min-w-0 p-4">
                  {selectedLeadId ? (
                    <>
                      <h2 className="font-bold">
                        {(() => {
                          const l = leads.find((item) => item.id === selectedLeadId)
                          return l?.username ? `@${l.username}` : l?.igScopedId || 'Lead'
                        })()}
                      </h2>
                      <div className="mt-4 space-y-2.5">
                        {inboxMessages.map((msg) => {
                          const text =
                            (msg.payload?.text as string | undefined) ||
                            (msg.payload?.payload as string | undefined) ||
                            msg.eventType
                          return (
                            <p
                              key={msg.id}
                              className={`w-fit max-w-full break-words rounded-xl px-3 py-2 ${
                                msg.direction === 'OUTGOING'
                                  ? 'ml-auto bg-indigo-50 text-ink'
                                  : 'bg-slate-100 text-ink'
                              }`}
                            >
                              {text}
                            </p>
                          )
                        })}
                        {!inboxMessages.length && (
                          <p className="text-muted">No messages logged for this lead yet.</p>
                        )}
                      </div>
                      <form className="mt-5 flex gap-2" onSubmit={handleSendReply}>
                        <input
                          className={`${field} flex-1`}
                          aria-label="Reply"
                          placeholder="Write a reply…"
                          value={reply}
                          onChange={(e) => setReply(e.target.value)}
                        />
                        <button className={primary} type="submit" disabled={sendingReply}>
                          {sendingReply ? 'Sending…' : 'Send'}
                        </button>
                      </form>
                    </>
                  ) : (
                    <p className="text-muted">Select a lead to view conversation history.</p>
                  )}
                </div>
              </section>
            )}

            {page === 'Settings' && (
              <div className="grid max-w-2xl gap-4">
                <section className={`${card} p-5`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-base font-bold">Instagram connections</h2>
                    <button
                      className={primary}
                      disabled={connectingIg}
                      onClick={() => void handleConnectInstagram()}
                    >
                      <Icon name="instagram" size={17} />
                      {connectingIg ? 'Redirecting…' : 'Connect Instagram Account'}
                    </button>
                  </div>

                  <div className="mt-4 space-y-3">
                    {accounts.map((acc) => (
                      <div
                        key={acc.id}
                        className="flex flex-wrap items-center gap-3 rounded-xl border border-line p-3"
                      >
                        <AvatarOrThumb
                          src={acc.profilePicUrl}
                          fallbackId={3}
                          className="size-12 rounded-full"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-bold">{acc.name || acc.username}</p>
                          <p className="truncate text-muted">@{acc.username}</p>
                        </div>
                        <Status
                          on={acc.isConnected}
                          yes="Connected · Live"
                          no="Disconnected"
                        />
                        {acc.isConnected && (
                          <div className="flex items-center gap-2">
                            <button
                              className={button}
                              disabled={syncingReels}
                              onClick={() => void handleSyncReels()}
                            >
                              <Icon name="refresh" size={15} /> Sync Reels
                            </button>
                            <button
                              className={`${button} text-red-700 hover:bg-red-50`}
                              onClick={() => void handleDisconnectAccount(acc.id)}
                            >
                              Disconnect
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                    {!accounts.length && (
                      <p className="rounded-lg bg-slate-50 px-3 py-3 text-muted">
                        No Instagram accounts connected yet. Click "Connect Instagram Account" to
                        authorize via Meta OAuth.
                      </p>
                    )}
                  </div>
                </section>

                <section className={`${card} p-5`}>
                  <h2 className="text-base font-bold">Account & Workspace</h2>
                  <p className="mt-2 text-muted">
                    Signed in as <strong className="text-ink">{user.name}</strong> ({user.email}) ·{' '}
                    {user.workspace?.name || 'Workspace'}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <a href={profileUrl} target="_blank" rel="noreferrer" className={button}>
                      Visit Instagram profile <Icon name="external" size={15} />
                    </a>
                    <button className={button} onClick={handleLogout}>
                      <Icon name="logout" size={16} /> Sign out
                    </button>
                  </div>
                </section>
              </div>
            )}
          </main>
        )}
      </div>

      <dialog
        ref={modal}
        aria-labelledby="asset-title"
        className="m-auto w-[min(440px,calc(100%_-_32px))] rounded-xl border border-line bg-white p-5 text-ink shadow-xl backdrop:bg-slate-950/40"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 id="asset-title" className="text-xl font-bold">
            Upload a deliverable
          </h2>
          <button
            aria-label="Close upload dialog"
            className="grid size-11 place-items-center rounded-lg hover:bg-paper"
            onClick={() => modal.current?.close()}
          >
            <Icon name="close" />
          </button>
        </div>
        <input
          ref={fileInput}
          hidden
          type="file"
          accept="application/pdf,video/*,image/*,.pdf,.mp4,.mov,.webm,.png,.jpg,.jpeg,.webp,.gif,.docx,.xlsx,.txt,.csv,.zip"
          onChange={(e) => {
            void handleFileUpload(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <button
          autoFocus
          disabled={uploadingAsset}
          className="flex min-h-24 w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-indigo-300 bg-indigo-50/60 px-3 text-brand"
          onClick={() => fileInput.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            void handleFileUpload(e.dataTransfer.files[0])
          }}
        >
          <Icon name="upload" />
          <strong>{uploadingAsset ? 'Uploading…' : 'Choose a file or drag it here'}</strong>
          <span className="text-muted">PDFs, videos, and images</span>
        </button>
        <form className="mt-4 grid gap-2" onSubmit={handleAddUrl}>
          <h3 className="font-bold">Or add a product or video URL</h3>
          <input
            className={field}
            placeholder="Asset name (optional)"
            aria-label="Asset name"
            value={assetName}
            onChange={(e) => setAssetName(e.target.value)}
          />
          <input
            className={field}
            type="url"
            required
            placeholder="https://…"
            aria-label="Asset URL"
            value={assetUrl}
            onChange={(e) => setAssetUrl(e.target.value)}
          />
          <button className={primary} type="submit" disabled={uploadingAsset}>
            {uploadingAsset ? 'Saving…' : 'Add link'}
          </button>
        </form>
        {uploadError && (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-red-900">
            {uploadError}
          </p>
        )}
      </dialog>

      <div
        aria-live="polite"
        className="pointer-events-none fixed right-4 bottom-[82px] z-[60] max-w-[calc(100%-32px)]"
      >
        {toast && <div className="rounded-lg bg-ink px-4 py-3 text-white shadow-lg">{toast}</div>}
      </div>
    </div>
  )
}

function DataTable({ headers, children }: { headers: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Data table">
      <table className="w-full min-w-[650px] border-collapse text-left [&_td]:border-t [&_td]:border-line [&_td]:px-4 [&_td]:py-2 [&_th]:bg-slate-50 [&_th]:px-4 [&_th]:py-3 [&_th]:font-semibold [&_th]:text-muted">
        <thead>
          <tr>
            {headers.map((name) => (
              <th scope="col" key={name}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

export default App
