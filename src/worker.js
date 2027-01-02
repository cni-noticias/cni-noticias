const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), { status, headers: JSON_HEADERS });
}
const ALLOWED_ORIGINS = new Set([
  "https://cninoticias.com.br",
  "https://www.cninoticias.com.br",
  "https://fix-editor-publications-foundation-cni-noticias.francisco-fbb300.workers.dev"
]);

function cors(response, request) {
  const h = new Headers(response.headers);
  const origin = request.headers.get("origin");
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    h.set("access-control-allow-origin", origin);
    h.set("vary", "Origin");
    h.set("access-control-allow-methods", "GET,POST,PUT,OPTIONS");
    h.set("access-control-allow-headers", "content-type,authorization");
  }
  return new Response(response.body, { status: response.status, headers: h });
}
function decodeXml(s = "") {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
function tag(block, name) {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}\\s*>`, "i");
  const m = block.match(re);
  return m ? decodeXml(m[1]) : "";
}
async function readFeedResponse(response) {
  const buffer = await response.arrayBuffer();
  const contentType = response.headers.get("content-type") || "";
  const declared = (contentType.match(/charset\s*=\s*["']?([^;"'\s]+)/i) || [])[1];
  const candidates = declared ? [declared] : ["utf-8", "windows-1252"];
  let best = "";
  for (const charset of candidates) {
    try {
      const decoded = new TextDecoder(charset, { fatal: false }).decode(buffer);
      if (!best || (decoded.match(/\uFFFD/g) || []).length < (best.match(/\uFFFD/g) || []).length) best = decoded;
      if (!decoded.includes("\uFFFD")) return decoded;
    } catch (_) {}
  }
  if (best.includes("\uFFFD")) {
    try {
      const legacy = new TextDecoder("windows-1252").decode(buffer);
      if ((legacy.match(/\uFFFD/g) || []).length < (best.match(/\uFFFD/g) || []).length) best = legacy;
    } catch (_) {}
  }
  return best;
}
function parseFeed(xml, isAtom = false) {
  const chunks = isAtom
    ? [...xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)].map(m => m[1])
    : [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map(m => m[1]);
  return chunks.map(block => {
    let link = "";
    if (isAtom) {
      const lm = block.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
      link = lm ? lm[1] : tag(block, "id");
    } else link = tag(block, "link");
    return {
      title: tag(block, "title"),
      url: link.trim(),
      summary: tag(block, isAtom ? "summary" : "description").slice(0, 3000),
      published_at: tag(block, "pubDate") || tag(block, "published") || tag(block, "updated") || null
    };
  }).filter(x => x.title && x.url && /^https?:\/\//i.test(x.url));
}
function normalizeHeadline(value = "") {
  return String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
function classifyArticle(title = "", summary = "") {
  const text = normalizeHeadline(title + " " + summary);
  const tokens = new Set(text.split(" ").filter(Boolean));
  const has = (term) => {
    const normalized = normalizeHeadline(term);
    return normalized.includes(" ")
      ? (" " + text + " ").includes(" " + normalized + " ")
      : tokens.has(normalized);
  };

  // Prioridade para Esportes evita que referências geográficas no texto
  // desviem notícias esportivas para a editoria Amazônia.
  const sportsStrong = [
    "futebol", "libertadores", "campeonato", "campeã", "campeão",
    "atleta", "atletas", "clube", "clubes", "seleção", "vôlei",
    "basquete", "olimpíada", "olímpico", "gol", "partida",
    "torneio", "esporte", "esportes", "rainha da américa"
  ];
  if (sportsStrong.some(has)) {
    return { category: "Esportes", classification: "automática por palavras-chave" };
  }

  const rules = [
    ["Política", ["governo","presidente","ministro","eleição","congresso","senado","câmara","prefeito","governador","política","partido","deputado","vereador"]],
    ["Economia", ["economia","inflação","juros","pib","mercado","emprego","desemprego","imposto","investimento","empresa","negócio","financeiro","dólar"]],
    ["Amazônia", ["amazônia","acre","amazonas","rondônia","roraima","amapá","pará","floresta","indígena","extrativismo","rio branco","cruzeiro do sul"]],
    ["Tecnologia", ["tecnologia","inteligência artificial","software","internet","digital","inovação","dados","cibersegurança","aplicativo","robótica"]],
    ["Agro", ["agro","agricultura","pecuária","rural","safra","soja","milho","gado","produtor","agronegócio"]],
    ["Saúde", ["saúde","hospital","médico","medicina","sus","vacina","epidemia","paciente","tratamento","doença"]],
    ["Educação", ["educação","escola","universidade","ensino","aluno","professor","pesquisa","estudante"]],
    ["Meio Ambiente", ["meio ambiente","clima","ambiental","desmatamento","queimada","biodiversidade","sustentabilidade","poluição"]],
    ["Internacional", ["internacional","onu","estados unidos","china","rússia","ucrânia","guerra","união europeia","diplomacia"]]
  ];

  let best = { category: "Brasil", score: 0 };
  for (const [category, words] of rules) {
    const score = words.reduce((sum, word) => sum + (has(word) ? 1 : 0), 0);
    if (score > best.score) best = { category, score };
  }
  return {
    category: best.category,
    classification: best.score ? "automática por palavras-chave" : "sem correspondência; revisão necessária"
  };
}

function articleRelevance(article) {
  const title = String(article.title || "");
  const summary = String(article.summary || "");
  const normalizedTitle = normalizeHeadline(title);
  const normalizedSummary = normalizeHeadline(summary);
  const category = classifyArticle(title, summary).category;

  const published = article.published_at ? new Date(article.published_at).getTime() : NaN;
  const ageHours = Number.isFinite(published)
    ? Math.max(0, (Date.now() - published) / 3600000)
    : 168;

  // Pontuação distribuída para evitar que quase todas as notícias atinjam 100.
  let score = 10;

  // Atualidade: perde força gradualmente conforme a notícia envelhece.
  if (ageHours <= 1) score += 35;
  else if (ageHours <= 6) score += 30;
  else if (ageHours <= 12) score += 25;
  else if (ageHours <= 24) score += 20;
  else if (ageHours <= 48) score += 12;
  else if (ageHours <= 72) score += 6;

  // Qualidade e especificidade do título.
  const titleWords = normalizedTitle.split(" ").filter(Boolean);
  if (titleWords.length >= 7 && titleWords.length <= 16) score += 15;
  else if (titleWords.length >= 4 && titleWords.length <= 22) score += 9;
  if (/\\d/.test(title)) score += 4;

  // Resumo útil, sem premiar textos excessivamente longos.
  if (summary.length >= 180 && summary.length <= 1800) score += 10;
  else if (summary.length >= 80) score += 5;

  // Editorias específicas recebem pequeno peso, sem garantir nota alta.
  if (category !== "Brasil") score += 8;

  // Sinais de impacto público ou relevância imediata.
  const impactTerms = [
    "alerta", "urgente", "risco", "emergencia", "acidente", "morte",
    "morre", "desaparecido", "desaparecidos", "chuva", "enchente",
    "inundacao", "incendio", "saude", "decisao", "lei", "eleicao",
    "campeao", "campea", "recorde", "crise", "operacao", "investigacao"
  ];
  const impactHits = impactTerms.filter(term => normalizedTitle.includes(term) || normalizedSummary.includes(term)).length;
  score += Math.min(12, impactHits * 4);

  score = Math.max(0, Math.min(100, Math.round(score)));
  return {
    relevance_score: score,
    relevance_label: score >= 80 ? "Muito alta" : score >= 65 ? "Alta" : score >= 45 ? "Média" : "Baixa"
  };
}
function topicTokens(title = "", summary = "") {
  const ignored = new Set([
    "para","com","uma","que","por","dos","das","nas","nos","sobre","apos","entre","mais","como","ser","tem","sua","seu",
    "the","and","from","this","that","will","says","said","noticia","noticias","brasil","hoje","ontem","segundo","durante",
    "aponta","diz","novo","nova","pode","deve","faz","fazer","anos","mil","milhoes"
  ]);
  return new Set(normalizeHeadline(String(title) + " " + String(summary))
    .split(" ").filter(word => word.length >= 4 && !ignored.has(word)));
}
function articleTime(article) {
  const value = article.published_at || article.created_at;
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(time) ? time : null;
}
function relatedTopic(article, other) {
  if (article.id === other.id) return false;
  const ownTitle = topicTokens(article.title);
  const otherTitle = topicTokens(other.title);
  if (ownTitle.size < 2 || otherTitle.size < 2) return false;

  // O título é a evidência principal. Resumos longos podem compartilhar
  // palavras de contexto sem descrever o mesmo acontecimento.
  const shared = [...ownTitle].filter(word => otherTitle.has(word));
  const titleRatio = shared.length / Math.max(ownTitle.size, otherTitle.size, 1);
  const shorterRatio = shared.length / Math.max(1, Math.min(ownTitle.size, otherTitle.size));

  const aTime = articleTime(article);
  const bTime = articleTime(other);
  const withinWindow = aTime === null || bTime === null || Math.abs(aTime - bTime) <= 36 * 3600000;
  if (!withinWindow) return false;

  // Exige pelo menos duas palavras específicas coincidentes e forte
  // sobreposição dos títulos; evita juntar notícias só por contexto comum.
  return shared.length >= 2 && titleRatio >= 0.55 && shorterRatio >= 0.7;
}

async function requireAdmin(request, env) {
  const expected = env.ADMIN_TOKEN;
  if (!expected) return false;
  return request.headers.get("authorization") === `Bearer ${expected}`;
}
const DEFAULT_SOURCES = [
  ["ABI Bolívia", "https://abi.bo/rss-abi/"],
  ["Agência Brasil", "https://agenciabrasil.ebc.com.br/rss/ultimasnoticias/feed.xml"],
  ["Agência Câmara", "https://www.camara.leg.br/noticias/rss/ultimas-noticias"],
  ["Agência Senado", "https://www12.senado.leg.br/noticias/rss.xml"],
  ["BBC News Brasil", "https://feeds.bbci.co.uk/portuguese/rss.xml"],
  ["CNN Brasil", "https://www.cnnbrasil.com.br/rss/"],
  ["Estadão", "https://www.estadao.com.br/arc/outboundfeeds/feeds/rss/sections/geral/"],
  ["Folha de S.Paulo", "https://feeds.folha.uol.com.br/poder/rss091.xml"],
  ["G1", "https://g1.globo.com/rss/g1/"],
  ["O Globo", "https://oglobo.globo.com/rss/oglobo"],
  ["Poder360", "https://www.poder360.com.br/feed/"],
  ["UOL Notícias", "https://rss.uol.com.br/feed/noticias.xml"],
  ["Valor Econômico", "https://valor.globo.com/rss/valor"]
];

async function ensureDefaultSources(env) {
  for (const [name, feedUrl] of DEFAULT_SOURCES) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO sources(name,feed_url,active,created_at) VALUES(?,?,1,CURRENT_TIMESTAMP)"
    ).bind(name, feedUrl).run();
  }
}

async function ingest(env) {
  await ensureDefaultSources(env);
  const { results: sources } = await env.DB.prepare(
    "SELECT id, name, feed_url FROM sources WHERE active = 1"
  ).all();
  let added = 0, duplicates = 0, failed = [];
  // A URL é a identidade técnica da matéria. Não descartar títulos parecidos:
  // coberturas de agências diferentes precisam permanecer disponíveis para agrupamento editorial.
  for (const source of sources || []) {
    try {
      const res = await fetch(source.feed_url, {
        headers: { "user-agent": "CNI-Noticias/2.0 (+feed reader)" },
        signal: AbortSignal.timeout(12000)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await readFeedResponse(res);
      const atom = /<feed[\s>]/i.test(xml);
      const items = parseFeed(xml, atom);
      for (const item of items.slice(0, 30)) {
        const result = await env.DB.prepare(
          `INSERT OR IGNORE INTO articles
           (source_id,title,url,summary,published_at,status,created_at)
           VALUES(?,?,?,?,?,'pending',CURRENT_TIMESTAMP)`
        ).bind(source.id, item.title, item.url, item.summary, item.published_at).run();
        if (result.meta?.changes) added += result.meta.changes;
        else duplicates++;
      }
      await env.DB.prepare("UPDATE sources SET last_checked=CURRENT_TIMESTAMP,last_error=NULL WHERE id=?").bind(source.id).run();
    } catch (e) {
      failed.push({ source: source.name, error: String(e.message || e).slice(0, 200) });
      await env.DB.prepare("UPDATE sources SET last_checked=CURRENT_TIMESTAMP,last_error=? WHERE id=?")
        .bind(String(e.message || e).slice(0, 200), source.id).run();
    }
  }
  return { sources_checked: sources?.length || 0, articles_added: added, duplicates_skipped: duplicates, failures: failed };
}

function makeStorySlug(title, key) {
  const base = normalizeHeadline(title).replace(/ /g, "-").slice(0, 90) || "materia-cni";
  return base + "-" + key.slice(0, 10);
}
async function generateEditorialStories(env, limit = 6) {
  if (!env.AI || typeof env.AI.run !== "function") {
    return { ok: false, generated: 0, reason: "Workers AI ainda não está conectado a este Preview." };
  }
  const { results } = await env.DB.prepare(
    "SELECT a.id,a.title,a.url,a.summary,a.published_at,a.created_at,s.name AS source_name FROM articles a JOIN sources s ON s.id=a.source_id WHERE a.status IN ('pending','approved') ORDER BY COALESCE(a.published_at,a.created_at) DESC LIMIT 300"
  ).all();
  const articles = (results || []).map(a => ({...a, ...classifyArticle(a.title,a.summary)}));
  const groups = [];
  for (const article of articles) {
    let match = null;
    for (const group of groups) {
      if (relatedTopic(article, group.articles[0])) { match = group; break; }
    }
    if (match) match.articles.push(article);
    else groups.push({articles:[article]});
  }
  const candidates = groups.map(group => {
    const sources = [...new Set(group.articles.map(a=>a.source_name))];
    const ids = group.articles.map(a=>Number(a.id)).sort((a,b)=>a-b);
    return {group, sources, key: ids.join("-")};
  }).filter(x => x.sources.length >= 2)
    .sort((a,b)=>b.sources.length-a.sources.length || b.group.articles.length-a.group.articles.length)
    .slice(0, Math.max(1, Math.min(10, limit)));
  let generated = 0, skipped = 0, failed = [];
  for (const candidate of candidates) {
    const exists = await env.DB.prepare("SELECT id FROM editorial_stories WHERE story_key=?").bind(candidate.key).first();
    if (exists) { skipped++; continue; }
    const evidence = candidate.group.articles.slice(0, 8).map(a => ({
      source: a.source_name, headline: a.title, summary: String(a.summary||"").slice(0,1800),
      published_at: a.published_at, url: a.url
    }));
    const prompt = [
      "Você é a redação do CNI NOTÍCIAS. Escreva uma reportagem original em português brasileiro usando SOMENTE as evidências fornecidas.",
      "Não invente números, nomes, datas, locais, causas, declarações ou consequências. Se um detalhe não estiver nas evidências, não o afirme.",
      "Não copie frases extensas dos resumos. Sintetize o que as fontes têm em comum; diferenças ou lacunas devem ser explicitadas.",
      "Só há confirmação cruzada porque existem fontes independentes listadas; não transforme inferências em fatos.",
      "Retorne SOMENTE JSON válido, sem markdown, com as chaves: title, subtitle, summary, content, category.",
      "content deve ser texto em parágrafos, entre 3 e 6 parágrafos. summary com até 450 caracteres. title claro e factual. Não inclua fontes no corpo; serão exibidas separadamente.",
      "Se as evidências forem insuficientes para uma matéria factual segura, retorne {\"reject\":true,\"reason\":\"...\"}.",
      "EVIDÊNCIAS: " + JSON.stringify(evidence)
    ].join("\n\n");
    try {
      const result = await env.AI.run("@cf/google/gemma-4-26b-a4b-it", {
        messages: [
          {role:"system",content:"Responda exclusivamente com JSON válido. Nunca acrescente fatos que não estejam nas evidências."},
          {role:"user",content:prompt}
        ],
        max_tokens: 1800,
        temperature: 0.15
      });
      let raw = String(result?.response || result?.choices?.[0]?.message?.content || "").trim();
      raw = raw.replace(/^\x60{3}(?:json)?\s*/i,"").replace(/\s*\x60{3}$/,"");
      const start=raw.indexOf("{"), end=raw.lastIndexOf("}");
      if(start<0||end<=start) throw new Error("A IA não retornou JSON válido.");
      const story=JSON.parse(raw.slice(start,end+1));
      if(story.reject) { skipped++; continue; }
      const title=String(story.title||"").trim().slice(0,250);
      const subtitle=String(story.subtitle||"").trim().slice(0,400);
      const summary=String(story.summary||"").trim().slice(0,600);
      const content=String(story.content||"").trim().slice(0,18000);
      const category=String(story.category||candidate.group.articles[0].category||"Brasil").trim().slice(0,80);
      if(title.length<12||summary.length<40||content.length<300) throw new Error("Reportagem gerada abaixo do padrão editorial mínimo.");
      const slug=makeStorySlug(title,candidate.key);
      await env.DB.prepare(
        "INSERT OR IGNORE INTO editorial_stories(story_key,title,subtitle,slug,summary,content,category,source_count,source_refs,status,created_at,published_at) VALUES(?,?,?,?,?,?,?,?,?,'published',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)"
      ).bind(candidate.key,title,subtitle,slug,summary,content,category,candidate.sources.length,JSON.stringify(evidence.map(e=>({source:e.source,url:e.url,published_at:e.published_at}))))
       .run();
      generated++;
    } catch(error) {
      failed.push({story_key:candidate.key,error:String(error.message||error).slice(0,220)});
    }
  }
  return {ok:true,generated,skipped,eligible:candidates.length,failed};
}

async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === "OPTIONS") {
    const origin = request.headers.get("origin");
    const headers = new Headers();
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      headers.set("access-control-allow-origin", origin);
      headers.set("vary", "Origin");
      headers.set("access-control-allow-methods", "GET,POST,PUT,OPTIONS");
      headers.set("access-control-allow-headers", "content-type,authorization");
    }
    return new Response(null, { status: 204, headers });
  }
  if (path === "/api/health") return json({ ok: true, service: "CNI NOTÍCIAS API", version: "2.0" });
  const publicPublicationRoute = path.match(/^\/api\/editorial\/publications\/([a-z0-9-]+)$/i);
  if (publicPublicationRoute && request.method === "GET") {
    const post = await env.DB.prepare(
      "SELECT id,title,subtitle,slug,content,cover_image,category,author,published_at FROM editorial_posts WHERE slug = ? AND status = 'published'"
    ).bind(publicPublicationRoute[1]).first();
    if (!post) return json({ error: "Publicação não encontrada." }, 404);
    return json({ publication: post });
  }
  if (path === "/api/editorial/publications" && request.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT id,title,subtitle,slug,category,author,published_at,updated_at FROM editorial_posts WHERE status='published' ORDER BY COALESCE(published_at,updated_at) DESC LIMIT 30"
    ).all();
    return json({ publications: results || [] });
  }
  if (path === "/api/stories" && request.method === "GET") {
    const {results}=await env.DB.prepare("SELECT title,subtitle,slug,summary,category,source_count,published_at FROM editorial_stories WHERE status='published' ORDER BY published_at DESC LIMIT 40").all();
    return json({stories:results||[]});
  }
  const storyRoute=path.match(/^\/api\/stories\/([a-z0-9-]+)$/i);
  if (storyRoute && request.method === "GET") {
    const story=await env.DB.prepare("SELECT title,subtitle,slug,summary,content,category,source_count,source_refs,published_at FROM editorial_stories WHERE slug=? AND status='published'").bind(storyRoute[1]).first();
    if(!story)return json({error:"Matéria não encontrada."},404);
    let sources=[]; try{sources=JSON.parse(story.source_refs||"[]")}catch(_){}
    return json({story:{...story,sources}});
  }
  const newsRoute = path.match(/^\/api\/news\/(\d+)$/);
  if (newsRoute && request.method === "GET") {
    const article = await env.DB.prepare(
      "SELECT a.id,a.title,a.summary,a.published_at,a.approved_at,s.name AS source_name FROM articles a JOIN sources s ON s.id=a.source_id WHERE a.id=? AND a.status='approved'"
    ).bind(Number(newsRoute[1])).first();
    if (!article) return json({error:"Notícia não encontrada ou ainda não aprovada."},404);
    return json({article});
  }
  if (path === "/api/feed" && request.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT a.id,a.title,a.url,a.summary,a.published_at,a.approved_at,s.name AS source_name FROM articles a JOIN sources s ON s.id=a.source_id WHERE a.status='approved' ORDER BY COALESCE(a.published_at,a.created_at) DESC LIMIT 50"
    ).all();
    return json({ articles: (results || []).map(article => ({ ...article, ...classifyArticle(article.title, article.summary) })) });
  }
  if (path.startsWith("/api/") && !(await requireAdmin(request, env))) {
    return json({ error: "Acesso administrativo não autorizado." }, 401);
  }

  if (path === "/api/sources" && request.method === "GET") {
    await ensureDefaultSources(env);
    const { results } = await env.DB.prepare(
      "SELECT id,name,feed_url,active,last_checked,last_error FROM sources ORDER BY name"
    ).all();
    return json({ sources: results || [] });
  }
  if (path === "/api/sources" && request.method === "POST") {
    const body = await request.json();
    if (!body.name || !body.feed_url || !/^https?:\/\//i.test(body.feed_url)) return json({ error: "Informe nome e URL RSS/Atom válida." }, 400);
    const result = await env.DB.prepare(
      "INSERT INTO sources(name,feed_url,active,created_at) VALUES(?,?,1,CURRENT_TIMESTAMP)"
    ).bind(String(body.name).slice(0,120), String(body.feed_url).slice(0,1000)).run();
    return json({ ok: true, id: result.meta.last_row_id }, 201);
  }
  if (path === "/api/ingest" && request.method === "POST") return json(await ingest(env));
  if (path === "/api/editorial/intelligence" && request.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT a.id,a.title,a.url,a.summary,a.published_at,a.created_at,a.status,s.name AS source_name FROM articles a JOIN sources s ON s.id=a.source_id WHERE a.status IN ('pending','approved') ORDER BY COALESCE(a.published_at,a.created_at) DESC LIMIT 300"
    ).all();
    const articles = (results || []).map(article => ({
      ...article,
      ...classifyArticle(article.title, article.summary),
      topic_tokens: [...topicTokens(article.title, article.summary)]
    }));
    const groups = [];
    for (const article of articles) {
      let group = null;
      let best = 0;
      for (const candidate of groups) {
        const representative = candidate.articles[0];
        if (!relatedTopic(article, representative)) continue;
        const shared = [...topicTokens(article.title, article.summary)]
          .filter(token => topicTokens(representative.title, representative.summary).has(token)).length;
        if (shared > best) { best = shared; group = candidate; }
      }
      if (!group) {
        group = { id: groups.length + 1, articles: [] };
        groups.push(group);
      }
      group.articles.push(article);
    }
    const stories = groups.map(group => {
      const sources = [...new Set(group.articles.map(article => article.source_name))];
      const latest = [...group.articles].sort((a,b) => (articleTime(b)||0)-(articleTime(a)||0))[0];
      const categories = group.articles.map(article => article.category);
      const category = categories.sort((a,b) => categories.filter(x=>x===b).length-categories.filter(x=>x===a).length)[0] || "Brasil";
      return {
        story_id: group.id,
        headline_candidate: latest.title,
        category,
        source_count: sources.length,
        sources,
        coverage_count: group.articles.length,
        corroboration: sources.length >= 2 ? "multiple_sources" : "single_source",
        publication_gate: sources.length >= 2 ? "eligible_for_editorial_draft" : "needs_additional_confirmation",
        articles: group.articles.map(({topic_tokens,...article})=>article)
      };
    }).sort((a,b)=>b.source_count-a.source_count || b.coverage_count-a.coverage_count);
    return json({
      engine: "CNI Intelligence — deterministic source clustering",
      generative_ai: false,
      stories,
      note: "Este endpoint agrupa coberturas e mede convergência entre fontes. Não gera reportagem original nem publica automaticamente; isso exige integração de modelo generativo e regras editoriais adicionais."
    });
  }
  if (path === "/api/editorial/generate" && request.method === "POST") return json(await generateEditorialStories(env, 6));
  if (path === "/api/editorial/queue" && request.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT a.id,a.title,a.url,a.summary,a.published_at,a.created_at,s.name AS source_name FROM articles a JOIN sources s ON s.id=a.source_id WHERE a.status='pending' ORDER BY a.created_at DESC LIMIT 100"
    ).all();
    const pending = results || [];
    const ranked = pending.map(article => ({
      ...article,
      ...classifyArticle(article.title, article.summary),
      ...articleRelevance(article)
    })).sort((a, b) => b.relevance_score - a.relevance_score);

    // Agrupa coberturas semelhantes sem apagar nem fundir os registros originais.
    const groups = [];
    for (const article of ranked) {
      let bestGroup = null;
      let bestMatches = 0;
      for (const group of groups) {
        // Compare com a matéria principal do grupo, não com qualquer item.
        // Isso reduz agrupamentos em cadeia de assuntos apenas vagamente relacionados.
        const representative = group.items[0];
        const matches = relatedTopic(article, representative) ? 1 : 0;
        if (matches > bestMatches) {
          bestMatches = matches;
          bestGroup = group;
        }
      }
      if (!bestGroup) {
        bestGroup = { id: groups.length + 1, items: [] };
        groups.push(bestGroup);
      }
      bestGroup.items.push(article);
    }
    for (const group of groups) {
      const sources = [...new Set(group.items.map(item => item.source_name))];
      for (const article of group.items) {
        article.topic_group = group.id;
        article.same_story_count = group.items.length;
        article.coverage_sources = sources;
        article.related_topic = group.items.length > 1;
      }
    }

    // Seleção equilibrada: no máximo duas notícias por fonte entre as 15 prioritárias.
    const selected = [];
    const sourceCounts = new Map();
    for (const article of ranked) {
      const count = sourceCounts.get(article.source_name) || 0;
      if (count >= 2) continue;
      selected.push(article.id);
      sourceCounts.set(article.source_name, count + 1);
      if (selected.length === 15) break;
    }
    const selectedIds = new Set(selected);
    const articles = ranked.map(article => ({
      ...article,
      priority_selection: selectedIds.has(article.id),
      selection_reason: selectedIds.has(article.id)
        ? "Entre as 15 prioridades, respeitando diversidade de fontes"
        : "Na fila de revisão; fora da seleção prioritária inicial"
    }));
    return json({
      articles,
      editorial_selection: {
        target: 15,
        selected: selected.length,
        source_limit: 2,
        note: "Seleção automática por relevância e diversidade; revisão humana obrigatória."
      }
    });
  }
  const action = path.match(/^\/api\/articles\/(\d+)\/(approve|reject)$/);
  if (action && request.method === "POST") {
    const status = action[2] === "approve" ? "approved" : "rejected";
    await env.DB.prepare(
      "UPDATE articles SET status=?, approved_at=CASE WHEN ?='approved' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id=?"
    ).bind(status, status, Number(action[1])).run();
    return json({ ok: true, id: Number(action[1]), status });
  }
  
  // EDITOR DE PUBLICAÇÕES PRÓPRIAS — CNI NOTÍCIAS

  // Listar publicações
  if (path === "/api/editorial/posts" && request.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT * FROM editorial_posts ORDER BY updated_at DESC LIMIT 200"
    ).all();
    return json({ posts: results || [] });
  }

  // Consultar publicação individual
  const postRoute = path.match(/^\/api\/editorial\/posts\/(\d+)$/);

  if (postRoute && request.method === "GET") {
    const post = await env.DB.prepare(
      "SELECT * FROM editorial_posts WHERE id = ?"
    ).bind(Number(postRoute[1])).first();

    if (!post) return json({ error: "Publicação não encontrada." }, 404);
    return json({ post });
  }

  // Criar publicação
  if (path === "/api/editorial/posts" && request.method === "POST") {
    const body = await request.json();

    if (!body.title || !body.content || !body.category) {
      return json({ error: "Informe título, conteúdo e categoria." }, 400);
    }

    const title = String(body.title).trim().slice(0, 250);
    const content = String(body.content).slice(0, 100000);

    const slugBase = title
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 150) || "publicacao";

    const slug = slugBase + "-" + Date.now();

    const result = await env.DB.prepare(
      `INSERT INTO editorial_posts
      (title, subtitle, slug, content, cover_image, category, author, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'draft')`
    ).bind(
      title,
      String(body.subtitle || "").slice(0, 300),
      slug,
      content,
      String(body.cover_image || "").slice(0, 2000),
      String(body.category).trim().slice(0, 100),
      String(body.author || "").slice(0, 120)
    ).run();

    return json({
      ok: true,
      id: result.meta.last_row_id,
      status: "draft"
    }, 201);
  }

  // Atualizar publicação
  if (postRoute && request.method === "PUT") {
    const body = await request.json();

    const result = await env.DB.prepare(
      `UPDATE editorial_posts SET
      title = COALESCE(?, title),
      subtitle = COALESCE(?, subtitle),
      content = COALESCE(?, content),
      cover_image = COALESCE(?, cover_image),
      category = COALESCE(?, category),
      author = COALESCE(?, author),
      updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`
    ).bind(
      body.title == null ? null : String(body.title).trim().slice(0, 250),
      body.subtitle == null ? null : String(body.subtitle).slice(0, 300),
      body.content == null ? null : String(body.content).slice(0, 100000),
      body.cover_image == null ? null : String(body.cover_image).slice(0, 2000),
      body.category == null ? null : String(body.category).slice(0, 100),
      body.author == null ? null : String(body.author).slice(0, 120),
      Number(postRoute[1])
    ).run();

    if (!result.meta.changes) {
      return json({ error: "Publicação não encontrada." }, 404);
    }

    return json({ ok: true, id: Number(postRoute[1]) });
  }

  // Publicar ou arquivar
  const postAction = path.match(
    /^\/api\/editorial\/posts\/(\d+)\/(publish|archive)$/
  );

  if (postAction && request.method === "POST") {
    const id = Number(postAction[1]);
    const action = postAction[2];

    const result = action === "publish"
      ? await env.DB.prepare(
          `UPDATE editorial_posts
           SET status = 'published',
               published_at = CURRENT_TIMESTAMP,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).bind(id).run()
      : await env.DB.prepare(
          `UPDATE editorial_posts
           SET status = 'archived',
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        ).bind(id).run();

    if (!result.meta.changes) {
      return json({ error: "Publicação não encontrada." }, 404);
    }

    return json({
      ok: true,
      id,
      status: action === "publish" ? "published" : "archived"
    });
  }

  // FIM DO EDITOR DE PUBLICAÇÕES PRÓPRIAS
  return json({ error: "Rota não encontrada." }, 404);
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try { return cors(await handle(request, env), request); }
      catch (e) { return cors(json({ error: "Erro interno", detail: String(e.message || e) }, 500), request); }
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(controller, env, ctx) {
    // Coleta continua a cada cinco minutos. A redação com IA roda
    // somente no disparo da hora cheia, sem gerar matéria em cada coleta.
    ctx.waitUntil((async () => {
      await ingest(env);
      const scheduledAt = new Date(controller.scheduledTime || Date.now());
      if (scheduledAt.getUTCMinutes() === 0) {
        await generateEditorialStories(env, 6);
      }
    })());
  }
};
