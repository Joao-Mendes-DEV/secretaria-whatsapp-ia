// Confere em que bairro fica um endereço de Santos, pelo ViaCEP (base de CEPs dos Correios,
// gratuita e sem cadastro). Cada trecho da rua tem um CEP com a faixa de números e o bairro,
// por exemplo: "Av. Conselheiro Nébias, de 534 ao fim - lado par: Boqueirão".
// Só o nome da rua (ou o CEP) vai para o ViaCEP: nunca o nome ou o telefone do cliente.

import { NEGOCIO } from "./negocio.ts";
import { deslocamento } from "./orcamento.ts";

export interface TrechoCep {
  cep: string;
  logradouro: string;
  complemento: string; // faixa de números, ex. "até 189/190", "de 534 ao fim - lado par", ou um número só
  bairro: string;
  localidade: string;
}

export type BuscarCep = (url: string) => Promise<unknown>;

const buscarPadrao: BuscarCep = async (url) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`ViaCEP respondeu ${r.status}`);
  return r.json();
};

/** Mesmo bairro, aceitando grafias diferentes ("Vila Matias" = "Vila Mathias"). */
function mesmoBairro(a: string, b: string): boolean {
  const oficial = (x: string) => deslocamento(x)?.bairro ?? x;
  return normalizar(oficial(a)) === normalizar(oficial(b));
}

export function normalizar(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

/** O número cabe na faixa do trecho? null = trecho sem faixa (a rua inteira). */
export function numeroNoTrecho(complemento: string, numero: number): boolean | null {
  const c = normalizar(complemento);
  if (!c) return null;
  if (/^\d+$/.test(c)) return Number(c) === numero; // um prédio ou empresa com CEP próprio
  if (/lado par/.test(c) && numero % 2 !== 0) return false;
  if (/lado impar/.test(c) && numero % 2 === 0) return false;
  const maior = (a?: string, b?: string) => Math.max(Number(a ?? 0), Number(b ?? 0));
  let m = c.match(/^ate (\d+)(?: (\d+))?/);
  if (m) return numero <= maior(m[1], m[2]);
  m = c.match(/^de (\d+)(?: (\d+))? ao fim/);
  if (m) return numero >= Math.min(Number(m[1]), Number(m[2] ?? m[1]));
  m = c.match(/^de (\d+)(?: (\d+))? a (\d+)(?: (\d+))?/);
  if (m) return numero >= Math.min(Number(m[1]), Number(m[2] ?? m[1])) && numero <= maior(m[3], m[4]);
  if (/^lado (par|impar)$/.test(c)) return true;
  return null;
}

function tirarTipo(rua: string): string {
  return rua.replace(/^(rua|r\.|avenida|av\.?|travessa|tv\.?|praca|praça|alameda|al\.?|estrada|largo)\s+/i, "").trim();
}

export interface ResultadoEndereco {
  texto: string; // o que a IA lê
  bairro?: string; // bairro confirmado, quando der para saber
}

export async function verificarEndereco(
  entrada: { rua?: string; numero?: number; cep?: string; bairro_informado?: string },
  buscar: BuscarCep = buscarPadrao,
): Promise<ResultadoEndereco> {
  const cidade = NEGOCIO.cidade;
  let trechos: TrechoCep[] = [];
  try {
    const cep = (entrada.cep ?? "").replace(/\D/g, "");
    if (cep.length === 8) {
      const r = (await buscar(`https://viacep.com.br/ws/${cep}/json/`)) as TrechoCep & { erro?: unknown };
      if (r && !r.erro) trechos = [r];
      if (!trechos.length) return { texto: `CEP ${entrada.cep} não encontrado. Peça para o cliente conferir o CEP ou informar a rua.` };
    } else {
      const rua = tirarTipo(entrada.rua ?? "");
      if (rua.length < 3) return { texto: "Informe o nome da rua (pelo menos 3 letras) ou o CEP." };
      const r = await buscar(`https://viacep.com.br/ws/SP/${encodeURIComponent(cidade)}/${encodeURIComponent(rua)}/json/`);
      trechos = Array.isArray(r) ? (r as TrechoCep[]) : [];
    }
  } catch {
    return { texto: "Não consegui consultar o endereço agora (serviço de CEP fora do ar). Siga com o bairro que o cliente informou." };
  }

  trechos = trechos.filter((t) => normalizar(t.localidade ?? cidade) === normalizar(cidade));
  if (!trechos.length) {
    return {
      texto: `Não achei essa rua em ${cidade}. Confirme com o cliente o nome da rua (ou peça o CEP). ` +
        `Se for em outra cidade, lembre que o João só atende ${cidade}.`,
    };
  }

  // ruas com nomes parecidos (ex.: "Oswaldo Cruz" e "Doutor Oswaldo Cruz"): agrupa por nome
  const nomes = [...new Set(trechos.map((t) => t.logradouro))];
  const n = entrada.numero;
  const linhas: string[] = [];
  let confirmado: string | undefined;
  for (const nome of nomes.slice(0, 4)) {
    const daRua = trechos.filter((t) => t.logradouro === nome);
    const bairros = [...new Set(daRua.map((t) => t.bairro))];
    let doNumero: string[] = [];
    if (n !== undefined) {
      const exatos = daRua.filter((t) => /^\d+$/.test(t.complemento.trim()) && numeroNoTrecho(t.complemento, n));
      const faixas = daRua.filter((t) => !/^\d+$/.test(t.complemento.trim()) && numeroNoTrecho(t.complemento, n) !== false);
      doNumero = [...new Set((exatos.length ? exatos : faixas).map((t) => t.bairro))];
    }
    const cepInfo = n !== undefined && doNumero.length === 1
      ? daRua.find((t) => t.bairro === doNumero[0] && numeroNoTrecho(t.complemento, n) !== false)?.cep : undefined;
    linhas.push(
      `${nome}: passa pelo(s) bairro(s) ${bairros.join(", ")}.` +
      (n !== undefined ? (doNumero.length ? ` O número ${n} fica em ${doNumero.join(" ou ")}${cepInfo ? ` (CEP ${cepInfo})` : ""}.` : ` Não consegui situar o número ${n}.`) : ""),
    );
    if (nomes.length === 1) confirmado = doNumero.length === 1 ? doNumero[0] : bairros.length === 1 ? bairros[0] : undefined;
  }
  if (nomes.length > 4) linhas.push(`(e mais ${nomes.length - 4} ruas com nome parecido: peça o nome completo ou o CEP)`);
  if (nomes.length > 1) linhas.push("Há mais de uma rua com esse nome: confirme com o cliente qual é (ou peça o CEP).");

  const informado = entrada.bairro_informado?.trim();
  if (informado && confirmado) {
    linhas.push(mesmoBairro(informado, confirmado)
      ? `Confere: o bairro informado (${informado}) bate com o endereço.`
      : `ATENÇÃO: o cliente disse ${informado}, mas esse endereço fica em ${confirmado}. Confirme com ele e use ${confirmado} no orçamento.`);
  } else if (informado && !confirmado) {
    if (!trechos.some((t) => mesmoBairro(t.bairro, informado))) {
      linhas.push(`ATENÇÃO: essa rua não passa pelo bairro ${informado}. Confirme o endereço com o cliente.`);
    }
  }
  return { texto: linhas.join("\n"), bairro: confirmado };
}
