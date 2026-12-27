"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CreditCard, Globe, Plus, Users } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { ClientTable } from "@/components/ClientTable";
import { useMe } from "@/components/useMe";
import { ApiClient } from "@/lib/apiClient";
import { portalsSummary } from "@/lib/portals";
import type { ClientSummary, ComplianceBoard } from "@/lib/types";

type Filter = "todos" | "activos" | "pendientes";

export default function DashboardPage() {
  const [clients, setClients] = useState<ClientSummary[]>([]);
  const [filter, setFilter] = useState<Filter>("todos");
  const me = useMe();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [compliance, setCompliance] = useState<ComplianceBoard | null>(null);
  const [complianceFailed, setComplianceFailed] = useState(false);

  useEffect(() => {
    ApiClient.listClients()
      .then(setClients)
      .catch((e) => {
        console.error("dashboard load failed", e);
        setError("Servicio no disponible. Intente de nuevo.");
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    ApiClient.getComplianceBoard()
      .then(setCompliance)
      .catch((e) => {
        console.error("compliance summary failed", e);
        setComplianceFailed(true);
      });
  }, []);

  const active = clients.filter((c) => c.status === "ACTIVO");
  const pending = clients.filter((c) => c.status === "PENDIENTE_DGII");
  const matrices = clients.filter((c) => c.hasMatrix).length;
  const docs = clients.reduce((n, c) => n + c.attachmentCount, 0);
  const visible = filter === "activos" ? active : filter === "pendientes" ? pending : clients;

  const missing = compliance ? compliance.summary.pending + compliance.summary.overdue : 0;
  const overdue = compliance?.summary.overdue ?? 0;
  const obligations = complianceFailed
    ? { value: "—", note: "Servicio no disponible", tag: "—", tagCls: "text-muted" }
    : !compliance
      ? { value: "…", note: "Cargando cumplimiento", tag: "…", tagCls: "text-muted" }
      : {
          value: String(missing),
          note: `${overdue} vencidas · ${compliance.summary.pending} por vencer`,
          tag: overdue > 0 ? "Urgente" : "Al día",
          tagCls: overdue > 0 ? "text-bad" : "text-ok",
        };

  const metrics: { label: string; value: number | string; note: string; tag: string; tagCls: string; href?: string }[] = [
    { label: "CLIENTES ACTIVOS", value: active.length, note: "Empresas bajo gestión mensual", tag: `${clients.length} total`, tagCls: "text-ok" },
    { label: "OBLIGACIONES PENDIENTES", ...obligations, href: "/compliance" },
    { label: "MATRICES TARJETA CÓDIGO", value: matrices, note: "Tarjetas de seguridad digitalizadas", tag: "Activas", tagCls: "text-ok" },
    { label: "DOCUMENTOS Y CONTRATOS", value: docs, note: "Archivos y propuestas almacenadas", tag: "Completos", tagCls: "text-ok" },
  ];

  const actions = [
    {
      href: "/clients/new",
      title: "Crear Nuevo Cliente",
      text: "Registrar una nueva empresa o contribuyente: RNC, accesos DGII, TSS, SISALRIL y contrato.",
      cta: "+ Comenzar Registro",
      icon: Plus,
      primary: true,
    },
    {
      href: "/clients",
      title: "Directorio de Clientes",
      text: `Ver, filtrar y buscar entre los ${clients.length} clientes registrados con expedientes completos.`,
      cta: `Ver Directorio (${clients.length}) →`,
      icon: Users,
    },
    {
      href: "/portals",
      title: "Portales Gubernamentales",
      text: portalsSummary(),
      cta: "Lanzar Portales →",
      icon: Globe,
      accent: true,
    },
    {
      href: "/matrices",
      title: "Matrices de Seguridad",
      text: "Buscador rápido de tarjetas de códigos físicas y digitales para aprobaciones DGII.",
      cta: "Consultar Matrices →",
      icon: CreditCard,
      accent: true,
    },
  ];

  const tabs: { key: Filter; label: string; count: number }[] = [
    { key: "todos", label: "Todos", count: clients.length },
    { key: "activos", label: "Activos", count: active.length },
    { key: "pendientes", label: "Pendientes DGII", count: pending.length },
  ];

  return (
    <>
      <AppHeader />
      <main className="mx-auto flex max-w-[1440px] flex-col gap-5 px-4 py-6 lg:px-8">
        {error && (
          <p role="alert" className="rounded-lg border border-bad/40 bg-bad/10 p-3 text-xs text-bad">
            {error}
          </p>
        )}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {metrics.map((m) => {
            const body = (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-muted">{m.label}</span>
                  <span className={`rounded bg-surface px-1.5 py-0.5 text-[10px] font-bold ${m.tagCls}`}>{m.tag}</span>
                </div>
                <div className="text-2xl font-black" data-testid="metric-value">
                  {m.value}
                </div>
                <div className="text-[11px] text-muted">{m.note}</div>
              </>
            );
            const cls = "flex flex-col gap-2 rounded-[10px] border border-line bg-card px-[18px] py-4";
            return m.href ? (
              <Link key={m.label} href={m.href} className={`${cls} transition-colors hover:border-brand`}>
                {body}
              </Link>
            ) : (
              <div key={m.label} className={cls}>
                {body}
              </div>
            );
          })}
        </section>

        <h2 className="text-xs font-black uppercase tracking-wider text-muted">Acciones Principales del Sistema</h2>
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {actions.map((a) => (
            <div
              key={a.href}
              className={`flex flex-col items-stretch gap-3 rounded-[10px] p-5 shadow-sm ${a.primary ? "border border-brand/30 bg-okbg" : "border border-line bg-card"}`}
            >
              <div className="flex w-full items-center justify-between">
                <span className={`flex h-11 w-11 items-center justify-center rounded-lg ${a.primary ? "bg-brand text-white" : "bg-surface text-ink"}`}>
                  <a.icon size={a.primary ? 24 : 20} />
                </span>
                {a.primary && <span className="rounded bg-brand-deep px-2 py-1 text-[10px] font-bold text-white">PRINCIPAL</span>}
              </div>
              <h3 className="text-base font-bold">{a.title}</h3>
              <p className="flex-1 text-xs text-muted">{a.text}</p>
              <Link
                href={a.href}
                className={`flex min-h-11 items-center justify-center rounded-md px-3 py-2.5 text-xs font-bold transition-colors lg:min-h-0 ${a.primary ? "bg-brand text-white hover:bg-brand-deep" : a.accent ? "bg-surface text-brand-light" : "bg-surface text-ink"}`}
              >
                {a.cta}
              </Link>
            </div>
          ))}
        </section>

        <section className="flex flex-col gap-4 rounded-[10px] border border-line bg-card px-4 py-5 shadow-sm lg:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="section-bar">Expedientes de Clientes Consultados Recientemente</h2>
            <div className="flex flex-wrap gap-2">
              {tabs.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={filter === t.key}
                  onClick={() => setFilter(t.key)}
                  className={`min-h-11 rounded-md px-2.5 py-1 text-[11px] lg:min-h-0 ${filter === t.key ? "bg-brand font-bold text-white" : "bg-surface text-muted"}`}
                >
                  {t.label} ({t.count})
                </button>
              ))}
            </div>
          </div>
          {loading ? <p role="status" className="text-sm text-muted">Cargando expedientes...</p> : <ClientTable clients={visible} canViewCredentials={Boolean(me?.permissions.viewCredentials)} />}
        </section>
      </main>
    </>
  );
}
