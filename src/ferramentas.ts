// Ferramentas que a IA pode usar. Cada uma é código nosso: a IA só escolhe quando usar e
// com quais dados. Preço, horário e agenda nunca saem da cabeça dela.

import type Anthropic from "@anthropic-ai/sdk";
import { randomUUID } from "node:crypto";
import { SERVICOS } from "./negocio.ts";
import { ErroOrcamento, calcularOrcamento, type ItemPedido, type Orcamento } from "./orcamento.ts";
import { type Agenda, type Periodo, type Reserva, conferirHorario, horariosLivres, montarOpcao } from "./agenda.ts";
import { type Agora, agora as agoraReal, dataValida, formatarData, paraMinutos } from "./datas.ts";
import { NEGOCIO } from "./negocio.ts";
import { type BuscarCep, verificarEndereco } from "./endereco.ts";

export interface Contexto {
  telefone: string; // do WhatsApp; a IA não informa nem muda
  agenda: Agenda;
  avisarJoao: (texto: string) => Promise<void>;
  agora?: () => Agora;
  buscarCep?: BuscarCep; // para os testes; normalmente consulta o ViaCEP
}

const ITENS_SCHEMA = {
  type: "array",
  description: "Itens do serviço. Use só os ids da tabela.",
  items: {
    type: "object",
    properties: {
      servico: { type: "string", enum: SERVICOS.map((s) => s.id) },
      quantidade: { type: "integer", minimum: 1 },
      gavetas: { type: "integer", minimum: 0, description: "Cômoda: número de gavetas" },
      portas: { type: "integer", minimum: 0, description: "Cômoda: número de portas" },
      cadeiras: { type: "integer", minimum: 0, description: "Mesa de jantar: cadeiras para montar" },
      metros: { type: "number", description: "Cortina: largura em metros" },
      pecas: { type: "integer", minimum: 1, maximum: 3, description: "Kit banheiro: quantas peças (3 = kit completo)" },
      desmontagem: {
        type: "string", enum: ["nao", "so_desmontar", "desmontar_e_montar"],
        description: "Só para móveis. so_desmontar = metade do preço; desmontar_e_montar = mudança.",
      },
    },
    required: ["servico", "quantidade"],
    additionalProperties: false,
  },
} as const;

export const FERRAMENTAS: Anthropic.Beta.BetaTool[] = [
  {
    name: "calcular_orcamento",
    description:
      "Calcula o preço e o tempo do serviço pela tabela do João. Use SEMPRE antes de falar qualquer valor ao cliente. " +
      "Informe a data (AAAA-MM-DD) se já estiver escolhida: domingo e feriado têm acréscimo de 30%.",
    input_schema: {
      type: "object",
      properties: {
        itens: ITENS_SCHEMA,
        bairro: { type: "string", description: "Bairro do cliente em Santos" },
        data: { type: "string", description: "Opcional. AAAA-MM-DD" },
      },
      required: ["itens", "bairro"],
      additionalProperties: false,
    },
  },
  {
    name: "verificar_endereco",
    description:
      "Confere pela base de CEPs dos Correios em que bairro de Santos fica uma rua (e o número, se tiver). " +
      "Use assim que o cliente passar a rua, ANTES de passar o valor final ou marcar, e use o bairro confirmado no orçamento. " +
      "Se o cliente só tiver o CEP, informe o CEP.",
    input_schema: {
      type: "object",
      properties: {
        rua: { type: "string", description: "Nome da rua, como o cliente escreveu (ex.: Av. Ana Costa)" },
        numero: { type: "integer", description: "Número do imóvel, se o cliente informou" },
        cep: { type: "string", description: "CEP, se o cliente informou" },
        bairro_informado: { type: "string", description: "O bairro que o cliente disse, para comparar" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "consultar_horarios",
    description:
      "Lista os próximos horários livres na agenda do João para esse serviço (o tempo é calculado pelos itens). " +
      "Ofereça ao cliente só horários que vieram daqui. Domingo e feriado só aparecem se o cliente pedir.",
    input_schema: {
      type: "object",
      properties: {
        itens: ITENS_SCHEMA,
        a_partir_de: { type: "string", description: "Opcional. AAAA-MM-DD, se o cliente quer a partir de uma data" },
        incluir_domingo_feriado: { type: "boolean", description: "true só se o cliente pediu domingo ou feriado" },
      },
      required: ["itens"],
      additionalProperties: false,
    },
  },
  {
    name: "agendar_servico",
    description:
      "Marca o serviço na agenda do João e avisa ele. Use só depois que o cliente confirmou: itens, valor, data, período, " +
      "nome e endereço completo. O valor é recalculado aqui pela tabela.",
    input_schema: {
      type: "object",
      properties: {
        itens: ITENS_SCHEMA,
        bairro: { type: "string" },
        dias: { type: "array", items: { type: "string" }, description: "AAAA-MM-DD. Duas datas só quando o período for dois_dias." },
        periodo: { type: "string", enum: ["manha", "tarde", "dia_inteiro", "dois_dias"] },
        nome_cliente: { type: "string" },
        endereco_completo: { type: "string", description: "Rua, número, complemento e bairro" },
        observacoes: { type: "string", description: "Opcional: andar, elevador, se pode fazer barulho depois das 18h etc." },
      },
      required: ["itens", "bairro", "dias", "periodo", "nome_cliente", "endereco_completo"],
      additionalProperties: false,
    },
  },
  {
    name: "listar_agendamentos_do_cliente",
    description: "Mostra os serviços já marcados para este cliente (pelo número de WhatsApp da conversa).",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "cancelar_agendamento",
    description:
      `Cancela um serviço deste cliente. Só é possível com pelo menos ${NEGOCIO.cancelamentoHorasAntes} hora de antecedência. ` +
      "Para remarcar: consulte os horários, confirme o novo com o cliente, cancele o antigo e marque o novo.",
    input_schema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "chamar_joao",
    description:
      "Manda um aviso para o WhatsApp pessoal do João quando algo foge das regras: serviço fora da tabela, " +
      "cliente insatisfeito, dúvida que você não sabe responder, pedido para falar com ele.",
    input_schema: {
      type: "object",
      properties: {
        motivo: { type: "string" },
        resumo: { type: "string", description: "Resumo da conversa e do que o cliente quer" },
      },
      required: ["motivo", "resumo"],
      additionalProperties: false,
    },
  },
];

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function textoOrcamento(o: Orcamento): string {
  const nomes = { um_periodo: "cabe em um período (manhã ou tarde)", dia_inteiro: "precisa do dia inteiro", dois_dias: "precisa de dois dias", longo_demais: "longo demais: chame o João" };
  return [
    ...o.linhas.map((l) => `- ${l.descricao}: ${brl(l.valor)}`),
    `TOTAL: ${brl(o.total)}`,
    `Tempo estimado: ${Math.floor(o.minutos / 60)}h${String(o.minutos % 60).padStart(2, "0")} (${nomes[o.duracao]})`,
    ...o.avisos.map((a) => `Aviso: ${a}`),
  ].filter(Boolean).join("\n");
}

function texto(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** Executa uma ferramenta. Erros voltam como texto para a IA corrigir ou explicar ao cliente. */
export async function executar(nome: string, entrada: Record<string, unknown>, ctx: Contexto): Promise<{ texto: string; erro?: boolean }> {
  const agora = (ctx.agora ?? agoraReal)();
  try {
    const itens = (entrada.itens ?? []) as ItemPedido[];
    switch (nome) {
      case "calcular_orcamento": {
        const data = texto(entrada.data) || undefined;
        return { texto: textoOrcamento(calcularOrcamento(itens, texto(entrada.bairro), data)) };
      }
      case "verificar_endereco": {
        const num = typeof entrada.numero === "number" ? entrada.numero : undefined;
        const r = await verificarEndereco(
          { rua: texto(entrada.rua), numero: num, cep: texto(entrada.cep), bairro_informado: texto(entrada.bairro_informado) },
          ctx.buscarCep,
        );
        return { texto: r.texto };
      }
      case "consultar_horarios": {
        // o bairro não muda o tempo; Aparecida só serve para o cálculo andar
        const o = calcularOrcamento(itens, "Aparecida");
        if (o.duracao === "longo_demais") return { texto: "Serviço longo demais para dois dias. Chame o João." };
        const ops = horariosLivres(await ctx.agenda.listar(), o.duracao, o.minutos, agora, {
          aPartirDe: texto(entrada.a_partir_de) || undefined,
          aceitaDomingoFeriado: entrada.incluir_domingo_feriado === true,
        });
        if (!ops.length) return { texto: "Nenhum horário livre nos próximos 60 dias. Chame o João." };
        return {
          texto: ops.map((op) =>
            `- ${op.descricao} | dias=${op.dias.join(",")} periodo=${op.periodo} | término previsto ${op.previsaoTermino}` +
            (op.domingoOuFeriado ? " | domingo/feriado: +30%" : "") +
            (op.perguntarBarulho ? " | passa das 18h: pergunte se pode fazer barulho" : ""),
          ).join("\n"),
        };
      }
      case "agendar_servico": {
        const dias = (entrada.dias ?? []) as string[];
        const periodo = entrada.periodo as Periodo;
        const nomeCliente = texto(entrada.nome_cliente), endereco = texto(entrada.endereco_completo);
        if (!nomeCliente || !endereco) return { texto: "Falta o nome ou o endereço completo do cliente.", erro: true };
        if (!dias.length || !dias.every(dataValida)) return { texto: "Datas inválidas. Use AAAA-MM-DD.", erro: true };
        const o = calcularOrcamento(itens, texto(entrada.bairro), dias[0]);
        const reservas = await ctx.agenda.listar();
        const problema = conferirHorario(reservas, dias, periodo, o.duracao, agora);
        if (problema) return { texto: `Não foi possível marcar: ${problema} Consulte os horários de novo.`, erro: true };
        const op = montarOpcao(dias, periodo, o.minutos);
        const r: Reserva = {
          id: randomUUID().slice(0, 8), telefone: ctx.telefone, cliente: nomeCliente, endereco,
          bairro: o.deslocamento.bairro, dias, periodo, inicio: op.inicio, previsaoTermino: op.previsaoTermino,
          minutos: o.minutos, itens: o.linhas.map((l) => `${l.descricao}: ${brl(l.valor)}`), valorTotal: o.total,
          observacoes: texto(entrada.observacoes), criadaEm: `${agora.data} ${agora.hora}`,
        };
        await ctx.agenda.criar(r);
        await ctx.avisarJoao(
          `Novo serviço marcado!\n${op.descricao}\nCliente: ${r.cliente} (${r.telefone})\nEndereço: ${r.endereco}\n` +
          `${r.itens.join("\n")}\nTotal: ${brl(r.valorTotal)} | término previsto ${r.previsaoTermino}` +
          (r.observacoes ? `\nObs.: ${r.observacoes}` : ""),
        );
        return {
          texto: `Marcado! Código ${r.id}. ${op.descricao}. Total ${brl(r.valorTotal)}. Término previsto ${r.previsaoTermino}. O João já foi avisado.`,
        };
      }
      case "listar_agendamentos_do_cliente": {
        const meus = (await ctx.agenda.listar()).filter((r) => r.telefone === ctx.telefone && r.dias[r.dias.length - 1] >= agora.data);
        if (!meus.length) return { texto: "Nenhum serviço marcado para este cliente." };
        return {
          texto: meus.map((r) =>
            `- Código ${r.id}: ${r.dias.map(formatarData).join(" e ")}, a partir das ${r.inicio}. ${r.itens.join("; ")}. Total ${brl(r.valorTotal)}.`,
          ).join("\n"),
        };
      }
      case "cancelar_agendamento": {
        const r = (await ctx.agenda.listar()).find((x) => x.id === texto(entrada.id) && x.telefone === ctx.telefone);
        if (!r) return { texto: "Não achei esse código entre os serviços deste cliente.", erro: true };
        const faltam = r.dias[0] === agora.data ? paraMinutos(r.inicio) - paraMinutos(agora.hora) : r.dias[0] > agora.data ? Infinity : -1;
        if (faltam < NEGOCIO.cancelamentoHorasAntes * 60) {
          return { texto: `Não dá para cancelar: faltam menos de ${NEGOCIO.cancelamentoHorasAntes} hora para o serviço. Chame o João.`, erro: true };
        }
        await ctx.agenda.cancelar(r.id);
        await ctx.avisarJoao(`Serviço CANCELADO pelo cliente: ${r.cliente} (${r.telefone}), ${r.dias.map(formatarData).join(" e ")} a partir das ${r.inicio}.`);
        return { texto: `Cancelado (código ${r.id}). O João foi avisado.` };
      }
      case "chamar_joao": {
        await ctx.avisarJoao(`Cliente ${ctx.telefone} precisa de você.\nMotivo: ${texto(entrada.motivo)}\n${texto(entrada.resumo)}`);
        return { texto: "O João foi avisado e vai responder o cliente assim que puder." };
      }
    }
    return { texto: `Ferramenta desconhecida: ${nome}`, erro: true };
  } catch (e) {
    if (e instanceof ErroOrcamento) return { texto: e.message, erro: true };
    throw e;
  }
}
