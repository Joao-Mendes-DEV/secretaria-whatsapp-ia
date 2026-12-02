// Cálculo do orçamento. A IA nunca faz conta: ela manda a lista de itens e o bairro,
// e o preço e o tempo saem daqui, sempre pela tabela de negocio.ts.

import {
  BAIRROS_ATENDIDOS, DESCONTO_QUADROS, NEGOCIO, OUTROS_BAIRROS_KM, PERIODOS, SERVICOS,
  type Detalhe, type Servico,
} from "./negocio.ts";
import { dataValida, diaDaSemana, feriado } from "./datas.ts";

export type Desmontagem = "nao" | "so_desmontar" | "desmontar_e_montar";

export interface ItemPedido {
  servico: string;
  quantidade: number;
  gavetas?: number;
  portas?: number;
  cadeiras?: number;
  metros?: number;
  pecas?: number;
  desmontagem?: Desmontagem;
}

export type Duracao = "um_periodo" | "dia_inteiro" | "dois_dias" | "longo_demais";

export interface Orcamento {
  linhas: { descricao: string; valor: number }[];
  subtotal: number;
  descontoQuadros: number;
  deslocamento: { bairro: string; situacao: "atendido" | "com_taxa"; km: number; valor: number; estimado: boolean };
  acrescimoDomingoFeriado: number;
  total: number;
  minutos: number;
  duracao: Duracao;
  avisos: string[];
}

export class ErroOrcamento extends Error {}

function normalizar(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/\b(bairro|santos|sp)\b/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

const APELIDOS: Record<string, string> = {
  "vila matias": "Vila Mathias", "pompeia": "Pompeia", "jose menino": "José Menino",
  "ponta praia": "Ponta da Praia", "centro historico": "Centro", "estuario": "Estuário",
  "embare": "Embaré", "boqueirao": "Boqueirão", "paqueta": "Paquetá", "marape": "Marapé",
  "sabo": "Saboó", "saboo": "Saboó", "radio clube": "Rádio Clube", "morro sao bento": "Morro São Bento",
  "morro jose menino": "Morro José Menino", "jardim sao manoel": "Jardim São Manoel",
};

/** Bairro com nome oficial e taxa. null = não reconhecido (pode ser fora de Santos). */
export function deslocamento(bairro: string): Orcamento["deslocamento"] | null {
  const n = normalizar(bairro);
  const nome = APELIDOS[n]
    ?? BAIRROS_ATENDIDOS.find((b) => normalizar(b) === n)
    ?? Object.keys(OUTROS_BAIRROS_KM).find((b) => normalizar(b) === n);
  if (!nome) return null;
  if (BAIRROS_ATENDIDOS.includes(nome)) {
    return { bairro: nome, situacao: "atendido", km: 0, valor: 0, estimado: false };
  }
  const km = OUTROS_BAIRROS_KM[nome];
  return { bairro: nome, situacao: "com_taxa", km, valor: km * NEGOCIO.kmTaxa, estimado: true };
}

export function domingoOuFeriado(data: string): boolean {
  return diaDaSemana(data) === 0 || feriado(data) !== null;
}

export function duracaoDe(minutos: number): Duracao {
  if (minutos <= PERIODOS.manha.minutos) return "um_periodo";
  if (minutos <= PERIODOS.dia_inteiro.minutos) return "dia_inteiro";
  if (minutos <= 2 * PERIODOS.dia_inteiro.minutos) return "dois_dias";
  return "longo_demais";
}

const reais = (v: number) => Math.round(v * 100) / 100;

function servico(id: string): Servico {
  const s = SERVICOS.find((x) => x.id === id);
  if (!s) throw new ErroOrcamento(`Serviço "${id}" não existe na tabela. Use só os ids da tabela.`);
  return s;
}

function descreve(s: Servico, it: ItemPedido): string {
  const extras: string[] = [];
  if (it.gavetas) extras.push(`${it.gavetas} gaveta(s)`);
  if (it.portas) extras.push(`${it.portas} porta(s)`);
  if (it.cadeiras) extras.push(`${it.cadeiras} cadeira(s)`);
  if (it.metros) extras.push(`${it.metros} m`);
  if (s.id === "kit_banheiro") extras.push(`${it.pecas ?? 3} peça(s)`);
  if (it.desmontagem === "so_desmontar") extras.push("só desmontagem");
  if (it.desmontagem === "desmontar_e_montar") extras.push("desmontar e montar");
  return `${it.quantidade}x ${s.nome}${extras.length ? ` (${extras.join(", ")})` : ""}`;
}

/** data (opcional, AAAA-MM-DD): se for domingo ou feriado, entra o acréscimo de 30%. */
export function calcularOrcamento(itens: ItemPedido[], bairro: string, data?: string): Orcamento {
  if (!itens.length) throw new ErroOrcamento("A lista de itens está vazia.");
  const desl = deslocamento(bairro);
  if (!desl) {
    throw new ErroOrcamento(
      `Bairro "${bairro}" não reconhecido. Confirme com o cliente o nome do bairro e se é em Santos ` +
      `(João só atende Santos). Se for de Santos e mesmo assim não for reconhecido, chame o João.`,
    );
  }
  if (data !== undefined && !dataValida(data)) throw new ErroOrcamento(`Data inválida: ${data}. Use AAAA-MM-DD.`);

  const linhas: Orcamento["linhas"] = [];
  const avisos: string[] = [];
  let subtotal = 0, minutosMoveis = 0, minutosInstal = 0, quadros = 0, totalQuadros = 0;

  for (const it of itens) {
    const s = servico(it.servico);
    if (!Number.isInteger(it.quantidade) || it.quantidade < 1) throw new ErroOrcamento(`Quantidade inválida em ${s.nome}.`);
    for (const campo of s.pede ?? []) {
      const v = it[campo as Detalhe];
      if (campo === "pecas" && v === undefined) continue; // kit completo
      if (v === undefined || v < 0 || (campo !== "portas" && campo !== "gavetas" && campo !== "cadeiras" && v <= 0)) {
        throw new ErroOrcamento(`Falta informar "${campo}" para ${s.nome}. Pergunte ao cliente.`);
      }
    }
    if (s.id === "comoda" && !it.gavetas && !it.portas) {
      throw new ErroOrcamento("Para a cômoda, pergunte quantas gavetas e quantas portas ela tem.");
    }
    const desm = it.desmontagem ?? "nao";
    if (desm !== "nao" && s.tipo !== "movel") throw new ErroOrcamento(`Desmontagem só vale para móveis (não para ${s.nome}).`);
    const fator = desm === "so_desmontar" ? 0.5 : desm === "desmontar_e_montar" ? 1.5 : 1;

    const valor = reais(s.preco(it) * it.quantidade * fator);
    const min = Math.round(s.minutos(it) * it.quantidade * fator);
    linhas.push({ descricao: descreve(s, it), valor });
    subtotal += valor;
    if (s.tipo === "movel") minutosMoveis += min; else minutosInstal += min;
    if (s.quadro) { quadros += it.quantidade; totalQuadros += valor; }
    if (desm !== "nao") avisos.push("Na desmontagem, o João não leva as peças embora para descarte, mas pode ajudar a descer as peças.");
  }

  let descontoQuadros = 0;
  const faixa = DESCONTO_QUADROS.find((f) => quadros > f.acimaDe);
  if (faixa) {
    descontoQuadros = reais(totalQuadros * faixa.desconto);
    linhas.push({ descricao: `Desconto de ${faixa.desconto * 100}% nos quadros (${quadros} quadros)`, valor: -descontoQuadros });
  }
  if (desl.valor > 0) {
    linhas.push({ descricao: `Deslocamento até ${desl.bairro} (${desl.km} km x R$ ${NEGOCIO.kmTaxa})`, valor: desl.valor });
  }

  let total = reais(subtotal - descontoQuadros + desl.valor);
  let acrescimo = 0;
  if (data && domingoOuFeriado(data)) {
    acrescimo = reais(total * NEGOCIO.acrescimoDomingoFeriado);
    linhas.push({ descricao: `Acréscimo de domingo/feriado (${NEGOCIO.acrescimoDomingoFeriado * 100}%)`, valor: acrescimo });
    total = reais(total + acrescimo);
  }

  const minutos = minutosMoveis + (minutosInstal > 0 ? minutosInstal + NEGOCIO.margemMinutos : 0);
  const duracao = duracaoDe(minutos);
  if (duracao === "longo_demais") avisos.push("Serviço longo demais para dois dias: chame o João para combinar.");
  if (desl.estimado) avisos.push("A distância do deslocamento é aproximada.");
  if (itens.some((i) => i.servico.startsWith("tv_"))) avisos.push("O suporte da TV é sempre do cliente.");

  return {
    linhas, subtotal: reais(subtotal), descontoQuadros, deslocamento: desl,
    acrescimoDomingoFeriado: acrescimo, total, minutos, duracao, avisos,
  };
}
