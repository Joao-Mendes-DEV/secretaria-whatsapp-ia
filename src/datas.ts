// Datas sempre no horário de Santos (America/Sao_Paulo), em texto "AAAA-MM-DD" e "HH:MM",
// para não depender do fuso do computador ou do servidor.

const FUSO = "America/Sao_Paulo";
const DIAS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];

export interface Agora {
  data: string; // AAAA-MM-DD
  hora: string; // HH:MM
}

export function agora(d: Date = new Date()): Agora {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(d).map((p) => [p.type, p.value]),
  );
  return { data: `${partes.year}-${partes.month}-${partes.day}`, hora: `${partes.hour}:${partes.minute}` };
}

function utc(data: string): Date {
  const [a, m, d] = data.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d));
}

export function diaDaSemana(data: string): number {
  return utc(data).getUTCDay();
}

export function nomeDoDia(data: string): string {
  return DIAS[diaDaSemana(data)];
}

export function somarDias(data: string, n: number): string {
  const d = utc(data);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function dataValida(data: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(data) && utc(data).toISOString().slice(0, 10) === data;
}

export function formatarData(data: string): string {
  const [a, m, d] = data.split("-");
  return `${nomeDoDia(data)}, ${d}/${m}/${a}`;
}

export function paraMinutos(hora: string): number {
  const [h, m] = hora.split(":").map(Number);
  return h * 60 + m;
}

export function deMinutos(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

// --- Feriados (nacionais, do estado de SP e de Santos) ---

function pascoa(ano: number): string {
  // algoritmo de Meeus/Jones/Butcher
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

const FIXOS: Record<string, string> = {
  "01-01": "Confraternização Universal",
  "01-26": "Aniversário de Santos",
  "04-21": "Tiradentes",
  "05-01": "Dia do Trabalho",
  "07-09": "Revolução Constitucionalista (SP)",
  "09-07": "Independência",
  "09-08": "Nossa Senhora do Monte Serrat (Santos)",
  "10-12": "Nossa Senhora Aparecida",
  "11-02": "Finados",
  "11-15": "Proclamação da República",
  "11-20": "Dia da Consciência Negra",
  "12-25": "Natal",
};

export function feriado(data: string): string | null {
  const fixo = FIXOS[data.slice(5)];
  if (fixo) return fixo;
  const p = pascoa(Number(data.slice(0, 4)));
  if (data === somarDias(p, -2)) return "Sexta-feira Santa";
  if (data === somarDias(p, 60)) return "Corpus Christi";
  return null;
}
