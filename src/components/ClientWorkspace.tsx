"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Building2, CalendarCheck, ClipboardList, FolderOpen, Globe, KeyRound } from "lucide-react";
import { ApiClient } from "@/lib/apiClient";
import { buildPlainText } from "@/lib/exportText";
import { getPortal } from "@/lib/portals";
import { isDraftDirty } from "@/lib/draftState";
import { cleanRnc } from "@/lib/rnc";
import { nextMipymePrefill } from "@/lib/mipymePrefill";
import { recordRecentClient } from "@/lib/searchSuggestions";
import { emptyClientInput, type Attachment, type CertificateInfo, type ClientInput, type ClientView } from "@/lib/types";
import { StatusBadge } from "./ClientTable";
import { CopyButton } from "./CopyButton";
import { HeaderSearch } from "./HeaderSearch";
import { Logo } from "./Logo";
import { AccessTab } from "./tabs/AccessTab";
import { AttachmentsTab } from "./tabs/AttachmentsTab";
import { CompanyTab } from "./tabs/CompanyTab";
import { ComplianceTab } from "./tabs/ComplianceTab";
import { useToast } from "./Toast";
import { useMe } from "./useMe";

type Tab = "empresa" | "accesos" | "imagenes" | "cumplimiento";

function withAppliedMipymePrefill(baseline: ClientInput, handledRnc: string | null): ClientInput {
  if (handledRnc === null || handledRnc !== cleanRnc(baseline.rnc)) return baseline;
  const { user } = nextMipymePrefill({ rnc: baseline.rnc, user: baseline.credentials.mipyme.user, handledRnc: null });
  return { ...baseline, credentials: { ...baseline.credentials, mipyme: { ...baseline.credentials.mipyme, user } } };
}

function toInput(record: ClientView): ClientInput {
  const { rnc, name, status, company, credentials } = record;
  return { rnc, name, status, company, credentials };
}

export function ClientWorkspace({ id }: { id?: string }) {
  const router = useRouter();
  const { copy, notify } = useToast();
  const me = useMe();
  const perms = me?.permissions;
  const [selectedTab, setTab] = useState<Tab>(id ? "accesos" : "empresa");
  const tab: Tab = selectedTab === "accesos" && perms && !perms.viewCredentials ? "empresa" : selectedTab;
  const [draft, setDraft] = useState<ClientInput>(emptyClientInput());
  const baselineRef = useRef<ClientInput>(emptyClientInput());
  const mipymeHandledRef = useRef<string | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [certificate, setCertificate] = useState<CertificateInfo | null>(null);
  const [loading, setLoading] = useState(Boolean(id));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id) return;
    ApiClient.getClient(id, true)
      .then((record) => {
        const loaded = toInput(record);
        baselineRef.current = loaded;
        setDraft(loaded);
        setAttachments(record.attachments);
        setCertificate(record.certificateFile);
        recordRecentClient(id);
      })
      .catch((e) => {
        console.error("client load failed", e);
        setError(e instanceof Error ? e.message : "Servicio no disponible");
      })
      .finally(() => setLoading(false));
  }, [id]);

  async function save(): Promise<void> {
    if (saving) return;
    setError("");
    setSaving(true);
    try {
      if (id) {
        await ApiClient.updateClient(id, draft);
        baselineRef.current = draft;
        notify("Cambios guardados");
      } else {
        const created = await ApiClient.createClient(draft);
        baselineRef.current = draft;
        router.push(`/clients/${created.id}`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar");
    } finally {
      setSaving(false);
    }
  }

  function confirmLeave(): boolean {
    if (!isDraftDirty(withAppliedMipymePrefill(baselineRef.current, mipymeHandledRef.current), draft)) return true;
    return window.confirm("Hay cambios sin guardar en este expediente. ¿Salir sin guardar?");
  }

  async function remove(): Promise<void> {
    if (!id || !window.confirm(`¿Eliminar el expediente de ${draft.name}? Esta acción no se puede deshacer.`)) return;
    try {
      await ApiClient.deleteClient(id);
      router.push("/clients");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo eliminar");
    }
  }

  const allTabs: { key: Tab; label: string; icon: typeof Building2 }[] = [
    { key: "empresa", label: "DATOS DE LA EMPRESA", icon: Building2 },
    { key: "accesos", label: "ACCESOS Y PORTALES", icon: KeyRound },
    { key: "imagenes", label: tab === "imagenes" ? "IMÁGENES Y ANEXOS" : "IMÁGENES Y ANEXOS (CONTRATOS, TARJETA...)", icon: FolderOpen },
    { key: "cumplimiento", label: "CUMPLIMIENTO", icon: CalendarCheck },
  ];
  const tabs = allTabs.filter((t) => t.key !== "accesos" || !perms || perms.viewCredentials);
  const hasUnsavedChanges = (): boolean => isDraftDirty(withAppliedMipymePrefill(baselineRef.current, mipymeHandledRef.current), draft);
  const canSave = perms ? (id ? perms.editClients : perms.createClients) : false;

  const subtitle =
    tab === "empresa"
      ? "Ficha Maestra del Contribuyente • Expediente Registrado en AccountAI"
      : tab === "imagenes"
        ? "Galería de Imágenes, Contratos y Documentos Oficiales Anexos"
        : tab === "cumplimiento"
          ? "Cumplimiento mensual de DGII, TSS e INFOTEP"
          : `${draft.company.activity ? `Actividad: ${draft.company.activity}` : "Accesos y portales fiscales"}${draft.company.localAdmin ? ` • Adm. Local: ${draft.company.localAdmin} (DGII)` : ""}`;

  if (loading) {
    return (
      <p role="status" className="p-6 text-muted">
        Cargando expediente...
      </p>
    );
  }

  return (
    <>
      <div className="border-b border-line bg-card print:hidden">
        <div className="mx-auto max-w-[1440px] px-4 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3 py-3 lg:h-[72px] lg:flex-nowrap lg:py-0">
            <Link href="/" aria-label="Volver al inicio">
              <Logo />
            </Link>
            <HeaderSearch confirmLeave={confirmLeave} />
            <div className="flex flex-wrap items-center gap-5">
              {tab === "accesos" && <StatusBadge status={draft.status} large />}
              {canSave && (
                <button className="btn-primary" disabled={saving} onClick={() => void save()}>
                  {saving ? "Guardando…" : id ? "Guardar Cambios" : "Crear Cliente"}
                </button>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-4 pt-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h1 className="text-[22px] font-bold">{draft.name || "Nuevo cliente"}</h1>
                  {draft.rnc && (
                    <span className="folio" data-testid="client-rnc">
                      <span className="text-xs text-muted">RNC:</span>
                      <span className="font-mono text-[13px] font-semibold">{draft.rnc}</span>
                      <CopyButton value={cleanRnc(draft.rnc)} label="Copiar RNC" />
                    </span>
                  )}
                </div>
                <p className="text-[13px] text-muted">{subtitle}</p>
              </div>
              {tab === "accesos" && (
                <div className="flex gap-3">
                  <button className="btn-secondary" onClick={() => void copy(buildPlainText(draft, certificate?.name ?? null))}>
                    <ClipboardList size={12} /> Copiar Ficha
                  </button>
                  <a className="btn-secondary text-brand-light" href={getPortal("dgii").url} target="_blank" rel="noopener noreferrer">
                    <Globe size={12} /> Abrir OFV DGII
                  </a>
                </div>
              )}
            </div>
            <nav className="flex gap-6 overflow-x-auto" role="tablist">
              {tabs.map((t) => (
                <button
                  key={t.key}
                  role="tab"
                  aria-selected={tab === t.key}
                  onClick={() => setTab(t.key)}
                  className={`flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-1 pb-3 pt-2.5 text-[13px] font-semibold transition-colors ${tab === t.key ? "border-brand text-brand-light" : "border-transparent text-muted hover:text-ink"}`}
                >
                  <t.icon size={14} /> {t.label}
                </button>
              ))}
            </nav>
          </div>
        </div>
      </div>
      <pre className="hidden whitespace-pre-wrap font-sans text-sm print:block">{buildPlainText(draft, certificate?.name ?? null)}</pre>
      <main className="mx-auto max-w-[1440px] px-4 py-6 lg:px-8 print:hidden">
        {error && (
          <p role="alert" className="mb-4 rounded-lg border border-bad/40 bg-bad/10 p-3 text-xs text-bad">
            {error}
          </p>
        )}
        {tab === "empresa" && (
          <CompanyTab
            draft={draft}
            setDraft={setDraft}
            clientId={id}
            canDelete={Boolean(perms?.deleteClients)}
            canViewCredentials={Boolean(perms?.viewCredentials)}
            hasUnsavedChanges={hasUnsavedChanges}
            onDelete={() => void remove()}
          />
        )}
        {tab === "accesos" && (
          <AccessTab
            draft={draft}
            setDraft={setDraft}
            attachments={attachments}
            clientId={id}
            certificate={certificate}
            onCertificateChange={setCertificate}
            canManageCertificate={Boolean(perms?.manageFiles && perms.viewCredentials)}
            canDeleteCertificate={Boolean(perms?.deleteFiles && perms.viewCredentials)}
            onOpenImages={() => setTab("imagenes")}
            canEditCard={Boolean(perms?.editClients)}
            mipymeHandledRef={mipymeHandledRef}
          />
        )}
        {tab === "cumplimiento" && <ComplianceTab clientId={id} clientName={draft.name} canEdit={Boolean(perms?.editClients)} />}
        {tab === "imagenes" &&
          (id ? (
            <AttachmentsTab
              clientId={id}
              attachments={attachments}
              setAttachments={setAttachments}
              canManage={Boolean(perms?.manageFiles)}
              canDelete={Boolean(perms?.deleteFiles)}
              canViewCredentials={Boolean(perms?.viewCredentials)}
            />
          ) : (
            <p className="text-muted">Guarde el cliente para adjuntar archivos.</p>
          ))}
      </main>
    </>
  );
}
