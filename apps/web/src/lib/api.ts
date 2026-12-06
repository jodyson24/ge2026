import type {
  CheckinInput,
  CheckinResult,
  GalleryPage,
  MediaItem,
  MediaStatus,
  NotificationRow,
  PartyDetail,
  PatchPartyInput,
  PublicEventInfo,
  ResolveResult,
  RsvpInput,
  RsvpResult,
  StaffGuestRow,
  StaffSessionInfo,
  StaffSettings,
  SummaryMetrics,
  UploadResult,
  WalkinInput,
  WalkinResult,
} from '@ge2026/shared';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function readCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('Accept', 'application/json');
  const method = (init.method ?? 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrf = readCookie('ge_csrf');
    if (csrf) headers.set('x-csrf-token', csrf);
  }
  const response = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  const contentType = response.headers.get('content-type') ?? '';
  const payload = contentType.includes('application/json') ? await response.json() : null;
  if (!response.ok) {
    const body = payload as { error?: { code?: string; message?: string; details?: unknown } } | null;
    throw new ApiError(
      response.status,
      body?.error?.code ?? 'REQUEST_FAILED',
      body?.error?.message ?? 'Something went wrong. Please try again.',
      body?.error?.details,
    );
  }
  return payload as T;
}

function json(body: unknown): RequestInit {
  return { method: 'POST', body: JSON.stringify(body) };
}

export const api = {
  event: () => request<PublicEventInfo>('/api/v1/event'),
  rsvpValidate: (input: { email?: string; phone?: string }) =>
    request<{ allowance: number; maxRequest: number }>('/api/v1/rsvp/validate', json(input)),
  rsvp: (input: RsvpInput, idempotencyKey: string) =>
    request<RsvpResult>('/api/v1/rsvp', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  resendPass: (email: string) => request<{ ok: true }>('/api/v1/rsvp/resend', json({ email })),
  pass: (token: string) => request<import('@ge2026/shared').PassView>(`/api/v1/passes/${token}`),
  gallery: (params: { page?: number; album?: string; pageSize?: number } = {}) => {
    const query = new URLSearchParams();
    if (params.page) query.set('page', String(params.page));
    if (params.pageSize) query.set('pageSize', String(params.pageSize));
    if (params.album) query.set('album', params.album);
    return request<GalleryPage>(`/api/v1/gallery?${query.toString()}`);
  },
  albums: () => request<{ albums: string[] }>('/api/v1/gallery/albums'),
  reportMedia: (id: string, reason: string) =>
    request<{ ok: true }>(`/api/v1/gallery/media/${id}/report`, json({ reason })),
  uploadGallery: (
    form: FormData,
    onProgress: (percent: number) => void,
  ): Promise<UploadResult> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/v1/gallery/uploads');
      xhr.upload.addEventListener('progress', (event) => {
        if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
      });
      xhr.addEventListener('load', () => {
        let body: unknown = null;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          body = null;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(body as UploadResult);
        } else {
          const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
          reject(new ApiError(xhr.status, err?.code ?? 'UPLOAD_FAILED', err?.message ?? 'Upload failed.'));
        }
      });
      xhr.addEventListener('error', () =>
        reject(new ApiError(0, 'NETWORK', 'Network error during upload.')),
      );
      xhr.send(form);
    }),

  staff: {
    login: (username: string, password: string) =>
      request<StaffSessionInfo>('/api/v1/staff/session', json({ username, password })),
    session: () => request<StaffSessionInfo>('/api/v1/staff/session'),
    logout: () => request<void>('/api/v1/staff/session', { method: 'DELETE' }),
    summary: () => request<SummaryMetrics>('/api/v1/staff/summary'),
    search: (q: string) =>
      request<{ results: StaffGuestRow[] }>(`/api/v1/staff/search?q=${encodeURIComponent(q)}`),
    guests: (params: { q?: string; status?: string; page?: number; pageSize?: number }) => {
      const query = new URLSearchParams();
      if (params.q) query.set('q', params.q);
      if (params.status) query.set('status', params.status);
      query.set('page', String(params.page ?? 1));
      query.set('pageSize', String(params.pageSize ?? 50));
      return request<{ rows: StaffGuestRow[]; total: number; page: number; pageSize: number }>(
        `/api/v1/staff/guests?${query.toString()}`,
      );
    },
    guest: (id: string) => request<PartyDetail>(`/api/v1/staff/guests/${id}`),
    resolve: (token: string) =>
      request<ResolveResult>('/api/v1/staff/passes/resolve', json({ token })),
    checkin: (input: CheckinInput) =>
      request<CheckinResult>('/api/v1/staff/checkins', json(input)),
    reverse: (id: string, reason: string) =>
      request<PartyDetail>(`/api/v1/staff/checkins/${id}/reverse`, json({ reason })),
    recent: () =>
      request<{ items: unknown[] }>('/api/v1/staff/checkins/recent'),
    walkin: (input: WalkinInput) => request<WalkinResult>('/api/v1/staff/walkins', json(input)),
    patchParty: (id: string, patch: PatchPartyInput) =>
      request<{ party: PartyDetail; passUrl: string | null }>(
        `/api/v1/staff/rsvps/${id}`,
        { method: 'PATCH', body: JSON.stringify(patch) },
      ),
    media: (params: { status?: string; page?: number } = {}) => {
      const query = new URLSearchParams();
      if (params.status) query.set('status', params.status);
      query.set('page', String(params.page ?? 1));
      return request<GalleryPage>(`/api/v1/staff/media?${query.toString()}`);
    },
    mediaStatus: (id: string, status: MediaStatus) =>
      request<MediaItem>(`/api/v1/staff/media/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    mediaDelete: (id: string) =>
      request<void>(`/api/v1/staff/media/${id}`, { method: 'DELETE' }),
    settings: () => request<StaffSettings>('/api/v1/staff/settings'),
    saveSettings: (settings: Partial<StaffSettings>) =>
      request<StaffSettings>('/api/v1/staff/settings', {
        method: 'PATCH',
        body: JSON.stringify(settings),
      }),
    notifications: (status?: string) =>
      request<{ items: NotificationRow[] }>(
        `/api/v1/staff/notifications${status ? `?status=${encodeURIComponent(status)}` : ''}`,
      ),
    retryNotification: (id: string) =>
      request<{ ok: true }>(`/api/v1/staff/notifications/${id}/retry`, { method: 'POST' }),
    exportUrl: (type: 'guests' | 'attendance' | 'register') =>
      `/api/v1/staff/exports?type=${type}`,
    rotatePass: (partyId: string) =>
      request<{ passUrl: string }>(`/api/v1/staff/passes/${partyId}/rotate`, { method: 'POST' }),
    revokePass: (partyId: string) =>
      request<void>(`/api/v1/staff/passes/${partyId}/revoke`, { method: 'POST' }),
    resendPass: (partyId: string) =>
      request<{ ok: true }>(`/api/v1/staff/passes/${partyId}/resend`, { method: 'POST' }),
  },
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Please try again.';
}
