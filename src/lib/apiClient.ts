import type { CardDraft } from "./cardCodes";
import type { ExtractedCard } from "./cardExtraction";
import type {
  AccessType,
  AccessTypeInput,
  AccessTypeUpdateResult,
  Attachment,
  CertificateInfo,
  AttachmentKind,
  AuditEntry,
  StorageStatus,
  BackupOperationStatus,
  BackupRestoreResult,
  SafetyCopyInfo,
  ClientComplianceHistory,
  ClientInput,
  ClientView,
  ClientSummary,
  ComplianceBoard,
  ComplianceCellResult,
  ComplianceMessage,
  ComplianceWriteInput,
  MatrixEntry,
  LocalAdminLookup,
  RncLookup,
  Permissions,
  SessionUser,
  UserDetail,
  UserRole,
} from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export class ChunkConflictError extends ApiError {
  constructor(
    message: string,
    public received: number,
  ) {
    super(message, 409);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    if (response.status === 401 && typeof window !== "undefined" && !url.startsWith("/api/auth/login")) window.location.replace("/login");
    if (response.status === 403 && body.error === "Debe cambiar su contraseña" && typeof window !== "undefined") window.location.replace("/change-password");
    throw new ApiError(body.error ?? "Servicio no disponible", response.status, body as Record<string, unknown>);
  }
  return body;
}

async function uploadChunk(url: string, chunk: Blob, signal?: AbortSignal): Promise<{ received: number }> {
  const response = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: chunk, signal });
  const body = (await response.json().catch(() => ({}))) as { error?: string; received?: number };
  if (response.ok) return { received: Number(body.received ?? 0) };
  if (response.status === 401 && typeof window !== "undefined") window.location.replace("/login");
  if (response.status === 409 && typeof body.received === "number") throw new ChunkConflictError(body.error ?? "El fragmento no coincide", body.received);
  throw new ApiError(body.error ?? "Servicio no disponible", response.status);
}

async function download(url: string, fallbackName: string): Promise<{ blob: Blob; fileName: string }> {
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    if (response.status === 401 && typeof window !== "undefined") window.location.replace("/login");
    if (response.status === 403 && body.error === "Debe cambiar su contraseña" && typeof window !== "undefined") window.location.replace("/change-password");
    throw new ApiError(body.error ?? "Servicio no disponible", response.status);
  }
  const blob = await response.blob();
  const named = /filename="([^"\r\n]+)"/.exec(response.headers.get("Content-Disposition") ?? "");
  return { blob, fileName: named?.[1] ?? fallbackName };
}

const json = (method: string, data: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data),
});

export const ApiClient = {
  login: (user: string, password: string, remember: boolean) => request<SessionUser>("/api/auth/login", json("POST", { user, password, remember })),
  logout: () => request<{ ok: true }>("/api/auth/logout", { method: "POST" }),
  me: () => request<SessionUser>("/api/auth/me"),
  changePassword: (current: string, next: string) => request<{ ok: true }>("/api/auth/password", json("POST", { current, next })),
  listUsers: () => request<UserDetail[]>("/api/users"),
  createUser: (input: { email: string; name: string; role: UserRole; password: string; allClients?: boolean; permissions?: Partial<Permissions>; clientIds?: string[] }) =>
    request<SessionUser>("/api/users", json("POST", input)),
  updateUser: (id: string, input: { name?: string; email?: string; role?: UserRole; allClients?: boolean; permissions?: Partial<Permissions>; clientIds?: string[] }) =>
    request<SessionUser>(`/api/users/${id}`, json("PUT", input)),
  setUserActive: (id: string, active: boolean) => request<SessionUser>(`/api/users/${id}/active`, json("POST", { active })),
  resetUserPassword: (id: string) => request<{ temporaryPassword: string }>(`/api/users/${id}/reset-password`, { method: "POST" }),
  logoutUserEverywhere: (id: string) => request<{ ok: true }>(`/api/users/${id}/logout`, { method: "POST" }),
  listAccessTypes: () => request<{ accessTypes: AccessType[] }>("/api/access-types"),
  createAccessType: (input: AccessTypeInput) => request<AccessType>("/api/access-types", json("POST", input)),
  updateAccessType: (id: string, input: AccessTypeInput) => request<AccessTypeUpdateResult>(`/api/access-types/${id}`, json("PUT", input)),
  activateAccessType: (id: string) => request<AccessTypeUpdateResult>(`/api/access-types/${id}`, json("PUT", { active: true })),
  deactivateAccessType: (id: string) => request<{ ok: true }>(`/api/access-types/${id}`, { method: "DELETE" }),
  listAudit: () => request<AuditEntry[]>("/api/audit"),
  getStorageStatus: () => request<StorageStatus>("/api/storage"),
  listClients: () => request<ClientSummary[]>("/api/clients"),
  listMatrices: () => request<MatrixEntry[]>("/api/matrices"),
  getClient: (id: string, touch = false) => request<ClientView>(`/api/clients/${id}${touch ? "?touch=1" : ""}`),
  createClient: (input: ClientInput) => request<ClientView>("/api/clients", json("POST", input)),
  updateClient: (id: string, input: ClientInput) => request<ClientView>(`/api/clients/${id}`, json("PUT", input)),
  deleteClient: (id: string) => request<{ ok: true }>(`/api/clients/${id}`, { method: "DELETE" }),
  uploadFile: (id: string, file: File, kind: AttachmentKind, label?: string) => {
    const form = new FormData();
    form.append("file", file);
    form.append("kind", kind);
    if (label !== undefined) form.append("label", label);
    return request<Attachment>(`/api/clients/${id}/files`, { method: "POST", body: form });
  },
  uploadCertificate: (id: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<CertificateInfo>(`/api/clients/${id}/certificate`, { method: "POST", body: form });
  },
  clientPdfUrl: (id: string, includeAccess: boolean) => `/api/clients/${encodeURIComponent(id)}/pdf${includeAccess ? "?accesos=1" : ""}`,
  downloadClientPdf: (id: string, includeAccess: boolean) => download(ApiClient.clientPdfUrl(id, includeAccess), "ficha.pdf"),
  deleteCertificate: (id: string) => request<{ ok: true }>(`/api/clients/${id}/certificate`, { method: "DELETE" }),
  getComplianceBoard: (period?: string) => request<ComplianceBoard>(`/api/compliance${period ? `?period=${encodeURIComponent(period)}` : ""}`),
  getClientCompliance: (id: string, months?: number) => request<ClientComplianceHistory>(`/api/clients/${id}/compliance${months ? `?months=${months}` : ""}`),
  setComplianceCell: (id: string, input: ComplianceWriteInput) => request<ComplianceCellResult>(`/api/clients/${id}/compliance`, json("PUT", input)),
  getComplianceMessage: (id: string, period: string) => request<ComplianceMessage>(`/api/clients/${id}/compliance/message?period=${encodeURIComponent(period)}`),
  logComplianceSend: (id: string, period: string, channel: "whatsapp" | "email") => request<{ ok: true }>(`/api/clients/${id}/compliance/send`, json("POST", { period, channel })),
  getCardExtractionAvailability: (id: string) => request<{ extractionAvailable: boolean }>(`/api/clients/${id}/card`),
  extractCard: (id: string, replace = false) => request<ExtractedCard>(`/api/clients/${id}/card/extract`, replace ? json("POST", { replace: true }) : { method: "POST" }),
  startBackupExport: (password: string, passphrase?: string) =>
    request<{ operationId: string }>("/api/admin/backup/export", json("POST", passphrase ? { password, passphrase } : { password })),
  getBackupOperation: (id: string) => request<BackupOperationStatus>(`/api/admin/backup/operation?id=${encodeURIComponent(id)}`),
  backupExportFileUrl: (id: string) => `/api/admin/backup/export/file?id=${encodeURIComponent(id)}`,
  cancelBackupOperation: (id: string) => request<{ ok: true }>(`/api/admin/backup/operation?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
  startBackupImport: (password: string, size: number) =>
    request<{ operationId: string; chunkBytes: number; maxBytes: number }>("/api/admin/backup/import/start", json("POST", { password, size })),
  uploadBackupChunk: (id: string, offset: number, chunk: Blob, signal?: AbortSignal) =>
    uploadChunk(`/api/admin/backup/import/chunk?id=${encodeURIComponent(id)}&offset=${offset}`, chunk, signal),
  validateBackupImport: (operationId: string, passphrase?: string) =>
    request<{ operationId: string }>("/api/admin/backup/import/validate", json("POST", passphrase ? { operationId, passphrase } : { operationId })),
  applyBackupImport: (operationId: string, password: string, confirmation: string, acknowledgeAdminChange?: boolean) =>
    request<BackupRestoreResult>("/api/admin/backup/import/apply", json("POST", { operationId, password, confirmation, acknowledgeAdminChange })),
  listSafetyBackups: () => request<SafetyCopyInfo[]>("/api/admin/backup/safety"),
  lookupRnc: (id: string, signal?: AbortSignal) => request<RncLookup>(`/api/rnc/${encodeURIComponent(id)}`, { signal }),
  lookupLocalAdmin: (id: string, signal?: AbortSignal, options?: { refresh?: boolean }) =>
    request<LocalAdminLookup>(`/api/rnc/${encodeURIComponent(id)}/local-admin${options?.refresh ? "?refresh=1" : ""}`, { signal }),
  saveCard: (id: string, card: CardDraft) => request<CardDraft>(`/api/clients/${id}/card`, json("PUT", card)),
  renameFile: (id: string, attachmentId: string, label: string) =>
    request<Attachment>(`/api/clients/${id}/files?attachmentId=${encodeURIComponent(attachmentId)}`, json("PUT", { label })),
  deleteFile: (id: string, attachmentId: string) => request<{ ok: true }>(`/api/clients/${id}/files?attachmentId=${attachmentId}`, { method: "DELETE" }),
};
