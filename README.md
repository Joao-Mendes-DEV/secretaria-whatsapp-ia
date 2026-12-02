# Secretária com IA no WhatsApp

Assistente virtual que atende os clientes de um montador de móveis pelo WhatsApp: tira dúvidas, faz orçamentos pela tabela de preços, confere o endereço, mostra horários livres e marca o serviço no Google Agenda. Quando o cliente pede um humano, ela avisa o dono e pausa o atendimento daquele cliente.

Projeto real, feito para o meu próprio negócio de montagem de móveis em Santos/SP.

## Tecnologias

- **TypeScript** rodando direto no **Node.js** (sem etapa de build)
- **API do Claude (Anthropic)** com *tool use*: a IA conversa, e as ferramentas fazem as contas e mexem na agenda
- **WhatsApp Cloud API (Meta)**: webhook com validação de assinatura HMAC
- **Google Calendar API** com conta de serviço
- **ViaCEP**: confere em que bairro fica cada rua e número
- **Docker** e deploy no **Fly.io**
- Testes com o *test runner* nativo do Node (`node --test`)

## Como funciona

```
Cliente (WhatsApp) ──► Meta ──► webhook (servidor.ts)
                                   │
                         atendimento.ts: uma conversa por cliente,
                         junta mensagens seguidas, comandos do dono
                                   │
                         secretaria.ts: conversa com o Claude
                                   │  tool use
            ┌──────────────┬───────┴───────┬──────────────────┐
     calcular_orcamento  consultar_horarios  agendar_servico  verificar_endereco
       (orcamento.ts)       (agenda.ts)     (agenda-google.ts)   (endereco.ts)
```

Decisões principais:

- **A IA nunca faz conta.** Preços, tempos, taxas de deslocamento e descontos ficam em um único arquivo (`src/negocio.ts`) e são calculados em código. A IA só repassa o que as ferramentas devolvem, então não inventa valor nem horário.
- **Instruções fixas e cache de prompt.** O texto de instruções é o mesmo em todas as conversas (data e hora vão junto de cada mensagem), o que permite usar o cache do Claude e reduz o custo.
- **Agenda com períodos.** Manhã e tarde, tempo de cada serviço somado com margem, fins de semana e feriados só de manhã.
- **Endereço conferido.** Em avenidas que cruzam vários bairros, o número define o bairro (faixas de CEP dos Correios via ViaCEP). Só o nome da rua sai do servidor, nunca dados do cliente.
- **Controle pelo dono.** Do próprio WhatsApp, o dono pode `pausar`, `responder` pelo número do bot e `voltar` com a assistente para cada cliente.

## Estrutura

| Arquivo | O que faz |
|---|---|
| `src/negocio.ts` | Tabela de preços, tempos, bairros e regras (único lugar com valores) |
| `src/orcamento.ts` | Calcula preço e duração de cada pedido |
| `src/agenda.ts` / `src/agenda-google.ts` | Horários livres e reservas (local para testes, Google Agenda em produção) |
| `src/endereco.ts` | Confere rua, número e bairro pelo ViaCEP |
| `src/ferramentas.ts` | As ferramentas que a IA pode usar |
| `src/instrucoes.ts` | As instruções que a IA lê |
| `src/secretaria.ts` | Loop de conversa com a API do Claude |
| `src/whatsapp.ts` | Cliente da WhatsApp Cloud API |
| `src/atendimento.ts` | Uma conversa por cliente e os comandos do dono |
| `src/servidor.ts` | Servidor HTTP do webhook |
| `src/simulador.ts` | Simulador no terminal para testar sem WhatsApp |
| `test/` | Testes de orçamento, agenda, endereço e WhatsApp |

## Rodando localmente

Precisa do Node.js 24 ou mais novo.

```bash
npm install
cp .env.exemplo .env      # preencha ANTHROPIC_API_KEY
npm test                  # testes
npm run simular           # conversa com a assistente no terminal
```

No simulador, `/novo` começa outro cliente, `/agenda` mostra os horários marcados e `/custo` mostra quanto a sessão gastou na API.

Para o WhatsApp, preencha os dados da Meta no `.env` e rode `npm run servidor` (ou faça o deploy com `fly deploy`).
