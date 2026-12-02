// Servidor da secretária no WhatsApp. Recebe as mensagens da Meta (webhook) e responde.
// Rodar: npm run servidor   (no Fly.io ele roda sozinho, sempre ligado)

import { createServer, type IncomingMessage } from "node:http";
import { type Agenda, AgendaLocal } from "./agenda.ts";
import { AgendaGoogle } from "./agenda-google.ts";
import { Conversa, MODELO_PADRAO } from "./secretaria.ts";
import { Atendimento } from "./atendimento.ts";
import { WhatsApp, assinaturaValida, lerFalhas, lerWebhook } from "./whatsapp.ts";

const env = process.env;
const faltando = ["ANTHROPIC_API_KEY", "WHATSAPP_TOKEN", "WHATSAPP_NUMERO_ID", "WHATSAPP_SEGREDO_APP", "WHATSAPP_TOKEN_VERIFICACAO", "WHATSAPP_NUMERO_JOAO"]
  .filter((k) => !env[k]);
if (env.AGENDA === "google" && !env.GOOGLE_AGENDA_ID) faltando.push("GOOGLE_AGENDA_ID");
if (faltando.length) {
  console.log(`Falta configurar no .env: ${faltando.join(", ")}`);
  process.exit(1);
}

const log = (t: string) => console.log(`[${new Date().toISOString()}] ${t}`);
const modelo = env.MODELO || MODELO_PADRAO;
const esforco = (env.ESFORCO as "low" | "medium" | "high") || "medium";
const agenda: Agenda = env.AGENDA === "google"
  ? new AgendaGoogle(env.GOOGLE_AGENDA_ID!, env.GOOGLE_CREDENCIAIS_JSON || env.GOOGLE_CREDENCIAIS || "credenciais/google.json")
  : new AgendaLocal("dados/agenda-local.json");
const wa = new WhatsApp({ token: env.WHATSAPP_TOKEN!, numeroId: env.WHATSAPP_NUMERO_ID!, versao: env.WHATSAPP_API_VERSAO || undefined });
const joao = env.WHATSAPP_NUMERO_JOAO!.replace(/\D/g, "");

// Aviso para o WhatsApp pessoal do João. A Meta só deixa o bot mandar mensagem livre para quem
// falou com ele nas últimas 24 horas; fora disso, precisa de um modelo aprovado (WHATSAPP_MODELO_AVISO).
async function avisarJoao(texto: string): Promise<void> {
  try {
    await wa.enviarTexto(joao, texto);
  } catch (e) {
    const modeloAviso = env.WHATSAPP_MODELO_AVISO;
    if (!modeloAviso) {
      log(`Não consegui avisar o João: ${(e as Error).message}. Aviso: ${texto}`);
      return;
    }
    try {
      // parâmetro de modelo não aceita quebra de linha nem texto muito longo
      const curto = texto.replace(/\s*\n\s*/g, " | ").replace(/\s{4,}/g, " ").slice(0, 1000);
      await wa.enviarModelo(joao, modeloAviso, env.WHATSAPP_MODELO_IDIOMA || "pt_BR", [curto]);
    } catch (e2) {
      log(`Não consegui avisar o João (nem pelo modelo): ${(e2 as Error).message}. Aviso: ${texto}`);
    }
  }
}

const atendimento = new Atendimento({
  numeroJoao: joao,
  enviar: (para, texto) => wa.enviarTexto(para, texto),
  avisarJoao,
  baixarImagem: (id) => wa.baixarMidia(id),
  marcarLida: (id) => wa.marcarLidaEDigitando(id),
  criarConversa: (telefone) => new Conversa({ telefone, agenda, avisarJoao }, { modelo, esforco }),
  log,
});

function lerCorpo(req: IncomingMessage): Promise<Buffer> {
  return new Promise((ok, erro) => {
    const partes: Buffer[] = [];
    let tamanho = 0;
    req.on("data", (p: Buffer) => {
      tamanho += p.length;
      if (tamanho > 5_000_000) { erro(new Error("corpo grande demais")); req.destroy(); return; }
      partes.push(p);
    });
    req.on("end", () => ok(Buffer.concat(partes)));
    req.on("error", erro);
  });
}

const servidor = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  try {
    if (req.method === "GET" && url.pathname === "/webhook") {
      // a Meta confere o endereço quando você cadastra o webhook
      const ok = url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === env.WHATSAPP_TOKEN_VERIFICACAO;
      res.writeHead(ok ? 200 : 403).end(ok ? url.searchParams.get("hub.challenge") ?? "" : "");
      log(ok ? "Webhook confirmado pela Meta." : "Tentativa de confirmar o webhook com token errado.");
      return;
    }
    if (req.method === "POST" && url.pathname === "/webhook") {
      const corpo = await lerCorpo(req);
      if (!assinaturaValida(corpo, req.headers["x-hub-signature-256"] as string | undefined, env.WHATSAPP_SEGREDO_APP!)) {
        log("Webhook com assinatura inválida: ignorado.");
        res.writeHead(401).end();
        return;
      }
      res.writeHead(200).end(); // responde logo, senão a Meta reenvia
      const json = JSON.parse(corpo.toString("utf8"));
      for (const f of lerFalhas(json)) log(`A Meta NÃO entregou a mensagem para ${f.para}: [${f.codigo}] ${f.motivo}`);
      for (const e of json?.entry ?? []) for (const c of e.changes ?? []) for (const s of c.value?.statuses ?? []) {
        if (s.status !== "failed") log(`Mensagem para ${s.recipient_id}: ${({ sent: "enviada", delivered: "entregue", read: "lida" } as Record<string, string>)[s.status] ?? s.status}`);
      }
      for (const m of lerWebhook(json)) {
        log(`Mensagem de ${m.de} (${m.original})`);
        atendimento.receber(m);
      }
      return;
    }
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end("Secretária no ar.");
      return;
    }
    res.writeHead(404).end();
  } catch (e) {
    log(`Erro no servidor: ${(e as Error).message}`);
    if (!res.headersSent) res.writeHead(500).end();
  }
});

const porta = Number(env.PORT) || 3000;
servidor.listen(porta, () => log(`Secretária ouvindo na porta ${porta} (modelo ${modelo}, agenda ${env.AGENDA === "google" ? "Google" : "local"}).`));
