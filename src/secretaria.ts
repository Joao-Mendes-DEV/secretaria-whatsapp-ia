// A conversa com o Claude: guarda o histórico de cada cliente, chama as ferramentas
// e devolve o texto para mandar no WhatsApp.

import Anthropic from "@anthropic-ai/sdk";
import { FERRAMENTAS, executar, type Contexto } from "./ferramentas.ts";
import { instrucoes } from "./instrucoes.ts";
import { agora as agoraReal, formatarData } from "./datas.ts";

export const MODELO_PADRAO = "claude-opus-5-5";

// US$ por milhão de tokens: [entrada, saída, leitura do cache, escrita no cache]
const PRECOS: Record<string, [number, number, number, number]> = {
  "claude-opus-5-5": [4, 20, 0.2, 5],
  "claude-sonnet-5-5": [2, 10, 0.1, 2.5],
  "claude-haiku-5-5": [0.1, 0.5, 0.01, 0.125],
};

// Modelos que aceitam o "plano B" do servidor quando recusam uma mensagem por segurança.
const COM_FALLBACK = ["claude-opus-5-5", "claude-sonnet-5-5"];

export interface Uso {
  entrada: number;
  saida: number;
  cacheLido: number;
  cacheEscrito: number;
  dolares: number;
}

export interface Resposta {
  texto: string;
  ferramentas: { nome: string; entrada: unknown; resultado: string }[];
  uso: Uso;
}

export interface Config {
  modelo?: string;
  esforco?: "low" | "medium" | "high";
  client?: Anthropic;
}

export class Conversa {
  historico: Anthropic.Beta.BetaMessageParam[] = [];
  ctx: Contexto;
  modelo: string;
  esforco: "low" | "medium" | "high";
  client: Anthropic;

  constructor(ctx: Contexto, cfg: Config = {}) {
    this.ctx = ctx;
    this.modelo = cfg.modelo ?? MODELO_PADRAO;
    this.esforco = cfg.esforco ?? "medium";
    this.client = cfg.client ?? new Anthropic();
  }

  /** Mensagem do cliente (texto e, opcionalmente, fotos) -> resposta da secretária. */
  async responder(texto: string, imagens: { base64: string; tipo: "image/jpeg" | "image/png" | "image/webp" }[] = []): Promise<Resposta> {
    const agora = (this.ctx.agora ?? agoraReal)();
    const conteudo: Anthropic.Beta.BetaContentBlockParam[] = [
      ...imagens.map((im) => ({ type: "image" as const, source: { type: "base64" as const, media_type: im.tipo, data: im.base64 } })),
      { type: "text", text: `[recebida em ${formatarData(agora.data)}, ${agora.hora}]\n${texto}` },
    ];
    this.historico.push({ role: "user", content: conteudo });

    const uso: Uso = { entrada: 0, saida: 0, cacheLido: 0, cacheEscrito: 0, dolares: 0 };
    const ferramentas: Resposta["ferramentas"] = [];

    for (let volta = 0; volta < 10; volta++) {
      const r = await this.client.beta.messages.create({
        model: this.modelo,
        max_tokens: 16000,
        system: instrucoes(),
        tools: FERRAMENTAS,
        messages: this.historico,
        cache_control: { type: "ephemeral" },
        output_config: { effort: this.esforco },
        ...(COM_FALLBACK.includes(this.modelo)
          ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
          : {}),
      });
      this.somarUso(uso, r.usage);

      if (r.stop_reason === "refusal") {
        // o modelo (e o plano B) recusou: não guardamos essa volta e passamos para o João
        await this.ctx.avisarJoao(`A assistente não conseguiu responder o cliente ${this.ctx.telefone}. Última mensagem: "${texto}"`);
        return { texto: "Vou pedir para o João responder o senhor pessoalmente, tudo bem? Ele retorna assim que puder.", ferramentas, uso };
      }

      this.historico.push({ role: "assistant", content: r.content });

      const pedidos = r.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (r.stop_reason !== "tool_use" || !pedidos.length) {
        const resposta = r.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("\n").trim();
        return { texto: resposta, ferramentas, uso };
      }

      const resultados: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const p of pedidos) {
        const res = await executar(p.name, p.input as Record<string, unknown>, this.ctx);
        ferramentas.push({ nome: p.name, entrada: p.input, resultado: res.texto });
        resultados.push({ type: "tool_result", tool_use_id: p.id, content: res.texto, ...(res.erro ? { is_error: true } : {}) });
      }
      this.historico.push({ role: "user", content: resultados });
    }
    await this.ctx.avisarJoao(`A assistente se enrolou na conversa com ${this.ctx.telefone}. Dê uma olhada.`);
    return { texto: "Um momento, por favor: vou confirmar com o João e já retorno.", ferramentas, uso };
  }

  private somarUso(u: Uso, r: Anthropic.Beta.BetaUsage): void {
    const e = r.input_tokens, s = r.output_tokens;
    const cl = r.cache_read_input_tokens ?? 0, ce = r.cache_creation_input_tokens ?? 0;
    u.entrada += e; u.saida += s; u.cacheLido += cl; u.cacheEscrito += ce;
    const p = PRECOS[this.modelo];
    if (p) u.dolares += (e * p[0] + s * p[1] + cl * p[2] + ce * p[3]) / 1e6;
  }
}
