// Regras do negócio do João Mendes, montador de móveis em Santos.
// Este é o ÚNICO lugar com preços, tempos e regras: o orçamento e a agenda leem daqui,
// e o texto que a IA lê também é montado a partir daqui. Mudou um preço? Mude só aqui.

export const NEGOCIO = {
  nome: "João Mendes",
  cidade: "Santos",
  enderecoSaida: "Aparecida, Santos",
  pagamento: "dinheiro ou Pix",
  cancelamentoHorasAntes: 1,
  garantiaDias: 90,
  visitaTecnica: 50,
  kmTaxa: 2, // R$ por km, só ida, fora dos bairros atendidos
  acrescimoDomingoFeriado: 0.3,
  margemMinutos: 30, // já somada nos tempos dos móveis; nas instalações entra uma vez por serviço
} as const;

// Bairros de Santos sem taxa de deslocamento.
export const BAIRROS_ATENDIDOS = [
  "Ponta da Praia", "Aparecida", "Estuário", "Embaré", "Macuco", "Boqueirão", "Encruzilhada",
  "Vila Mathias", "Vila Nova", "Paquetá", "Centro", "Jabaquara", "Vila Belmiro", "Campo Grande",
  "Gonzaga", "Pompeia", "José Menino", "Marapé",
];

// Outros bairros de Santos: distância aproximada (km, só ida) a partir do bairro Aparecida.
// ESTIMATIVA PROVISÓRIA: quando ligarmos o Google, a distância vem do mapa.
export const OUTROS_BAIRROS_KM: Record<string, number> = {
  "Outeirinhos": 4, "Valongo": 6, "Monte Serrat": 6, "Morro São Bento": 7, "Morro José Menino": 7,
  "Saboó": 8, "Vila Progresso": 8, "Caneleira": 9, "Chico de Paula": 9, "São Jorge": 9,
  "Nova Cintra": 9, "Piratininga": 10, "Alemoa": 10, "Santa Maria": 10, "Bom Retiro": 11,
  "Areia Branca": 11, "Castelo": 11, "Jardim São Manoel": 11, "Rádio Clube": 12,
  "Caruara": 40, "Monte Cabrão": 35,
};

export type Detalhe = "gavetas" | "portas" | "cadeiras" | "metros" | "pecas";

export interface Servico {
  id: string;
  nome: string;
  tipo: "movel" | "instalacao";
  /** Preço de uma unidade. */
  preco: (d: Partial<Record<Detalhe, number>>) => number;
  /** Minutos de uma unidade. Móveis: já com a margem de 30 min. Instalações: sem margem. */
  minutos: (d: Partial<Record<Detalhe, number>>) => number;
  /** Informações que ela precisa perguntar ao cliente para calcular. */
  pede?: Detalhe[];
  /** Texto da tabela de preços que a IA lê. */
  tabela: string;
  quadro?: boolean;
}

const fixo = (v: number) => () => v;
const KIT_BANHEIRO_PRECO = [0, 25, 45, 60];
const KIT_BANHEIRO_MIN = [0, 30, 45, 60];

export const SERVICOS: Servico[] = [
  // --- Móveis ---
  { id: "guarda_roupa_2p", nome: "Guarda-roupa 2 portas", tipo: "movel", preco: fixo(150), minutos: fixo(120), tabela: "R$ 150" },
  { id: "guarda_roupa_3p", nome: "Guarda-roupa 3 portas", tipo: "movel", preco: fixo(190), minutos: fixo(150), tabela: "R$ 190" },
  { id: "guarda_roupa_4p", nome: "Guarda-roupa 4 portas", tipo: "movel", preco: fixo(230), minutos: fixo(180), tabela: "R$ 230" },
  { id: "guarda_roupa_6p", nome: "Guarda-roupa 6 portas ou mais", tipo: "movel", preco: fixo(280), minutos: fixo(240), tabela: "R$ 280" },
  { id: "cama_casal", nome: "Cama de casal", tipo: "movel", preco: fixo(100), minutos: fixo(90), tabela: "R$ 100" },
  { id: "cama_bau", nome: "Cama com baú ou gavetas", tipo: "movel", preco: fixo(180), minutos: fixo(150), tabela: "R$ 180" },
  { id: "cama_solteiro", nome: "Cama de solteiro", tipo: "movel", preco: fixo(80), minutos: fixo(75), tabela: "R$ 80" },
  { id: "beliche", nome: "Beliche", tipo: "movel", preco: fixo(130), minutos: fixo(120), tabela: "R$ 130" },
  {
    id: "comoda", nome: "Cômoda", tipo: "movel", pede: ["gavetas", "portas"],
    preco: (d) => 20 + 20 * (d.gavetas ?? 0) + 10 * (d.portas ?? 0), minutos: fixo(90),
    tabela: "R$ 20 + R$ 20 por gaveta + R$ 10 por porta (ex.: 1 gaveta e 2 portas = R$ 60)",
  },
  { id: "sapateira", nome: "Sapateira", tipo: "movel", preco: fixo(90), minutos: fixo(90), tabela: "R$ 90" },
  { id: "criado_mudo", nome: "Criado-mudo", tipo: "movel", preco: fixo(50), minutos: fixo(60), tabela: "R$ 50" },
  { id: "rack", nome: "Rack", tipo: "movel", preco: fixo(90), minutos: fixo(90), tabela: "R$ 90" },
  { id: "painel_tv", nome: "Painel de TV (com fixação na parede)", tipo: "movel", preco: fixo(130), minutos: fixo(120), tabela: "R$ 130" },
  { id: "estante", nome: "Estante / estante de livros", tipo: "movel", preco: fixo(90), minutos: fixo(90), tabela: "R$ 90" },
  { id: "escrivaninha", nome: "Escrivaninha", tipo: "movel", preco: fixo(85), minutos: fixo(90), tabela: "R$ 85" },
  {
    id: "mesa_jantar", nome: "Mesa de jantar", tipo: "movel", pede: ["cadeiras"],
    preco: (d) => 30 + 15 * (d.cadeiras ?? 0), minutos: (d) => 75 + 15 * (d.cadeiras ?? 0),
    tabela: "R$ 30 + R$ 15 por cadeira (pergunte quantas cadeiras vêm para montar)",
  },
  { id: "cozinha_balcao", nome: "Cozinha: módulo balcão", tipo: "movel", preco: fixo(90), minutos: fixo(75), tabela: "R$ 90 por módulo" },
  { id: "cozinha_aereo", nome: "Cozinha: módulo aéreo", tipo: "movel", preco: fixo(120), minutos: fixo(75), tabela: "R$ 120 por módulo" },
  { id: "cozinha_compacta", nome: "Cozinha compacta completa (estilo Casas Bahia)", tipo: "movel", preco: fixo(400), minutos: fixo(210), tabela: "R$ 400" },

  // --- Instalações ---
  { id: "quadro_ate_1m", nome: "Quadro até 1 metro", tipo: "instalacao", quadro: true, preco: fixo(15), minutos: fixo(15), tabela: "R$ 15 por quadro" },
  { id: "quadro_acima_1m", nome: "Quadro acima de 1 metro", tipo: "instalacao", quadro: true, preco: fixo(25), minutos: fixo(15), tabela: "R$ 25 por quadro" },
  {
    id: "cortina", nome: "Cortina", tipo: "instalacao", pede: ["metros"],
    preco: (d) => 40 * (d.metros ?? 0), minutos: (d) => 20 * (d.metros ?? 0),
    tabela: "R$ 40 por metro (pergunte a largura em metros)",
  },
  { id: "prateleira_ate_1m", nome: "Prateleira até 1 metro", tipo: "instalacao", preco: fixo(25), minutos: fixo(30), tabela: "R$ 25 cada" },
  { id: "prateleira_acima_1m", nome: "Prateleira acima de 1 metro", tipo: "instalacao", preco: fixo(40), minutos: fixo(40), tabela: "R$ 40 cada" },
  {
    id: "kit_banheiro", nome: "Kit banheiro (saboneteira, prateleira de shampoo, porta-papel higiênico)", tipo: "instalacao", pede: ["pecas"],
    preco: (d) => KIT_BANHEIRO_PRECO[Math.min(3, Math.max(1, d.pecas ?? 3))],
    minutos: (d) => KIT_BANHEIRO_MIN[Math.min(3, Math.max(1, d.pecas ?? 3))],
    tabela: "R$ 60 o kit com as 3 peças; peças avulsas: 1 peça R$ 25, 2 peças R$ 45",
  },
  { id: "tv_ate_29", nome: "TV na parede (sem painel) até 29 polegadas", tipo: "instalacao", preco: fixo(70), minutos: fixo(60), tabela: "R$ 70 (o suporte é sempre do cliente)" },
  { id: "tv_ate_50", nome: "TV na parede (sem painel) de 30 até 50 polegadas", tipo: "instalacao", preco: fixo(120), minutos: fixo(75), tabela: "R$ 120 (o suporte é sempre do cliente)" },
  { id: "tv_acima_50", nome: "TV na parede (sem painel) acima de 50 polegadas", tipo: "instalacao", preco: fixo(160), minutos: fixo(90), tabela: "R$ 160 (o suporte é sempre do cliente)" },
  { id: "fixacao_parede", nome: "Fixar móvel na parede (por ponto)", tipo: "instalacao", preco: fixo(30), minutos: fixo(15), tabela: "R$ 30 por ponto" },
];

export const DESCONTO_QUADROS = [
  { acimaDe: 10, desconto: 0.25 },
  { acimaDe: 5, desconto: 0.15 },
];

// Agenda: dois períodos por dia. Sábado, domingo e feriado: só manhã.
export const PERIODOS = {
  manha: { inicio: "08:30", minutos: 300 }, // até 13h30
  tarde: { inicio: "14:00", minutos: 300 }, // até 19h
  dia_inteiro: { inicio: "08:30", minutos: 630 }, // 8h30 às 19h
} as const;
export const HORA_BARULHO = "18:00"; // a partir daqui, perguntar se pode fazer barulho
