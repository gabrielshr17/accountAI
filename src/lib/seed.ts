import type { SeedFiles } from "./seedFiles";
import type { ClientRecord } from "./types";

const blankQa = [
  { question: "", answer: "" },
  { question: "", answer: "" },
  { question: "", answer: "" },
];

export function buildSeed(files: SeedFiles): ClientRecord[] {
  const now = new Date().toISOString();
  return [
    {
      id: "c-palmas",
      rnc: "40299887769",
      name: "COMERCIAL LAS PALMAS, S.R.L.",
      status: "ACTIVO",
      company: {
        activity: "Comercio al por menor de provisiones",
        localAdmin: "San Carlos",
        address: "Av. Duarte #145, Villa Consuelo, Santo Domingo",
        branches: ["Sucursal Los Mina - Av. Charles de Gaulle #22"],
        phones: ["(809) 555-0192", "(829) 555-0144"],
        emails: ["contacto@laspalmas.example"],
        website: "https://www.laspalmas.example",
        representativeCedula: "402-9988776-9",
        partners: [
          { name: "Luis Peña Rosario", role: "Socio Gerente - 60%", cedula: "402-9988776-9", phone: "(809) 555-0192" },
          { name: "Ana Ruiz Marte", role: "Socio - 40%", cedula: "001-1234567-8", phone: "(829) 555-0177" },
        ],
      },
      credentials: {
        dgii: { password: "PALMAS2026", email: "contacto@laspalmas.example" },
        tss: {
          password: "Palmas2026@",
          cedula: "402-9988776-9",
          phone: "(809) 555-0192",
          qa: [
            { question: "¿Nombre de su primera mascota?", answer: "Toby" },
            { question: "¿Ciudad natal de su madre?", answer: "Santo Domingo" },
            { question: "¿Color de su primer vehículo?", answer: "Azul Marino" },
          ],
        },
        sisalril: { user: "PALMAS_SISALRIL", password: "Sisal2026*" },
        sirla: { password: "PALMAS2026", email: "contacto@laspalmas.example" },
        idoppril: { user: "PALMAS_IDOPPRIL", password: "Idoppril2026#" },
        mipyme: { user: "PALMAS_MIPYME", password: "Mipyme2026*" },
        erp: { user: "admin_palmas", password: "ErpPass2026#" },
        libro: { user: "LV_PALMAS", password: "Libro9988$" },
        certificado: { password: "CertDigital#2026" },
        facturador: { password: "FactGratis2026*" },
        card: {
          type: "Matriz 5x5 Coordenadas",
          user: "T_PALMAS26",
          password: "TC_Pass443",
          matrix: { A1: "45", B3: "89", C2: "12", D5: "67", E4: "90" },
          serial: "",
          codes: {},
          sourceAttachmentId: null,
        },
      },
      attachments: [
        { id: "a1", kind: "contrato", name: "Contrato_Firmado_AccountAI.pdf", description: "Contrato oficial de servicios contables", ...files.contrato },
        { id: "a2", kind: "fachada", name: "Fachada_Establecimiento.png", description: "Fotografía local comercial", ...files.fachada },
        { id: "a3", kind: "propuesta", name: "Propuesta_Comercial_Aprobada.pdf", description: "Propuesta económica inicial", ...files.propuesta },
        { id: "a4", kind: "tarjeta", name: "Tarjeta_Codigos_Fisica_Foto.png", description: "Foto de respaldo tarjeta de coordenadas", ...files.tarjeta },
      ],
      certificateFile: { name: "CERTIFICADO_DE_PRUEBA.p12", size: files.certificado.size, storedName: files.certificado.storedName, uploadedAt: now },
      lastOpenedAt: now,
      createdAt: now,
    },
    {
      id: "c-caribe",
      rnc: "101010632",
      name: "DISTRIBUIDORA CARIBE, S.R.L.",
      status: "PENDIENTE_DGII",
      company: {
        activity: "Distribución de alimentos",
        localAdmin: "Los Próceres",
        address: "Calle Max Henríquez Ureña #10, Santo Domingo",
        branches: [],
        phones: ["(809) 555-0101"],
        emails: ["info@caribe.do"],
        website: "",
        representativeCedula: "",
        partners: [],
      },
      credentials: {
        dgii: { password: "Caribe2026", email: "info@caribe.do" },
        tss: { password: "", cedula: "", phone: "", qa: blankQa },
        sisalril: { user: "", password: "" },
        sirla: { password: "", email: "" },
        idoppril: { user: "", password: "" },
        mipyme: { user: "", password: "" },
        erp: { user: "", password: "" },
        libro: { user: "", password: "" },
        certificado: { password: "" },
        facturador: { password: "" },
        card: { type: "Matriz 5x5 Coordenadas", user: "", password: "", matrix: { A1: "31", B2: "76" }, serial: "", codes: {}, sourceAttachmentId: null },
      },
      attachments: [],
      certificateFile: null,
      lastOpenedAt: now,
      createdAt: now,
    },
  ];
}
