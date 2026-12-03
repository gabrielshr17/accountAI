"use client";

import { useEffect, useState, type Dispatch, type MutableRefObject, type ReactNode, type SetStateAction } from "react";
import { File, FileText, Image as ImageIcon } from "lucide-react";
import { CardCodesPanel } from "../CardCodesPanel";
import { CertificateRow } from "../CertificateRow";
import { CustomAccessCard } from "../CustomAccessCard";
import { PortalChip } from "../PortalChip";
import { SecretField } from "../SecretField";
import { ApiClient } from "@/lib/apiClient";
import { nextMipymePrefill } from "@/lib/mipymePrefill";
import { activeCustomTypes, isBuiltinVisible, resolveBuiltinPortal, type PortalId } from "@/lib/portals";
import { KIND_LABELS, type AccessType, type Attachment, type CertificateInfo, type ClientInput, type Credentials } from "@/lib/types";

interface Props {
  clientId?: string;
  certificate: CertificateInfo | null;
  onCertificateChange: (certificate: CertificateInfo | null) => void;
  canManageCertificate: boolean;
  canDeleteCertificate: boolean;
  onOpenImages: () => void;
  canEditCard: boolean;
  mipymeHandledRef: MutableRefObject<string | null>;
  draft: ClientInput;
  setDraft: Dispatch<SetStateAction<ClientInput>>;
  attachments: Attachment[];
}

function Card({ title, tag, portal, catalog, children }: { title: string; tag?: string; portal?: PortalId; catalog?: AccessType[]; children: ReactNode }) {
  return (
    <section className="panel @container mb-4 min-w-0 break-inside-avoid">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="section-bar">{title}</h2>
        {portal ? <PortalChip portal={resolveBuiltinPortal(portal, catalog ?? [])} /> : <span className="tag">{tag}</span>}
      </div>
      {children}
    </section>
  );
}

function Row({ children, gap = 16 }: { children: ReactNode; gap?: number }) {
  return (
    <div className="flex flex-col @md:flex-row" style={{ gap }}>
      {children}
    </div>
  );
}

export function AccessTab({
  draft,
  setDraft,
  attachments,
  clientId,
  certificate,
  onCertificateChange,
  canManageCertificate,
  canDeleteCertificate,
  onOpenImages,
  canEditCard,
  mipymeHandledRef,
}: Props) {
  const [catalog, setCatalog] = useState<AccessType[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalogFailed, setCatalogFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    ApiClient.listAccessTypes()
      .then((result) => {
        if (cancelled) return;
        setCatalog(result.accessTypes);
        setCatalogLoaded(true);
      })
      .catch((error: unknown) => {
        console.error("No se pudo cargar el catálogo de accesos", error);
        if (!cancelled) setCatalogFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const customTypes = activeCustomTypes(catalog);
  const visible = (id: PortalId): boolean => isBuiltinVisible(id, catalog, catalogLoaded);

  const c = draft.credentials;
  const set = <K extends keyof Credentials>(key: K, patch: Partial<Credentials[K]>) =>
    setDraft((d) => ({ ...d, credentials: { ...d.credentials, [key]: { ...d.credentials[key], ...patch } } }));

  useEffect(() => {
    const next = nextMipymePrefill({ rnc: draft.rnc, user: draft.credentials.mipyme.user, handledRnc: mipymeHandledRef.current });
    mipymeHandledRef.current = next.handledRnc;
    if (next.user !== draft.credentials.mipyme.user) {
      setDraft((d) => ({ ...d, credentials: { ...d.credentials, mipyme: { ...d.credentials.mipyme, user: next.user } } }));
    }
  }, [draft.rnc, draft.credentials.mipyme.user, setDraft, mipymeHandledRef]);

  const setQa = (i: number, patch: Partial<{ question: string; answer: string }>) => set("tss", { qa: c.tss.qa.map((q, j) => (j === i ? { ...q, ...patch } : q)) });

  return (
    <div className="flex flex-col gap-6">
      <div data-testid="access-cards" className="-mb-4 gap-4 md:columns-2">
        {visible("dgii") && (
          <Card title="DGII - Oficina Virtual (OFV)" portal="dgii" catalog={catalog}>
            <Row>
              <SecretField label="DGII Clave de Acceso" secret value={c.dgii.password} onChange={(v) => set("dgii", { password: v })} />
              <SecretField label="DGII Correo Registrado" value={c.dgii.email} onChange={(v) => set("dgii", { email: v })} />
            </Row>
          </Card>
        )}

        {visible("tss") && (
          <Card title="TSS - Tesorería de la Seguridad Social" portal="tss" catalog={catalog}>
            <Row>
              <SecretField label="TSS Clave de Acceso" secret value={c.tss.password} onChange={(v) => set("tss", { password: v })} />
              <SecretField label="TSS Cédula Representante" value={c.tss.cedula} onChange={(v) => set("tss", { cedula: v })} />
              <SecretField label="TSS Teléfono Registrado" value={c.tss.phone} onChange={(v) => set("tss", { phone: v })} />
            </Row>
            <div className="flex flex-col gap-2 rounded-md bg-panel px-3 py-2.5">
              <h3 className="text-[10px] font-bold text-brand-light">PREGUNTAS Y RESPUESTAS SECRETAS DE SEGURIDAD (TSS)</h3>
              {c.tss.qa.map((q, i) => (
                <Row key={i} gap={12}>
                  <SecretField label={`Pregunta ${i + 1}`} value={q.question} onChange={(v) => setQa(i, { question: v })} />
                  <SecretField label={`Respuesta ${i + 1}`} secret value={q.answer} onChange={(v) => setQa(i, { answer: v })} />
                </Row>
              ))}
            </div>
          </Card>
        )}

        {visible("sisalril") && (
          <Card title="SISALRIL - Superintendencia de Salud y Riesgos Laborales" portal="sisalril" catalog={catalog}>
            <Row>
              <SecretField label="SISALRIL Usuario" value={c.sisalril.user} onChange={(v) => set("sisalril", { user: v })} />
              <SecretField label="SISALRIL Contraseña" secret value={c.sisalril.password} onChange={(v) => set("sisalril", { password: v })} />
            </Row>
          </Card>
        )}

        {visible("sirla") && (
          <Card title="SIRLA (Min. Trabajo)" portal="sirla" catalog={catalog}>
            <Row>
              <SecretField label="Clave Acceso" secret value={c.sirla.password} onChange={(v) => set("sirla", { password: v })} />
              <SecretField label="Correo" value={c.sirla.email} onChange={(v) => set("sirla", { email: v })} />
            </Row>
          </Card>
        )}
        {visible("idoppril") && (
          <Card title="IDOPPRIL" portal="idoppril" catalog={catalog}>
            <Row>
              <SecretField label="Usuario" value={c.idoppril.user} onChange={(v) => set("idoppril", { user: v })} />
              <SecretField label="Contraseña" secret value={c.idoppril.password} onChange={(v) => set("idoppril", { password: v })} />
            </Row>
          </Card>
        )}

        {visible("mipyme") && (
          <Card title="MIPyME - Ventanilla Virtual" portal="mipyme" catalog={catalog}>
            <Row>
              <SecretField label="MIPyME Usuario" value={c.mipyme.user} onChange={(v) => set("mipyme", { user: v })} />
              <SecretField label="MIPyME Contraseña" secret value={c.mipyme.password} onChange={(v) => set("mipyme", { password: v })} />
            </Row>
          </Card>
        )}

        {catalogFailed && (
          <p role="status" className="panel mb-4 min-w-0 break-inside-avoid text-xs text-muted">
            Catálogo no disponible. Las demás credenciales siguen funcionando.
          </p>
        )}
        {customTypes.map((accessType) => (
          <CustomAccessCard
            key={accessType.id}
            accessType={accessType}
            custom={c.custom}
            onChange={(custom) => setDraft((d) => ({ ...d, credentials: { ...d.credentials, custom } }))}
          />
        ))}

        <Card title="ERP Facturación" tag="Interno">
          <Row>
            <SecretField label="ERP Usuario" value={c.erp.user} onChange={(v) => set("erp", { user: v })} />
            <SecretField label="ERP Contraseña" secret value={c.erp.password} onChange={(v) => set("erp", { password: v })} />
          </Row>
        </Card>
        <Card title="Libro de Ventas" tag="Ventas">
          <Row>
            <SecretField label="Usuario Libro" value={c.libro.user} onChange={(v) => set("libro", { user: v })} />
            <SecretField label="Contraseña" secret value={c.libro.password} onChange={(v) => set("libro", { password: v })} />
          </Row>
        </Card>
        <Card title="Certificado Digital" tag="Firma">
          <CertificateRow clientId={clientId} certificate={certificate} onChange={onCertificateChange} canManage={canManageCertificate} canDelete={canDeleteCertificate} />
          <SecretField label="Clave del Certificado Digital" secret value={c.certificado.password} onChange={(v) => set("certificado", { password: v })} />
        </Card>
        {visible("facturador") && (
          <Card title="Facturador Electrónico Gratuito" portal="facturador" catalog={catalog}>
            <SecretField label="Clave Facturador Electrónico Gratuito" secret value={c.facturador.password} onChange={(v) => set("facturador", { password: v })} />
          </Card>
        )}

        <Card title="Documentos e Imágenes Anexas" tag={`${attachments.length} Archivos`}>
          <ul className="flex flex-col gap-3">
            {attachments.map((a) => {
              const Icon = a.mime.startsWith("image/") ? ImageIcon : a.mime === "application/pdf" ? FileText : File;
              return (
                <li key={a.id} className="flex items-center justify-between gap-3 rounded-md bg-surface px-3 py-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Icon size={16} className="shrink-0" />
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <div className="truncate text-xs font-bold">{a.label ?? a.name}</div>
                      <div className="truncate text-[10px] text-muted">{a.label ? a.name : a.description || KIND_LABELS[a.kind]}</div>
                    </div>
                  </div>
                  <span className="shrink-0 rounded bg-okbg px-2 py-1 text-[10px] font-bold text-ok">✓ Cargado</span>
                </li>
              );
            })}
            {attachments.length === 0 && <li className="text-xs text-muted">Aún no hay archivos adjuntos.</li>}
          </ul>
        </Card>
      </div>
      <CardCodesPanel
        clientId={clientId}
        attachments={attachments}
        card={c.card}
        canEdit={canEditCard}
        onOpenImages={onOpenImages}
        onSaved={(saved) => set("card", { serial: saved.serial, codes: saved.codes })}
      />
    </div>
  );
}
