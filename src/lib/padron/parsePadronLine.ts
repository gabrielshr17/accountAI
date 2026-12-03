import { UNKNOWN_ESTADO } from "./padronConfig";

export interface PadronRecord {
  id: string;
  name: string;
  activity: string;
  estado: string;
}

const FIELD_COUNT = 11;

const BYTE_ORDER_MARK = /^(ï»¿|﻿)/;

const ID_PATTERN = /^(\d{9}|\d{11})$/;

export function parsePadronLine(line: string): PadronRecord | null {
  if (line.trim() === "") return null;
  const fields = line.split("|");
  if (fields.length !== FIELD_COUNT) return null;
  const id = fields[0]!.replace(BYTE_ORDER_MARK, "").trim();
  if (!ID_PATTERN.test(id)) return null;
  const name = fields[1]!.replace(/\s+/g, " ").trim();
  if (name === "") return null;
  const activity = fields[3]!.replace(/\s+/g, " ").trim();
  const estado = fields[9]!.trim().toUpperCase();
  return { id, name, activity, estado: estado === "" ? UNKNOWN_ESTADO : estado };
}
