export type ClientStatus = "ACTIVO" | "PENDIENTE_DGII" | "INACTIVO";

export interface SecretQA {
  question: string;
  answer: string;
}

export interface Partner {
  name: string;
  role: string;
  cedula: string;
  phone: string;
}

export type AccessFieldKind = "text" | "secret" | "email" | "phone" | "url";

export interface AccessField {
  key: string;
  label: string;
  kind: AccessFieldKind;
  required: boolean;
}

export interface AccessType {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  url: string;
  host: string;
  group: "credenciales" | "consulta";
  fields: AccessField[];
  sortOrder: number;
  builtin: boolean;
  active: boolean;
}

export interface Credentials {
  dgii: { password: string; email: string };
  tss: { password: string; cedula: string; phone: string; qa: SecretQA[] };
  sisalril: { user: string; password: string };
  sirla: { password: string; email: string };
  idoppril: { user: string; password: string };
  mipyme: { user: string; password: string };
  erp: { user: string; password: string };
  libro: { user: string; password: string };
  certificado: { password: string };
  facturador: { password: string };
  card: { type: string; user: string; password: string; matrix: Record<string, string>; serial: string; codes: Record<string, string>; sourceAttachmentId: string | null };
  custom?: Record<string, Record<string, string>>;
}

export type LocalAdminLookup =
  | { state: "found"; localAdmin: string }
  | { state: "not_found" }
  | { state: "no_local_admin" }
  | { state: "unavailable" };

export type AttachmentKind = "contrato" | "fachada" | "propuesta" | "tarjeta" | "anexo" | "otro";

export interface Attachment {
  id: string;
  kind: AttachmentKind;
  label?: string;
  name: string;
  description: string;
  mime: string;
  size: number;
  storedName: string;
}

export interface CertificateFile {
  name: string;
  size: number;
  storedName: string;
  uploadedAt: string;
}

export type CertificateInfo = Pick<CertificateFile, "name" | "size" | "uploadedAt">;

export interface Company {
  activity: string;
  localAdmin: string;
  address: string;
  branches: string[];
  phones: string[];
  emails: string[];
  website: string;
  representativeCedula: string;
  partners: Partner[];
}

export interface ClientRecord {
  id: string;
  rnc: string;
  name: string;
  status: ClientStatus;
  company: Company;
  credentials: Credentials;
  attachments: Attachment[];
  certificateFile: CertificateFile | null;
  lastOpenedAt: string;
  createdAt: string;
}

export type ClientView = Omit<ClientRecord, "certificateFile"> & { certificateFile: CertificateInfo | null };

export type ClientInput = Omit<ClientRecord, "id" | "lastOpenedAt" | "createdAt" | "attachments" | "certificateFile">;

export interface ClientSummary {
  id: string;
  rnc: string;
  name: string;
  status: ClientStatus;
  company: Company;
  attachmentCount: number;
  hasMatrix: boolean;
  lastOpenedAt: string;
}

export interface MatrixEntry {
  id: string;
  name: string;
  rnc: string;
  matrix: Record<string, string>;
}

export interface RncRecord {
  id: string;
  name: string;
  activity: string;
  estado: string;
}

export type RncLookup = { state: "found"; record: RncRecord } | { state: "not_found" } | { state: "unavailable"; reason: "loading" | "not_loaded" };

export interface BackupOperationStatus {
  id: string;
  kind: "export" | "import";
  state: "preparing" | "ready" | "receiving" | "validating" | "validated" | "applying" | "done" | "failed" | "cancelled" | "expired";
  phase: string;
  bytesDone: number;
  bytesTotal: number;
  error: string | null;
  size?: number;
  filename?: string;
  formatVersion?: number;
  appVersion?: string;
  schemaVersion?: number;
  relation?: "same" | "older";
  createdAt?: string;
  encrypted?: boolean;
  tables?: { clients?: number; users?: number };
  uploads?: { count: number; bytes: number };
  activeAdmins?: { email: string; name: string }[];
  importerMissing?: boolean;
  warnings?: { code: string; count: number }[];
  current?: { clients: number; users: number; uploads: number };
}

export interface BackupRestoreResult {
  restored: { clients: number; users: number; uploads: number };
  safetyCopy: string;
  loginRequired: true;
}

export interface SafetyCopyInfo {
  name: string;
  createdAt: string;
  bytes: number;
}

export type UserRole = "admin" | "accountant";

export interface Permissions {
  createClients: boolean;
  editClients: boolean;
  deleteClients: boolean;
  viewCredentials: boolean;
  manageFiles: boolean;
  deleteFiles: boolean;
}

export const ALL_PERMISSIONS: Permissions = { createClients: true, editClients: true, deleteClients: true, viewCredentials: true, manageFiles: true, deleteFiles: true };

export const DEFAULT_PERMISSIONS: Permissions = { createClients: true, editClients: true, deleteClients: false, viewCredentials: true, manageFiles: true, deleteFiles: false };

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  active: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  allClients: boolean;
  permissions: Permissions;
}

export interface UserDetail extends SessionUser {
  clientIds: string[];
}

export interface StorageStatus {
  required: boolean;
  persistent: boolean;
}

export interface AuditEntry {
  id: number;
  at: string;
  userEmail: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  detail: string | null;
}

export const KIND_LABELS: Record<AttachmentKind, string> = {
  contrato: "Contrato firmado",
  fachada: "Fachada / establecimiento",
  propuesta: "Propuesta comercial",
  tarjeta: "Tarjeta de coordenadas DGII",
  anexo: "Anexo adicional",
  otro: "Otro / personalizado",
};

export const KIND_META: Record<AttachmentKind, { title: string; badge: string }> = {
  contrato: { title: "Contrato de Servicios", badge: "Firmado" },
  fachada: { title: "Fachada del Local", badge: "Verificado" },
  propuesta: { title: "Propuesta Comercial", badge: "Aprobada" },
  tarjeta: { title: "Tarjeta Códigos DGII", badge: "Confidencial" },
  anexo: { title: "Anexo Adicional", badge: "Cargado" },
  otro: { title: "Documento", badge: "Cargado" },
};

export type ObligationId = "DGII" | "TSS" | "INFOTEP";

export type ComplianceStoredStatus = "PENDIENTE" | "ENVIADO" | "NO_APLICA";

export type ComplianceDisplayStatus = ComplianceStoredStatus | "VENCIDO";

export interface ComplianceCell {
  status: ComplianceDisplayStatus;
  dueDate: string;
  sentAt: string | null;
  markedByEmail: string | null;
  reference: string | null;
  note: string | null;
  updatedAt: string | null;
}

export type ComplianceCells = Record<ObligationId, ComplianceCell>;

export interface ComplianceBoardRow {
  clientId: string;
  name: string;
  rnc: string;
  cells: ComplianceCells;
}

export interface ComplianceSummary {
  clients: number;
  done: number;
  pending: number;
  overdue: number;
  notApplicable: number;
}

export interface ComplianceBoard {
  period: string;
  today: string;
  obligations: { id: ObligationId; label: string; dueDate: string }[];
  rows: ComplianceBoardRow[];
  summary: ComplianceSummary;
}

export interface ClientComplianceHistory {
  today: string;
  periods: { period: string; cells: ComplianceCells }[];
}

export interface ComplianceMessage {
  period: string;
  message: string;
  whatsapp: { label: string; url: string }[];
  email: { address: string; url: string }[];
  skippedPhones: number;
}

export interface ComplianceWriteInput {
  period: string;
  obligation: ObligationId;
  status: ComplianceStoredStatus;
  sentAt?: string;
  reference?: string;
  note?: string;
}

export interface ComplianceCellResult extends ComplianceCell {
  period: string;
  obligation: ObligationId;
}

export function emptyClientInput(): ClientInput {
  return {
    rnc: "",
    name: "",
    status: "ACTIVO",
    company: { activity: "", localAdmin: "", address: "", branches: [], phones: [], emails: [], website: "", representativeCedula: "", partners: [] },
    credentials: {
      dgii: { password: "", email: "" },
      tss: {
        password: "",
        cedula: "",
        phone: "",
        qa: [
          { question: "", answer: "" },
          { question: "", answer: "" },
          { question: "", answer: "" },
        ],
      },
      sisalril: { user: "", password: "" },
      sirla: { password: "", email: "" },
      idoppril: { user: "", password: "" },
      mipyme: { user: "", password: "" },
      erp: { user: "", password: "" },
      libro: { user: "", password: "" },
      certificado: { password: "" },
      facturador: { password: "" },
      card: { type: "Matriz 5x5 Coordenadas", user: "", password: "", matrix: {}, serial: "", codes: {}, sourceAttachmentId: null },
      custom: {},
    },
  };
}

export interface AccessTypeInput {
  slug?: string;
  name?: string;
  shortName?: string;
  url?: string;
  group?: AccessType["group"];
  fields?: AccessField[];
  sortOrder?: number;
  active?: boolean;
  confirm?: boolean;
  confirmToken?: string;
  dryRun?: boolean;
}

export interface AccessTypeChange {
  field: string;
  from: string;
  to: string;
  masked?: boolean;
  changed?: boolean;
}

export interface AccessTypePreview {
  applied: false;
  changes: AccessTypeChange[];
  confirmToken: string | null;
  expiresAt: string | null;
}

export type AccessTypeUpdateResult = AccessType | AccessTypePreview;
