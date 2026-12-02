// Organiza o atendimento no WhatsApp: uma conversa para cada cliente, junta as mensagens
// que chegam seguidas numa resposta só, e atende os comandos do João.
//
// Comandos que o João manda do WhatsApp pessoal para o número do bot:
//   pausar 13999998888        a secretária para de responder esse cliente (o João assume)
//   voltar 13999998888        a secretária volta a responder
//   responder 13999998888 Olá, aqui é o João...   manda a mensagem para o cliente pelo número do bot
//   pausados                  lista os clientes pausados
//   ajuda                     mostra os comandos

import type { Resposta } from "./secretaria.ts";
import { type MensagemRecebida, mesmoNumero } from "./whatsapp.ts";

type Imagem = { base64: string; tipo: "image/jpeg" | "image/png" | "image/webp" };
const TIPOS_IMAGEM = ["image/jpeg", "image/png", "image/webp"];

export interface ConversaCliente {
  responder(texto: string, imagens?: Imagem[]): Promise<Resposta>;
}

export interface Dependencias {
  numeroJoao: string;
  enviar(para: string, texto: string): Promise<void>;
  avisarJoao(texto: string): Promise<void>;
  baixarImagem(midiaId: string): Promise<{ base64: string; tipo: string }>;
  criarConversa(telefone: string): ConversaCliente;
  marcarLida?(mensagemId: string): Promise<void>;
  /** Espera um pouco antes de responder, para juntar mensagens mandadas em sequência. */
  aguardarMs?: number;
  /** Conversa parada há mais tempo que isso recomeça do zero. */
  esquecerDepoisDeMs?: number;
  log?(texto: string): void;
}

interface Cliente {
  conversa: ConversaCliente;
  fila: MensagemRecebida[];
  ocupado: boolean;
  ultimaVez: number;
  primeira: boolean;
  notas: string[]; // o que o João respondeu pessoalmente, para a secretária saber
}

const AJUDA =
  "Comandos da secretária:\n" +
  "*pausar 13999998888*: ela para de responder esse cliente e as mensagens dele vêm para você\n" +
  "*voltar 13999998888*: ela volta a responder\n" +
  "*responder 13999998888 texto*: manda o texto para o cliente pelo número do bot\n" +
  "*pausados*: lista quem está pausado";

export class Atendimento {
  private clientes = new Map<string, Cliente>();
  private pausados = new Set<string>();
  private vistas: string[] = [];
  private d: Required<Omit<Dependencias, "marcarLida">> & Pick<Dependencias, "marcarLida">;

  constructor(dep: Dependencias) {
    this.d = { aguardarMs: 4000, esquecerDepoisDeMs: 3 * 24 * 3600_000, log: console.log, ...dep };
  }

  /** Recebe uma mensagem do webhook. Não espera a resposta da secretária. */
  receber(m: MensagemRecebida): void {
    if (this.vistas.includes(m.id)) return; // a Meta reenviou a mesma mensagem
    this.vistas.push(m.id);
    if (this.vistas.length > 500) this.vistas.shift();

    if (mesmoNumero(m.de, this.d.numeroJoao)) {
      void this.comandoDoJoao(m.texto).catch((e) => this.d.log(`Erro no comando do João: ${(e as Error).message}`));
      return;
    }
    if (["reaction", "sticker", "unsupported", "system", "ephemeral"].includes(m.original)) return;

    if (this.estaPausado(m.de)) {
      const oque = m.tipo === "texto" ? m.texto : `[${m.original}]${m.texto ? " " + m.texto : ""}`;
      void this.d.avisarJoao(`${this.quem(m)} (pausado): ${oque}`).catch(() => {});
      return;
    }

    const c = this.cliente(m.de);
    c.fila.push(m);
    if (!c.ocupado) void this.atender(m.de, c);
  }

  /** Esperar terminar tudo o que está em andamento (para os testes). */
  async ocioso(): Promise<void> {
    while ([...this.clientes.values()].some((c) => c.ocupado)) await new Promise((r) => setTimeout(r, 5));
  }

  private cliente(tel: string): Cliente {
    const agora = Date.now();
    for (const [k, c] of this.clientes) {
      if (!c.ocupado && agora - c.ultimaVez > this.d.esquecerDepoisDeMs) this.clientes.delete(k);
    }
    let c = this.clientes.get(tel);
    if (!c) {
      c = { conversa: this.d.criarConversa(tel), fila: [], ocupado: false, ultimaVez: agora, primeira: true, notas: [] };
      this.clientes.set(tel, c);
    }
    c.ultimaVez = agora;
    return c;
  }

  private async atender(tel: string, c: Cliente): Promise<void> {
    c.ocupado = true;
    try {
      while (c.fila.length) {
        await new Promise((r) => setTimeout(r, this.d.aguardarMs));
        const lote = c.fila.splice(0);
        if (this.estaPausado(tel)) break;
        const ultima = lote[lote.length - 1];
        await this.d.marcarLida?.(ultima.id).catch(() => {});

        const textos: string[] = [];
        const imagens: Imagem[] = [];
        const nome = lote.find((m) => m.nome)?.nome;
        if (c.primeira && nome) textos.push(`[Nome do cliente no WhatsApp: ${nome}]`);
        if (c.notas.length) textos.push(...c.notas.splice(0).map((n) => `[O João respondeu ao cliente pessoalmente: "${n}"]`));
        for (const m of lote) {
          if (m.tipo === "imagem" && m.imagemId) {
            try {
              const im = await this.d.baixarImagem(m.imagemId);
              if (TIPOS_IMAGEM.includes(im.tipo)) imagens.push(im as Imagem);
              else textos.push("[O cliente mandou uma imagem num formato que não consigo abrir.]");
            } catch (e) {
              this.d.log(`Não consegui baixar a foto de ${tel}: ${(e as Error).message}`);
              textos.push("[O cliente mandou uma foto, mas ela não abriu. Peça para mandar de novo.]");
            }
            if (m.texto) textos.push(m.texto);
          } else if (m.tipo === "texto") {
            textos.push(m.texto);
          } else {
            textos.push(DESCRICAO[m.original] ?? `[O cliente mandou algo que você não consegue ver (${m.original}). Peça para escrever.]`);
          }
        }
        c.primeira = false;

        let resposta: string;
        try {
          resposta = (await c.conversa.responder(textos.join("\n"), imagens)).texto;
        } catch (e) {
          this.d.log(`Erro na secretária (${tel}): ${(e as Error).message}`);
          await this.d.avisarJoao(`A secretária teve um erro ao responder ${this.quem(ultima)}. Última mensagem: "${textos.join(" ")}"`).catch(() => {});
          resposta = "Desculpe, tive um problema para responder agora. O João vai retornar o seu contato assim que possível.";
        }
        if (resposta) await this.d.enviar(tel, resposta);
      }
    } catch (e) {
      this.d.log(`Erro ao atender ${tel}: ${(e as Error).message}`);
    } finally {
      c.ocupado = false;
      c.ultimaVez = Date.now();
    }
  }

  private async comandoDoJoao(texto: string): Promise<void> {
    const m = texto.trim().match(/^(\S+)\s*((?:\+?55\s?)?\(?\d{2}\)?\s?9?\s?\d{4}[\s-]?\d{4})?\s*([\s\S]*)$/);
    const cmd = (m?.[1] ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    const num = m?.[2] ? numeroCompleto(m[2]) : undefined;
    const resto = (m?.[3] ?? "").trim();

    if (cmd === "pausados") {
      await this.d.avisarJoao(this.pausados.size ? `Pausados: ${[...this.pausados].join(", ")}` : "Nenhum cliente pausado.");
    } else if (cmd === "pausar" && num) {
      this.pausados.add(num);
      await this.d.avisarJoao(`Pausado: ${num}. As mensagens dele vão chegar aqui para você. Para responder: *responder ${num} texto*`);
    } else if (cmd === "voltar" && num) {
      for (const p of this.pausados) if (mesmoNumero(p, num)) this.pausados.delete(p);
      await this.d.avisarJoao(`A secretária voltou a atender ${num}.`);
    } else if (cmd === "responder" && num && resto) {
      await this.d.enviar(num, resto);
      (this.clientePorNumero(num) ?? this.cliente(num)).notas.push(resto);
      await this.d.avisarJoao(`Enviado para ${num}.`);
    } else {
      await this.d.avisarJoao(AJUDA);
    }
  }

  private estaPausado(tel: string): boolean {
    return [...this.pausados].some((p) => mesmoNumero(p, tel));
  }

  private clientePorNumero(num: string): Cliente | undefined {
    for (const [k, c] of this.clientes) if (mesmoNumero(k, num)) return c;
  }

  private quem(m: MensagemRecebida): string {
    return m.nome ? `${m.nome} (${m.de})` : m.de;
  }
}

const DESCRICAO: Record<string, string> = {
  audio: "[O cliente mandou um áudio, que você não consegue ouvir. Peça com educação para ele escrever.]",
  video: "[O cliente mandou um vídeo, que você não consegue ver. Peça uma foto ou que ele escreva.]",
  document: "[O cliente mandou um arquivo, que você não consegue abrir. Se for o manual, peça uma foto da capa ou da lista de peças.]",
  contacts: "[O cliente mandou um contato. Pergunte do que se trata.]",
};

/** "13 99999-8888" -> "5513999998888". Número que já vem com 55 fica como está. */
export function numeroCompleto(n: string): string {
  const d = n.replace(/\D/g, "");
  return d.length <= 11 ? `55${d}` : d;
}
