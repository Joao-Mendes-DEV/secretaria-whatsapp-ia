// Testes das contas e da agenda (não usam a IA nem a internet). Rodar: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { calcularOrcamento, ErroOrcamento } from "../src/orcamento.ts";
import { horariosLivres, conferirHorario, periodosDoDia, type Reserva } from "../src/agenda.ts";
import { feriado, nomeDoDia } from "../src/datas.ts";
import { executar } from "../src/ferramentas.ts";

test("cômoda: 1 gaveta e 2 portas = R$ 60", () => {
  const o = calcularOrcamento([{ servico: "comoda", quantidade: 1, gavetas: 1, portas: 2 }], "Gonzaga");
  assert.equal(o.total, 60);
});

test("cômoda sem gavetas e portas pede a informação", () => {
  assert.throws(() => calcularOrcamento([{ servico: "comoda", quantidade: 1 }], "Gonzaga"), ErroOrcamento);
});

test("mesa de jantar com 4 cadeiras = R$ 90", () => {
  assert.equal(calcularOrcamento([{ servico: "mesa_jantar", quantidade: 1, cadeiras: 4 }], "Embaré").total, 90);
});

test("6 quadros: 15% de desconto; 11 quadros: 25%", () => {
  assert.equal(calcularOrcamento([{ servico: "quadro_ate_1m", quantidade: 6 }], "Centro").total, 76.5);
  assert.equal(calcularOrcamento([{ servico: "quadro_ate_1m", quantidade: 11 }], "Centro").total, 123.75);
  assert.equal(calcularOrcamento([{ servico: "quadro_ate_1m", quantidade: 5 }], "Centro").total, 75);
});

test("kit banheiro completo R$ 60, 2 peças R$ 45", () => {
  assert.equal(calcularOrcamento([{ servico: "kit_banheiro", quantidade: 1 }], "Centro").total, 60);
  assert.equal(calcularOrcamento([{ servico: "kit_banheiro", quantidade: 1, pecas: 2 }], "Centro").total, 45);
});

test("desmontagem é metade; desmontar e montar é 1,5x", () => {
  assert.equal(calcularOrcamento([{ servico: "guarda_roupa_6p", quantidade: 1, desmontagem: "so_desmontar" }], "Centro").total, 140);
  assert.equal(calcularOrcamento([{ servico: "cama_casal", quantidade: 1, desmontagem: "desmontar_e_montar" }], "Centro").total, 150);
});

test("bairro da lista sem taxa; bairro de fora com R$ 2/km; nome sem acento funciona", () => {
  assert.equal(calcularOrcamento([{ servico: "rack", quantidade: 1 }], "vila matias").deslocamento.valor, 0);
  const o = calcularOrcamento([{ servico: "rack", quantidade: 1 }], "Rádio Clube");
  assert.equal(o.deslocamento.valor, 24);
  assert.equal(o.total, 114);
});

test("cidade fora de Santos não é aceita", () => {
  assert.throws(() => calcularOrcamento([{ servico: "rack", quantidade: 1 }], "Guarujá"), /não reconhecido/);
});

test("domingo e feriado: +30% sobre o total", () => {
  // 2026-11-29 é domingo; 2026-12-25 é Natal
  assert.equal(nomeDoDia("2026-11-29"), "domingo");
  assert.equal(calcularOrcamento([{ servico: "cama_casal", quantidade: 1 }], "Centro", "2026-11-29").total, 130);
  assert.equal(calcularOrcamento([{ servico: "cama_casal", quantidade: 1 }], "Centro", "2026-12-25").total, 130);
  assert.equal(calcularOrcamento([{ servico: "cama_casal", quantidade: 1 }], "Centro", "2026-11-30").total, 100);
});

test("feriados de Santos e móveis", () => {
  assert.equal(feriado("2027-01-26"), "Aniversário de Santos");
  assert.equal(feriado("2027-03-26"), "Sexta-feira Santa");
  assert.equal(feriado("2026-06-04"), "Corpus Christi");
  assert.equal(feriado("2026-11-26"), null);
});

test("tempo: margem de 30 min uma vez nas instalações; serviço grande vira dia inteiro ou dois dias", () => {
  assert.equal(calcularOrcamento([{ servico: "quadro_ate_1m", quantidade: 4 }], "Centro").minutos, 90);
  assert.equal(calcularOrcamento([{ servico: "guarda_roupa_6p", quantidade: 1 }], "Centro").duracao, "um_periodo");
  assert.equal(calcularOrcamento([{ servico: "guarda_roupa_6p", quantidade: 2 }], "Centro").duracao, "dia_inteiro");
  assert.equal(calcularOrcamento([{ servico: "guarda_roupa_6p", quantidade: 3 }], "Centro").duracao, "dois_dias");
});

test("dias de trabalho: sábado e domingo só manhã; domingo só se pedir", () => {
  assert.deepEqual(periodosDoDia("2026-11-30", false), ["manha", "tarde"]); // segunda
  assert.deepEqual(periodosDoDia("2026-11-28", false), ["manha"]); // sábado
  assert.deepEqual(periodosDoDia("2026-11-29", false), []); // domingo
  assert.deepEqual(periodosDoDia("2026-11-29", true), ["manha"]);
});

const agora = { data: "2026-11-25", hora: "10:00" }; // quarta-feira

test("horários livres pulam o que está ocupado e o que está em cima da hora", () => {
  const ocupado: Reserva = {
    id: "x", telefone: "1", cliente: "A", endereco: "", bairro: "Centro", dias: ["2026-11-26"], periodo: "manha",
    inicio: "08:30", previsaoTermino: "10:00", minutos: 90, itens: [], valorTotal: 0, observacoes: "", criadaEm: "",
  };
  const ops = horariosLivres([ocupado], "um_periodo", 90, agora, { quantidade: 4 });
  // hoje: manhã já passou; tarde às 14h (4h depois) ainda dá
  assert.deepEqual(ops.map((o) => `${o.dias[0]} ${o.periodo}`), [
    "2026-11-25 tarde", "2026-11-26 tarde", "2026-11-27 manha", "2026-11-27 tarde",
  ]);
  assert.match(conferirHorario([ocupado], ["2026-11-26"], "manha", "um_periodo", agora) ?? "", /ocupado/);
  assert.equal(conferirHorario([ocupado], ["2026-11-26"], "tarde", "um_periodo", agora), null);
});

test("serviço de dois dias pega dois dias úteis inteiros", () => {
  const ops = horariosLivres([], "dois_dias", 900, { data: "2026-11-26", hora: "20:00" }, { quantidade: 1 });
  // sexta 27 + segunda 30 (pula sábado e domingo)
  assert.deepEqual(ops[0].dias, ["2026-11-27", "2026-11-30"]);
});

test("agendar pela ferramenta grava, avisa o João e recusa horário ocupado", async () => {
  const reservas: Reserva[] = [];
  const avisos: string[] = [];
  const ctx = {
    telefone: "5513999990001",
    agenda: { listar: async () => reservas, criar: async (r: Reserva) => { reservas.push(r); }, cancelar: async () => {} },
    avisarJoao: async (t: string) => { avisos.push(t); },
    agora: () => agora,
  };
  const pedido = {
    itens: [{ servico: "cama_casal", quantidade: 1 }], bairro: "Gonzaga", dias: ["2026-11-27"], periodo: "manha",
    nome_cliente: "Maria", endereco_completo: "Rua X, 10, Gonzaga",
  };
  const r1 = await executar("agendar_servico", pedido, ctx);
  assert.match(r1.texto, /Marcado/);
  assert.equal(reservas.length, 1);
  assert.equal(reservas[0].valorTotal, 100);
  assert.match(avisos[0], /Novo serviço marcado/);
  const r2 = await executar("agendar_servico", pedido, ctx);
  assert.equal(r2.erro, true);
});

import { bloqueios } from "../src/agenda-google.ts";

test("compromissos do João no Google bloqueiam os períodos certos", () => {
  const ev = (ini: string, fim: string) => bloqueios({ id: "e", start: { dateTime: ini }, end: { dateTime: fim } }).map((b) => `${b.dias[0]} ${b.periodo}`);
  assert.deepEqual(ev("2026-11-30T10:00:00-03:00", "2026-11-30T11:00:00-03:00"), ["2026-11-30 manha"]);
  assert.deepEqual(ev("2026-11-30T15:00:00-03:00", "2026-11-30T16:00:00-03:00"), ["2026-11-30 tarde"]);
  assert.deepEqual(ev("2026-11-30T12:00:00-03:00", "2026-11-30T15:00:00-03:00"), ["2026-11-30 dia_inteiro"]);
  assert.deepEqual(ev("2026-11-30T20:00:00-03:00", "2026-11-30T22:00:00-03:00"), []); // à noite não atrapalha
  const todoDia = bloqueios({ id: "f", start: { date: "2026-12-01" }, end: { date: "2026-12-03" } });
  assert.deepEqual(todoDia.map((b) => `${b.dias[0]} ${b.periodo}`), ["2026-12-01 dia_inteiro", "2026-12-02 dia_inteiro"]);
});
