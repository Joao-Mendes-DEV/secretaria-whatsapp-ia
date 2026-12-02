// Simulador: converse com a secretária pelo terminal, como se fosse um cliente no WhatsApp.
// Rodar: npm run simular
//
// Comandos: /novo (outro cliente), /agenda (ver serviços marcados), /ferramentas (mostrar ou
// esconder o que ela consulta), /custo, /sair

import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { type Agenda, AgendaLocal } from "./agenda.ts";
import { AgendaGoogle } from "./agenda-google.ts";
import { Conversa, MODELO_PADRAO } from "./secretaria.ts";
import { formatarData } from "./datas.ts";

const cinza = (s: string) => `\x1b[90m${s}\x1b[0m`;
const verde = (s: string) => `\x1b[32m${s}\x1b[0m`;
const amarelo = (s: string) => `\x1b[33m${s}\x1b[0m`;
const azul = (s: string) => `\x1b[36m${s}\x1b[0m`;

if (!process.env.ANTHROPIC_API_KEY) {
  console.log(amarelo("Falta a chave da API do Claude. Coloque no arquivo .env (veja o .env.exemplo) e rode de novo."));
  process.exit(1);
}

const modelo = process.env.MODELO || MODELO_PADRAO;
const esforco = (process.env.ESFORCO as "low" | "medium" | "high") || "medium";
const usaGoogle = process.env.AGENDA === "google";
if (usaGoogle && !process.env.GOOGLE_AGENDA_ID) {
  console.log(amarelo("AGENDA=google, mas falta GOOGLE_AGENDA_ID no .env."));
  process.exit(1);
}
const agenda: Agenda = usaGoogle
  ? new AgendaGoogle(process.env.GOOGLE_AGENDA_ID!, process.env.GOOGLE_CREDENCIAIS || "credenciais/google.json")
  : new AgendaLocal("dados/agenda-local.json");
const avisarJoao = async (t: string) => console.log(amarelo(`\n  [WhatsApp do João] ${t.replace(/\n/g, "\n  ")}\n`));

let n = 1;
const novaConversa = () => new Conversa({ telefone: `5513999990${String(n).padStart(3, "0")}`, agenda, avisarJoao }, { modelo, esforco });
let conversa = novaConversa();
let mostrarFerramentas = true;
let custoTotal = 0;

console.log(azul(`Simulador da secretária (modelo ${modelo}, esforço ${esforco}, agenda ${usaGoogle ? "Google" : "local"})`));
console.log(cinza("Escreva como se fosse um cliente. Comandos: /novo /agenda /ferramentas /custo /sair\n"));

const rl = createInterface({ input: stdin, output: stdout });
while (true) {
  const msg = (await rl.question(verde("Cliente: "))).trim();
  if (!msg) continue;
  if (msg === "/sair") break;
  if (msg === "/novo") { n++; conversa = novaConversa(); console.log(cinza(`Novo cliente: ${conversa.ctx.telefone}\n`)); continue; }
  if (msg === "/ferramentas") { mostrarFerramentas = !mostrarFerramentas; console.log(cinza(`Ferramentas ${mostrarFerramentas ? "visíveis" : "escondidas"}\n`)); continue; }
  if (msg === "/custo") { console.log(cinza(`Gasto nesta sessão: US$ ${custoTotal.toFixed(4)}\n`)); continue; }
  if (msg === "/agenda") {
    const rs = await agenda.listar();
    console.log(rs.length ? rs.map((r) => cinza(`- [${r.id}] ${r.dias.map(formatarData).join(" e ")} ${r.inicio}-${r.previsaoTermino} | ${r.cliente} | ${r.bairro} | R$ ${r.valorTotal}`)).join("\n") : cinza("Agenda vazia."));
    console.log();
    continue;
  }
  try {
    const r = await conversa.responder(msg);
    if (mostrarFerramentas) {
      for (const f of r.ferramentas) {
        console.log(cinza(`  > ${f.nome} ${JSON.stringify(f.entrada)}`));
        console.log(cinza(`    ${f.resultado.replace(/\n/g, "\n    ")}`));
      }
    }
    custoTotal += r.uso.dolares;
    console.log(`${azul("Secretária:")} ${r.texto}`);
    console.log(cinza(`  (US$ ${r.uso.dolares.toFixed(4)} | entrada ${r.uso.entrada}, cache ${r.uso.cacheLido} lido / ${r.uso.cacheEscrito} gravado, saída ${r.uso.saida})\n`));
  } catch (e) {
    console.log(amarelo(`Erro ao falar com o Claude: ${(e as Error).message}\n`));
  }
}
rl.close();
