// Testes da ligação com o WhatsApp (não usam a internet, a Meta nem a IA). Rodar: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { WhatsApp, ErroWhatsApp, assinaturaValida, lerWebhook, mesmoNumero, type MensagemRecebida } from "../src/whatsapp.ts";
import { Atendimento, numeroCompleto, type ConversaCliente } from "../src/atendimento.ts";

const webhook = (mensagens: unknown[], nome = "Maria") => ({
  object: "whatsapp_business_account",
  entry: [{ changes: [{ field: "messages", value: { contacts: [{ wa_id: "5513988887777", profile: { name: nome } }], messages: mensagens } }] }],
});

test("lê texto, foto com legenda e localização do webhook", () => {
  const ms = lerWebhook(webhook([
    { id: "a", from: "5513988887777", type: "text", text: { body: "Oi, quanto custa?" } },
    { id: "b", from: "5513988887777", type: "image", image: { id: "midia1", caption: "esse aqui" } },
    { id: "c", from: "5513988887777", type: "location", location: { latitude: -23.96, longitude: -46.33, address: "Rua X, 10" } },
    { id: "d", from: "5513988887777", type: "audio", audio: { id: "midia2" } },
  ]));
  assert.equal(ms.length, 4);
  assert.deepEqual([ms[0].tipo, ms[0].texto, ms[0].nome], ["texto", "Oi, quanto custa?", "Maria"]);
  assert.deepEqual([ms[1].tipo, ms[1].imagemId, ms[1].texto], ["imagem", "midia1", "esse aqui"]);
  assert.match(ms[2].texto, /Rua X, 10/);
  assert.deepEqual([ms[3].tipo, ms[3].original], ["outro", "audio"]);
});

test("aviso de entregue/lida não vira mensagem", () => {
  const corpo = { entry: [{ changes: [{ value: { statuses: [{ id: "x", status: "read" }] } }] }] };
  assert.deepEqual(lerWebhook(corpo), []);
  assert.deepEqual(lerWebhook({}), []);
});

test("assinatura da Meta: aceita a certa e recusa a errada", () => {
  const corpo = JSON.stringify(webhook([]));
  const certa = "sha256=" + createHmac("sha256", "segredo").update(corpo).digest("hex");
  assert.equal(assinaturaValida(corpo, certa, "segredo"), true);
  assert.equal(assinaturaValida(corpo, certa, "outro-segredo"), false);
  assert.equal(assinaturaValida(corpo + " ", certa, "segredo"), false);
  assert.equal(assinaturaValida(corpo, undefined, "segredo"), false);
  assert.equal(assinaturaValida(corpo, "sha256=abc", "segredo"), false);
});

test("número com e sem o 9 é o mesmo; número do comando ganha o 55", () => {
  assert.equal(mesmoNumero("5513991112222", "551391112222"), true);
  assert.equal(mesmoNumero("+55 (13) 99111-2222", "5513991112222"), true);
  assert.equal(mesmoNumero("5513991112222", "5513991112221"), false);
  assert.equal(numeroCompleto("13 99111-2222"), "5513991112222");
  assert.equal(numeroCompleto("5513991112222"), "5513991112222");
});

test("envia texto pela API e entende o erro da Meta", async () => {
  const chamadas: { url: string; corpo: any }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    chamadas.push({ url, corpo: JSON.parse(String(init.body)) });
    return chamadas.length === 1
      ? new Response(JSON.stringify({ messages: [{ id: "ok" }] }), { status: 200 })
      : new Response(JSON.stringify({ error: { code: 131047, message: "Re-engagement message" } }), { status: 400 });
  }) as typeof fetch;
  const wa = new WhatsApp({ token: "t", numeroId: "123", versao: "v24.0", fetch: fakeFetch });
  await wa.enviarTexto("5513988887777", "Olá!");
  assert.equal(chamadas[0].url, "https://graph.facebook.com/v24.0/123/messages");
  assert.deepEqual(chamadas[0].corpo.text, { body: "Olá!", preview_url: false });
  await assert.rejects(wa.enviarTexto("5513988887777", "de novo"), (e: unknown) => e instanceof ErroWhatsApp && e.codigo === 131047);
});

// --- Atendimento ---

const JOAO = "5513991112222";
const CLIENTE = "5513988887777";

function montar(responder?: ConversaCliente["responder"]) {
  const enviadas: { para: string; texto: string }[] = [];
  const avisos: string[] = [];
  const recebidas: { tel: string; texto: string; imagens: number }[] = [];
  const at = new Atendimento({
    numeroJoao: JOAO,
    aguardarMs: 0,
    enviar: async (para, texto) => { enviadas.push({ para, texto }); },
    avisarJoao: async (t) => { avisos.push(t); },
    baixarImagem: async () => ({ base64: "AAAA", tipo: "image/jpeg" }),
    criarConversa: (tel) => ({
      responder: responder ?? (async (texto, imagens = []) => {
        recebidas.push({ tel, texto, imagens: imagens.length });
        return { texto: `resposta ${recebidas.length}`, ferramentas: [], uso: { entrada: 0, saida: 0, cacheLido: 0, cacheEscrito: 0, dolares: 0 } };
      }),
    }),
    log: () => {},
  });
  let n = 0;
  const msg = (de: string, texto: string, extra: Partial<MensagemRecebida> = {}): MensagemRecebida =>
    ({ id: `m${++n}`, de, tipo: "texto", texto, original: "text", ...extra });
  return { at, enviadas, avisos, recebidas, msg };
}

test("mensagens seguidas viram uma resposta só, com o nome do cliente", async () => {
  const { at, enviadas, recebidas, msg } = montar();
  at.receber(msg(CLIENTE, "Boa tarde", { nome: "Maria" }));
  at.receber(msg(CLIENTE, "quero montar um guarda-roupa"));
  at.receber(msg(CLIENTE, "", { tipo: "imagem", imagemId: "f1", original: "image" }));
  await at.ocioso();
  assert.equal(recebidas.length, 1);
  assert.match(recebidas[0].texto, /Nome do cliente no WhatsApp: Maria/);
  assert.match(recebidas[0].texto, /Boa tarde\nquero montar um guarda-roupa/);
  assert.equal(recebidas[0].imagens, 1);
  assert.deepEqual(enviadas, [{ para: CLIENTE, texto: "resposta 1" }]);
});

test("mensagem repetida pela Meta não é respondida duas vezes", async () => {
  const { at, recebidas, msg } = montar();
  const m = msg(CLIENTE, "Oi");
  at.receber(m);
  await at.ocioso();
  at.receber(m);
  await at.ocioso();
  assert.equal(recebidas.length, 1);
});

test("áudio: a secretária é avisada que não consegue ouvir", async () => {
  const { at, recebidas, msg } = montar();
  at.receber(msg(CLIENTE, "", { tipo: "outro", original: "audio" }));
  await at.ocioso();
  assert.match(recebidas[0].texto, /áudio/);
});

test("João pausa, recebe as mensagens do cliente, responde e devolve para a secretária", async () => {
  const { at, enviadas, avisos, recebidas, msg } = montar();
  at.receber(msg(JOAO, "pausar 13 98888-7777"));
  await at.ocioso();
  await new Promise((r) => setTimeout(r, 5));
  assert.match(avisos.at(-1)!, /Pausado: 5513988887777/);

  at.receber(msg(CLIENTE, "Oi, o João está?", { nome: "Maria" }));
  await at.ocioso();
  assert.equal(recebidas.length, 0);
  assert.match(avisos.at(-1)!, /Maria \(5513988887777\) \(pausado\): Oi, o João está\?/);

  at.receber(msg(JOAO, "responder 13988887777 Sou eu, Maria. Pode ser amanhã às 14h?"));
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(enviadas.at(-1), { para: "5513988887777", texto: "Sou eu, Maria. Pode ser amanhã às 14h?" });

  at.receber(msg(JOAO, "voltar 13988887777"));
  await new Promise((r) => setTimeout(r, 5));
  at.receber(msg(CLIENTE, "Pode sim"));
  await at.ocioso();
  assert.equal(recebidas.length, 1);
  assert.match(recebidas[0].texto, /O João respondeu ao cliente pessoalmente: "Sou eu, Maria/);
});

test("comando desconhecido do João mostra a ajuda; o João nunca fala com a secretária", async () => {
  const { at, avisos, recebidas, msg } = montar();
  at.receber(msg("551391112222", "oi")); // número do João sem o 9
  await new Promise((r) => setTimeout(r, 5));
  assert.match(avisos[0], /Comandos da secretária/);
  assert.equal(recebidas.length, 0);
});

test("se a IA falhar, o cliente recebe um recado e o João é avisado", async () => {
  const { at, enviadas, avisos, msg } = montar(async () => { throw new Error("sem créditos"); });
  at.receber(msg(CLIENTE, "Oi"));
  await at.ocioso();
  assert.match(enviadas[0].texto, /João vai retornar/);
  assert.match(avisos[0], /teve um erro/);
});
