import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseConsultaHtml } from "./parseConsultaHtml";

function fixture(name: string): string {
  return readFileSync(path.join(__dirname, "fixtures", `${name}.html`), "utf8");
}

function rowPage(value: string): string {
  return `<table id="cphMain_dvDatosContribuyentes"><tr><td style="font-weight:bold;">Administracion Local</td><td>${value}</td></tr></table>`;
}

describe("parseConsultaHtml", () => {
  it("reads the local administration of a company", () => {
    expect(parseConsultaHtml(fixture("found-ggc"))).toEqual({ state: "found", localAdmin: "ADM LOCAL GGC" });
  });

  it("decodes numeric entities", () => {
    expect(parseConsultaHtml(fixture("found-proceres"))).toEqual({ state: "found", localAdmin: "ADM LOCAL LOS PRÓCERES" });
  });

  it("classifies an unregistered id as not_found", () => {
    expect(parseConsultaHtml(fixture("not-found"))).toEqual({ state: "not_found" });
  });

  it("classifies a results table without the Administracion Local row as unavailable", () => {
    expect(parseConsultaHtml(fixture("no-row"))).toEqual({ state: "unavailable" });
  });

  it("a renamed label is unavailable", () => {
    const html = '<table id="cphMain_dvDatosContribuyentes"><tr><td>Nombre/Raz&#243;n Social</td><td>X</td></tr><tr><td>Adm. Local</td><td>ADM LOCAL GGC</td></tr></table>';
    expect(parseConsultaHtml(html)).toEqual({ state: "unavailable" });
  });

  it("a bold-wrapped label with an empty value is no_local_admin", () => {
    const html = '<table id="cphMain_dvDatosContribuyentes"><tr><td><b>Administracion Local</b></td><td> &nbsp; </td></tr></table>';
    expect(parseConsultaHtml(html)).toEqual({ state: "no_local_admin" });
  });

  it("classifies the captured page with an emptied value cell as no_local_admin", () => {
    expect(parseConsultaHtml(fixture("empty-value"))).toEqual({ state: "no_local_admin" });
  });

  it("classifies a generic failure message as unavailable", () => {
    expect(parseConsultaHtml(fixture("failure"))).toEqual({ state: "unavailable" });
  });

  it("classifies unrelated html as unavailable", () => {
    expect(parseConsultaHtml("<html><body>hola</body></html>")).toEqual({ state: "unavailable" });
    expect(parseConsultaHtml("")).toEqual({ state: "unavailable" });
  });

  it("classifies an empty value as no_local_admin", () => {
    expect(parseConsultaHtml(rowPage("  &nbsp; "))).toEqual({ state: "no_local_admin" });
  });

  it("decodes named and hex entities and collapses whitespace", () => {
    expect(parseConsultaHtml(rowPage("  ADM\n\t LOCAL   &amp; &#xD1;U&Ntilde;OA &lt;1&gt; "))).toEqual({
      state: "found",
      localAdmin: "ADM LOCAL & ÑUÑOA <1>",
    });
  });

  it("leaves unknown entities untouched", () => {
    expect(parseConsultaHtml(rowPage("A &zzz; B"))).toEqual({ state: "found", localAdmin: "A &zzz; B" });
  });

  it("truncates a value over 120 characters", () => {
    const result = parseConsultaHtml(rowPage("X".repeat(300)));
    expect(result).toEqual({ state: "found", localAdmin: "X".repeat(120) });
  });

  it("reads the row when the label is wrapped in a bold tag as the live page does", () => {
    const html = "<table id=\"cphMain_dvDatosContribuyentes\"><tr><td><b>Actividad Economica</b></td><td>X</td></tr><tr><td><b>Administracion Local</b></td><td>ADM LOCAL LOS PR&#211;CERES</td></tr></table>";
    expect(parseConsultaHtml(html)).toEqual({ state: "found", localAdmin: "ADM LOCAL LOS PRÓCERES" });
  });
});
