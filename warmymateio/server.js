'use strict';
// =======================================================================
// Servidor do jogo (server.js) - criado por User_A05S e al77byteslinux, com ajuda do Claude
// Coloque ESTE arquivo dentro da pasta do site (a que tem index.html, js/, textures/)
// e rode:   node servidor_648fb.js      (precisa do modulo ws:  npm install ws)
//   site    -> http://SEU_IP:3000
//   jogo    -> porta 8080 (gateway + WebSocket)
// Uso particular, na sua rede local.
// =======================================================================
const http      = require('http');
const fs        = require('fs');
const path      = require('path');
const WebSocket = require('ws');
const crypto    = require('crypto');

// ---------------- configuracao ----------------
const LOCAL_IP  = '192.168.8.109';   // so aparece nas mensagens do console; o site usa o endereco que voce digitar
const GAME_PORT = 8080;
// tamanho do brilho (sombra) da skin da Russia: 1 = normal (igual as outras skins), 1.2 = um pouco maior, 0.8 = menor
const BRILHO_SKIN_RU = 1;
const SITE_PORT = 3000;
const SITE_DIR  = __dirname;
const ACCOUNTS_FILE = path.join(__dirname, 'contas_wormate.json');

const WORLD_RADIUS   = 500.0;   // raio do mundo. O Wormate original usava ~500 (padrao do cliente). Tudo abaixo escala sozinho com ele.
const WS = WORLD_RADIUS / 300;  // fator em relacao ao mundo antigo (raio 300): distancias x WS, quantidades x WS*WS (area)
const INITIAL_WEIGHT = 130000 / 50;  // toda cobra (jogador e bot) nasce com 130 pontos (pontos = peso x 50)
const TICK_MS        = 95;     // o cliente 648fb preve o movimento em passos de 95 ms: o servidor segue o mesmo ritmo
const SPEED          = 4;      // unidades/s (o cliente assume 4 normal e 8 acelerado)
const HASTE_SPEED    = 8;
// ---- pocoes ----
const MAGNET_MULT    = 3;      // pocao ima: o alcance de comer fica x isso (antes era 6 = longe demais)
const SPEED_POTION_MULT = 1.25; // pocao de velocidade: velocidade x isso, andando e correndo (nao corre sozinho)
const MYSTERY_POINTS = [10, 50]; // pocao ? : da entre esses pontos (nao e mais uma habilidade)
const MAX_POINTS = Infinity;   // limite maximo de pontos de uma cobra
const MAX_WEIGHT = Infinity;
const SIZE_CAP_POINTS = Infinity;   // a partir daqui o TAMANHO da cobra nao cresce mais (mesmo com 400 milhoes ela fica deste tamanho, como no Wormate original)
const SIZE_CAP_WEIGHT = Infinity;
const sizeWeight = w => w;   // peso usado para tudo que e tamanho: raio, corpo, hitbox, camera
// ---- doces de cadaver grande: a massa chega com atraso ----
// Lag da morte de cobra grande: os doces aparecem na hora e quem estava vendo ela morrer "lagou" por 1 a 5 s (ver LAG_FREEZE).
const CORPSE_DELAY_FROM_POINTS = 100000;    // cobra com pelo menos isso de pontos: lag de 1 s
const CORPSE_DELAY_FULL_POINTS = 20000000;  // com isso ou mais: lag de 5 s (entre os dois, proporcional)
const CORPSE_DELAY_MS = [1000, 5000];
const LAG_FREEZE = false;   // true = quando uma cobra grande morre, os JOGADORES que enxergam ela ficam "lagados": no servidor a minhoca fica PARADA no lugar (sem controle, pocoes pausadas),
                           // na tela dela tudo continua "andando sozinho" (o jogo preve o movimento) e, quando o lag acaba, tudo volta ao lugar real, ja com a massa que ela pegou.
const LAG_GHOST  = true;  // true = (modo antigo) a cobra morta continua visivel andando durante o lag e os doces so aparecem no fim. false = a cobra some e os doces aparecem na hora
// duracao de cada pocao em segundos. Tipos: 0 velocidade, 1 azul, 2 ima, 3 x2, 4 x5, 5 x10 (quanto mais rara, menos dura)
const ABILITY_SECONDS = { 0: 40, 1: 40, 2: 40, 3: 120, 4: 45, 5: 30 };
const ABILITY_SECONDS_DEFAULT = 40;
const BIG_FOOD_POINTS = 300;                // doce de cadaver que vale isso ou mais: ao encostar em UM, o servidor puxa TODOS os doces grandes daquele cadaver de uma vez
const BIG_PULL_MULT = 8;                    // doce grande de cadaver e puxado de "meio longe": alcance normal de comer x isso (nao precisa encostar)
const BORDER_KILL    = 1.0;                 // a cobra morre quando a cabeca ULTRAPASSA a linha da borda (1.0 = exatamente na linha)
const GROWTH_DAMPENING = false; // false = SEM limite de pontos (antes o ganho diminuia quanto maior a cobra, e parava em ~2-3 milhoes). true = volta o limite
const GROWTH_CAP     = 4000;
const MAX_SEGMENTS   = 200;    // tamanho maximo do corpo (cliente e servidor). MENOR = menos lag no celular (ex.: 100). 200 = original
const QUALITY_DEFAULT = 2;     // qualidade inicial: 0 Minima(0.5x) 1 Baixa(0.75x) 2 Media(1x) 3 Alta(1.5x) 4 Nativa. O jogador troca no botao e fica salvo
const CLIENT_DIAG    = true;   // mostra no canto da tela: FPS e intervalo entre pacotes do servidor
const POTION_BASE    = 80;     // doces 0..27, pocoes 81..87

const INSTANT_TURN   = false;  // true = vira na hora para onde voce aponta; false = usa a fisica de virada abaixo
// ---- fisica de virada (so vale com INSTANT_TURN = false) ----
const BASE_TURN_RAD = 0.70;   // virada maxima base por tick (radianos)
const HASTE_MULT    = 1.5;    // multiplicador da virada enquanto acelera / pocao de velocidade (medido no Wormate de 2017: correndo a curva e ~1,3x mais aberta que andando)
const FLEX_FACTOR   = 0.30;   // pocao azul reduz a inercia (curva mais apertada)
const SIZE_INERTIA  = 2.2;    // quanto a inercia sobe a cada +1 de raio do corpo. MAIOR = cobra grande vira mais aberto (curva larga). Medido no Wormate de 2017: o raio da curva e ~1,3x o raio do corpo
const SIZE_TURN_PENALTY = true;  // true = quanto maior a cobra, mais larga a curva (igual ao Wormate de 2017: gigante faz um circulo de ~1,4 vezes a grossura do corpo). false = curva igual para todas
const DIAG          = true;   // imprime a cada 10s: tempo do tick, ping e fila de cada jogador
const SMOOTHING     = 0.5;    // suavizacao: aproxima esta fracao do angulo restante por tick
const SPAWN_FOOD     = true;   // doces espalhados pelo mundo (false = sem doces, mais leve)
const FOOD_TARGET    = Math.round(5000 * WS * WS);   // doces no mundo (mesma densidade de antes; menos = mais leve)
const CLUSTERS       = false;  // true = a cada 60s cai um monte gigante de doces num ponto (pesado)
// pocoes no mundo (o servidor repoe sempre que alguem come). 0 em tudo = nenhuma pocao.
const POTION_COUNTS  = { x2: Math.round(20 * WS * WS), x5: Math.round(15 * WS * WS), x10: Math.round(10 * WS * WS), outras: Math.round(10 * WS * WS) };   // outras = velocidade, azul, ima, peso, misteriosa
// chance das pocoes raras: o TOTAL de pocoes no mundo e sempre exato (soma abaixo); x2 fica fixo e, nas vagas "raras", cada pocao nova sorteia o tipo
const POTION_X2_COUNT    = Math.round(20 * WS * WS);   // x2: quantia fixa (normal)
const POTION_RARE_SLOTS  = Math.round(50 * WS * WS);   // vagas de x5 + x10 + outras (velocidade, azul, ima, peso, misteriosa)
const POTION_CHANCE_X10 = 0.03; // 3%
const POTION_CHANCE_X5  = 0.02; // 2%               // chance de virar x5 (o resto vira "outras")
const POTION_RARE_BORDER = false;                        // true = x5 e x10 nascem perto da linha vermelha (borda); false = perto do centro
const POTION_BORDER_MIN  = 0.70, POTION_BORDER_MAX = 0.96;   // faixa da borda onde nascem (fracao do raio do mundo)
const SPECTATE_MS        = 3000;                        // depois de morrer voce continua vendo o jogo ao vivo por tanto tempo, so entao aparece a tela de morte (0 = desliga)
const POTION_AREA    = 140 * WS;    // pocoes nascem perto do centro (quadrado de +-100)
const SPAWN_AREA     = 70 * WS; // a cobra nasce perto do centro (+-70), onde ficam as pocoes
const AUTO_FEAST_MS  = 25000;  // auto-farm: tempo maximo comendo os doces da cobra sacrificada
const AUTO_AVOID_R   = 6;      // auto-farm: distancia para desviar do corpo de outras cobras
const AUTO_BORDER    = 0.85;   // auto-farm: ao passar de 85% do raio do mundo, volta para o centro
const SPIN_RAD_PER_SEC = 6.0;  // botao de girar: voltas por segundo = valor / 6.28
const CORPSE_FOOD    = true;   // ao morrer vira doces ao longo do corpo (um pouco por ponto do corpo)
const CORPSE_MAX     = 1000;   // maximo de doces por cadaver (muitos doces juntos pesam no celular)
const CORPSE_LIFE_MS = 120000;  // doces de cadaver somem depois disso (evita acumular e travar)
// tamanho dos doces do cadaver cresce com o tamanho da cobra que morreu: +CORPSE_SIZE_STEP por faixa de pontos
// (o corpo do doce tem limite no cliente; o que cresce de verdade e o brilho)
const CORPSE_SIZE_STEP = 0.02;
const CORPSE_TIERS   = [5000, 20000, 100000, 500000];
// ---- bots ----
const BOTS_ENABLED   = true;  // true = ja comeca com BOT_COUNT bots. false = sem bots (voce adiciona pelo painel). Bots so existem enquanto houver jogador online
const BOT_COUNT      = Math.round(14 * WS * WS);   // quantos bots (pode por mais; o servidor aguenta centenas)
const BOT_MAX_LARGE  = Math.max(1, Math.round(BOT_COUNT / 14));     // no maximo tantas cobras grandes ao mesmo tempo
const BOT_RESPAWN_MS = 2500;
const BOT_SIGHT      = 1;     // distancia em que o bot enxerga doces
const BOT_AVOID      = 1;      // distancia para desviar de corpos
const BOT_SPAWN_RADIUS = 90 * WS;   // bots nascem perto do centro (raio)
const BOT_CLUSTER_CHANCE = 0.6;   // chance de nascer perto de outro bot (formam grupos)
const BOT_CLUSTER_DIST = [15, 45]; // distancia minima/maxima ao nascer perto de outro bot
const BOT_HOME_RADIUS = 130 * WS;   // alem disso eles sao puxados de leve de volta para o meio
// ---- o que o bot solta ao morrer ----
const CORPSE_MULT     = 10;     // quantidade de doces = normal x isso (jogadores e bots)
const CORPSE_MIN      = 100;    // minimo de doces mesmo para cobra minuscula
const CORPSE_VALUE     = 1;     // valor total em pontos do cadaver de JOGADOR (1 = igual ao tamanho da cobra)
const BOT_CORPSE_VALUE = 1;   // idem para bots
const CORPSE_GLOW_BOOST = 1.30; // brilho um pouco maior nos doces de cadaver (jogadores e bots)
const CORPSE_GLOW_PER_DOUBLE = 0.16; // o brilho cresce isso a cada vez que o valor do doce dobra (doce mais valioso = brilha mais)
const CORPSE_GLOW_MAX = 2147483647;   // limite do aumento por valor
const BOT_SPIN_CHANCE = 0.2;   // chance do bot girar ("farm") ao chegar perto de um doce
const BOT_SPIN_MS    = [5000, 12000];   // quanto tempo ele gira
const BOT_SPIN_RUN_CHANCE = 0.35;       // dessas vezes, quantas giram CORRENDO (so se BOT_HASTE = true)
const BOT_HASTE      = false;  // true = bots usam haste (correm) ao virar/desviar; false = nunca correm
const BOT_HASTE_TURN = 0.5;    // bot acelera (haste) ao virar mais que isso (radianos) ou ao desviar de um corpo
const BOT_HIT_FACTOR = 1.15;   // bot morre ao encostar no seu corpo (1.15 = um pouco mais generoso que o das cobras normais, 0.8)
const SWEPT_COLLISION = true;  // checa o TRAJETO da cabeca no tick (nao so o ponto final): impede atravessar corpos finos em alta velocidade
const HIT_FACTOR     = 0.8;    // jogador morre ao bater no corpo quando a cabeca entra nessa fracao (soma dos raios). 1.0 = ao encostar visualmente
const BLUE_HITBOX    = 0.4;    // pocao azul: tamanho da area de colisao da SUA cabeca (1 = normal, 0.4 = bem fina)
const MINIMAP_LINE   = true;   // minimapa: cada cobra e uma linha branca do tamanho do corpo (false = bolinha como antes)
const MINIMAP_BOTS   = true;   // bots tambem aparecem no minimapa
// ---- painel admin (botao de engrenagem, pede codigo) ----
const ADMIN_CODE       = '';   // SEU CODIGO do painel (mensagens para todos). Vazio = o servidor sorteia um novo a cada vez que inicia e mostra no console
const ADMIN_BOTS_CODE  = '';   // codigo so para mexer nos bots. Vazio = o mesmo codigo acima libera tambem os bots
const ADMIN_BOT_STEP   = 10;   // quantos bots cada toque em +/- muda
const ADMIN_BOT_MAX    = 300;  // limite de bots
const ADMIN_MSG_MAX    = 160;  // tamanho maximo da mensagem (caracteres)
// ---- bola gigante (painel: engrenagem -> "Bola gigante") ----
const ADMIN_BALL_MAX   = 1e9;     // maior valor (pontos) que a bola pode ter
const BALL_MIN_R       = 3.5;     // raio minimo da bola. O cliente trata doce com raio >= 3 como "bola": sem o limite de tamanho/brilho dos doces normais
const BALL_MAX_R       = 30;      // raio maximo (com 1 bilhao de pontos)
const BALL_R_PER_DOUBLE = 0.9;    // o raio cresce isso a cada vez que o valor dobra (o brilho acompanha o raio)
const BALL_LIFE_MS     = 300000;  // a bola some sozinha depois disso se ninguem pegar
const BALL_MAX_ACTIVE  = 10;      // no maximo tantas bolas no mundo (a mais antiga some)
const GATHER_MS      = 2500;   // botao Juntar e morrer: tempo girando correndo para juntar o corpo antes de morrer
const GATHER_PILE    = 0.9;    // 0 = doces espalhados pelo corpo, 1 = tudo num ponto so
const HEADSHOT       = true;   // sua cabeca encosta na cabeca do bot: o bot morre e voce sobrevive
const HEADSHOT_FACTOR = 1.0;   // tamanho da zona do headshot (soma dos raios x isso)
const BOT_TIERS = [            // chance (soma 1) e faixa de pontos de cada tamanho
  { chance: 0.76, min: 130,   max: 400 },      // pequenas (a maioria)
  { chance: 0.20, min: 1500,  max: 10000 },    // medias ("meio grandes")
  { chance: 0.04, min: 40000, max: 300000 },   // grandes (raras)
];
const BOT_NAMES = ['Minhoca','Verme','Cobrinha','Mingau','Pipoca','Thor','Nina','Lulu','Bob','Zeca','Dudu','Mel','Tico','Fofo','Neo','Luna','Bolt','Rex','Kiwi','Gus','Bia','Leo','Sol','Nico'];
const CORPSE_TAIL    = 0;      // 0 = doces seguem os pontos do corpo (onde o corpo esta amontoado, ha mais doces: cauda de quem cresceu de uma vez, cobra que gira). Ex.: 0.5 = metade extra so na cauda
const DROP_ON_DISCONNECT = true;
const BONUS_ENABLED  = true;   // 10 s depois de entrar: 1.000.000 pontos, UMA vez por execucao do servidor
const BONUS_DELAY_MS = 10000;
const BONUS_WEIGHT   = 999 / 50;
const FOOD_PER_FRAME = 150;
const MAX_DPR        = 1.5;

// ---------------- contas locais (login de verdade, guardado em arquivo) ----------------
let accounts = {};
try { accounts = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8')); } catch (_) { accounts = {}; }
let saveTimer = null;
function saveAccounts() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2)); } catch (e) { console.log('[contas] erro ao salvar:', e.message); } }, 200);
}
function getAccount(wuid, create) {
  if (!wuid || wuid === 'guest') return null;
  let a = accounts[wuid];
  if (!a && create) { a = accounts[wuid] = { username: String(wuid).replace(/^local_/, ''), exp: 0, skinId: 0, games: 0, best: 0 }; saveAccounts(); }
  return a || null;
}
function levelInfo(exp) {
  let level = 1, need = 50;
  while (exp >= need) { exp -= need; level++; need = 50 + (level - 1) * 25; }
  return { level, expOnLevel: exp, expToNext: need };
}
function userData(a) {
  const li = levelInfo(a.exp);
  return { username: a.username, nickname: a.username, avatarUrl: 'images/guest-avatar.png',
           level: li.level, expOnLevel: li.expOnLevel, expToNext: li.expToNext, skinId: a.skinId || 0 };
}

// ---------------- site (porta 3000) ----------------
const MIME = {
  '.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css',
  '.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon',
  '.woff':'font/woff','.ttf':'font/ttf','.eot':'application/vnd.ms-fontobject','.json':'application/json','.xml':'text/xml',
};

// Ajustes aplicados no game_v-648fb.js NA HORA de servir (o arquivo no disco nao e alterado):
const CLIENT_PATCHES = [
  // endereco do gateway: o do jogo original -> este servidor
  ['atob("aHR0cHM6Ly9nYXRld2F5Lndvcm1hdGUuaW8=")', `location.origin`],
  // login: em vez de Facebook/Google/VK, pede um nome de conta local (as contas ficam em contas_wormate.json)
  ['x.loginFacebook=function(){x.logout(),a(function(t){e(l,"fb_"+t)})}',
   'x.loginFacebook=function(){x.logout();var q=window.prompt("Entrar / criar conta local.\\nDigite o nome da conta:",getCookie("local_user")||"");q=q&&q.trim();q&&(setCookie("local_user",q,60),e(l,"local_"+encodeURIComponent(q)))}'],
  ['x.loginGoogle=function(){x.logout(),o(function(t){e(g,"gg_"+t)})}', 'x.loginGoogle=function(){x.loginFacebook()}'],
  ['x.loginVkontakte=function(){x.logout(),r(function(t){e(f,"vk_"+t)})}', 'x.loginVkontakte=function(){x.loginFacebook()}'],
  ['x.tryRestoreFacebook=function(){getCookie("account_type")==l&&(console.log("rs:fb"),x.loginFacebook())}',
   'x.tryRestoreFacebook=function(){getCookie("account_type")==l&&getCookie("local_user")&&e(l,"local_"+encodeURIComponent(getCookie("local_user")))}'],
  ['x.tryRestoreGoogle=function(){getCookie("account_type")==g&&(console.log("rs:gg"),x.loginGoogle())}', 'x.tryRestoreGoogle=function(){}'],
  ['x.tryRestoreVkontakte=function(){getCookie("account_type")==f&&(console.log("rs:vk"),x.loginVkontakte())}', 'x.tryRestoreVkontakte=function(){}'],
  ['FB.logout(function(){}),', ''],
  ['L.signOut(),', ''],
  ['VK.Auth.logout(function(){}),', ''],
  // skins: libera todas as 35 sem precisar compartilhar nas redes sociais
  ['function o(){return"true"===getCookie("shared")}', 'function o(){return!0}'],
  // limite de segmentos do corpo no cliente = o do servidor (precisam ser iguais)
  ['h=t.document,c=200,l=2*Math.PI', `h=t.document,c=${MAX_SEGMENTS},l=2*Math.PI`],
  // desempenho: limita a resolucao do canvas
  ['qt=$t,Gt.width=', `qt=Math.min($t,window.__wq||${MAX_DPR}),Gt.width=`],
  // com FPS baixo o dt enorme faz as animacoes estourarem (doces gigantes / fundo branco)
  ['var a=Date.now(),o=a-e;X(),', 'var a=Date.now(),o=Math.min(a-e,50);if(X(),window.__wo&&window.__wo.fps30&&a-e<30)return;'],   // otimizar: limitar a 30 FPS
  // manda a direcao a cada 30 ms em vez de 100 ms
  ['Ht=t,Jt=n,Vt=r}})},100)', 'Ht=t,Jt=n,Vt=r}})},30)'],
  // o toque inicial ja define a direcao
  ['touchstart:function(t){(t=t||window.event)&&(zt=t.touches.length>=2),t.preventDefault()}',
   'touchstart:function(t){(t=t||window.event)&&(zt=t.touches.length>=2,t.touches[0]&&(Et=t.touches[0].clientX,Ut=t.touches[0].clientY)),t.preventDefault()}'],
  // bola gigante: o cliente limita o corpo do doce a 0.5 e o brilho a 4; a bola (raio >= 3 no pacote) fica sem esses limites e brilha mais forte
  ['r.K(1),r.L(a),r.M(b(n),N(n),!0)', 'r.K(1),r.L(a),a>=3&&(r.big=1),r.M(b(n),N(n),!0)'],
  ['Math.min(4,t.ka)', '(t.big?t.ka:Math.min(4,t.ka))'],
  ['Math.min(.5,t.ma)', '(t.big?t.ma:Math.min(.5,t.ma))'],
  ['(e?.9:.3)*t.ia', '(e?.9:t.big?.8:.3)*t.ia'],
  // skins 36 (ciano) e 37 (laranja): bolas lisas, brilho da mesma cor. skin 35 = bandeira da Russia (8 quadros em T3, onda azul/branco/vermelho). O menu percorre todas as skins cadastradas, entao ela aparece sozinha no fim da lista
  ['T2:{url:"textures/10000/cfae417a.png"}}', 'T2:{url:"textures/10000/cfae417a.png"},T3:{url:"textures/10000/skin_ru8.png"}}'],
  ['A05:{texture:"T2",x:120,y:60,w:60,h:60}},segmentUnknown:', 'A05:{texture:"T2",x:120,y:60,w:60,h:60},ru1:{texture:"T3",x:0,y:0,w:64,h:64},ru2:{texture:"T3",x:68,y:0,w:64,h:64},ru3:{texture:"T3",x:136,y:0,w:64,h:64},ru4:{texture:"T3",x:204,y:0,w:64,h:64},ru5:{texture:"T3",x:272,y:0,w:64,h:64},ru6:{texture:"T3",x:340,y:0,w:64,h:64},ru7:{texture:"T3",x:408,y:0,w:64,h:64},ru8:{texture:"T3",x:476,y:0,w:64,h:64},rg1:{texture:"T3",x:0,y:68,w:16,h:16},rg2:{texture:"T3",x:20,y:68,w:16,h:16},rg3:{texture:"T3",x:40,y:68,w:16,h:16},rg4:{texture:"T3",x:60,y:68,w:16,h:16},sb1:{texture:"T3",x:0,y:140,w:64,h:64},sb2:{texture:"T3",x:0,y:208,w:16,h:16},so1:{texture:"T3",x:68,y:140,w:64,h:64},so2:{texture:"T3",x:20,y:208,w:16,h:16}},segmentUnknown:'],
  ['34:{prime:"22a8f5",base:["z1","z2","z3","z4","z5","z6"],glow:["Gg"]}},portionUnknown:', '34:{prime:"22a8f5",base:["z1","z2","z3","z4","z5","z6"],glow:["Gg"]},35:{prime:"4f83e0",base:["ru1","ru2","ru3","ru4","ru5","ru6","ru7","ru8"],glow:["rg1","rg2","rg3","rg4"]},36:{prime:"26c5d9",base:["sb1"],glow:["sb2"]},37:{prime:"fb714a",base:["so1"],glow:["so2"]}},portionUnknown:'],
  // brilho das skins "rg*" gira junto com o segmento (as outras skins tem brilho redondo, entao nao mudam)
  ['e[n]={b:t[a.texture],c:a.x,d:a.y,e:a.w,f:a.h}', 'e[n]={b:t[a.texture],c:a.x,d:a.y,e:a.w,f:a.h,r:/^rg/.test(n)}'],
  // brilho da skin "rg*": mesma ordem de desenho do jogo (brilho e corpo juntos), assim a pilha da cauda vira um bloco so, como nas skins normais.
  // cores do brilho (0 laranja, 1 azul, 2 cinza, 3 cinza-lavanda so do bloco da cauda): cabeca (3 primeiros pontos) = laranja; depois repete azul claro, cinza, laranja, azul claro, cinza, laranja...
  // fim da cauda (pilha de pontos no mesmo lugar, medido pelo comprimento do corpo, que nao pisca) = brilho cinza fixo, vira um bloco so como nas skins normais
  ['var g=4*e.ja-3,f=void 0,T=void 0,w=void 0,d=void 0,y=void 0;',
   'var g=4*e.ja-3,f=void 0,T=void 0,w=void 0,d=void 0,y=void 0;if(c[0].r){var cs=e.cs&&e.cs.length>=g+8?e.cs:(e.cs=new Float32Array(g+8));cs[0]=0;for(var kq=1;kq<g;kq++)cs[kq]=cs[kq-1]+Math.hypot(e.P[3*kq]-e.P[3*kq-3],e.P[3*kq+1]-e.P[3*kq-2]);var sp0=cs[8]/8,pk=g;for(var kq=g-1;kq>8&&cs[kq]-cs[kq-1]<.3*sp0;kq--)pk=kq;g-pk<4&&(pk=g)}'],
  ['f=c[(g-1)%c.length],jt.drawImage(f.b,f.c,f.d,f.e,f.f,T-y,w-y,2*y,2*y);for(var p=g-1',
   'f=c[c[0].r?((g-1)<3?0:(g-1)>=pk?3:((g-4)%3+1)%3):(g-1)%c.length],jt.drawImage(f.b,f.c,f.d,f.e,f.f,T-y*'+BRILHO_SKIN_RU+',w-y*'+BRILHO_SKIN_RU+',2*y*'+BRILHO_SKIN_RU+',2*y*'+BRILHO_SKIN_RU+');for(var p=g-1'],
  ['f=c[(p-1)%c.length],jt.drawImage(f.b,f.c,f.d,f.e,f.f,T-y,w-y,2*y,2*y),T=e.P[3*p]',
   'f=c[c[0].r?((p-1)<3?0:(p-1)>=pk?3:((p-4)%3+1)%3):(p-1)%c.length],jt.drawImage(f.b,f.c,f.d,f.e,f.f,T-y*'+BRILHO_SKIN_RU+',w-y*'+BRILHO_SKIN_RU+',2*y*'+BRILHO_SKIN_RU+',2*y*'+BRILHO_SKIN_RU+'),T=e.P[3*p]'],
  ['var j=I[G/3%I.length]', 'var j=I[I[0].r?((G/3)<3?0:((G/3-3)%3+1)%3):G/3%I.length]'],   // mesmo brilho no menu
  // pontos da cauda empilhados no mesmo lugar (minhoca grande/crescendo) davam angulo aleatorio e as bolinhas listradas viravam uma bagunca de lascas; agora herdam o angulo do ponto da frente
  ['for(var z=1,O=4*u-4;z<O;z++)i[3*z+2]=Math.atan2(i[3*z-2]-i[3*z+4],i[3*z-3]-i[3*z+3]);i[12*u-10]',
   'for(var z=1,O=4*u-4,zq=.0016*this.ga*this.ga;z<O;z++){var zx=i[3*z-3]-i[3*z+3],zy=i[3*z-2]-i[3*z+4];i[3*z+2]=zx*zx+zy*zy<zq?i[3*z-1]:Math.atan2(zy,zx)}i[12*u-10]'],
  // fim da cauda da skin "rg*": nao desenha o corpo na pilha, so o brilho cinza -> o bloco fica sempre cinza
  ['f=l[p%l.length],jt.drawImage(f.b,f.c,f.d,f.e,f.f,-n,-n,a,a),jt.restore()', 'f=l[p%l.length],c[0].r&&p>=pk||jt.drawImage(f.b,f.c,f.d,f.e,f.f,-n,-n,a,a),jt.restore()'],
  // ---- menu "Otimizar": cada trecho abaixo le window.__wo (definido por OPT_MENU_JS) a cada quadro ----
  ['function H(t,e){if(d){', 'function H(t,e){if(d&&!(window.__wo&&window.__wo.menubg)){'],                                   // fundo animado do menu
  ['p=c/240*2*Math.PI-t/200', 'p=c/240*2*Math.PI-(window.__wo&&window.__wo.prev?0:t)/200'],                                    // minhoca animada do menu
  ['jt.fillRect(-(.5*te/h-u)/bt,-(.5*ee/h-s)/bt,te/h/bt,ee/h/bt)', 'window.__wo&&window.__wo.bgtex||jt.fillRect(-(.5*te/h-u)/bt,-(.5*ee/h-s)/bt,te/h/bt,ee/h/bt)'],   // textura do fundo
  ['jt.globalCompositeOperation="lighter";for(var f in Zt){var T=Zt[f];T&&a(T,T.Q()>=80)}', 'jt.globalCompositeOperation="lighter";if(!(window.__wo&&window.__wo.glow))for(var f in Zt){var T=Zt[f];T&&a(T,T.Q()>=80)}'],   // brilho das comidas
  ['Ot&&(jt.save(),jt.setTransform', 'Ot&&!(window.__wo&&window.__wo.tint)&&(jt.save(),jt.setTransform'],                      // camada de cor na tela
  ['.15*s*Math.cos(', '(window.__wo&&window.__wo.pulse?0:.15*s)*Math.cos('],                                                   // ondulacao do corpo (2 trechos)
  ['function n(t){if(t){var e=t.P[0],n=t.P[1];', 'function n(t){if(t&&!(window.__wo&&window.__wo.names)){var e=t.P[0],n=t.P[1];'],   // nomes das minhocas
  ['V(a),J(a)', 'V(a),window.__wo&&window.__wo.hud&&(window.__wf=(window.__wf||0)+1)%4?0:J(a)'],                                // placar/minimapa a cada 4 quadros
];
function patchClient(data) {
  let src = data.toString('utf8');
  for (const [from, to] of CLIENT_PATCHES) {
    if (src.includes(from)) src = src.split(from).join(to);
    else console.log('[site] aviso: trecho do cliente nao encontrado, patch ignorado:', from.slice(0, 40) + '...');
  }
  src = OPT_MENU_JS + '\n' + SPIN_BUTTON_JS + src;
  // se os scripts externos (VK, anuncios) nao carregarem (offline, bloqueador), o jogo nao pode quebrar na tela de resultado
  src = 'window.VK=window.VK||{Share:{button:function(){return ""}}};window.googletag=window.googletag||{cmd:[],pubads:function(){return{refresh:function(){}}}};\n' + src;
  return Buffer.from(src, 'utf8');
}
// ---------------- menu "Otimizar" (botao na tela inicial) ----------------
// Cada opcao liga/desliga um efeito do cliente. As escolhas ficam salvas no aparelho (localStorage)
// e valem na hora, sem recarregar. Os trechos do jogo que leem window.__wo estao em CLIENT_PATCHES (marcados "otimizar").
// Tudo dentro de try/catch: se algo falhar aqui, o jogo continua carregando normalmente.
const OPT_MENU_JS = '(' + function () {
  try {
    var OPTS = [
      ['fps30',  'Limitar a 30 FPS',                 'Desenha metade dos quadros. Poupa bateria e processador.'],
      ['menubg', 'Fundo animado do menu',            'Desliga os doces flutuando atrás do menu.'],
      ['prev',   'Minhoca animada no menu',          'Deixa a prévia da skin parada.'],
      ['css',    'Animações e sombras da interface', 'Remove transições, sombras e brilhos dos botões e telas.'],
      ['bgtex',  'Textura do fundo do jogo',         'Usa fundo preto liso no lugar da textura.'],
      ['glow',   'Brilho das comidas',               'Remove o halo luminoso das comidas (efeito pesado em celular fraco).'],
      ['tint',   'Efeito de cor na tela',            'Remove a camada colorida que muda de cor sobre a tela, quando aparece.'],
      ['pulse',  'Ondulação do corpo',               'A minhoca deixa de ondular ao acelerar.'],
      ['names',  'Nomes das minhocas',               'Não desenha os nomes acima das cobras.'],
      ['hud',    'Placar e minimapa mais leves',     'Atualiza placar e minimapa bem menos vezes por segundo.'],
      ['nodiag', 'Ocultar medidor de FPS',           'Esconde o texto de FPS no canto da tela.']
    ];
    var KEY = 'wormate_opt', saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { saved = {}; }
    var W = window.__wo = window.__wo || {};
    OPTS.forEach(function (o) { W[o[0]] = !!saved[o[0]]; });
    function save() { try { localStorage.setItem(KEY, JSON.stringify(W)); } catch (e) {} }

    var styleEl = null;
    function apply() {
      if (W.css) {
        if (!styleEl) {
          styleEl = document.createElement('style');
          styleEl.textContent = '#game-wrap *{transition:none!important;animation:none!important;text-shadow:none!important;box-shadow:none!important;filter:none!important;-webkit-filter:none!important}';
          (document.head || document.documentElement).appendChild(styleEl);
        }
      } else if (styleEl) { if (styleEl.parentNode) styleEl.parentNode.removeChild(styleEl); styleEl = null; }
      var bg = document.getElementById('main-menu-bg');
      if (bg) bg.style.visibility = W.menubg ? 'hidden' : '';
    }

    var tries = 0;
    function build() {
      try {
        apply();
        var row = document.querySelector('#main-menu-page .line-options');
        if (!row) { if (++tries < 40) setTimeout(build, 250); return; }
        if (document.getElementById('input-optimize')) return;

        // botao na tela inicial (mesma linha do "Settings", logo abaixo do Play)
        var btn = document.createElement('div');
        btn.id = 'input-optimize'; btn.className = 'small-action-button';
        btn.style.cssText = 'left:0;width:130px;height:30px;line-height:30px;background-color:#26c6da;cursor:pointer';
        btn.innerHTML = '<span>\u26A1 Otimizar</span>';
        row.appendChild(btn);

        // janela com as opcoes
        var ov = document.createElement('div');
        ov.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:100002;background:rgba(0,0,0,.6);display:none;align-items:center;justify-content:center';
        var box = document.createElement('div');
        box.style.cssText = 'width:min(92vw,360px);max-height:86vh;display:flex;flex-direction:column;background:#1e1e2a;color:#fff;border-radius:12px;box-shadow:0 2px 16px rgba(0,0,0,.7);font:15px PT Sans,Arial,sans-serif;overflow:hidden';
        var stop = function (ev) { ev.stopPropagation(); };
        ['mousedown', 'mouseup', 'touchstart', 'touchend', 'touchmove', 'pointerdown', 'pointerup', 'keydown', 'keyup', 'keypress', 'wheel'].forEach(function (n) { ov.addEventListener(n, stop); });

        var head = document.createElement('div');
        head.textContent = '\u26A1 Otimizar o jogo';
        head.style.cssText = 'padding:10px 14px;background:#f7941d;font-weight:bold;font-size:18px;text-align:center';

        var allRow = document.createElement('label');
        allRow.style.cssText = 'display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #444;font-weight:bold;cursor:pointer';
        var allBox = document.createElement('input'); allBox.type = 'checkbox';
        allBox.style.cssText = 'width:22px;height:22px;flex:none';
        var allTxt = document.createElement('span'); allTxt.textContent = 'Selecionar tudo';
        allRow.appendChild(allBox); allRow.appendChild(allTxt);

        var list = document.createElement('div');
        list.style.cssText = 'overflow-y:auto;-webkit-overflow-scrolling:touch;flex:1 1 auto';
        var boxes = {};
        OPTS.forEach(function (o) {
          var lb = document.createElement('label');
          lb.style.cssText = 'display:flex;align-items:flex-start;gap:10px;padding:9px 14px;border-bottom:1px solid #2e2e3c;cursor:pointer';
          var cb = document.createElement('input'); cb.type = 'checkbox';
          cb.style.cssText = 'width:22px;height:22px;flex:none;margin-top:1px';
          var tx = document.createElement('div');
          tx.innerHTML = '<div style="font-weight:bold"></div><div style="font-size:12px;opacity:.7;margin-top:2px"></div>';
          tx.firstChild.textContent = o[1]; tx.lastChild.textContent = o[2];
          lb.appendChild(cb); lb.appendChild(tx); list.appendChild(lb);
          boxes[o[0]] = cb;
          cb.addEventListener('change', function () { W[o[0]] = cb.checked; save(); apply(); refresh(); });
        });

        function refresh() {
          var n = 0;
          OPTS.forEach(function (o) { boxes[o[0]].checked = !!W[o[0]]; if (W[o[0]]) n++; });
          allBox.checked = n === OPTS.length;
          allBox.indeterminate = n > 0 && n < OPTS.length;
        }
        allBox.addEventListener('change', function () {
          var v = allBox.checked;
          OPTS.forEach(function (o) { W[o[0]] = v; });
          save(); apply(); refresh();
        });

        var foot = document.createElement('div');
        foot.style.cssText = 'padding:10px 14px;border-top:1px solid #444;text-align:center';
        var note = document.createElement('div');
        note.textContent = 'Vale na hora e fica salvo neste aparelho.';
        note.style.cssText = 'font-size:12px;opacity:.7;margin-bottom:8px';
        var close = document.createElement('div');
        close.textContent = 'Fechar';
        close.style.cssText = 'display:inline-block;padding:9px 28px;border-radius:8px;background:#8bc34a;font-weight:bold;cursor:pointer;user-select:none;-webkit-user-select:none';
        foot.appendChild(note); foot.appendChild(close);

        box.appendChild(head); box.appendChild(allRow); box.appendChild(list); box.appendChild(foot);
        ov.appendChild(box); document.body.appendChild(ov);

        var open = function () { refresh(); ov.style.display = 'flex'; };
        var shut = function () { ov.style.display = 'none'; };
        btn.addEventListener('click', function (e) { e.stopPropagation(); open(); });
        close.addEventListener('click', shut);
        ov.addEventListener('click', function (e) { if (e.target === ov) shut(); });
      } catch (e) { try { console.log('[otimizar] erro ao montar o menu', e); } catch (x) {} }
    }
    if (document.body) build(); else document.addEventListener('DOMContentLoaded', build);
  } catch (e) {}
}.toString() + ')();';

// Botao "Girar" (aparece so durante o jogo). Envia [0x82, 1/0] ao servidor e se reativa sozinho ao reconectar.
const SPIN_BUTTON_JS = `(function(){
  var cur=null,Native=window.WebSocket,D={last:0,n:0,sum:0,max:0,slow:0,frames:0},adm=0,onAdm=null,onStatus=null;
  // qualidade (resolucao do canvas): botao 'Qualidade' troca e salva no aparelho
  var QL=[['M\\u00ednima',0.5],['Baixa',0.75],['M\\u00e9dia',1],['Alta',1.5],['Nativa',9]],qi=${QUALITY_DEFAULT};
  try{var sv=parseInt(localStorage.getItem('wormate_q'));if(sv>=0&&sv<QL.length)qi=sv}catch(e){}
  window.__wq=QL[qi][1];
  var dec=function(u){try{return new TextDecoder('utf-8').decode(u)}catch(e){return ''}};
  // aviso do servidor para todos os jogadores
  var banner=null,btm=null;
  function showBanner(t){
    if(!document.body)return;
    if(!banner){banner=document.createElement('div');
      banner.style.cssText='position:fixed;left:50%;top:12%;transform:translateX(-50%);max-width:88vw;z-index:100000;padding:10px 18px;border-radius:12px;background:rgba(0,0,0,.78);color:#fff;font:bold 20px PT Sans,Arial,sans-serif;text-align:center;pointer-events:none;display:none;word-break:break-word;border:2px solid #f7941d';
      document.body.appendChild(banner)}
    banner.textContent=t;banner.style.display='block';clearTimeout(btm);btm=setTimeout(function(){banner.style.display='none'},9000);
  }
  function hook(ws){ws.addEventListener('message',function(ev){try{
    var d=ev.data;if(!d||d.byteLength===undefined)return;
    var op=new Uint8Array(d,0,1)[0];
    if(op===1){if(${CLIENT_DIAG}){var t=performance.now();if(D.last){var dt=t-D.last;D.n++;D.sum+=dt;if(dt>D.max)D.max=dt;if(dt>150)D.slow++}D.last=t}return}
    if(op<0xA0||op>0xA2)return;
    var u=new Uint8Array(d);
    if(op===0xA0)showBanner(dec(u.subarray(1)));
    else if(op===0xA1){adm=u[1]||0;onAdm&&onAdm()}
    else if(op===0xA2){onStatus&&onStatus(dec(u.subarray(1)))}
  }catch(e){}})}
  function W(url,proto){var ws=proto?new Native(url,proto):new Native(url);cur=ws;hook(ws);return ws}
  W.prototype=Native.prototype;W.CONNECTING=0;W.OPEN=1;W.CLOSING=2;W.CLOSED=3;window.WebSocket=W;
  function sendBytes(a){try{cur&&cur.readyState===1&&cur.send(new Uint8Array(a))}catch(e){}}
  function sendText(op,str){try{var b=new TextEncoder().encode(str),u=new Uint8Array(1+b.length);u[0]=op;u.set(b,1);cur&&cur.readyState===1&&cur.send(u)}catch(e){}}
  var btnCss='position:fixed;right:14px;z-index:99999;padding:10px 14px;border-radius:12px;color:#fff;font:bold 15px PT Sans,Arial,sans-serif;cursor:pointer;user-select:none;-webkit-user-select:none;box-shadow:0 2px 8px rgba(0,0,0,.5);display:none;touch-action:manipulation;';
  function build(){
    // --- Qualidade ---
    var qb=document.createElement('div');qb.style.cssText=btnCss+'bottom:14px;background:#3b5ea8';
    var qpaint=function(){qb.textContent='Qualidade: '+QL[qi][0]};
    qb.addEventListener('click',function(e){e.stopPropagation();qi=(qi+1)%QL.length;window.__wq=QL[qi][1];try{localStorage.setItem('wormate_q',qi)}catch(x){}qpaint();window.dispatchEvent(new Event('resize'))});
    qpaint();document.body.appendChild(qb);
    // --- Tela cheia (igual ao F11, para quem joga no celular) ---
    var fsEl=document.documentElement;
    var fsOn=function(){return document.fullscreenElement||document.webkitFullscreenElement};
    if(fsEl.requestFullscreen||fsEl.webkitRequestFullscreen){
      var fb=document.createElement('div');
      fb.style.cssText='position:fixed;right:60px;bottom:126px;z-index:99999;width:38px;height:38px;border-radius:50%;background:rgba(0,0,0,.5);cursor:pointer;user-select:none;-webkit-user-select:none;touch-action:manipulation;display:flex;align-items:center;justify-content:center';
      var fpaint=function(){fb.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="'+(fsOn()?'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5':'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5')+'"/></svg>'};
      ['mousedown','touchstart','touchend','pointerdown'].forEach(function(n){fb.addEventListener(n,function(ev){ev.stopPropagation()})});
      fb.addEventListener('click',function(e){e.stopPropagation();try{
        var r=fsOn()?(document.exitFullscreen||document.webkitExitFullscreen).call(document):(fsEl.requestFullscreen||fsEl.webkitRequestFullscreen).call(fsEl);
        if(r&&r.catch)r.catch(function(){})}catch(x){}});
      ['fullscreenchange','webkitfullscreenchange'].forEach(function(n){document.addEventListener(n,function(){fpaint();setTimeout(function(){window.dispatchEvent(new Event('resize'))},250)})});
      fpaint();document.body.appendChild(fb);
    }
    // --- Medidor de FPS ---
    var ov=null;
    if(${CLIENT_DIAG}){
      (function raf(){D.frames++;requestAnimationFrame(raf)})();
      ov=document.createElement('div');
      ov.style.cssText='position:fixed;left:6px;bottom:6px;z-index:99999;font:11px monospace;color:#fff;background:rgba(0,0,0,.45);padding:3px 6px;border-radius:6px;pointer-events:none;display:none';
      document.body.appendChild(ov);
      setInterval(function(){
        ov.textContent='FPS '+D.frames+' | rede med '+(D.n?Math.round(D.sum/D.n):0)+' max '+Math.round(D.max)+'ms | >150ms: '+D.slow;
        D.frames=0;D.n=0;D.sum=0;D.max=0;D.slow=0;
      },1000);
    }
    // --- Juntar e morrer (toque duas vezes) ---
    var gb=document.createElement('div'),garm=false,gtm=null,gdef='\\u{1F4A5} Juntar e morrer';
    gb.style.cssText=btnCss+'bottom:70px;background:#6a1b9a';gb.textContent=gdef;
    gb.addEventListener('click',function(e){e.stopPropagation();
      if(!garm){garm=true;gb.textContent='Confirmar? Toque de novo';gtm=setTimeout(function(){garm=false;gb.textContent=gdef},3000);return}
      clearTimeout(gtm);garm=false;sendBytes([0x84,1]);gb.textContent='Juntando...'});
    document.body.appendChild(gb);
    // --- Painel (engrenagem): pede codigo ---
    var ab=document.createElement('div');
    ab.style.cssText='position:fixed;right:14px;bottom:126px;z-index:99999;width:38px;height:38px;line-height:38px;text-align:center;border-radius:50%;background:rgba(0,0,0,.5);color:#fff;font-size:20px;cursor:pointer;user-select:none;-webkit-user-select:none;display:none;touch-action:manipulation';
    ab.textContent='\\u2699';document.body.appendChild(ab);
    var panel=document.createElement('div');
    panel.style.cssText='position:fixed;right:14px;bottom:172px;max-height:calc(100vh - 190px);overflow-y:auto;z-index:100001;width:min(86vw,300px);padding:10px;border-radius:12px;background:rgba(20,20,30,.94);color:#fff;font:14px PT Sans,Arial,sans-serif;box-shadow:0 2px 12px rgba(0,0,0,.6);display:none';
    var stop=function(ev){ev.stopPropagation()};
    ['mousedown','mouseup','touchstart','touchend','touchmove','pointerdown','pointerup','keydown','keyup','keypress','click','wheel'].forEach(function(n){panel.addEventListener(n,stop)});
    var mkb=function(txt,bg){var b=document.createElement('div');b.textContent=txt;b.style.cssText='display:inline-block;margin:4px 6px 0 0;padding:8px 12px;border-radius:8px;background:'+bg+';cursor:pointer;font-weight:bold;user-select:none;-webkit-user-select:none';return b};
    var msgBox=document.createElement('div'),inp=document.createElement('input');
    inp.type='text';inp.maxLength=${ADMIN_MSG_MAX};inp.placeholder='Mensagem para todos os jogadores';
    inp.style.cssText='width:100%;box-sizing:border-box;padding:8px;border-radius:8px;border:1px solid #666;background:#111;color:#fff;font-size:15px';
    var sendB=mkb('Enviar para todos','#2e7d32');
    var doSend=function(){var t=inp.value.trim();if(!t)return;sendText(0xA4,t);inp.value=''};
    sendB.addEventListener('click',doSend);inp.addEventListener('keydown',function(ev){if(ev.key==='Enter')doSend()});
    msgBox.appendChild(inp);msgBox.appendChild(sendB);
    var botBox=document.createElement('div'),plus=mkb('+ ${ADMIN_BOT_STEP} bots','#1565c0'),minus=mkb('- ${ADMIN_BOT_STEP} bots','#8e2424'),st=document.createElement('span');
    st.style.cssText='margin-left:4px;font-size:13px;opacity:.85';
    plus.addEventListener('click',function(){sendBytes([0xA5,1])});minus.addEventListener('click',function(){sendBytes([0xA5,0xFF])});
    botBox.appendChild(plus);botBox.appendChild(minus);botBox.appendChild(st);
    var title=document.createElement('div');title.textContent='Painel';title.style.cssText='font-weight:bold;margin-bottom:6px';
    var ballBox=document.createElement('div');ballBox.style.cssText='margin-top:8px;border-top:1px solid #444;padding-top:6px';
    var bTitle=document.createElement('div');bTitle.textContent='Bola gigante (valor em pontos)';bTitle.style.cssText='font-weight:bold;margin-bottom:4px';
    var bIn=document.createElement('input');bIn.type='text';bIn.setAttribute('inputmode','decimal');bIn.maxLength=14;bIn.placeholder='ex: 5000, 2k, 1m, 1b';bIn.style.cssText=inp.style.cssText;
    var bGo=mkb('Criar bola','#ad1457'),bSt=document.createElement('div');bSt.style.cssText='margin-top:4px;font-size:13px;opacity:.85';
    var bDo=function(){var t=bIn.value.trim();if(t)sendText(0xA6,t)};
    bGo.addEventListener('click',bDo);bIn.addEventListener('keydown',function(ev){if(ev.key==='Enter')bDo()});
    ballBox.appendChild(bTitle);ballBox.appendChild(bIn);
    ['1k','100k','1m','100m','1b'].forEach(function(x){var c=mkb(x,'#455a64');c.addEventListener('click',function(){bIn.value=x});ballBox.appendChild(c)});
    ballBox.appendChild(bGo);ballBox.appendChild(bSt);
    var actBox=document.createElement('div');actBox.style.cssText='margin-top:8px;border-top:1px solid #444;padding-top:6px';
    var aTitle=document.createElement('div');aTitle.textContent='Acoes (escolha e coloque a quantia)';aTitle.style.cssText='font-weight:bold;margin-bottom:4px';
    var aSel=document.createElement('select');aSel.style.cssText=inp.style.cssText;
    var ACTS=[['\u{1F4B0} Meus pontos',[['dar','Dar pontos (+)','ex: 5000, 2k, 1m','1k'],['tirar','Tirar pontos (-)','ex: 1000','1k'],['peso','Definir meus pontos','ex: 100000, 1m','100k']]],
      ['\u{1F34E} Comida',[['comida','Comidas ao redor de mim','qtd (max 3000)','200'],['chuva','Chuva de comida pelo mapa','qtd (max 3000)','500']]],
      ['\u{1F9EA} Pocoes ao redor',[['p_x2','Pocao x2','qtd (max 200)','5'],['p_x5','Pocao x5','qtd','5'],['p_x10','Pocao x10','qtd','5'],['p_vel','Pocao de velocidade','qtd','5'],['p_azul','Pocao azul','qtd','5'],['p_ima','Pocao ima','qtd','5'],['p_peso','Pocao de peso','qtd','5'],['p_mist','Pocao misteriosa','qtd','5']]],
      ['\u2728 Habilidade em mim (na hora)',[['h_x2','Ativar x2',''],['h_x5','Ativar x5',''],['h_x10','Ativar x10',''],['h_vel','Ativar velocidade',''],['h_azul','Ativar azul',''],['h_ima','Ativar ima','']]],
      ['\u2699 Outros',[['vel','Minha velocidade (0.2 a 6, 1=normal)','ex: 2','2'],['imortal','Imortal (1=ligado, 0=desligado)','1 ou 0','1'],['bots','Definir qtd de bots','ex: 50','50'],['matabots','Matar todos os bots','',''],['matatodos','Matar os outros jogadores','','']]]];
    var AINFO={};
    ACTS.forEach(function(g){var og=document.createElement('optgroup');og.label=g[0];g[1].forEach(function(a){var o=document.createElement('option');o.value=a[0];o.textContent=a[1];og.appendChild(o);AINFO[a[0]]=a});aSel.appendChild(og)});
    var aIn=document.createElement('input');aIn.type='text';aIn.setAttribute('inputmode','decimal');aIn.maxLength=14;aIn.style.cssText=inp.style.cssText+';margin-top:4px';
    var aSync=function(){var a=AINFO[aSel.value];aIn.placeholder=a[2]||'(sem quantia)';aIn.style.display=a[2]?'block':'none'};
    aSel.addEventListener('change',function(){aIn.value=AINFO[aSel.value][3]||'';aSync()});
    var aGo=mkb('Executar','#ef6c00'),aSt=document.createElement('div');aSt.style.cssText='margin-top:4px;font-size:13px;opacity:.85';
    var aDo=function(){sendText(0xA7,aSel.value+'|'+aIn.value.trim())};
    aGo.addEventListener('click',aDo);aIn.addEventListener('keydown',function(ev){if(ev.key==='Enter')aDo()});
    aIn.value=AINFO[aSel.value][3]||'';aSync();
    actBox.appendChild(aTitle);actBox.appendChild(aSel);actBox.appendChild(aIn);actBox.appendChild(aGo);actBox.appendChild(aSt);
    panel.appendChild(title);panel.appendChild(msgBox);panel.appendChild(botBox);panel.appendChild(ballBox);panel.appendChild(actBox);document.body.appendChild(panel);
    var refresh=function(){msgBox.style.display=(adm&1)?'block':'none';botBox.style.display=(adm&2)?'block':'none';ballBox.style.display=(adm&1)?'block':'none';actBox.style.display=(adm&3)?'block':'none'};
    onStatus=function(t){if(t.indexOf('Bola')===0)bSt.textContent=t;else if(t.indexOf('Acao')===0)aSt.textContent=t;else st.textContent=t};
    var asked=false;
    onAdm=function(){refresh();if(adm){panel.style.display='block'}else if(asked){alert('Codigo errado.')}asked=false};
    ab.addEventListener('click',function(e){e.stopPropagation();
      if(adm){panel.style.display=panel.style.display==='none'?'block':'none';refresh();return}
      var c=prompt('Codigo:');if(c){asked=true;sendText(0xA3,c.slice(0,60))}});
    // --- mostra/esconde conforme a tela (menu ou jogo) ---
    var shown=function(id){var e=document.getElementById(id);return e&&getComputedStyle(e).display!=='none'};
    setInterval(function(){var on=!shown('main-menu-page')&&!shown('results-page')&&!shown('loading-page');
      var v=on?'block':'none';qb.style.display=v;gb.style.display=v;ab.style.display=v;if(ov)ov.style.display=(window.__wo&&window.__wo.nodiag)?'none':v;
      if(!on){panel.style.display='none';if(!garm)gb.textContent=gdef}},400);
  }
  if(document.body)build();else document.addEventListener('DOMContentLoaded',build);
})();
`;
// ---- skin 35: bandeira da Russia (a skin do "Winter" no Wormate de 2017) ----
// Os 8 quadros ficam no arquivo textures/10000/skin_ru8.png (coloque ele nessa pasta). Se faltar, o jogo abre normal e a skin fica invisivel.
const SKIN_RU_URL = '/textures/10000/skin_ru8.png';
const SKIN_RU_VAZIA = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==', 'base64');
let skinRuAviso = false;
let clientPatchLogged = false;
const BOOT_ID = Date.now().toString(36);   // muda a cada vez que o servidor reinicia: forca o navegador a baixar o jogo novo
function serveFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const mime = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    if (/^game_v-.*\.js$/.test(path.basename(filePath))) { data = patchClient(data); if (!clientPatchLogged) { clientPatchLogged = true; console.log('[site] cliente ajustado em memoria (gateway, login local, desempenho)'); } }
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.html') data = Buffer.from(data.toString('utf8').replace(/(js\/game_v-[^"']*?\.js)/g, '$1?v=' + BOOT_ID), 'utf8');
    const noStore = ext === '.html' || ext === '.js' || ext === '.css';   // evita cache velho no navegador e no tunel
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': noStore ? 'no-store, max-age=0' : 'no-cache' });
    res.end(data);
  });
}
const siteServer = http.createServer((req, res) => {
  if (req.url.startsWith('/pub/')) return gameServer.emit('request', req, res);   // gateway na mesma porta do site
  const rel = decodeURIComponent(req.url.split('?')[0]);
  let filePath = path.join(SITE_DIR, rel === '/' ? 'index.html' : rel);
  if (rel === SKIN_RU_URL && !fs.existsSync(filePath)) {            // falta o skin_ru8.png: devolve uma imagem vazia para o jogo nao travar carregando
    if (!skinRuAviso) { skinRuAviso = true; console.log('[site] AVISO: falta o arquivo textures/10000/skin_ru8.png (a skin russa fica invisivel ate voce colocar ele la)'); }
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }); res.end(SKIN_RU_VAZIA); return;
  }
  if (!filePath.startsWith(SITE_DIR)) { res.writeHead(403); res.end('Forbidden'); return; }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) filePath = path.join(SITE_DIR, 'index.html');
  serveFile(res, filePath);
});

// ---------------- gateway (porta 8080, HTTP) ----------------
function json(res, obj, code = 200) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
const gameServer = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/server') {
  return json(res, {
    wormy: `ws://${req.headers.host}`
  });
}
  const m = u.pathname.match(/^\/pub\/wuid\/([^/]+)\/(start|login|getUserData)$/);
  if (!m) return json(res, {}, 404);
  const wuid = decodeURIComponent(m[1]), action = m[2];
  if (action === 'start') {
    const acc = getAccount(wuid, false);
    if (acc) { acc.skinId = parseInt(u.searchParams.get('skinId')) || 0; saveAccounts(); }
    const proto = (req.headers['x-forwarded-proto'] || '').split(',')[0] === 'https' ? 'wss' : 'ws';
    return json(res, { server_url: `${proto}://${req.headers.host}` });
  }
  const acc = getAccount(wuid, action === 'login');
  if (!acc) return json(res, {}, 404);
  if (action === 'login') console.log(`[conta] login: ${acc.username} (nivel ${levelInfo(acc.exp).level})`);
  return json(res, { user_data: userData(acc) });
});

// ---------------- protocolo binario do cliente 648fb ----------------
function growthDampening(w) { return GROWTH_DAMPENING ? 1 / (1 + w / GROWTH_CAP) : 1; }
function encodeVarint(n) {
  const b = [n & 0x7f]; n = Math.floor(n / 128);
  while (n > 0) { b.unshift((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
  return Buffer.from(b);
}
function encodeCoord(v) {                       // 3 bytes, +-10000
  const c = Math.max(-10000, Math.min(10000, v));
  const u = Math.round((c / 10000 + 1) * 8388608) & 0xFFFFFF;
  return Buffer.from([(u >> 16) & 0xFF, (u >> 8) & 0xFF, u & 0xFF]);
}
function f32(v) { const b = Buffer.alloc(4); b.writeFloatBE(v, 0); return b; }
function buildSetGameParams(id, r) { const b = Buffer.alloc(7); b.writeUInt8(0, 0); b.writeInt16BE(id, 1); b.writeFloatBE(r, 3); return b; }
// o cliente le x,y da propria id da comida, usando pt = 1.02 * raio do mundo
function encodePortionId(x, y) {
  const pt = 1.02 * WORLD_RADIUS;
  const nx = Math.max(0, Math.min(65535, Math.round(((x / pt) + 1) * 32768)));
  const ny = Math.max(0, Math.min(65535, Math.round(((y / pt) + 1) * 32768)));
  return ((ny << 16) | nx) >>> 0;
}
function encodeCreatePortion(f) {
  const id = Buffer.alloc(4); id.writeUInt32BE(f.id, 0);
  return Buffer.concat([id, encodeCoord(f.radius), Buffer.from([f.skin])]);
}
function encodeEatPortion({ portionId, wormId }) { const b = Buffer.alloc(6); b.writeUInt32BE(portionId, 0); b.writeInt16BE(wormId, 4); return b; }
function encodeCreateWorm({ id, skin, name }) {
  const h = Buffer.alloc(4); h.writeInt16BE(id, 0); h.writeUInt8(skin, 2); h.writeUInt8(name.length, 3);
  const nb = Buffer.alloc(name.length * 2);
  for (let i = 0; i < name.length; i++) nb.writeUInt16BE(name.charCodeAt(i), i * 2);
  return Buffer.concat([h, nb]);
}
function pointsCount(w) {
  w = sizeWeight(w);
  const i = Math.sqrt(4 * Math.pow(5 * w, 0.707106781186548) + 25);
  return Math.floor(Math.min(MAX_SEGMENTS, Math.max(3, 5 * (i - 5) + 1)));
}
function wormRadius(w) { w = sizeWeight(w); const i = Math.sqrt(4 * Math.pow(5 * w, 0.707106781186548) + 25); return 0.025 * (5 + 0.9 * i); }
// show: id, peso (float32), quantidade (varint), e n pontos (x,y)
function encodeShowWorm({ id, weight, points }) {
  const n = pointsCount(Math.fround(weight));
  const h = Buffer.alloc(2); h.writeInt16BE(id, 0);
  const parts = [h, f32(weight), encodeVarint(n)];
  for (let i = 0; i < n; i++) { const p = points[Math.min(i, points.length - 1)] || { x: 0, y: 0 }; parts.push(encodeCoord(p.x), encodeCoord(p.y)); }
  return Buffer.concat(parts);
}
function encodeDeleteWorm({ id }) { const b = Buffer.alloc(2); b.writeInt16BE(id, 0); return b; }
function encodeAbilities(list) {
  return Buffer.concat([encodeVarint(list.length), ...list.map(b => Buffer.from([b.type, Math.max(0, Math.min(100, Math.round(b.percLeft)))]))]);
}
function encodeMoveWorm({ id, x, y, haste = false, weight = null, abilities = [] }) {
  const h = Buffer.alloc(3); h.writeInt16BE(id, 0); h.writeUInt8((haste ? 1 : 0) | (weight !== null ? 2 : 0), 2);
  return Buffer.concat([h, weight !== null ? f32(weight) : Buffer.alloc(0), encodeCoord(x), encodeCoord(y), encodeAbilities(abilities)]);
}
function buildFrame({ creates = [], shows = [], deletes = [], moves = [], portions = [], portionDeletes = [], eats = [], myX, myY, myWeight = null, myAbilities = [], myHaste = false }) {
  const head = Buffer.alloc(3); head.writeUInt8(1, 0); head.writeInt16BE(0, 1);
  const own = Buffer.concat([Buffer.from([(myHaste ? 1 : 0) | (myWeight !== null ? 2 : 0)]), myWeight !== null ? f32(myWeight) : Buffer.alloc(0), encodeCoord(myX), encodeCoord(myY), encodeAbilities(myAbilities)]);
  return Buffer.concat([
    head,
    encodeVarint(portions.length), ...portions.map(encodeCreatePortion),
    encodeVarint(portionDeletes.length), ...portionDeletes.map(id => { const b = Buffer.alloc(4); b.writeUInt32BE(id, 0); return b; }),
    encodeVarint(eats.length), ...eats.map(encodeEatPortion),
    encodeVarint(creates.length), ...creates.map(encodeCreateWorm),
    encodeVarint(deletes.length), ...deletes.map(encodeDeleteWorm),
    encodeVarint(shows.length), ...shows.map(encodeShowWorm),
    encodeVarint(0),
    encodeVarint(moves.length), ...moves.map(encodeMoveWorm),
    own,
  ]);
}
const MM_OFF = [34,29,26,24,22,20,18,17,15,14,13,12,11,10,9,8,8,7,6,6,5,5,4,4,3,3,2,2,2,1,1,1,1,1,0,0,0,0,0,0,0,0,0,0,0,0,1,1,1,1,1,2,2,2,3,3,4,4,5,5,6,6,7,8,8,9,10,11,12,13,14,15,17,18,20,22,24,26,29,34];
function buildMiniMap(worms) {
  // minimapa 80x80: cada cobra vira uma LINHA branca que acompanha o corpo inteiro (tamanho e posicao reais), como no Wormate antigo
  const on = new Uint8Array(6400);
  const toPx = v => ((v / WORLD_RADIUS) + 1) / 2 * 79;
  const plot = (x, y) => { if (x >= 0 && x < 80 && y >= 0 && y < 80) on[y * 80 + x] = 1; };
  for (const w of worms) {
    if (!MINIMAP_LINE) {                                     // modo antigo: so uma bolinha na cabeca
      const px = Math.round(toPx(w.x)), py = Math.round(toPx(w.y));
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) plot(px + dx, py + dy);
      continue;
    }
    const pts = bodyPoints(w);
    let x0 = toPx(pts[0].x), y0 = toPx(pts[0].y);
    plot(Math.round(x0), Math.round(y0));
    for (let i = 1; i < pts.length; i++) {
      const x1 = toPx(pts[i].x), y1 = toPx(pts[i].y);
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2));
      for (let k = 0; k <= n; k++) plot(Math.round(x0 + (x1 - x0) * k / n), Math.round(y0 + (y1 - y0) * k / n));
      x0 = x1; y0 = y1;
    }
  }
  const bits = [];
  for (let py = 0; py < 80; py++) { const o = MM_OFF[py]; for (let px = o; px < 80 - o; px++) bits.push(on[py * 80 + px]); }
  const body = Buffer.alloc(628);
  for (let i = 0; i < 628; i++) { let byte = 0; for (let b = 0; b < 8; b++) if (bits[i * 8 + b]) byte |= (1 << b); body.writeUInt8(byte, i); }
  return Buffer.concat([Buffer.from([2]), body]);
}
function buildScoreBoard({ online, rank, entries }) {
  const h = Buffer.alloc(6); h.writeUInt8(3, 0); h.writeInt16BE(online, 1); h.writeInt16BE(rank, 3); h.writeUInt8(entries.length, 5);
  return Buffer.concat([h, ...entries.map(({ wormId, score }) => { const b = Buffer.alloc(6); b.writeInt16BE(wormId, 0); b.writeFloatBE(score, 2); return b; })]);
}

// ---------------- mundo ----------------
let nextId = 1;
const ghostIds = new Set(); const corpseQueue = [];   // cobras grandes mortas: continuam na tela dos outros ate a hora de os doces aparecerem
let corpseSeq = 0; const corpseGroups = new Map();   // id do cadaver -> { ids dos doces grandes, born }
let pendingDeletes = [];   // ids de cobras que sairam (morte OU desconexao): todos os clientes precisam receber o aviso
const entities = new Map(), foods = new Map(), foodGrid = new Map();
function gkey(x, y) { return `${Math.floor(x / 8)},${Math.floor(y / 8)}`; }
function gridAdd(f) { const k = gkey(f.x, f.y); f._gk = k; if (!foodGrid.has(k)) foodGrid.set(k, new Set()); foodGrid.get(k).add(f.id); }
function gridRemove(f) { const s = foodGrid.get(f._gk); if (s) { s.delete(f.id); if (!s.size) foodGrid.delete(f._gk); } }
function foodsNear(x, y, r) {
  const cr = Math.ceil(r / 8) + 1, cx = Math.floor(x / 8), cy = Math.floor(y / 8), res = [];
  for (let dx = -cr; dx <= cr; dx++) for (let dy = -cr; dy <= cr; dy++) { const s = foodGrid.get(`${cx + dx},${cy + dy}`); if (s) for (const id of s) { const f = foods.get(id); if (f) res.push(f); } }
  return res;
}
function addFood(f) { const old = foods.get(f.id); if (old) gridRemove(old); foods.set(f.id, f); gridAdd(f); }
// pocoes: 81 velocidade, 82 azul, 83 ima, 84 x2, 85 x5, 86 x10, 87 peso; 80 = misteriosa
function spawnFood(count, potionChance = 0.15, area = WORLD_RADIUS * 0.9) {
  for (let i = 0; i < count; i++) {
    const ang = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random()) * area, x = Math.cos(ang) * rr, y = Math.sin(ang) * rr;
    const isP = Math.random() < potionChance, id = encodePortionId(x, y);
    const pk = Math.floor(Math.random() * 8), isM = isP && pk === 0, isW = isP && pk === 7;
    const at = isP && !isM && !isW ? pk - 1 : null;
    const sk = isP ? (isM ? POTION_BASE : isW ? POTION_BASE + 7 : POTION_BASE + 1 + at) : Math.floor(Math.random() * 28);
    addFood({ id, x, y, radius: isP ? 0.7 : (0.3 + Math.random() * 0.4), skin: sk, isPotion: isP, isMystery: isM, isWeight: isW, abilityType: at, points: isP ? 20 : 1 + Math.random() * 9 });
  }
}
const POTION_KINDS = {
  x2:  [{ skin: 84, ability: 3 }],
  x5:  [{ skin: 85, ability: 4 }],
  x10: [{ skin: 86, ability: 5 }],
  outras: [{ skin: 81, ability: 0 }, { skin: 82, ability: 1 }, { skin: 83, ability: 2 }, { skin: 87, weight: true }, { skin: 80, mystery: true }],
};
function potionKindOf(f) { for (const [k, list] of Object.entries(POTION_KINDS)) if (list.some(p => p.skin === f.skin)) return k; return null; }
function spawnPotion(kind) {
  const list = POTION_KINDS[kind], p = list[Math.floor(Math.random() * list.length)];
  let x = (Math.random() * 2 - 1) * POTION_AREA, y = (Math.random() * 2 - 1) * POTION_AREA;
  if (POTION_RARE_BORDER && (kind === 'x5' || kind === 'x10')) { const a = Math.random() * Math.PI * 2, r = WORLD_RADIUS * (POTION_BORDER_MIN + Math.random() * (POTION_BORDER_MAX - POTION_BORDER_MIN)); x = Math.cos(a) * r; y = Math.sin(a) * r; }
  addFood({ id: encodePortionId(x, y), x, y, radius: 0.7, skin: p.skin, isPotion: true, isMystery: !!p.mystery, isWeight: !!p.weight,
            abilityType: p.ability !== undefined ? p.ability : null, points: 20 });
}
function countPotions() { const c = { x2: 0, x5: 0, x10: 0, outras: 0 }; for (const f of foods.values()) if (f.isPotion) { const k = potionKindOf(f); if (k) c[k]++; } return c; }
function refillPotions() {
  const have = countPotions();

  // Refill x2 potions
  for (let i = have.x2; i < POTION_X2_COUNT; i++) {
    spawnPotion('x2');
  }

  // Rare potions: 10% total chance
  for (let i = have.x5 + have.x10 + have.outras;
       i < POTION_RARE_SLOTS; i++) {

    const r = Math.random();

    if (r < POTION_CHANCE_X10) {
      spawnPotion('x10');
    } else if (r < POTION_CHANCE_X10 + POTION_CHANCE_X5) {
      spawnPotion('x5');
    } else if (r < 0.10) {
      spawnPotion('outras');
    }
    // Remaining 90%: spawn nothing
  }
}
function spawnCluster(count = 1200, total = 500000, cr = 1.0) {
  const cx = (Math.random() * 2 - 1) * WORLD_RADIUS * 0.8, cy = (Math.random() * 2 - 1) * WORLD_RADIUS * 0.8, g = total / count / 50;
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * cr, x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    addFood({ id: encodePortionId(x, y), x, y, radius: 0.3 + Math.random() * 0.4, skin: Math.floor(Math.random() * 28), isPotion: false, isMega: true, megaGain: g });
  }
}
function makeEntity({ ws = null, name, skin, wuid = 'guest' }) {
  let id; do { id = nextId++; if (nextId > 30000) nextId = 1; } while (entities.has(id) || ghostIds.has(id));   // id cabe em 16 bits e e reaproveitado
  const angle = Math.random() * Math.PI * 2;
  const e = { id, ws, name, skin, wuid, x: (Math.random() * 2 - 1) * SPAWN_AREA, y: (Math.random() * 2 - 1) * SPAWN_AREA,
              angle, targetAngle: angle, haste: false, weight: INITIAL_WEIGHT, alive: true, trail: [], abilities: new Map(),
              knownBy: new Set(), knownFoods: new Set(), spawnTime: Date.now(), sendWeight: true, spin: false, auto: false, autoSpin: false, feastUntil: 0 };
  const step = SPEED * TICK_MS / 1000;                       // corpo inicial em linha reta atras da cabeca
  for (let i = 0; i < 6; i++) e.trail.push({ x: e.x - Math.cos(angle) * step * i, y: e.y - Math.sin(angle) * step * i });
  ropeInit(e, true);
  entities.set(id, e); return e;
}
// ---- corpo da cobra: IGUAL ao que o cliente desenha ----
// O cliente nao desenha o historico da cabeca: ele simula uma "corda" que segue a cabeca, com pontos espacados
// em ~2x o raio. A hitbox usa a MESMA corda, entao o que voce ve e o que bate (antes a hitbox era bem mais curta).
function ropeDims(weight) {
  const i = Math.sqrt(4 * Math.pow(5 * Math.fround(sizeWeight(weight)), 0.707106781186548) + 25);
  const a = Math.min(MAX_SEGMENTS, Math.max(3, 5 * (i - 5) + 1)), ja = Math.floor(a);
  return { ga: 0.025 * (5 + 0.9 * i), ja, wa: a - ja };
}
function ropeInit(e, stacked) {   // stacked = todos os pontos na cabeca (como o cliente comeca a SUA cobra); senao reto atras da cabeca
  const d = ropeDims(e.weight), sp = 2 * d.ga, x = new Array(d.ja), y = new Array(d.ja);
  for (let i = 0; i < d.ja; i++) { const k = stacked ? 0 : i; x[i] = e.x - Math.cos(e.angle) * sp * k; y[i] = e.y - Math.sin(e.angle) * sp * k; }
  e.rope = { x, y, ja: d.ja, wa: d.wa, ga: d.ga };
}
function ropeSync(e) {            // peso mudou: ajusta o numero de pontos (igual ao cliente: pontos novos nascem no fim da cauda)
  const d = ropeDims(e.weight), r = e.rope; r.ga = d.ga; r.wa = d.wa;
  if (d.ja > r.ja) { const lx = r.x[r.ja - 1], ly = r.y[r.ja - 1]; for (let i = r.ja; i < d.ja; i++) { r.x[i] = lx; r.y[i] = ly; } }
  r.ja = d.ja;
}
function ropeStep(e) {            // mesma conta da funcao do cliente: a cabeca vai para (e.x, e.y) e o corpo segue
  const r = e.rope, a = r.x, b = r.y, n = r.ja, ga = r.ga;
  let ox = a[0], oy = b[0];
  const sd = Math.hypot(ox - e.x, oy - e.y); if (!(sd > 0)) return;
  a[0] = e.x; b[0] = e.y;
  let h = ga / (ga + sd), c = 1 - 2 * h;
  for (let l = 1, g = n - 1; l < g; l++) {
    const rx = a[l]; a[l] = a[l - 1] * c + (rx + ox) * h; ox = rx;
    const ry = b[l]; b[l] = b[l - 1] * c + (ry + oy) * h; oy = ry;
  }
  h = r.wa * ga / (r.wa * ga + sd); c = 1 - 2 * h;
  a[n - 1] = a[n - 2] * c + (a[n - 1] + ox) * h; b[n - 1] = b[n - 2] * c + (b[n - 1] + oy) * h;
}
function bodyPoints(e) { const r = e.rope, out = new Array(r.ja); for (let i = 0; i < r.ja; i++) out[i] = { x: r.x[i], y: r.y[i] }; return out; }
function bodyExtent(o) { const r = o.rope; return (r.ja - 1) * 2 * r.ga * 1.3 + 3; }   // distancia maxima da cabeca ate a ponta da cauda
let bpCache = new Map();   // cache por tick: evita recalcular o corpo de cada cobra varias vezes
function bodyPointsC(e) { let p = bpCache.get(e.id); if (!p) { p = bodyPoints(e); bpCache.set(e.id, p); } return p; }
function corpseDelayMs(weight) {
  const pts = weight * 50; if (pts < CORPSE_DELAY_FROM_POINTS) return 0;
  const t = Math.max(0, Math.min(1, Math.log(pts / CORPSE_DELAY_FROM_POINTS) / Math.log(CORPSE_DELAY_FULL_POINTS / CORPSE_DELAY_FROM_POINTS)));
  return Math.round(CORPSE_DELAY_MS[0] + (CORPSE_DELAY_MS[1] - CORPSE_DELAY_MS[0]) * t);
}
function corpseSizeFactor(weight) { const pts = weight * 50; let lvl = 0; for (const t of CORPSE_TIERS) if (pts >= t) lvl++; return 1 + CORPSE_SIZE_STEP * lvl; }
function deathFoodReach(mass) {
  return 0.3
    + shape(mass).radius * 2.4
    + 45 * Math.log2(1 + mass / 200000);
}
function dropCorpse(e) {
  if (!CORPSE_FOOD) return;
  const bot = !!e.isBot;
  const N = Math.min(CORPSE_MAX, Math.max(CORPSE_MIN, Math.round(Math.sqrt(e.weight) * 3 * CORPSE_MULT)));
  const g = e.weight * (bot ? BOT_CORPSE_VALUE : CORPSE_VALUE) / N;
  const glowF = CORPSE_GLOW_BOOST * Math.min(CORPSE_GLOW_MAX, 1 + CORPSE_GLOW_PER_DOUBLE * Math.log2(1 + g * 50));   // brilho acompanha o valor do doce
  const pts = bodyPoints(e); if (pts.length < 2) pts.push({ x: e.x, y: e.y }, { x: e.x, y: e.y });
  const sizeF = corpseSizeFactor(e.weight), born = Date.now(), delayMs = 0;
  const bigPull = g * 50 >= BIG_FOOD_POINTS, corpseId = ++corpseSeq, groupIds = [];
  const pile = e.gatherPile ? GATHER_PILE : 0; let pcx = 0, pcy = 0;
  if (pile) { for (const q of pts) { pcx += q.x; pcy += q.y; } pcx /= pts.length; pcy /= pts.length; }
  const len = pts.length, jitter = Math.max(0.25, wormRadius(e.weight) * 0.5);
  const tailStart = Math.max(0, len - Math.max(8, Math.round(len * 0.15))), nTail = Math.round(N * CORPSE_TAIL);
  for (let i = 0; i < N; i++) {
    // cada ponto do corpo recebe a mesma parte dos doces: pontos empilhados (cauda de quem cresceu de uma vez, corpo enrolado de quem girava) viram montes
    const idx = i < nTail ? tailStart + Math.floor(Math.random() * (len - tailStart)) : Math.min(len - 1, Math.floor((i + Math.random()) * len / N));
    const pt = pts[idx];
    let x = pt.x + (Math.random() * 2 - 1) * jitter, y = pt.y + (Math.random() * 2 - 1) * jitter;
    if (pile) { x = pcx + (x - pcx) * (1 - pile) + (Math.random() * 2 - 1) * 0.5 * sizeF; y = pcy + (y - pcy) * (1 - pile) + (Math.random() * 2 - 1) * 0.5 * sizeF; }   // junta tudo num monte
    const rr = Math.hypot(x, y); if (rr > WORLD_RADIUS * 0.95) { x *= WORLD_RADIUS * 0.95 / rr; y *= WORLD_RADIUS * 0.95 / rr; }   // corpo comprido pode passar da borda
    let fid = encodePortionId(x, y);                          // o id vem da posicao: se ja tem doce ali, desloca um pouco (senao a massa se perdia)
    for (let t = 0; t < 8 && foods.has(fid); t++) { x += (Math.random() * 2 - 1) * 0.4; y += (Math.random() * 2 - 1) * 0.4; fid = encodePortionId(x, y); }
    const occ = foods.get(fid); if (occ && occ.isMega) { occ.megaGain += g; continue; }       // ainda ocupado: junta a massa no doce que ja esta la
    addFood({ id: fid, x, y, radius: (0.3 + Math.random() * 0.4) * sizeF * glowF, skin: Math.floor(Math.random() * 28), isPotion: false, isMega: true, megaGain: g, born, delayMs, corpseId, bigPull }); if (bigPull) groupIds.push(fid);
  }
  if (bigPull) {
  corpseGroups.set(corpseId, {
    ids: groupIds,
    born,
    reach: deathFoodReach(e.weight)
  });
}
  if (!e.isBot) console.log(`[game] cadaver de ${e.name}: ${N} doces de ~${Math.round(g * 50)} pts (brilho x${glowF.toFixed(2)})`);
}
// menor distancia da origem ao segmento (ax,ay)-(bx,by)
function segDistOrigin(ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? -(ax * dx + ay * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(ax + dx * t, ay + dy * t);
}
// a cabeca de e bateu no corpo `opts` neste tick? (testa tambem pontos do caminho percorrido)
function headHitsBody(e, opts, thr) {
  if (!SWEPT_COLLISION || !e.trail[1]) return distToPolyline(e.x, e.y, opts) <= thr;
  const p = e.trail[1], dx = e.x - p.x, dy = e.y - p.y, len = Math.hypot(dx, dy);
  const n = Math.min(10, Math.max(1, Math.ceil(len / Math.max(0.08, thr * 1.4))));
  for (let k = 1; k <= n; k++) { const t = k / n; if (distToPolyline(p.x + dx * t, p.y + dy * t, opts) <= thr) return true; }
  return false;
}
// cabeca contra cabeca (considera o movimento das duas)
function headsTouch(e, o, thr) {
  if (!SWEPT_COLLISION || !e.trail[1] || !o.trail[1]) return Math.hypot(e.x - o.x, e.y - o.y) <= thr;
  return segDistOrigin(e.trail[1].x - o.trail[1].x, e.trail[1].y - o.trail[1].y, e.x - o.x, e.y - o.y) <= thr;
}
// ---- painel admin: so quem sabe o codigo ----
const ADMIN_CODE_REAL = ADMIN_CODE || String(crypto.randomInt(100000, 1000000));
const adminState = { fails: 0, lockUntil: 0, lastMsg: 0 };
const sha = x => crypto.createHash('sha256').update(String(x)).digest();
const codeOk = (input, code) => !!code && crypto.timingSafeEqual(sha(input), sha(code));
function sendText(ws, op, text) { try { if (ws.readyState === WebSocket.OPEN) ws.send(Buffer.concat([Buffer.from([op]), Buffer.from(String(text), 'utf8')])); } catch (_) {} }
function handleAdmin(ws, data) {
  const now = Date.now();
  if (data[0] === 0xA3) {                                          // enviar codigo
    if (now < adminState.lockUntil) { try { ws.send(Buffer.from([0xA1, ws._adm || 0])); } catch (_) {} sendText(ws, 0xA2, 'Muitas tentativas erradas. Aguarde alguns minutos.'); return; }
    const input = data.slice(1, 65).toString('utf8'); let flags = 0;
    if (codeOk(input, ADMIN_CODE_REAL)) flags |= 1 | (ADMIN_BOTS_CODE ? 0 : 2);
    if (ADMIN_BOTS_CODE && codeOk(input, ADMIN_BOTS_CODE)) flags |= 2;
    if (!flags) {
      adminState.fails++; console.log('[admin] codigo errado');
      if (adminState.fails >= 5) { adminState.lockUntil = now + 5 * 60 * 1000; adminState.fails = 0; console.log('[admin] bloqueado por 5 min (muitas tentativas erradas)'); }
    } else { adminState.fails = 0; ws._adm = (ws._adm || 0) | flags; console.log(`[admin] desbloqueado (mensagens: ${!!(ws._adm & 1)}, bots: ${!!(ws._adm & 2)})`); }
    try { ws.send(Buffer.from([0xA1, ws._adm || 0])); } catch (_) {}
    return;
  }
  if (!ws._adm) return;                                            // sem codigo: ignora tudo
  if (data[0] === 0xA4 && (ws._adm & 1)) {                         // mensagem para todos os jogadores
    if (now - adminState.lastMsg < 1000) return; adminState.lastMsg = now;
    const text = data.slice(1, 1 + ADMIN_MSG_MAX * 4).toString('utf8').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, ADMIN_MSG_MAX);
    if (!text) return;
    let n = 0; for (const e of entities.values()) if (e.ws && e.ws.readyState === WebSocket.OPEN) { sendText(e.ws, 0xA0, text); n++; }
    console.log(`[admin] mensagem enviada a ${n} jogador(es): ${text}`);
    return;
  }
  if (data[0] === 0xA5 && (ws._adm & 2) && data.length >= 2) {     // bots: delta com sinal
    const d = data.readInt8(1) > 0 ? ADMIN_BOT_STEP : -ADMIN_BOT_STEP;
    botTarget = Math.max(0, Math.min(ADMIN_BOT_MAX, botTarget + d));
    console.log(`[admin] bots alvo: ${botTarget}`); sendText(ws, 0xA2, `Bots: ${botTarget}`);
    return;
  }
}
// ---- bola gigante: um doce enorme (valor = pontos que da ao ser comido), criado na frente da sua cobra ----
const adminBall = { last: 0 };
function parseBallValue(t) {                                   // aceita 5000, 2k, 1.5m, 1b
  const m = String(t).trim().toLowerCase().replace(/\s+/g, '').match(/^(\d+(?:[.,]\d+)?)(k|m|b|mi|bi)?$/);
  if (!m) return 0;
  let n = parseFloat(m[1].replace(',', '.')); const u = m[2];
  if (u === 'k') n *= 1e3; else if (u === 'm' || u === 'mi') n *= 1e6; else if (u === 'b' || u === 'bi') n *= 1e9;
  return isFinite(n) ? n : 0;
}
function ballRadius(points) { return Math.min(BALL_MAX_R, BALL_MIN_R + BALL_R_PER_DOUBLE * Math.log2(1 + points / 100)); }
function handleBall(ws, me, data) {
  if (!(ws._adm & 1)) return;                                  // so quem digitou o codigo do painel
  const now = Date.now(); if (now - adminBall.last < 800) return; adminBall.last = now;
  if (!me || !me.alive) { sendText(ws, 0xA2, 'Bola: entre no jogo primeiro.'); return; }
  const v = parseBallValue(data.slice(1, 40).toString('utf8'));
  if (!v) { sendText(ws, 0xA2, 'Bola: numero invalido (ex: 5000, 2k, 1m)'); return; }
  const pts = Math.min(ADMIN_BALL_MAX, Math.max(1, v)), R = ballRadius(pts);
  const balls = [...foods.values()].filter(f => f.ball);
  while (balls.length >= BALL_MAX_ACTIVE) { const o = balls.shift(); foods.delete(o.id); gridRemove(o); }   // a mais antiga some (o cliente apaga sozinho)
  const d = R + 6; let x = me.x + Math.cos(me.angle) * d, y = me.y + Math.sin(me.angle) * d;
  const rr = Math.hypot(x, y); if (rr > WORLD_RADIUS * 0.95) { x *= WORLD_RADIUS * 0.95 / rr; y *= WORLD_RADIUS * 0.95 / rr; }
  let id = encodePortionId(x, y);
  for (let t = 0; t < 8 && foods.has(id); t++) { x += (Math.random() * 2 - 1) * 0.4; y += (Math.random() * 2 - 1) * 0.4; id = encodePortionId(x, y); }
  addFood({ id, x, y, radius: R, skin: Math.floor(Math.random() * 28), isPotion: false, isMega: true, megaGain: pts / 50, ball: true, born: now + BALL_LIFE_MS - CORPSE_LIFE_MS });
  console.log(`[admin] bola gigante de ${Math.round(pts)} pts criada por ${me.name} (raio ${R.toFixed(1)})`);
  sendText(ws, 0xA2, `Bola criada: ${Math.round(pts).toLocaleString('pt-BR')} pts (raio ${R.toFixed(1)})`);
}

// ---- acoes do painel (lista + quantia): opcode 0xA7, texto "acao|valor" ----
const ADMIN_ACT_MAX_FOOD = 3000, ADMIN_ACT_MAX_POTION = 200, adminAct = { last: 0 };
const ACT_POTIONS = { p_vel: { skin: 81, ability: 0 }, p_azul: { skin: 82, ability: 1 }, p_ima: { skin: 83, ability: 2 }, p_x2: { skin: 84, ability: 3 }, p_x5: { skin: 85, ability: 4 }, p_x10: { skin: 86, ability: 5 }, p_peso: { skin: 87, weight: true }, p_mist: { skin: 80, mystery: true } };
const ACT_ABILITIES = { h_vel: 0, h_azul: 1, h_ima: 2, h_x2: 3, h_x5: 4, h_x10: 5 };
function handleAction(ws, me, data) {
  if (!(ws._adm & 3)) return;
  const now = Date.now(); if (now - adminAct.last < 250) return; adminAct.last = now;
  const txt = data.slice(1, 60).toString('utf8'), i = txt.indexOf('|'), act = (i < 0 ? txt : txt.slice(0, i)).trim(), raw = i < 0 ? '' : txt.slice(i + 1).trim();
  const num = parseBallValue(raw), say = m => sendText(ws, 0xA2, 'Acao: ' + m);
  const needMe = () => { if (!me || !me.alive) { say('entre no jogo primeiro.'); return false; } return true; };
  const around = (rMin, rMax) => { const a = Math.random() * Math.PI * 2, r = rMin + Math.random() * (rMax - rMin); let x = me.x + Math.cos(a) * r, y = me.y + Math.sin(a) * r; const rr = Math.hypot(x, y); if (rr > WORLD_RADIUS * 0.95) { x *= WORLD_RADIUS * 0.95 / rr; y *= WORLD_RADIUS * 0.95 / rr; } return [x, y]; };
  const grow = pts => { me.weight = Math.max(1, Math.min(ADMIN_BALL_MAX / 50, pts / 50)); me.sendWeight = true; };
  if (act === 'dar') { if (!needMe()) return; if (!num) return say('digite a quantia (ex: 5000, 2k, 1m).'); grow(me.weight * 50 + num); say('agora voce tem ' + Math.round(me.weight * 50).toLocaleString('pt-BR') + ' pts'); }
  else if (act === 'tirar') { if (!needMe()) return; if (!num) return say('digite a quantia.'); grow(me.weight * 50 - num); say('agora voce tem ' + Math.round(me.weight * 50).toLocaleString('pt-BR') + ' pts'); }
  else if (act === 'peso') { if (!needMe()) return; if (!num) return say('digite a quantia.'); grow(num); say('agora voce tem ' + Math.round(me.weight * 50).toLocaleString('pt-BR') + ' pts'); }
  else if (act === 'comida' || act === 'chuva') {
    if (act === 'comida' && !needMe()) return;
    const n = Math.max(1, Math.min(ADMIN_ACT_MAX_FOOD, Math.floor(num || 100)));
    if (act === 'chuva') spawnFood(n, 0.1);
    else for (let k = 0; k < n; k++) { const [x, y] = around(2, 18); addFood({ id: encodePortionId(x, y), x, y, radius: 0.3 + Math.random() * 0.4, skin: Math.floor(Math.random() * 28), isPotion: false, points: 1 + Math.random() * 9 }); }
    say(n + ' comidas criadas');
  }
  else if (ACT_POTIONS[act]) {
    if (!needMe()) return; const pt = ACT_POTIONS[act], n = Math.max(1, Math.min(ADMIN_ACT_MAX_POTION, Math.floor(num || 1)));
    for (let k = 0; k < n; k++) { const [x, y] = around(3, 20); addFood({ id: encodePortionId(x, y), x, y, radius: 0.7, skin: pt.skin, isPotion: true, isMystery: !!pt.mystery, isWeight: !!pt.weight, abilityType: pt.ability !== undefined ? pt.ability : null, points: 20 }); }
    say(n + ' pocao(oes) criada(s) perto de voce');
  }
  else if (ACT_ABILITIES[act] !== undefined) { if (!needMe()) return; me.abilities.set(ACT_ABILITIES[act], 100); say('habilidade ativada'); }
  else if (act === 'vel') { if (!needMe()) return; const m = Math.max(0.2, Math.min(6, num || 1)); me.admSpd = m; say('velocidade x' + m); }
  else if (act === 'imortal') { if (!needMe()) return; me.god = !!num; say(me.god ? 'IMORTAL ligado' : 'imortal desligado'); }
  else if (act === 'bots') { if (!(ws._adm & 2)) return say('sem permissao para bots.'); botTarget = Math.max(0, Math.min(ADMIN_BOT_MAX, Math.floor(num))); say('bots: ' + botTarget); }
  else if (act === 'matabots') { if (!(ws._adm & 2)) return say('sem permissao para bots.'); let n = 0; for (const b of entities.values()) if (b.isBot && b.alive) { killEntity(b, 'admin'); n++; } say(n + ' bots mortos (viram comida)'); }
  else if (act === 'matatodos') { let n = 0; for (const b of entities.values()) if (!b.isBot && b !== me && b.alive) { killEntity(b, 'admin'); n++; } say(n + ' jogador(es) morto(s)'); }
  else say('acao desconhecida');
  console.log('[admin] acao ' + act + ' ' + raw);
}
function killEntity(e, reason) {
  if (e.god && reason !== 'desconectou') return;
  if (!e.alive) return; e.alive = false;
  if (e.pending) for (const q of e.pending) e.weight += q.gain;   // massa que ainda nao tinha chegado vai junto para o cadaver
  const score = Math.floor(e.weight * 50);
  if (!e.isBot) console.log(`[game] ${e.name} morreu: ${reason} (score ${score})`);
  const dropIt = DROP_ON_DISCONNECT || reason !== 'desconectou', lag = dropIt ? corpseDelayMs(e.weight) : 0;
  if (LAG_FREEZE && lag > 0) {                                              // quem esta vendo a cobra grande morrer tambem lagou: sem controle ate acabar
    const until = Date.now() + lag; let n = 0;
    for (const o of entities.values()) {
      if (o === e || o.isBot || !o.alive || !o.ws) continue;
      if (Math.hypot(o.x - e.x, o.y - e.y) > viewRadius(o)) continue;
      o.lagUntil = Math.max(o.lagUntil || 0, until); n++;
    }
    if (n) console.log(`[game] lag de ${(lag / 1000).toFixed(1)} s para ${n} jogador(es) que viram a cobra grande morrer`);
  }
  if (lag > 0 && LAG_GHOST) {                                      // modo antigo: o corpo fica "andando" na tela dos outros e os doces aparecem depois, onde ela morreu
    const r = e.rope; ghostIds.add(e.id);
    corpseQueue.push({ at: Date.now() + lag, id: e.id, snap: { isBot: e.isBot, name: e.name, weight: e.weight, gatherPile: e.gatherPile, x: e.x, y: e.y, rope: { x: r.x.slice(0, r.ja), y: r.y.slice(0, r.ja), ja: r.ja, wa: r.wa, ga: r.ga } } });
    if (!e.isBot) console.log(`[game] cadaver de ${e.name} aparece em ${(lag / 1000).toFixed(1)} s (lag)`);
  } else { pendingDeletes.push(e.id); if (dropIt) dropCorpse(e); }
  const acc = getAccount(e.wuid, false);
  if (acc) { acc.exp += Math.min(2000, Math.floor(score / 10)); acc.games = (acc.games || 0) + 1; acc.best = Math.max(acc.best || 0, score); saveAccounts(); }
  if (e.ws && reason !== 'desconectou') {
    const finish = () => {
      const ws = e.ws; e.ws = null; entities.delete(e.id);
      if (!ws) return;
      try { ws.send(Buffer.from([5])); } catch (_) {}                    // mensagem de morte: o cliente mostra a tela de resultado e fecha sozinho
      setTimeout(() => { try { ws.close(1000, reason); } catch (_) {} }, 8000);
    };
    if (SPECTATE_MS > 0 && !e.isBot && e.ws.readyState === WebSocket.OPEN) {   // continua recebendo o jogo ao vivo (camera parada onde morreu) antes da tela de morte
      e.spec = true; e.specOwnDeleted = false; setTimeout(finish, SPECTATE_MS); return;
    }
    finish(); return;
  }
  e.ws = null; entities.delete(e.id);
}
function distToPolyline(px, py, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[Math.min(i + 1, pts.length - 1)];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((px - a.x) * dx + (py - a.y) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy)); if (d < best) best = d;
  }
  return best;
}
const WORM_RADIUS_START = wormRadius(INITIAL_WEIGHT);   // raio do corpo de quem acabou de nascer
function viewRadius(e) { return (4 + 12.5 * wormRadius(e.weight)) * 1.5 + 8; }   // area visivel + folga
// ---- Auto-farm em dupla ----
//  * quem esta em TOP 1 (e sem multiplicador ativo) gira sem parar;
//  * as outras ca\u00e7am pocoes de multiplicador (x10 > x5 > x2);
//  * ao pegar uma, vao direto na cobra que gira: ela morre (sacrificio) e a cacadora come os doces
//    com o multiplicador ainda ativo, vira a TOP 1 e comeca a girar. Quem morreu volta sozinho e repete.
function foodValue(f) {
  if (f.isPotion) { const k = potionKindOf(f); return k === 'x10' ? 12 : k === 'x5' ? 7 : k === 'x2' ? 4 : 3; }
  return f.isMega ? 2 : 1;
}
function carrying(e) { return e.abilities.has(3) || e.abilities.has(4) || e.abilities.has(5); }
function isMultiplierPotion(f) { const k = f.isPotion ? potionKindOf(f) : null; return k === 'x2' || k === 'x5' || k === 'x10'; }
function topPlayer() { let best = null; for (const o of entities.values()) if (o.alive && o.ws && (!best || o.weight > best.weight)) best = o; return best; }
function findSpinner(except) { for (const o of entities.values()) if (o.alive && o.auto && o.autoSpin && o.id !== except.id) return o; return null; }
function assignAutoRoles(now) {
  let spinner = null;
  for (const e of entities.values()) {                        // quem gira continua girando ate morrer ou desligar o auto
    if (e.autoSpin && (!e.alive || !e.auto || e.spin)) { e.autoSpin = false; continue; }
    if (e.autoSpin && !spinner) spinner = e; else if (e.autoSpin) e.autoSpin = false;
  }
  if (!spinner) {                                             // ninguem girando: o TOP 1 (se estiver no auto-farm) comeca a girar
    const top = topPlayer();
    if (top && top.auto && !top.spin && !(top.feastUntil > now)) {
      top.autoSpin = true;
      console.log(`[auto] ${top.name} (${Math.round(top.weight * 50)} pts) e TOP 1 -> gira sem parar`);
    }
  }
}
function steerAuto(e, now) {
  const carry = carrying(e), S = carry ? findSpinner(e) : null;
  let tx = null, ty = null, goingToSpinner = false;
  e.haste = false;
  if (S) {                                                    // com multiplicador: vai direto na cobra que gira
    tx = S.x; ty = S.y; goingToSpinner = true; e.haste = true;
  } else if (e.feastUntil > now) {                            // comendo os doces da cobra sacrificada
    let best = null, bd = Infinity;
    for (const f of foods.values()) if (f.isMega) { const d = Math.hypot(f.x - e.x, f.y - e.y); if (d < bd) { bd = d; best = f; } }
    if (best && bd < 60) { tx = best.x; ty = best.y; } else e.feastUntil = 0;
  }
  if (tx === null) {                                          // cacando pocoes
    const sp = findSpinner(e);
    let best = null, bestScore = -1;
    for (const f of foods.values()) {
      if (sp && !isMultiplierPotion(f)) continue;             // existe cobra girando: so interessam os multiplicadores
      const d = Math.hypot(f.x - e.x, f.y - e.y), dsp = sp ? Math.hypot(f.x - sp.x, f.y - sp.y) : 0, sc = foodValue(f) / (d + dsp + 3);
      if (sc > bestScore) { bestScore = sc; best = f; }
    }
    if (best) { tx = best.x; ty = best.y; }
  }
  let vx = 0, vy = 0;
  if (tx !== null) { const d = Math.hypot(tx - e.x, ty - e.y) || 1; vx = (tx - e.x) / d; vy = (ty - e.y) / d; }
  else { const d = Math.hypot(e.x, e.y) || 1; vx = -e.x / d * 0.3; vy = -e.y / d * 0.3; }
  for (const o of entities.values()) {                        // desviar do corpo das outras cobras (menos da que vai ser sacrificada)
    if (o.id === e.id || !o.alive || (goingToSpinner && S && o.id === S.id) || (o.auto && o.autoSpin)) continue;
    const pts = bodyPointsC(o);
    for (let i = 0; i < pts.length; i++) {
      const dx = e.x - pts[i].x, dy = e.y - pts[i].y, d = Math.hypot(dx, dy), lim = AUTO_AVOID_R + wormRadius(o.weight);
      if (d < lim && d > 0.01) { const w = (lim - d) / lim * 3; vx += dx / d * w; vy += dy / d * w; }
    }
  }
  const r = Math.hypot(e.x, e.y);                             // longe da borda
  if (r > WORLD_RADIUS * AUTO_BORDER) { const w = 3 * (r / WORLD_RADIUS - AUTO_BORDER) / (1 - AUTO_BORDER) + 1; vx += -e.x / r * w; vy += -e.y / r * w; }
  if (Math.hypot(vx, vy) > 1e-6) e.targetAngle = Math.atan2(vy, vx);
}
function pickBotTier() {
  let large = 0; for (const o of entities.values()) if (o.isBot && o.botTier === BOT_TIERS.length - 1) large++;
  const r = Math.random(); let acc = 0, ti = BOT_TIERS.length - 1;
  for (let i = 0; i < BOT_TIERS.length; i++) { acc += BOT_TIERS[i].chance; if (r < acc) { ti = i; break; } }
  if (ti === BOT_TIERS.length - 1 && large >= BOT_MAX_LARGE) ti = Math.max(0, ti - 1);
  return ti;
}
function spawnBot() {
  const ti = pickBotTier(), t = BOT_TIERS[ti], pts = t.min + Math.random() * (t.max - t.min);
  let x = 0, y = 0;
  const others = [...entities.values()].filter(o => o.alive && o.isBot);
  for (let tries = 0; tries < 14; tries++) {                 // nasce perto do meio e, quase sempre, perto de outro bot
    if (others.length && Math.random() < BOT_CLUSTER_CHANCE) {
      const an = others[Math.floor(Math.random() * others.length)], a = Math.random() * Math.PI * 2;
      const d = BOT_CLUSTER_DIST[0] + Math.random() * (BOT_CLUSTER_DIST[1] - BOT_CLUSTER_DIST[0]);
      x = an.x + Math.cos(a) * d; y = an.y + Math.sin(a) * d;
    } else {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * BOT_SPAWN_RADIUS;
      x = Math.cos(a) * r; y = Math.sin(a) * r;
    }
    if (Math.hypot(x, y) > WORLD_RADIUS * 0.6) continue;
    let ok = true; for (const o of entities.values()) if (o.alive && Math.hypot(o.x - x, o.y - y) < 12) { ok = false; break; }
    if (ok) break;
  }
  const b = makeEntity({ name: BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)], skin: Math.floor(Math.random() * 35), wuid: 'bot' });
  b.isBot = true; b.botTier = ti; b.botNext = 0; b.botTurn = 0;
  b.x = x; b.y = y; b.angle = b.targetAngle = Math.atan2(-y, -x) + (Math.random() - 0.5) * 1.2;   // cabeca vira para o meio, corpo fica para tras (para fora)
  b.weight = Math.max(INITIAL_WEIGHT, pts / 50);
  const step = SPEED * TICK_MS / 1000;
  b.trail = [{ x, y }, { x: x - Math.cos(b.angle) * step, y: y - Math.sin(b.angle) * step }];
  ropeInit(b, false);                                        // corpo ja comprido, em linha reta atras da cabeca
  return b;
}
function steerBot(b, now) {
  b.haste = false;
  if (b.spinUntil && now < b.spinUntil) { b.spin = true; b.haste = BOT_HASTE && !!b.spinRun; return; }   // girando: nao dirige
  b.spin = false; b.spinUntil = 0;
  let vx = Math.cos(b.targetAngle), vy = Math.sin(b.targetAngle);
  let best = null, bd = Infinity;                            // 1) doce mais proximo (ignora pocoes); procura de novo so a cada ~250 ms
  if (b.botFood && now - b.botLook < 250 && foods.has(b.botFood.id)) { best = b.botFood; bd = Math.hypot(best.x - b.x, best.y - b.y); if (bd >= BOT_SIGHT) { best = null; bd = Infinity; } }
  else {
    for (const f of foodsNear(b.x, b.y, BOT_SIGHT)) {
      if (f.isPotion) continue;
      const d = Math.hypot(f.x - b.x, f.y - b.y); if (d < bd && d < BOT_SIGHT) { bd = d; best = f; }
    }
    b.botFood = best; b.botLook = now;
  }
  if (best && bd < 3 && now > (b.botNextSpin || 0)) {          // chegou no doce: As vezes gira para fazer farm
    b.botNextSpin = now + 5000 + Math.random() * 8000;
    if (Math.random() < BOT_SPIN_CHANCE) { b.spinUntil = now + BOT_SPIN_MS[0] + Math.random() * (BOT_SPIN_MS[1] - BOT_SPIN_MS[0]); b.spinRun = Math.random() < BOT_SPIN_RUN_CHANCE; b.spin = true; b.haste = BOT_HASTE && b.spinRun; return; }
  }
  if (best) { const d = bd || 1; vx = (best.x - b.x) / d; vy = (best.y - b.y) / d; }
  else {                                                     // sem doce: vagueia
    if (now > b.botNext) { b.botNext = now + 600 + Math.random() * 1400; b.botTurn = (Math.random() * 2 - 1) * 0.6; }
    const a = b.targetAngle + b.botTurn * 0.25; vx = Math.cos(a); vy = Math.sin(a);
  }
  let ax = 0, ay = 0;                                        // 2) desvia do corpo das outras cobras
  for (const o of nearEntities(b.x, b.y, BOT_AVOID + 14)) {
    if (o.id === b.id || !o.alive) continue;
    const pts = bodyPointsC(o);
    if (Math.hypot(o.x - b.x, o.y - b.y) > bodyExtent(o) + 12) continue;
    const lim = BOT_AVOID + wormRadius(o.weight) + wormRadius(b.weight);
    for (let i = 0; i < pts.length; i++) {
      const dx = b.x - pts[i].x, dy = b.y - pts[i].y, d = Math.hypot(dx, dy);
      if (d < lim && d > 0.01) { const w = (lim - d) / lim; ax += dx / d * w; ay += dy / d * w; }
    }
  }
  if (ax || ay) { vx += ax * 4; vy += ay * 4; }
  const r = Math.hypot(b.x, b.y);                            // 3) longe da borda
  if (r > WORLD_RADIUS * 0.8) { const w = 3 * (r / WORLD_RADIUS - 0.8) / 0.2 + 1; vx += -b.x / r * w; vy += -b.y / r * w; }
  if (r > BOT_HOME_RADIUS && r <= WORLD_RADIUS * 0.8) { const w = 0.6 * (r - BOT_HOME_RADIUS) / BOT_HOME_RADIUS; vx += -b.x / r * w; vy += -b.y / r * w; }   // volta para o meio
  if (Math.hypot(vx, vy) > 1e-6) {
    const na = Math.atan2(vy, vx);
    let dif = na - b.angle; dif = ((dif + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    if (BOT_HASTE && (Math.abs(dif) > BOT_HASTE_TURN || ax || ay)) b.haste = true;   // haste ao fazer curva fechada ou ao desviar
    b.targetAngle = na;
  }
}
let lastBot = 0, lastPrune = 0;
let botTarget = BOTS_ENABLED ? BOT_COUNT : 0;   // quantos bots devem existir (o painel muda isso)
const EG = 32;                       // tamanho da celula da grade
let entGrid = new Map(), qStamp = 0;
function buildEntGrid() {            // cada cobra entra em todas as celulas que o corpo dela cobre (caixa dos pontos da corda)
  entGrid = new Map();
  for (const o of entities.values()) {
    if (!o.alive) continue;
    const r = o.rope; let x0 = o.x, x1 = o.x, y0 = o.y, y1 = o.y;
    for (let i = 0; i < r.ja; i++) { const x = r.x[i], y = r.y[i]; if (x < x0) x0 = x; else if (x > x1) x1 = x; if (y < y0) y0 = y; else if (y > y1) y1 = y; }
    const pad = 2 * wormRadius(o.weight) + 1;
    const cx0 = Math.floor((x0 - pad) / EG), cx1 = Math.floor((x1 + pad) / EG), cy0 = Math.floor((y0 - pad) / EG), cy1 = Math.floor((y1 + pad) / EG);
    for (let gx = cx0; gx <= cx1; gx++) for (let gy = cy0; gy <= cy1; gy++) { const k = gx + ',' + gy; let a = entGrid.get(k); if (!a) entGrid.set(k, a = []); a.push(o); }
  }
}
function nearEntities(x, y, margin) {   // cobras cujo corpo passa perto de (x, y)
  const out = [], stamp = ++qStamp;
  const x0 = Math.floor((x - margin) / EG), x1 = Math.floor((x + margin) / EG), y0 = Math.floor((y - margin) / EG), y1 = Math.floor((y + margin) / EG);
  for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) { const a = entGrid.get(gx + ',' + gy); if (a) for (const o of a) if (o._q !== stamp) { o._q = stamp; out.push(o); } }
  return out;
}
let topSet = new Set();               // ids do top 10: sempre enviados aos jogadores (placar)
let bonusGiven = false, lastPotion = Date.now(), lastFood = Date.now(), lastCluster = Date.now();

// ---------------- diagnostico de lag ----------------
const diag = { ticks: 0, sum: 0, max: 0, late: 0, lastLog: Date.now() };
function logDiag() {
  const ps = [...entities.values()].filter(e => e.ws && e.ws.readyState === WebSocket.OPEN);
  const pl = ps.map(e => `${e.name}:${e.ws._rtt != null ? Math.round(e.ws._rtt) + 'ms' : '?'}/buf${e.ws.bufferedAmount}`).join('  ');
  console.log(`[diag] tick medio ${(diag.sum / Math.max(1, diag.ticks)).toFixed(1)}ms, max ${diag.max.toFixed(1)}ms (limite ${TICK_MS}ms), atrasados ${diag.late} | online ${ps.length} (+${[...entities.values()].filter(e => e.isBot).length} bots) | ping/buffer -> ${pl || '-'}`);
  diag.ticks = diag.sum = diag.max = diag.late = 0;
}
function gameTick() {
  bpCache = new Map();
  buildEntGrid();
  const now = Date.now(), tickSec = TICK_MS / 1000;
  if (BONUS_ENABLED && !bonusGiven) {
    for (const e of entities.values()) if (e.alive && e.ws && now - e.spawnTime >= BONUS_DELAY_MS) {
      bonusGiven = true; e.weight = Math.max(e.weight, BONUS_WEIGHT); e.sendWeight = true;
      console.log(`[game] BONUS: ${e.name} ganhou 1.000.000 pontos (nao repete ate reiniciar o servidor)`); break;
    }
  }
  assignAutoRoles(now);
  // movimento
  for (const e of entities.values()) {
    if (!e.alive) continue;
    const lagged = !e.isBot && e.lagUntil > now;               // lagado: fica parado no servidor (na tela dele a minhoca anda sozinha; no fim volta para ca)
    if (!lagged && e.lagInput !== undefined) { const v = e.lagInput; e.lagInput = undefined; e.haste = !!(v & 0x80); e.targetAngle = ((v & 0x7f) / 128) * 2 * Math.PI; }   // acabou o lag: vale o ultimo comando que voce deu
    if (lagged) continue;
    if (e.isBot) steerBot(e, now);
    else if (e.auto && !e.spin && !e.autoSpin) steerAuto(e, now);
    const sf = 1 / Math.sqrt(1 + e.weight / 2000), ff = e.abilities.has(1) ? 0.7 : 1;
    if (e.spin || e.autoSpin || e.gatherUntil) { if (e.autoSpin) e.haste = false; if (e.gatherUntil) e.haste = true; e.angle += SPIN_RAD_PER_SEC * tickSec; }            // botao de girar: ignora o mouse e gira em circulo
    else if (INSTANT_TURN) e.angle = e.targetAngle;
    else {
      let d = e.targetAngle - e.angle; d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
      const blue = e.abilities.has(1), fastNow = e.haste;
      const inertia = SIZE_TURN_PENALTY ? 1 + Math.max(0, wormRadius(e.weight) - WORM_RADIUS_START) * SIZE_INERTIA * (blue ? FLEX_FACTOR : 1) : 1;
      const maxTurn = (BASE_TURN_RAD / inertia) * (fastNow ? HASTE_MULT : 1);
      e.angle += Math.max(-maxTurn, Math.min(maxTurn, d * SMOOTHING));
    }
    const speedPotion = e.abilities.has(0);                 // pocao de velocidade: corre sem gastar peso
    const fast = !!e.haste;                                   // so corre quando voce (ou o bot) acelera
    e.fast = fast;
    const spd = (fast ? HASTE_SPEED : SPEED) * (speedPotion ? SPEED_POTION_MULT : 1) * (e.admSpd || 1);
    e.x += Math.cos(e.angle) * spd * tickSec; e.y += Math.sin(e.angle) * spd * tickSec;
    if (e.haste && !speedPotion && e.weight > 1) e.weight = Math.max(1, e.weight - tickSec * 0.444);
    e.trail.unshift({ x: e.x, y: e.y }); if (e.trail.length > 4) e.trail.length = 4;   // so o historico curto da cabeca (usado no trajeto da colisao)
    ropeSync(e); ropeStep(e);
  }
  bpCache = new Map();   // o corpo mudou com o movimento: recalcula para as colisoes
  // mortes
  const dead = [];
  for (const e of entities.values()) {
    if (e.alive && e.gatherUntil && now >= e.gatherUntil) { dead.push([e, 'juntou o corpo e morreu']); continue; }
    if (!e.alive || now - e.spawnTime < 2000) continue;
    if (Math.hypot(e.x, e.y) >= WORLD_RADIUS * BORDER_KILL) { dead.push([e, 'borda']); continue; }
    const re = wormRadius(e.weight) * (e.abilities.has(1) ? BLUE_HITBOX : 1);
    for (const o of nearEntities(e.x, e.y, 14)) {
      if (o.id === e.id || !o.alive) continue;
      if (e.auto && o.auto && o.autoSpin) continue;                  // auto-farm: cacadora nao morre ao encostar na que gira
      if (Math.hypot(e.x - o.x, e.y - o.y) > bodyExtent(o) + re + 5) continue;       // longe demais: nem testa o corpo
      const opts = bodyPointsC(o);
      if (HEADSHOT && (e.isBot ? o.ws : (o.isBot && e.ws))) {        // cabeca com cabeca: so o bot morre
        if (headsTouch(e, o, (re + wormRadius(o.weight)) * HEADSHOT_FACTOR)) {
          if (e.isBot) { dead.push([e, 'headshot']); console.log(`[game] HEADSHOT! ${o.name} acertou a cabeca de ${e.name}`); break; }
          continue;
        }
      }
      if (headHitsBody(e, opts, (re + wormRadius(o.weight)) * (e.isBot ? BOT_HIT_FACTOR : HIT_FACTOR))) { dead.push([e, 'colisão']); break; }
    }
  }
  // auto-farm: a cacadora com multiplicador encosta na que gira -> a que gira morre (sacrificio)
  const sacrificed = new Set();
  for (const h of entities.values()) {
    if (!h.alive || !h.auto || !carrying(h)) continue;
    const S = findSpinner(h); if (!S || sacrificed.has(S.id)) continue;
    if (distToPolyline(h.x, h.y, bodyPointsC(S)) <= (wormRadius(h.weight) + wormRadius(S.weight)) * 0.8 + 0.4) {
      sacrificed.add(S.id); dead.push([S, 'sacrificio']); h.feastUntil = now + AUTO_FEAST_MS;
      console.log(`[auto] ${h.name} encostou em ${S.name} (${Math.round(S.weight * 50)} pts): ${S.name} morre e ${h.name} come os doces`);
    }
  }
  for (const [e, r] of dead) killEntity(e, r);
  if (corpseQueue.length) for (let i = corpseQueue.length - 1; i >= 0; i--) {   // acabou o lag: o corpo some e os doces caem no lugar da morte
    const q = corpseQueue[i]; if (now < q.at) continue;
    corpseQueue.splice(i, 1); ghostIds.delete(q.id); pendingDeletes.push(q.id); dropCorpse(q.snap);
  }
  const deadIds = pendingDeletes.splice(0);   // inclui quem desconectou entre os ticks (antes essas cobras ficavam como fantasma na tela dos outros)
  // comer
  const ebp = new Map(), gbp = new Map();
  let maxDeathReach = 0;

for (const group of corpseGroups.values()) {
  maxDeathReach = Math.max(maxDeathReach, group.reach || 0);
}
  for (const e of entities.values()) {
    if (!e.alive) continue;
    const mag = e.abilities.has(2) ? MAGNET_MULT : 1,
      er = (1.5 + wormRadius(e.weight)) * mag;
    let mult = 1; for (const [t] of e.abilities) { if (t === 3) mult = Math.max(mult, 2); if (t === 4) mult = Math.max(mult, 5); if (t === 5) mult = Math.max(mult, 10); }
    const consume = (food, emit) => {                          // come um doce: some do mundo, avisa os clientes e credita a massa (na hora ou com atraso)
      foods.delete(food.id); gridRemove(food);
      if (emit) { if (!ebp.has(e)) ebp.set(e, []); ebp.get(e).push({ portionId: food.id, wormId: e.id }); }
      if (food.isWeight) e.weight += 40 * growthDampening(e.weight);
      else if (food.isPotion && !food.isMystery && food.abilityType !== null) e.abilities.set(food.abilityType, 100);   // a pocao ? nao da habilidade
      const base = food.isMystery ? (MYSTERY_POINTS[0] + Math.random() * (MYSTERY_POINTS[1] - MYSTERY_POINTS[0])) / 50
                 : food.isMega ? food.megaGain : (food.points || 5) / 50;
      const gain = base * mult * growthDampening(e.weight);
      if (food.delayMs) { (e.pending || (e.pending = [])).push({ at: now + food.delayMs, gain }); }   // a massa chega depois (1 a 5 s)
      else { e.weight += gain; gbp.set(e, (gbp.get(e) || 0) + gain); }
    };
    const bigReach = er * BIG_PULL_MULT;

for (const food of foodsNear(
  e.x,
  e.y,
  Math.max(er, bigReach, maxDeathReach) + 5
)) {
  if (e.isBot && food.isPotion) continue;
  if (foods.get(food.id) !== food) continue;

  const el = ebp.get(e) || [];
  if (el.length >= 200) break;

  const ex = food.isMega
    ? Math.sqrt(food.megaGain) / 8
    : 0;

  const corpse = food.bigPull
  ? corpseGroups.get(food.corpseId)
  : null;

const reach = corpse
  ? corpse.reach + ex
  : food.bigPull
    ? bigReach + ex
    : er + ex;

if (Math.hypot(food.x - e.x, food.y - e.y) > reach) continue;

consume(food, true);
}
  }
  for (const e of entities.values()) {                       // massa que estava atrasada chega
    if (!e.alive) continue;
    if (e.pending && e.pending.length) {
      let add = 0; e.pending = e.pending.filter(q => { if (now >= q.at) { add += q.gain; return false; } return true; });
      if (add) { e.weight += add; gbp.set(e, (gbp.get(e) || 0) + add); }
    }
    if (e.weight > MAX_WEIGHT) e.weight = MAX_WEIGHT;        // limite de 400 milhoes
  }
  for (const e of entities.values()) { if (!e.isBot && e.lagUntil > now) continue;   // lagado: o tempo das pocoes fica pausado
    for (const [t, p] of e.abilities) { const n = p - 100 * TICK_MS / 1000 / (ABILITY_SECONDS[t] || ABILITY_SECONDS_DEFAULT); if (n <= 0) e.abilities.delete(t); else e.abilities.set(t, n); } }
  // reposicao
  if (SPAWN_FOOD && now - lastFood > 1000 && foods.size < FOOD_TARGET) { spawnFood(Math.min(150, FOOD_TARGET - foods.size), 0); lastFood = now; }
  if (now - lastPotion > 3000) { refillPotions(); lastPotion = now; }
  if (now - lastPrune > 5000) {                              // doces de cadaver velhos somem
    lastPrune = now;
    for (const f of [...foods.values()]) if (f.born && now - f.born > CORPSE_LIFE_MS) { foods.delete(f.id); gridRemove(f); }
    for (const [k, g] of corpseGroups) if (now - g.born > CORPSE_LIFE_MS + 10000) corpseGroups.delete(k);
  }
  {
    let players = 0, bots = 0; for (const o of entities.values()) { if (o.ws) players++; else if (o.isBot && o.alive) bots++; }
    if (!players) { for (const o of [...entities.values()]) if (o.isBot) { o.alive = false; entities.delete(o.id); } }   // sem jogadores: some com os bots (sem cadaver)
    else if (bots < botTarget && now - lastBot > (botTarget - bots > 3 ? 250 : BOT_RESPAWN_MS)) { lastBot = now; spawnBot(); }
    else if (bots > botTarget) {                                // alvo diminuiu: tira bots (sem cadaver)
      let extra = bots - botTarget;
      for (const o of [...entities.values()]) { if (extra <= 0) break; if (o.isBot && o.alive) { o.alive = false; pendingDeletes.push(o.id); entities.delete(o.id); extra--; } }
    }
  }
  if (SPAWN_FOOD && CLUSTERS && now - lastCluster > 60000 && foods.size < FOOD_TARGET + 1500) { spawnCluster(); lastCluster = now; }
  // envio
  const all = [...entities.values()];
  for (const me of all) {
    if (!me.ws || me.ws.readyState !== WebSocket.OPEN) continue;
    try {
      const R = viewRadius(me), Rv = R * 1.3, Rout = R * 1.25;
      const vis = me.spec ? [] : [me], visIds = new Set(me.spec ? [] : [me.id]);                 // so as cobras que podem aparecer na tela (e o top 10); as outras nem sao enviadas
      for (const o of all) {
        if (o === me || !o.alive) continue;
        let near = topSet.has(o.id);
        if (!near) {
          const d = Math.hypot(o.x - me.x, o.y - me.y);
          if (d <= Rv) near = true;
          else if (d <= Rv + bodyExtent(o)) { const rp = o.rope; for (let i = 0; i < rp.ja; i++) if (Math.hypot(rp.x[i] - me.x, rp.y[i] - me.y) <= Rv) { near = true; break; } }
        }
        if (near) { vis.push(o); visIds.add(o.id); }
      }
      const creates = [], shows = [], nids = [], newSet = new Set();
      for (const o of vis) {
        if (creates.length >= 100) break;
        if (!me.knownBy.has(o.id)) { creates.push({ id: o.id, skin: o.skin, name: o.name }); shows.push({ id: o.id, weight: sizeWeight(o.weight), points: bodyPoints(o) }); nids.push(o.id); newSet.add(o.id); }
      }
      const eats = ebp.get(me) || [], grew = gbp.get(me), eatIds = new Set(eats.map(x => x.portionId));
      const pdel = [];
      for (const id of me.knownFoods) {
        if (eatIds.has(id)) continue;
        const f = foods.get(id);
        if (!f || Math.hypot(f.x - me.x, f.y - me.y) > Rout) { pdel.push(id); if (pdel.length >= 300) break; }
      }
      const portions = [];
      for (const f of foodsNear(me.x, me.y, R)) {
        if (portions.length >= FOOD_PER_FRAME) break;
        if (me.knownFoods.has(f.id) || Math.hypot(f.x - me.x, f.y - me.y) > R) continue;
        portions.push(f);
      }
      const delSet = new Set(deadIds); delSet.delete(me.id); if (me.spec && !me.specOwnDeleted) { delSet.add(me.id); me.specOwnDeleted = true; }
      for (const id of me.knownBy) if (id !== me.id && !visIds.has(id) && !ghostIds.has(id)) delSet.add(id);   // saiu do alcance: o cliente apaga (e recria quando voltar)
      const deletes = [...delSet].map(id => ({ id }));
      const moves = vis.filter(o => o.id !== me.id && !newSet.has(o.id) && me.knownBy.has(o.id)).slice(0, 100)
        .map(o => ({ id: o.id, x: o.x, y: o.y, haste: !!o.fast, weight: sizeWeight(o.weight), abilities: [...o.abilities.entries()].map(([type, percLeft]) => ({ type, percLeft })) }));
      const frame = buildFrame({ creates, shows, deletes, moves, portions, portionDeletes: pdel, eats, myX: me.x, myY: me.y,
        myWeight: (grew || me.sendWeight) ? sizeWeight(me.weight) : null, myAbilities: [...me.abilities.entries()].map(([type, percLeft]) => ({ type, percLeft })), myHaste: !!me.fast });
      if (me.lagUntil > now) { (me.lagBuf = me.lagBuf || []).push(frame); if (me.lagBuf.length > 200) me.lagBuf.shift(); }   // lag: a tela dele nao recebe nada (anda sozinha)...
      else { if (me.lagBuf) { for (const b of me.lagBuf) me.ws.send(b); me.lagBuf = null; } me.ws.send(frame); }            // ...e no fim chega tudo de uma vez: volta ao lugar real, ja grande
      me.sendWeight = false;
      for (const d of deletes) me.knownBy.delete(d.id);
      for (const id of nids) me.knownBy.add(id);
      for (const f of portions) me.knownFoods.add(f.id);
      for (const id of pdel) me.knownFoods.delete(id);
      for (const id of eatIds) me.knownFoods.delete(id);
    } catch (err) { console.log(`[game] erro ${me.name}:`, err.message); }
  }
}

// timer que corrige o atraso acumulado (setInterval puro deriva no celular e gera trancos)
let nextTick = Date.now() + TICK_MS;
(function loop() {
  const t0 = Date.now();
  try { gameTick(); } catch (err) { console.log('[game] erro no tick:', err.stack || err.message); }
  const dt = Date.now() - t0; diag.ticks++; diag.sum += dt; if (dt > diag.max) diag.max = dt; if (dt > TICK_MS) diag.late++;
  if (Date.now() - diag.lastLog > 10000) { diag.lastLog = Date.now(); if (DIAG) logDiag(); else { diag.ticks = diag.sum = diag.max = diag.late = 0; } }
  nextTick += TICK_MS;
  let delay = nextTick - Date.now();
  if (delay < -TICK_MS * 3) { nextTick = Date.now() + TICK_MS; delay = TICK_MS; }   // muito atrasado: re-sincroniza
  setTimeout(loop, Math.max(0, delay));
})();

setInterval(() => {
  const ps = [...entities.values()].filter(e => e.ws && e.ws.readyState === WebSocket.OPEN); if (!ps.length) return;
  const mini = buildMiniMap([...entities.values()].filter(w => w.alive && (w.ws || MINIMAP_BOTS))); for (const me of ps) { if (me.lagUntil > Date.now()) continue; try { me.ws.send(mini); } catch (_) {} }
}, 1000);
setInterval(() => {
  const ps = [...entities.values()].filter(e => e.ws && e.ws.readyState === WebSocket.OPEN); if (!ps.length) return;
  const ranked = [...entities.values()].filter(e => e.alive).sort((a, b) => b.weight - a.weight);   // jogadores + bots
  const top = ranked.slice(0, 10); topSet = new Set(top.map(e => e.id));
  for (const me of ps) {
    if (me.lagUntil > Date.now()) continue;
    const rank = ranked.findIndex(e => e.id === me.id) + 1;
    // so lista cobras que ESTE cliente ja conhece (senao o cliente da erro ao receber um id desconhecido)
    const entries = top.filter(e => e.id === me.id || me.knownBy.has(e.id)).map(e => ({ wormId: e.id, score: e.weight * 50 }));
    try { me.ws.send(buildScoreBoard({ online: ranked.length, rank, entries })); } catch (_) {}
  }
}, 1000);

// ---------------- WebSocket ----------------
const wss = new WebSocket.Server({ noServer: true });
const onUpgrade = (req, sock, head) => { try { sock.setNoDelay(true); } catch (_) {} wss.handleUpgrade(req, sock, head, ws => wss.emit('connection', ws, req)); };
gameServer.on('upgrade', onUpgrade);
siteServer.on('upgrade', onUpgrade);   // WebSocket tambem na porta do site (1 porta so, ideal para tunel)
wss.on('connection', ws => {
  let me = null;
  let pingAt = 0;
  const pinger = setInterval(() => { if (ws.readyState === WebSocket.OPEN) { pingAt = Date.now(); try { ws.ping(); } catch (_) {} } }, 2000);
  ws.on('pong', () => { ws._rtt = Date.now() - pingAt; });
  ws.on('close', () => clearInterval(pinger));
  ws.on('message', data => {
  console.log('[ws] received:', data.length, 'bytes | hex:', data.subarray(0, 20).toString('hex'));
  try {
      if (data.length >= 2 && data[0] === 0xA7) { handleAction(ws, me, data); return; }
      if (data.length >= 2 && data[0] === 0xA6) { handleBall(ws, me, data); return; }
      if (data.length >= 2 && (data[0] === 0xA3 || data[0] === 0xA4 || data[0] === 0xA5)) { handleAdmin(ws, data); return; }
      if (data.length === 2 && data[0] === 0x83) {          // botao Auto-farm: [0x83, 1=ligado | 0=desligado]
        if (me && !!data[1] !== me.auto) {
          me.auto = !!data[1];
          if (me.auto) me.spin = false; else { me.targetAngle = me.angle; me.autoSpin = false; me.feastUntil = 0; me.haste = false; }   // ao desligar, segue reto ate voce mexer o mouse/dedo
          console.log(`[game] ${me.name}: auto-farm ${me.auto ? 'LIGADO' : 'desligado'}`);
        }
        return;
      }
      if (data.length === 2 && data[0] === 0x84) {          // botao Juntar e morrer: [0x84, 1]
        if (me && me.alive && !me.gatherUntil && data[1]) {
          me.auto = false; me.spin = false; me.autoSpin = false; me.feastUntil = 0;
          me.gatherUntil = Date.now() + GATHER_MS; me.gatherPile = true;
          console.log(`[game] ${me.name}: JUNTAR E MORRER (${GATHER_MS} ms)`);
        }
        return;
      }
      if (data.length === 6 && data[0] === 0x82) {          // direcao do cliente wormate-src: [0x82, angulo float32 (radianos), 1=acelerando | 0]
        if (me) {
          let ang = data.readFloatBE(1); if (!Number.isFinite(ang)) return;
          ang = ((ang % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
          const hasteOn = data[5] === 1;
          if (me.lagUntil > Date.now()) me.lagInput = (hasteOn ? 0x80 : 0) | (Math.floor(ang / (2 * Math.PI) * 128) & 0x7f);
          else { me.haste = hasteOn; me.targetAngle = ang; }
        }
        return;
      }
      if (data.length === 2 && data[0] === 0x82) {          // botao de girar: [0x82, 1=ligado | 0=desligado]
        if (me && !!data[1] !== me.spin) { me.spin = !!data[1]; if (me.spin) me.auto = false; console.log(`[game] ${me.name}: girar ${me.spin ? 'LIGADO' : 'desligado'}`); }
        return;
      }
      if (data.length === 1) { if (me) { if (me.lagUntil > Date.now()) me.lagInput = data[0]; else { me.haste = !!(data[0] & 0x80); me.targetAngle = ((data[0] & 0x7f) / 128) * 2 * Math.PI; } } return; }
      if (me || data.length < 4 || data[0] !== 0x81) return;

const version = data.readUInt16BE(1);
let name = '', skin = 0, wuid = 'guest';

if (version === 2300) {
  // Wormate Android 2.3.1
  skin = data[3];

  if ((data.length - 4) % 2 !== 0) return;

  for (let i = 4; i < data.length; i += 2) {
    name += String.fromCharCode(data.readUInt16BE(i));
  }

} else if (version === 2400) {
  // Existing browser client
  const type = data[3];

  if (type === 0) {
    skin = data.readInt16BE(4);
    const n = data[6];

    if (data.length < 7 + n * 2) return;

    for (let i = 0; i < n; i++) {
      name += String.fromCharCode(data.readUInt16BE(7 + i * 2));
    }
  } else {
    const n = data.readInt16BE(4);

    if (n < 0 || data.length < 6 + n * 2) return;

    let tok = '';
    for (let i = 0; i < n; i++) {
      tok += String.fromCharCode(data.readUInt16BE(6 + i * 2));
    }

    try { tok = decodeURIComponent(tok); } catch (_) {}

    const acc = getAccount(tok, false);
    if (acc) {
      wuid = tok;
      name = acc.username;
      skin = acc.skinId || 0;
    } else {
      name = 'Jogador';
    }
  }
} else {
  console.log('[game] versão de login não suportada:', version);
  return;
}

if (!name.trim()) name = 'Wormy';

me = makeEntity({
  ws,
  name: name.slice(0, 32),
  skin: skin >= 0 && skin < 256 ? skin : 0,
  wuid
});

console.log(`[game] ${me.name} entrou (id ${me.id}, skin ${me.skin}${wuid !== 'guest' ? ', conta' : ''})`);

ws.send(buildSetGameParams(me.id, WORLD_RADIUS));
    } catch (err) { console.log('[game] erro msg:', err.message); }
  });
  ws.on('close', () => { if (me && entities.has(me.id)) killEntity(me, 'desconectou'); });
  ws.on('error', err => console.log('[game] ws erro:', err.message));
});

if (SPAWN_FOOD) { spawnFood(FOOD_TARGET, 0); if (CLUSTERS) spawnCluster(); }
console.log(`[admin] codigo do painel: ${ADMIN_CODE_REAL}${ADMIN_CODE ? '' : '  (sorteado agora; escreva o seu em ADMIN_CODE para fixar)'}${ADMIN_BOTS_CODE ? ' | codigo dos bots definido' : ''}`);
refillPotions(); console.log('[game] pocoes no mundo:', JSON.stringify(countPotions()));

gameServer.listen(GAME_PORT, '0.0.0.0', () => console.log(`[game] gateway + WebSocket na porta ${GAME_PORT}`));
siteServer.listen(SITE_PORT, '0.0.0.0', () => {
  console.log(`[site] site estatico na porta ${SITE_PORT}`);
  console.log(`\n=> Acesse no navegador: http://${LOCAL_IP}:${SITE_PORT}\n`);
});
