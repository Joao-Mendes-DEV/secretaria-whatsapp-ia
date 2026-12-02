// Agenda no Google Agenda do João, por uma conta de serviço (um "usuário robô" do Google
// com quem o João compartilhou a agenda, com permissão de fazer alterações).
//
// - Os serviços marcados pela secretária viram eventos com os dados guardados no próprio evento.
// - Os compromissos que o João colocar na mão (médico, folga...) também bloqueiam os horários:
//   evento de manhã ocupa a manhã, à tarde ocupa a tarde, o dia todo ocupa os dois.

import { calendar, type calendar_v3 } from "@googleapis/calendar";
import { GoogleAuth } from "google-auth-library";
import { type Agenda, type Periodo, type Reserva } from "./agenda.ts";
import { agora, deMinutos, paraMinutos, somarDias } from "./datas.ts";
import { PERIODOS } from "./negocio.ts";

const FUSO = "America/Sao_Paulo";
const MANHA = [paraMinutos(PERIODOS.manha.inicio), paraMinutos(PERIODOS.manha.inicio) + PERIODOS.manha.minutos];
const TARDE = [paraMinutos(PERIODOS.tarde.inicio), paraMinutos(PERIODOS.tarde.inicio) + PERIODOS.tarde.minutos];
const FIM_DO_DIA = deMinutos(TARDE[1]);

export class AgendaGoogle implements Agenda {
  agendaId: string;
  api: calendar_v3.Calendar;

  /** credenciais: caminho do arquivo .json da conta de serviço, ou o próprio conteúdo dele (no servidor). */
  constructor(agendaId: string, credenciais: string) {
    this.agendaId = agendaId;
    const scopes = ["https://www.googleapis.com/auth/calendar.events"];
    const auth = credenciais.trim().startsWith("{")
      ? new GoogleAuth({ credentials: JSON.parse(credenciais), scopes })
      : new GoogleAuth({ keyFile: credenciais, scopes });
    this.api = calendar({ version: "v3", auth });
  }

  private async eventos(extra: calendar_v3.Params$Resource$Events$List = {}): Promise<calendar_v3.Schema$Event[]> {
    const hoje = agora().data;
    const todos: calendar_v3.Schema$Event[] = [];
    let pageToken: string | undefined;
    do {
      const r = await this.api.events.list({
        calendarId: this.agendaId, singleEvents: true, orderBy: "startTime", maxResults: 250,
        timeMin: new Date(`${hoje}T00:00:00-03:00`).toISOString(),
        timeMax: new Date(`${somarDias(hoje, 120)}T00:00:00-03:00`).toISOString(),
        pageToken, ...extra,
      });
      todos.push(...(r.data.items ?? []));
      pageToken = r.data.nextPageToken ?? undefined;
    } while (pageToken);
    return todos;
  }

  async listar(): Promise<Reserva[]> {
    const doBot = new Map<string, Reserva>();
    const manuais: Reserva[] = [];
    for (const ev of await this.eventos()) {
      if (ev.status === "cancelled") continue;
      const p = ev.extendedProperties?.private;
      if (p?.reservaId) {
        if (!doBot.has(p.reservaId)) doBot.set(p.reservaId, reservaDoEvento(p));
        continue;
      }
      if (ev.transparency === "transparent") continue; // marcado como "disponível"
      manuais.push(...bloqueios(ev));
    }
    return [...doBot.values(), ...manuais];
  }

  async criar(r: Reserva): Promise<void> {
    for (let i = 0; i < r.dias.length; i++) {
      const dia = r.dias[i];
      const ultimo = i === r.dias.length - 1;
      const fim = ultimo ? r.previsaoTermino : FIM_DO_DIA;
      await this.api.events.insert({
        calendarId: this.agendaId,
        requestBody: {
          summary: `Montagem: ${r.cliente} (${r.bairro})${r.dias.length > 1 ? ` [dia ${i + 1} de ${r.dias.length}]` : ""}`,
          location: r.endereco,
          description: [
            `Cliente: ${r.cliente}`, `WhatsApp: +${r.telefone}`, `Endereço: ${r.endereco}`, "",
            ...r.itens, "", `Total: R$ ${r.valorTotal.toFixed(2).replace(".", ",")} (dinheiro ou Pix)`,
            r.observacoes ? `Obs.: ${r.observacoes}` : "", "", `Código: ${r.id} (marcado pela secretária em ${r.criadaEm})`,
          ].filter((l, k, a) => l !== "" || a[k - 1] !== "").join("\n"),
          start: { dateTime: `${dia}T${r.inicio}:00`, timeZone: FUSO },
          end: { dateTime: `${dia}T${fim}:00`, timeZone: FUSO },
          extendedProperties: {
            private: {
              reservaId: r.id, telefone: r.telefone, cliente: r.cliente.slice(0, 200), endereco: r.endereco.slice(0, 500),
              bairro: r.bairro, dias: r.dias.join(","), periodo: r.periodo, inicio: r.inicio,
              previsaoTermino: r.previsaoTermino, minutos: String(r.minutos), valorTotal: String(r.valorTotal),
              itens: r.itens.join(" | ").slice(0, 1000), observacoes: r.observacoes.slice(0, 500), criadaEm: r.criadaEm,
            },
          },
        },
      });
    }
  }

  async cancelar(id: string): Promise<void> {
    for (const ev of await this.eventos({ privateExtendedProperty: [`reservaId=${id}`] })) {
      if (ev.id) await this.api.events.delete({ calendarId: this.agendaId, eventId: ev.id });
    }
  }
}

function reservaDoEvento(p: Record<string, string>): Reserva {
  return {
    id: p.reservaId, telefone: p.telefone ?? "", cliente: p.cliente ?? "", endereco: p.endereco ?? "", bairro: p.bairro ?? "",
    dias: (p.dias ?? "").split(",").filter(Boolean), periodo: (p.periodo as Periodo) ?? "dia_inteiro",
    inicio: p.inicio ?? PERIODOS.manha.inicio, previsaoTermino: p.previsaoTermino ?? FIM_DO_DIA, minutos: Number(p.minutos ?? 0),
    itens: (p.itens ?? "").split(" | ").filter(Boolean), valorTotal: Number(p.valorTotal ?? 0),
    observacoes: p.observacoes ?? "", criadaEm: p.criadaEm ?? "",
  };
}

/** Compromisso colocado pelo João: vira um bloqueio dos períodos que ele toca. */
export function bloqueios(ev: calendar_v3.Schema$Event): Reserva[] {
  const out: Reserva[] = [];
  const bloqueio = (dia: string, periodo: Periodo): Reserva => ({
    id: `manual-${ev.id ?? ""}-${dia}`, telefone: "", cliente: ev.summary ?? "(compromisso)", endereco: "", bairro: "",
    dias: [dia], periodo, inicio: "", previsaoTermino: "", minutos: 0, itens: [], valorTotal: 0, observacoes: "", criadaEm: "",
  });
  if (ev.start?.date && ev.end?.date) {
    // dia inteiro (no Google, a data final não entra)
    for (let d = ev.start.date; d < ev.end.date; d = somarDias(d, 1)) out.push(bloqueio(d, "dia_inteiro"));
    return out;
  }
  if (!ev.start?.dateTime || !ev.end?.dateTime) return out;
  const ini = agora(new Date(ev.start.dateTime)), fim = agora(new Date(ev.end.dateTime));
  for (let d = ini.data; d <= fim.data; d = somarDias(d, 1)) {
    const de = d === ini.data ? paraMinutos(ini.hora) : 0;
    const ate = d === fim.data ? paraMinutos(fim.hora) : 24 * 60;
    const m = de < MANHA[1] && ate > MANHA[0];
    const t = de < TARDE[1] && ate > TARDE[0];
    if (m && t) out.push(bloqueio(d, "dia_inteiro"));
    else if (m) out.push(bloqueio(d, "manha"));
    else if (t) out.push(bloqueio(d, "tarde"));
  }
  return out;
}
