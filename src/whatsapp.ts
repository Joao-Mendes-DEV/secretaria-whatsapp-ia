// Conversa com a API oficial do WhatsApp (WhatsApp Business Cloud API, da Meta):
// lê as mensagens que chegam no webhook, confere a assinatura e manda as respostas.

import { createHmac, timingSafeEqual } from "node:crypto";

export interface MensagemRecebida {
  id: string; // id da mensagem no WhatsApp (a Meta às vezes manda a mesma duas vezes)
  de: string; // número do cliente, só dígitos, com 55 na frente
  nome?: string; // nome do perfil do WhatsApp do cliente
  tipo: "texto" | "imagem" | "outro";
  texto: string; // texto, legenda da foto ou descrição do que chegou
  imagemId?: string; // para baixar a foto
  original: string; // tipo que a Meta informou (text, image, audio, location...)
}

/** Tira do corpo do webhook só as mensagens novas (ignora avisos de entregue/lida). */
export function lerWebhook(corpo: unknown): MensagemRecebida[] {
  const msgs: MensagemRecebida[] = [];
  const entradas = (corpo as { entry?: unknown[] })?.entry ?? [];
  for (const e of entradas as { changes?: { value?: any }[] }[]) {
    for (const c of e.changes ?? []) {
      const v = c.value ?? {};
      const nomes = new Map<string, string>((v.contacts ?? []).map((k: any) => [k.wa_id, k.profile?.name]));
      for (const m of v.messages ?? []) {
        const base = { id: String(m.id), de: String(m.from), nome: nomes.get(m.from), original: String(m.type) };
        switch (m.type) {
          case "text":
            msgs.push({ ...base, tipo: "texto", texto: m.text?.body ?? "" });
            break;
          case "image":
            msgs.push({ ...base, tipo: "imagem", texto: m.image?.caption ?? "", imagemId: m.image?.id });
            break;
          case "button":
            msgs.push({ ...base, tipo: "texto", texto: m.button?.text ?? "" });
            break;
          case "interactive": {
            const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
            msgs.push({ ...base, tipo: "texto", texto: r?.title ?? "" });
            break;
          }
          case "location": {
            const l = m.location ?? {};
            const partes = [l.name, l.address, `coordenadas ${l.latitude}, ${l.longitude}`].filter(Boolean);
            msgs.push({ ...base, tipo: "texto", texto: `[O cliente mandou a localização: ${partes.join(" - ")}]` });
            break;
          }
          default:
            msgs.push({ ...base, tipo: "outro", texto: "" });
        }
      }
    }
  }
  return msgs;
}

/** Mensagens que a Meta não conseguiu entregar, com o motivo. */
export function lerFalhas(corpo: unknown): { para: string; codigo?: number; motivo: string }[] {
  const falhas: { para: string; codigo?: number; motivo: string }[] = [];
  for (const e of ((corpo as { entry?: any[] })?.entry ?? [])) {
    for (const c of e.changes ?? []) {
      for (const s of c.value?.statuses ?? []) {
        if (s.status !== "failed") continue;
        for (const err of s.errors?.length ? s.errors : [{}]) {
          falhas.push({ para: String(s.recipient_id), codigo: err.code, motivo: [err.title, err.error_data?.details].filter(Boolean).join(": ") || "sem detalhes" });
        }
      }
    }
  }
  return falhas;
}

/** Confere se o webhook veio mesmo da Meta (cabeçalho X-Hub-Signature-256). */
export function assinaturaValida(corpoBruto: Buffer | string, cabecalho: string | undefined, segredoDoApp: string): boolean {
  if (!cabecalho?.startsWith("sha256=")) return false;
  const esperado = createHmac("sha256", segredoDoApp).update(corpoBruto).digest();
  const recebido = Buffer.from(cabecalho.slice(7), "hex");
  return recebido.length === esperado.length && timingSafeEqual(recebido, esperado);
}

/**
 * Compara números de WhatsApp. No Brasil, o WhatsApp às vezes entrega o número de celular
 * sem o 9 da frente (5513 9156-5549 em vez de 5513 99156-5549), então aceita as duas formas.
 */
export function mesmoNumero(a: string, b: string): boolean {
  const norm = (n: string) => {
    const d = n.replace(/\D/g, "");
    return /^55\d{2}9\d{8}$/.test(d) ? d.slice(0, 4) + d.slice(5) : d;
  };
  return norm(a) === norm(b);
}

export class ErroWhatsApp extends Error {
  codigo: number | undefined;
  constructor(codigo: number | undefined, mensagem: string) {
    super(mensagem);
    this.codigo = codigo;
  }
}

export interface ConfigWhatsApp {
  token: string; // token de acesso (Meta > WhatsApp > Configuração da API, ou de um usuário do sistema)
  numeroId: string; // "Identificador do número de telefone" (Phone number ID), não o número em si
  versao?: string; // versão da Graph API
  fetch?: typeof fetch; // para os testes
}

export class WhatsApp {
  private base: string;
  private f: typeof fetch;
  private cfg: ConfigWhatsApp;

  constructor(cfg: ConfigWhatsApp) {
    this.cfg = cfg;
    this.base = `https://graph.facebook.com/${cfg.versao ?? "v25.0"}`;
    this.f = cfg.fetch ?? fetch;
  }

  private async chamar(caminho: string, corpo: unknown): Promise<any> {
    const r = await this.f(`${this.base}/${caminho}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.cfg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
    });
    const json: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new ErroWhatsApp(json?.error?.code, json?.error?.message ?? `HTTP ${r.status}`);
    return json;
  }

  async enviarTexto(para: string, texto: string): Promise<void> {
    // o WhatsApp aceita até 4096 caracteres por mensagem
    for (let i = 0; i < texto.length; i += 4096) {
      await this.chamar(`${this.cfg.numeroId}/messages`, {
        messaging_product: "whatsapp",
        to: para,
        type: "text",
        text: { body: texto.slice(i, i + 4096), preview_url: false },
      });
    }
  }

  /** Mensagem pronta (modelo aprovado pela Meta), para quando já passaram 24h da última mensagem da pessoa. */
  async enviarModelo(para: string, nome: string, idioma: string, parametros: string[]): Promise<void> {
    await this.chamar(`${this.cfg.numeroId}/messages`, {
      messaging_product: "whatsapp",
      to: para,
      type: "template",
      template: {
        name: nome,
        language: { code: idioma },
        components: parametros.length
          ? [{ type: "body", parameters: parametros.map((p) => ({ type: "text", text: p })) }]
          : [],
      },
    });
  }

  /** Marca como lida (os dois tiques azuis) e mostra "digitando..." enquanto ela pensa. */
  async marcarLidaEDigitando(mensagemId: string): Promise<void> {
    await this.chamar(`${this.cfg.numeroId}/messages`, {
      messaging_product: "whatsapp",
      status: "read",
      message_id: mensagemId,
      typing_indicator: { type: "text" },
    });
  }

  /** Baixa uma foto que o cliente mandou. */
  async baixarMidia(midiaId: string): Promise<{ base64: string; tipo: string }> {
    const auth = { Authorization: `Bearer ${this.cfg.token}` };
    const info: any = await (await this.f(`${this.base}/${midiaId}`, { headers: auth })).json();
    if (!info?.url) throw new ErroWhatsApp(info?.error?.code, info?.error?.message ?? "mídia sem endereço");
    const r = await this.f(info.url, { headers: auth });
    if (!r.ok) throw new ErroWhatsApp(undefined, `não consegui baixar a mídia (HTTP ${r.status})`);
    return { base64: Buffer.from(await r.arrayBuffer()).toString("base64"), tipo: String(info.mime_type ?? "").split(";")[0] };
  }
}
