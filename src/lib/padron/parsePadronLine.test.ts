import { describe, expect, it } from "vitest";
import { parsePadronLine } from "./parsePadronLine";

describe("parsePadronLine", () => {
  it("reads a company row", () => {
    const line = "101010632|BANCO POPULAR DOMINICANO S A BANCO MULTIPLE|BANCO POPULAR DOMINICANO |BANCOS MULTIPLES| | | | |15/08/1984|ACTIVO|NORMAL";
    expect(parsePadronLine(line)).toEqual({ id: "101010632", name: "BANCO POPULAR DOMINICANO S A BANCO MULTIPLE", activity: "BANCOS MULTIPLES", estado: "ACTIVO" });
  });

  it("reads a person row with an empty commercial name", () => {
    const line = "40299887769|COMERCIAL LAS PALMAS||SERVICIOS DE EXPENDIO DE COMID| | | | |26/10/2018|ACTIVO|NORMAL";
    expect(parsePadronLine(line)).toEqual({ id: "40299887769", name: "COMERCIAL LAS PALMAS", activity: "SERVICIOS DE EXPENDIO DE COMID", estado: "ACTIVO" });
  });

  it("keeps accented characters and collapses spaces in the name", () => {
    const line = "00500377890|JOSE   GARCIA  DEL ROSARIO||CASAS DE EMPEÑO PRÉSTAMO| | | | ||SUSPENDIDO|NORMAL";
    expect(parsePadronLine(line)).toEqual({ id: "00500377890", name: "JOSE GARCIA DEL ROSARIO", activity: "CASAS DE EMPEÑO PRÉSTAMO", estado: "SUSPENDIDO" });
  });

  it("upper-cases the estado and falls back when it is empty", () => {
    expect(parsePadronLine("101010632|ACME||X| | | | ||dado de baja|NORMAL")?.estado).toBe("DADO DE BAJA");
    expect(parsePadronLine("101010632|ACME||X| | | | || |NORMAL")?.estado).toBe("DESCONOCIDO");
  });

  it("keeps an empty activity", () => {
    expect(parsePadronLine("101010632|ACME|||| | | ||ACTIVO|NORMAL")?.activity).toBe("");
  });

  it("skips blank lines and lines with the wrong number of fields", () => {
    expect(parsePadronLine("")).toBeNull();
    expect(parsePadronLine("   ")).toBeNull();
    expect(parsePadronLine("101010632|ACME")).toBeNull();
    expect(parsePadronLine("101010632|ACME||X| | | | ||ACTIVO|NORMAL|EXTRA")).toBeNull();
  });

  it("skips ids that are not exactly 9 or 11 digits", () => {
    for (const id of ["", "1234", "10101063", "1010106321", "101010632123", "10101063A", "１０１０１０６３２", "101-010-632"]) {
      expect(parsePadronLine(`${id}|ACME||X| | | | ||ACTIVO|NORMAL`)).toBeNull();
    }
  });

  it("skips a row with an empty name", () => {
    expect(parsePadronLine("101010632|  ||X| | | | ||ACTIVO|NORMAL")).toBeNull();
  });

  it("ignores a byte order mark glued to the first id", () => {
    const row = "101010632|ACME||X| | | | ||ACTIVO|NORMAL";
    expect(parsePadronLine(`ï»¿${row}`)?.id).toBe("101010632");
    expect(parsePadronLine(`﻿${row}`)?.id).toBe("101010632");
  });

  it("trims the id", () => {
    expect(parsePadronLine(" 101010632 |ACME||X| | | | ||ACTIVO|NORMAL")?.id).toBe("101010632");
  });
});
