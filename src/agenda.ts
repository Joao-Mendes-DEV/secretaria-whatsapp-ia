// Agenda: horários livres e reservas. Por enquanto as reservas ficam num arquivo local
// (dados/agenda-local.json). Depois, a mesma interface vai falar com o Google Agenda.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { HORA_BARULHO, PERIODOS } from "./negocio.ts";
import { type Duracao, domingoOuFeriado } from "./orcamento.ts";
import { type Agora, deMinutos, diaDaSemana, feriado, formatarData, paraMinutos, somarDias } from "./datas.ts";

export type Periodo = "manha" | "tarde" | "dia_inteiro" | "dois_dias";

export interface Reserva {
  id: string;
  telefone: string;
  cliente: string;
  endereco: string;
  bairro: string;
  dias: string[]; // datas AAAA-MM-DD
  periodo: Periodo;
  inicio: string; // HH:MM do primeiro dia
  previsaoTermino: string; // HH:MM do último dia
  minutos: number;
  itens: string[];
  valorTotal: number;
  observacoes: string;
  criadaEm: string;
}

export interface Agenda {
  listar(): Promise<Reserva[]>;
  criar(r: Reserva): Promise<void>;
  cancelar(id: string): Promise<void>;
}

export class AgendaLocal implements Agenda {
  arquivo: string;
  constructor(arquivo: string) {
    this.arquivo = arquivo;
  }
  private ler(): Reserva[] {
    return existsSync(this.arquivo) ? JSON.parse(readFileSync(this.arquivo, "utf8")) : [];
  }
  private gravar(rs: Reserva[]): void {
    mkdirSync(dirname(this.arquivo), { recursive: true });
    writeFileSync(this.arquivo, JSON.stringify(rs, null, 2));
  }
  async listar() { return this.ler(); }
  async criar(r: Reserva) { this.gravar([...this.ler(), r]); }
  async cancelar(id: string) { this.gravar(this.ler().filter((r) => r.id !== id)); }
}

// --- Regras de horário ---

/** Períodos que o João trabalha nesse dia (sem olhar a agenda). */
export function periodosDoDia(data: string, aceitaDomingoFeriado: boolean): ("manha" | "tarde")[] {
  const especial = domingoOuFeriado(data);
  if (especial) return aceitaDomingoFeriado ? ["manha"] : [];
  if (diaDaSemana(data) === 6) return ["manha"]; // sábado
  return ["manha", "tarde"];
}

function ocupados(reservas: Reserva[], data: string): Set<"manha" | "tarde"> {
  const s = new Set<"manha" | "tarde">();
  for (const r of reservas) {
    if (!r.dias.includes(data)) continue;
    if (r.periodo === "manha") s.add("manha");
    else if (r.periodo === "tarde") s.add("tarde");
    else { s.add("manha"); s.add("tarde"); }
  }
  return s;
}

export interface Opcao {
  dias: string[];
  periodo: Periodo;
  descricao: string;
  inicio: string;
  previsaoTermino: string;
  domingoOuFeriado: boolean;
  perguntarBarulho: boolean;
}

function opcao(dias: string[], periodo: Periodo, minutos: number): Opcao {
  const inicio = periodo === "tarde" ? PERIODOS.tarde.inicio : PERIODOS.manha.inicio;
  const minUltimoDia = periodo === "dois_dias" ? minutos - PERIODOS.dia_inteiro.minutos : minutos;
  const fim = deMinutos(paraMinutos(inicio) + minUltimoDia);
  const nomes: Record<Periodo, string> = { manha: "manhã", tarde: "tarde", dia_inteiro: "dia inteiro", dois_dias: "dois dias" };
  const especial = dias.some((d) => domingoOuFeriado(d));
  const fer = dias.map((d) => feriado(d)).filter(Boolean);
  return {
    dias, periodo, inicio, previsaoTermino: fim,
    descricao: `${dias.map(formatarData).join(" e ")}, ${nomes[periodo]}, a partir das ${inicio.replace(":", "h")}` +
      (fer.length ? ` (feriado: ${fer.join(", ")})` : ""),
    domingoOuFeriado: especial,
    perguntarBarulho: paraMinutos(fim) > paraMinutos(HORA_BARULHO),
  };
}

/** Um período está livre e o serviço começa pelo menos 3 horas depois de agora. */
function cedoDemais(data: string, inicio: string, agora: Agora): boolean {
  if (data < agora.data) return true;
  return data === agora.data && paraMinutos(inicio) - paraMinutos(agora.hora) < 180;
}

/** Os próximos horários livres para um serviço com essa duração. */
export function horariosLivres(
  reservas: Reserva[], duracao: Duracao, minutos: number, agora: Agora,
  opts: { aPartirDe?: string; aceitaDomingoFeriado?: boolean; quantidade?: number; diasMax?: number } = {},
): Opcao[] {
  const quantidade = opts.quantidade ?? 6;
  const aceita = opts.aceitaDomingoFeriado ?? false;
  const out: Opcao[] = [];
  let dia = opts.aPartirDe && opts.aPartirDe > agora.data ? opts.aPartirDe : agora.data;
  for (let i = 0; i < (opts.diasMax ?? 60) && out.length < quantidade; i++, dia = somarDias(dia, 1)) {
    const trabalha = periodosDoDia(dia, aceita);
    const livres = trabalha.filter((p) => !ocupados(reservas, dia).has(p));
    if (duracao === "um_periodo") {
      for (const p of livres) {
        if (!cedoDemais(dia, PERIODOS[p].inicio, agora) && out.length < quantidade) out.push(opcao([dia], p, minutos));
      }
    } else if (duracao === "dia_inteiro") {
      if (livres.length === 2 && !cedoDemais(dia, PERIODOS.manha.inicio, agora)) out.push(opcao([dia], "dia_inteiro", minutos));
    } else if (duracao === "dois_dias") {
      if (livres.length !== 2 || cedoDemais(dia, PERIODOS.manha.inicio, agora)) continue;
      // o segundo dia é o próximo dia útil inteiro (pula sábado, domingo e feriado)
      let seg = somarDias(dia, 1);
      while (periodosDoDia(seg, false).length < 2) seg = somarDias(seg, 1);
      if (ocupados(reservas, seg).size === 0) out.push(opcao([dia, seg], "dois_dias", minutos));
    }
  }
  return out;
}

/** Confere se dá para marcar exatamente esse horário. Devolve o motivo se não der. */
export function conferirHorario(
  reservas: Reserva[], dias: string[], periodo: Periodo, duracao: Duracao, agora: Agora,
): string | null {
  const precisa: Record<Duracao, Periodo[]> = {
    um_periodo: ["manha", "tarde", "dia_inteiro"], dia_inteiro: ["dia_inteiro"], dois_dias: ["dois_dias"], longo_demais: [],
  };
  if (!precisa[duracao].includes(periodo)) return `Esse serviço precisa de: ${precisa[duracao].join(" ou ") || "falar com o João"}.`;
  if ((periodo === "dois_dias") !== (dias.length === 2)) return "Para dois dias, informe as duas datas; nos outros casos, uma data.";
  for (const d of dias) {
    const trabalha = periodosDoDia(d, true);
    const quer: ("manha" | "tarde")[] = periodo === "manha" ? ["manha"] : periodo === "tarde" ? ["tarde"] : ["manha", "tarde"];
    if (!quer.every((p) => trabalha.includes(p))) return `${formatarData(d)}: o João não trabalha nesse período.`;
    const oc = ocupados(reservas, d);
    if (quer.some((p) => oc.has(p))) return `${formatarData(d)}: esse período já está ocupado.`;
  }
  const inicio = periodo === "tarde" ? PERIODOS.tarde.inicio : PERIODOS.manha.inicio;
  if (cedoDemais(dias[0], inicio, agora)) return "Esse horário já passou ou está muito em cima (precisa de pelo menos 3 horas).";
  return null;
}

export function montarOpcao(dias: string[], periodo: Periodo, minutos: number): Opcao {
  return opcao(dias, periodo, minutos);
}
