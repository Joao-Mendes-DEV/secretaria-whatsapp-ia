// Confere se a ligação com o Google Agenda está funcionando. Rodar: npm run testar-google
// Lê os próximos compromissos e cria e apaga na hora um evento de teste ("Teste da secretária").

import { existsSync } from "node:fs";
import { AgendaGoogle } from "./agenda-google.ts";
import { agora, formatarData, somarDias } from "./datas.ts";

const id = process.env.GOOGLE_AGENDA_ID;
const cred = process.env.GOOGLE_CREDENCIAIS || "credenciais/google.json";
if (!id) { console.log("Falta GOOGLE_AGENDA_ID no .env (o e-mail da sua agenda Google)."); process.exit(1); }
if (!existsSync(cred)) { console.log(`Não achei o arquivo de credenciais em ${cred}.`); process.exit(1); }

const agenda = new AgendaGoogle(id, cred);
try {
  const rs = await agenda.listar();
  console.log(`Leitura OK: ${rs.length} compromisso(s)/serviço(s) nos próximos 120 dias.`);
  for (const r of rs.slice(0, 5)) console.log(`  - ${r.dias.map(formatarData).join(" e ")} (${r.periodo}): ${r.cliente}`);
  const dia = somarDias(agora().data, 60);
  await agenda.criar({
    id: "teste0000", telefone: "", cliente: "Teste da secretária (pode apagar)", endereco: "", bairro: "teste",
    dias: [dia], periodo: "manha", inicio: "06:00", previsaoTermino: "06:15", minutos: 15, itens: [], valorTotal: 0,
    observacoes: "", criadaEm: "",
  });
  await agenda.cancelar("teste0000");
  console.log("Escrita OK: criou e apagou um evento de teste.");
  console.log("Tudo certo! Agora mude AGENDA=google no .env e rode o simulador.");
} catch (e) {
  const msg = (e as Error).message;
  console.log(`Erro: ${msg}`);
  if (/not found|notFound|404/i.test(msg)) console.log("Dica: a agenda não foi compartilhada com a conta de serviço, ou o GOOGLE_AGENDA_ID está errado.");
  if (/writer|forbidden|403|insufficient/i.test(msg)) console.log("Dica: no compartilhamento, a permissão precisa ser \"Fazer alterações nos eventos\".");
  if (/has not been used|disabled/i.test(msg)) console.log("Dica: falta ativar a Google Calendar API no projeto do Google Cloud.");
  process.exit(1);
}
