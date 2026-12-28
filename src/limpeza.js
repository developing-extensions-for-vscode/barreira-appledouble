// O miolo da Barreira ._, sem o VS Code: decide o que é AppleDouble e percorre pastas.
// Roda também sozinho:  node src/limpeza.js <pasta> [--contar] [--ds-store]
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");

const MAGICA = 0x00051607;
const RECURSO = 2; // entrada "resource fork"
const RECURSO_VAZIO = 286; // tamanho do mapa de recursos que o macOS grava quando não há recurso nenhum
// pastas do próprio sistema no topo de um disco: não são do projeto e o macOS nem deixa ler
const DO_SISTEMA = new Set([".Trashes", ".Spotlight-V100", ".fseventsd", ".TemporaryItems", ".DocumentRevisions-V100", "System Volume Information", "$RECYCLE.BIN"]);

/** Lê o começo do arquivo. Devolve 'lixo', 'recurso' (tem ícone, fonte antiga...) ou 'outro' (não é AppleDouble). */
async function classificar(arquivo) {
  let f;
  try {
    f = await fsp.open(arquivo, "r");
    const b = Buffer.alloc(26 + 12 * 16);
    const { bytesRead: n } = await f.read(b, 0, b.length, 0);
    if (n < 26 || b.readUInt32BE(0) !== MAGICA) return "outro";
    const entradas = b.readUInt16BE(24);
    for (let i = 0, p = 26; i < entradas && p + 12 <= n; i++, p += 12)
      if (b.readUInt32BE(p) === RECURSO && b.readUInt32BE(p + 8) > RECURSO_VAZIO) return "recurso";
    return "lixo";
  } catch (e) {
    return e.code === "ENOENT" ? "sumiu" : "erro";
  } finally { await f?.close().catch(() => {}); }
}

/** Apaga um ._ se puder. opcoes: conferir (padrão sim), manterRecursos (padrão sim), contar (não apaga). */
async function apagar(arquivo, { conferir = true, manterRecursos = true, contar = false } = {}) {
  const base = path.basename(arquivo);
  if (!base.startsWith("._") && base !== ".DS_Store") return { fim: "outro", bytes: 0 };
  try {
    const st = await fsp.lstat(arquivo);
    if (!st.isFile()) return { fim: "outro", bytes: 0 };
    if (base !== ".DS_Store" && (conferir || manterRecursos)) {
      const tipo = await classificar(arquivo);
      if (tipo === "sumiu" || tipo === "erro") return { fim: tipo, bytes: 0 };
      if (tipo === "outro" && conferir) return { fim: "outro", bytes: 0 };
      if (tipo === "recurso" && manterRecursos) return { fim: "recurso", bytes: 0 };
    }
    if (!contar) await fsp.unlink(arquivo);
    return { fim: "apagado", bytes: st.size };
  } catch (e) { return { fim: e.code === "ENOENT" ? "sumiu" : "erro", bytes: 0, erro: e.message }; }
}

/**
 * Percorre a pasta inteira com leitura própria. A busca do VS Code não serve aqui: ela respeita o
 * files.exclude, que é onde a própria extensão esconde os ._ , e devolveria uma lista vazia.
 */
async function limpar(raiz, { ignorar = [], dsStore = false, aoAchar, aoAndar, cancelado = () => false, paralelo = 8, ...opcoes } = {}) {
  const r = { pastas: 0, apagados: 0, bytes: 0, mantidos: [], erros: [] };
  const fora = ignorar.map(paraRegex), fila = [raiz];
  let ativos = 0, acordar = [];
  const avisar = () => { const a = acordar; acordar = []; a.forEach((f) => f()); };
  const umaPasta = async (pasta) => {
    let itens;
    try { itens = await fsp.readdir(pasta, { withFileTypes: true }); } catch (e) { if (e.code !== "ENOENT") r.erros.push(`${pasta}: ${e.code}`); return; }
    r.pastas++;
    for (const d of itens) {
      if (cancelado()) return;
      const p = path.join(pasta, d.name), rel = path.relative(raiz, p).split(path.sep).join("/");
      if (d.isDirectory()) { if (!DO_SISTEMA.has(d.name) && !fora.some((x) => x.test(rel + "/"))) fila.push(p); continue; }
      if (!d.isFile() || !(d.name.startsWith("._") || (dsStore && d.name === ".DS_Store")) || fora.some((x) => x.test(rel))) continue;
      const { fim, bytes, erro } = await apagar(p, opcoes);
      if (fim === "apagado") { r.apagados++; r.bytes += bytes; aoAchar?.(p); }
      else if (fim === "recurso" || fim === "outro") r.mantidos.push(p);
      else if (fim === "erro") r.erros.push(`${p}: ${erro ?? "não deu para ler"}`);
    }
    aoAndar?.(r);
  };
  await Promise.all(Array.from({ length: paralelo }, async () => {
    for (;;) {
      if (cancelado()) { avisar(); return; }
      const pasta = fila.pop();
      if (pasta === undefined) { if (!ativos) { avisar(); return; } await new Promise((f) => acordar.push(f)); continue; }
      ativos++;
      try { await umaPasta(pasta); } finally { ativos--; avisar(); }
    }
  }));
  return r;
}

/** Só o que a configuração usa: ** , * e nomes. Casa com o caminho relativo; pasta termina em "/". */
function paraRegex(glob) {
  const s = glob.replace(/[.+^${}()|[\]\\?]/g, "\\$&").replace(/\*\*\/|\/\*\*$|\*\*|\*/g, (m) => (m === "**/" ? "(?:.*/)?" : m === "/**" ? "/.*" : m === "**" ? ".*" : "[^/]*"));
  return new RegExp(`^${s}$`);
}

const tamanho = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`).replace(".", ",");

module.exports = { classificar, apagar, limpar, paraRegex, tamanho };

if (require.main === module) {
  const args = process.argv.slice(2), raiz = args.find((a) => !a.startsWith("--")), contar = args.includes("--contar");
  if (!raiz || !fs.existsSync(raiz)) { console.error("Uso: node src/limpeza.js <pasta> [--contar] [--ds-store]"); process.exit(2); }
  limpar(path.resolve(raiz), { contar, dsStore: args.includes("--ds-store") }).then((r) => {
    console.log(`${r.pastas} pastas lidas, ${r.apagados} arquivo(s) ._ ${contar ? "encontrados" : "apagados"} (${tamanho(r.bytes)}), ${r.mantidos.length} mantidos, ${r.erros.length} sem acesso`);
    for (const m of r.mantidos.slice(0, 30)) console.log("mantido:", m);
    for (const e of r.erros.slice(0, 10)) console.log("sem acesso:", e);
  });
}
