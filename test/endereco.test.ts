// Testes da conferência de endereço, com respostas do ViaCEP gravadas (não acessa a internet).
import { test } from "node:test";
import assert from "node:assert/strict";
import { numeroNoTrecho, verificarEndereco, type TrechoCep } from "../src/endereco.ts";

const t = (cep: string, logradouro: string, complemento: string, bairro: string): TrechoCep =>
  ({ cep, logradouro, complemento, bairro, localidade: "Santos" });

const NEBIAS = [
  t("11015-001", "Avenida Conselheiro Nébias", "até 201 - lado ímpar", "Paquetá"),
  t("11015-002", "Avenida Conselheiro Nébias", "de 202 a 376 - lado par", "Vila Mathias"),
  t("11015-003", "Avenida Conselheiro Nébias", "de 203 a 381 - lado ímpar", "Vila Mathias"),
  t("11045-000", "Avenida Conselheiro Nébias", "de 378 a 532 - lado par", "Encruzilhada"),
  t("11045-002", "Avenida Conselheiro Nébias", "de 534 ao fim - lado par", "Boqueirão"),
  t("11045-900", "Avenida Conselheiro Nébias", "589", "Boqueirão"),
];
const PEDRO = [
  t("11075-400", "Rua Pedro Américo", "até 189/190", "Campo Grande"),
  t("11075-401", "Rua Pedro Américo", "de 191/192 ao fim", "Campo Grande"),
];
const buscar = (dados: TrechoCep[]) => async () => dados;

test("faixas de número do CEP", () => {
  assert.equal(numeroNoTrecho("até 201 - lado ímpar", 150), false); // par
  assert.equal(numeroNoTrecho("até 201 - lado ímpar", 151), true);
  assert.equal(numeroNoTrecho("de 534 ao fim - lado par", 600), true);
  assert.equal(numeroNoTrecho("de 378 a 532 - lado par", 600), false);
  assert.equal(numeroNoTrecho("até 189/190", 190), true);
  assert.equal(numeroNoTrecho("de 191/192 ao fim", 191), true);
  assert.equal(numeroNoTrecho("589", 589), true);
  assert.equal(numeroNoTrecho("", 10), null);
});

test("número define o bairro numa avenida que cruza vários bairros", async () => {
  const r = await verificarEndereco({ rua: "Av. Conselheiro Nébias", numero: 600, bairro_informado: "Gonzaga" }, buscar(NEBIAS));
  assert.equal(r.bairro, "Boqueirão");
  assert.match(r.texto, /ATENÇÃO: o cliente disse Gonzaga, mas esse endereço fica em Boqueirão/);
});

test("bairro informado certo confere", async () => {
  const r = await verificarEndereco({ rua: "Conselheiro Nebias", numero: 250, bairro_informado: "vila matias" }, buscar(NEBIAS));
  // "vila matias" escrito sem h é o mesmo bairro
  assert.equal(r.bairro, "Vila Mathias");
  assert.match(r.texto, /Confere/);
  const r2 = await verificarEndereco({ rua: "Conselheiro Nebias", numero: 250, bairro_informado: "Vila Mathias" }, buscar(NEBIAS));
  assert.match(r2.texto, /Confere/);
});

test("rua de um bairro só, sem número", async () => {
  const r = await verificarEndereco({ rua: "Pedro Américo", bairro_informado: "Embaré" }, buscar(PEDRO));
  assert.equal(r.bairro, "Campo Grande");
  assert.match(r.texto, /mas esse endereço fica em Campo Grande/);
});

test("rua que não existe em Santos", async () => {
  const r = await verificarEndereco({ rua: "Rua Inventada" }, buscar([]));
  assert.match(r.texto, /Não achei essa rua/);
});

test("serviço de CEP fora do ar não trava a conversa", async () => {
  const r = await verificarEndereco({ rua: "Ana Costa" }, async () => { throw new Error("fora"); });
  assert.match(r.texto, /Siga com o bairro/);
});
