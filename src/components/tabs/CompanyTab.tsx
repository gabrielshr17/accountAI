"use client";

import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { Link2, MessageCircle, Phone, Plus, Smartphone, Trash2, TriangleAlert, X } from "lucide-react";
import { clearAutofilledLocalAdmin, localAdminPresentation, shouldFillLocalAdmin } from "@/lib/localAdminFill";
import { cleanRnc, validateRnc } from "@/lib/rnc";
import type { ClientInput, ClientStatus, Partner, RncRecord } from "@/lib/types";
import { PdfExport } from "../PdfExport";
import { useToast } from "../Toast";
import { useLocalAdminLookup, type LocalAdminLookupState } from "../useLocalAdminLookup";
import { useRncLookup, type RncLookupState } from "../useRncLookup";

interface Props {
  draft: ClientInput;
  setDraft: Dispatch<SetStateAction<ClientInput>>;
  clientId?: string;
  canDelete: boolean;
  canViewCredentials: boolean;
  hasUnsavedChanges: () => boolean;
  onDelete: () => void;
}

function Card({ title, tag, children }: { title: string; tag: string; children: ReactNode }) {
  return (
    <section className="panel min-w-0">
      <div className="flex items-center justify-between gap-2">
        <h2 className="section-bar">{title}</h2>
        <span className="tag">{tag}</span>
      </div>
      {children}
    </section>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-4 sm:flex-row [&>*]:flex-1">{children}</div>;
}

function Text({ label, value, onChange, extra }: { label: string; value: string; onChange: (v: string) => void; extra?: ReactNode }) {
  return (
    <div className="min-w-0">
      <label className="block min-w-0">
        <span className="label">{label}</span>
        <input className="field" value={value} onChange={(e) => onChange(e.target.value)} />
      </label>
      {extra}
    </div>
  );
}

function FromDgii({ note, offer, value, onUse }: { note: boolean; offer: boolean; value: string; onUse: () => void }) {
  return (
    <>
      {note && <span className="mt-1 block text-[11px] text-muted">Completado desde DGII</span>}
      {offer && (
        <button type="button" className="btn-secondary mt-1 min-h-11 max-w-full text-left lg:min-h-0" onClick={onUse}>
          Usar el de DGII: {value}
        </button>
      )}
    </>
  );
}

function LookupStatus({ lookup, retry }: { lookup: RncLookupState; retry: () => void }) {
  if (lookup.kind === "idle") return null;
  const unavailable = "Padrón DGII no disponible aún. Puede completar los datos manualmente.";
  return (
    <div role="status" className="mt-1 flex flex-col items-start gap-1 text-[11px] text-muted">
      {lookup.kind === "loading" && <span>Consultando padrón DGII...</span>}
      {lookup.kind === "not_found" && <span>No encontrado en el padrón de DGII. Puede continuar y guardar.</span>}
      {lookup.kind === "limited" && <span>{lookup.message}</span>}
      {lookup.kind === "unavailable" && <span>{lookup.reason === "failed" ? unavailable : `${unavailable} Se está cargando, vuelva a intentar en unos minutos.`}</span>}
      {lookup.kind === "unavailable" && lookup.reason !== "failed" && (
        <button type="button" className="btn-secondary min-h-11 lg:min-h-0" onClick={retry}>
          Reintentar
        </button>
      )}
      {lookup.kind === "found" && lookup.record.estado !== "ACTIVO" && (
        <span className="flex items-center gap-1 font-bold text-warn">
          <TriangleAlert size={12} aria-hidden="true" /> DGII indica estado: {lookup.record.estado}
        </span>
      )}
    </div>
  );
}

function LocalAdminStatus({ lookup, retry }: { lookup: LocalAdminLookupState; retry: () => void }) {
  if (lookup.kind === "loading") {
    return (
      <div role="status" className="mt-1 text-[11px] text-muted">
        Consultando Administración Local...
      </div>
    );
  }
  if (lookup.kind !== "unavailable" && lookup.kind !== "limited") return null;
  return (
    <div role="status" className="mt-1 flex flex-col items-start gap-1 text-[11px] text-muted">
      <span>No se pudo consultar la Administración Local en DGII. Puede escribirla a mano.</span>
      <button type="button" className="btn-secondary min-h-11 lg:min-h-0" onClick={retry}>
        Reintentar Administración Local
      </button>
    </div>
  );
}

function Joined({ label, items, sep, onChange }: { label: string; items: string[]; sep: string; onChange: (items: string[]) => void }) {
  return <Text label={label} value={items.join(sep)} onChange={(v) => onChange(v === "" ? [] : v.split(sep.trim()).map((s) => s.trimStart()))} />;
}

const MAX_RNC_INPUT_DIGITS = 20;

const phoneDigits = (value: string): string => value.replace(/\D/g, "");

export function CompanyTab({ draft, setDraft, clientId, canDelete, canViewCredentials, hasUnsavedChanges, onDelete }: Props) {
  const { copy } = useToast();
  const company = draft.company;
  const setCompany = (patch: Partial<typeof company>) => setDraft((d) => ({ ...d, company: { ...d.company, ...patch } }));
  const rncBad = draft.rnc.length > 0 && !validateRnc(draft.rnc);
  const [rncTouched, setRncTouched] = useState(false);
  const [autofilled, setAutofilled] = useState<{ name: string | null; activity: string | null }>({ name: null, activity: null });
  const fillFromRecord = (record: RncRecord): void => {
    const nameWasEmpty = draft.name.trim() === "";
    const activityWasEmpty = draft.company.activity.trim() === "";
    setDraft((d) => ({
      ...d,
      name: d.name.trim() === "" ? record.name : d.name,
      company: { ...d.company, activity: d.company.activity.trim() === "" ? record.activity : d.company.activity },
    }));
    setAutofilled({ name: nameWasEmpty ? record.name : null, activity: activityWasEmpty ? record.activity : null });
  };
  const [localAdminAutofilled, setLocalAdminAutofilled] = useState<string | null>(null);
  const fillLocalAdminFromLookup = (localAdmin: string): void => {
    if (!shouldFillLocalAdmin(draft.company.localAdmin)) return;
    setDraft((d) => ({ ...d, company: { ...d.company, localAdmin: shouldFillLocalAdmin(d.company.localAdmin) ? localAdmin : d.company.localAdmin } }));
    setLocalAdminAutofilled(localAdmin);
  };
  const fillLocalAdmin = (localAdmin: string): void => {
    setCompany({ localAdmin });
    setLocalAdminAutofilled(localAdmin);
  };
  const fillName = (record: RncRecord): void => {
    setDraft((d) => ({ ...d, name: record.name }));
    setAutofilled((a) => ({ ...a, name: record.name }));
  };
  const fillActivity = (record: RncRecord): void => {
    setCompany({ activity: record.activity });
    setAutofilled((a) => ({ ...a, activity: record.activity }));
  };
  const { state: lookup, retry } = useRncLookup({ rnc: draft.rnc, active: rncTouched, onFound: fillFromRecord });
  const { state: localAdminLookup, retry: retryLocalAdmin } = useLocalAdminLookup({ rnc: draft.rnc, active: rncTouched, onFound: fillLocalAdminFromLookup });
  const dgiiLocalAdmin = localAdminLookup.kind === "found" ? localAdminLookup.localAdmin : null;
  const localAdminView = localAdminPresentation({ current: company.localAdmin, autofilled: localAdminAutofilled, dgii: dgiiLocalAdmin });
  const found = lookup.kind === "found" ? lookup.record : null;
  const verified = found !== null && found.id === draft.rnc;
  const nameNote = found !== null && autofilled.name !== null && draft.name === autofilled.name;
  const activityNote = found !== null && autofilled.activity !== null && company.activity === autofilled.activity && company.activity !== "";
  const offerName = found !== null && !nameNote && draft.name.trim() !== "" && draft.name !== found.name;
  const offerActivity = found !== null && !activityNote && company.activity.trim() !== "" && company.activity !== found.activity && found.activity !== "";
  const setPartner = (i: number, patch: Partial<Partner>) => setCompany({ partners: company.partners.map((p, j) => (j === i ? { ...p, ...patch } : p)) });

  return (
    <div className="grid gap-6 lg:grid-cols-[840fr_510fr]">
      <div className="flex min-w-0 flex-col gap-4">
        <Card title="Identificación Fiscal y Registro" tag={verified ? "DGII Verificado" : "RNC sin validar"}>
          <Row>
            <div className="min-w-0">
              <label className="block min-w-0">
                <span className="label">RNC del Contribuyente</span>
                <input
                  className={`field ${rncBad ? "!border-bad" : ""}`}
                  value={draft.rnc}
                  onChange={(e) => {
                    setRncTouched(true);
                    const next = cleanRnc(e.target.value).slice(0, MAX_RNC_INPUT_DIGITS);
                    if (next === draft.rnc) return;
                    setDraft((d) => ({
                      ...d,
                      rnc: next,
                      name: autofilled.name !== null && d.name === autofilled.name ? "" : d.name,
                      company: {
                        ...d.company,
                        activity: autofilled.activity !== null && d.company.activity === autofilled.activity ? "" : d.company.activity,
                        localAdmin: clearAutofilledLocalAdmin(d.company.localAdmin, localAdminAutofilled),
                      },
                    }));
                    setAutofilled({ name: null, activity: null });
                    setLocalAdminAutofilled(null);
                  }}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="9 u 11 dígitos"
                />
                {rncBad && (
                  <span role="alert" className="mt-1 block text-[11px] text-bad">
                    RNC inválido: debe tener 9 dígitos (empresa) u 11 (cédula)
                  </span>
                )}
              </label>
              <LookupStatus lookup={lookup} retry={retry} />
            </div>
            <Text
              label="Razón Social Oficial"
              value={draft.name}
              onChange={(v) => setDraft((d) => ({ ...d, name: v }))}
              extra={<FromDgii note={nameNote} offer={offerName} value={found?.name ?? ""} onUse={() => found && fillName(found)} />}
            />
          </Row>
          <Row>
            <Text
              label="Actividad Económica Principal"
              value={company.activity}
              onChange={(v) => setCompany({ activity: v })}
              extra={<FromDgii note={activityNote} offer={offerActivity} value={found?.activity ?? ""} onUse={() => found && fillActivity(found)} />}
            />
            <Text
              label="Administración Local DGII"
              value={company.localAdmin}
              onChange={(v) => setCompany({ localAdmin: v })}
              extra={
                <>
                  <LocalAdminStatus lookup={localAdminLookup} retry={retryLocalAdmin} />
                  <FromDgii note={localAdminView.note} offer={localAdminView.offer} value={dgiiLocalAdmin ?? ""} onUse={() => dgiiLocalAdmin !== null && fillLocalAdmin(dgiiLocalAdmin)} />
                </>
              }
            />
          </Row>
          <Row>
            <Text label="Cédula Representante" value={company.representativeCedula} onChange={(v) => setCompany({ representativeCedula: v })} />
            <label className="block">
              <span className="label">Estado</span>
              <select className="field" value={draft.status} onChange={(e) => setDraft((d) => ({ ...d, status: e.target.value as ClientStatus }))}>
                <option value="ACTIVO">Activo</option>
                <option value="PENDIENTE_DGII">Pendiente DGII</option>
                <option value="INACTIVO">Inactivo</option>
              </select>
            </label>
          </Row>
        </Card>

        <Card title="Ubicación, Sucursales y Canales de Contacto" tag="Operaciones">
          <Text label="Dirección Principal del Establecimiento" value={company.address} onChange={(v) => setCompany({ address: v })} />
          <Joined label="Sucursales Registradas" items={company.branches} sep=" • " onChange={(branches) => setCompany({ branches })} />
          <Row>
            <Joined label="Teléfonos de la Empresa" items={company.phones} sep=" / " onChange={(phones) => setCompany({ phones })} />
            <Joined label="Correos Electrónicos Oficiales" items={company.emails} sep=" / " onChange={(emails) => setCompany({ emails })} />
            <Text label="Página Web Oficial" value={company.website} onChange={(v) => setCompany({ website: v })} />
          </Row>
        </Card>
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <Card title="Socios Gerentes & Representación Legal" tag={`${company.partners.length} Socios`}>
          {company.partners.map((p, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-lg bg-surface px-3.5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  className="min-h-11 min-w-0 flex-1 bg-transparent py-2 text-[13px] font-bold outline-none"
                  value={p.name}
                  placeholder="Nombre"
                  aria-label={`Nombre del socio ${i + 1}`}
                  onChange={(e) => setPartner(i, { name: e.target.value })}
                />
                <input
                  className="max-w-[55%] min-h-11 min-w-11 rounded bg-panel px-2 py-2 text-right text-[10px] font-bold text-brand-light outline-none"
                  style={{ width: `${Math.max(p.role.length, 12) + 2}ch` }}
                  value={p.role}
                  placeholder="Cargo (51%)"
                  aria-label={`Cargo del socio ${i + 1}`}
                  onChange={(e) => setPartner(i, { role: e.target.value })}
                />
                <button className="icon-btn" aria-label={`Quitar socio ${i + 1}`} onClick={() => setCompany({ partners: company.partners.filter((_, j) => j !== i) })}>
                  <X size={12} />
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex min-w-0 items-center gap-1 text-[11px] text-muted">
                  Cédula:
                  <input className="w-32 min-h-11 min-w-11 bg-transparent py-2 outline-none" value={p.cedula} aria-label={`Cédula del socio ${i + 1}`} onChange={(e) => setPartner(i, { cedula: e.target.value })} />
                </label>
                <div className="flex items-center gap-1">
                  <Smartphone size={12} className="text-brand-light" />
                  <input
                    className="w-28 min-h-11 min-w-11 bg-transparent py-2 text-right text-xs font-bold text-brand-light outline-none"
                    value={p.phone}
                    aria-label={`Teléfono del socio ${i + 1}`}
                    onChange={(e) => setPartner(i, { phone: e.target.value })}
                  />
                  <a className="icon-btn text-brand-light" href={`tel:${phoneDigits(p.phone)}`} aria-label={`Llamar a ${p.name || `socio ${i + 1}`}`}>
                    <Phone size={12} />
                  </a>
                  <a className="icon-btn text-brand-light" href={`https://wa.me/1${phoneDigits(p.phone)}`} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp de ${p.name || `socio ${i + 1}`}`}>
                    <MessageCircle size={12} />
                  </a>
                </div>
              </div>
            </div>
          ))}
          <button className="btn-secondary w-fit" onClick={() => setCompany({ partners: [...company.partners, { name: "", role: "", cedula: "", phone: "" }] })}>
            <Plus size={12} /> Agregar socio
          </button>
        </Card>

        <Card title="Acciones de Expediente" tag="Herramientas">
          <p className="text-[11px] text-muted">Expediente con auditoría fiscal activa.</p>
          <PdfExport key={clientId ?? "new"} clientId={clientId} canViewCredentials={canViewCredentials} hasUnsavedChanges={hasUnsavedChanges} />
          <div className="flex flex-wrap gap-3">
            <button className="btn-secondary text-brand-light" onClick={() => void copy(window.location.href)}>
              <Link2 size={12} /> Enlace de Consulta
            </button>
            {clientId && canDelete && (
              <button className="btn-secondary text-bad" onClick={onDelete}>
                <Trash2 size={12} /> Eliminar
              </button>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
