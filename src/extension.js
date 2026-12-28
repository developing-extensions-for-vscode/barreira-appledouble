// Barreira ._: impede que arquivos AppleDouble (._nome) fiquem na pasta do projeto.
// O macOS grava esses arquivos sozinho em discos que não guardam atributos estendidos (exFAT, FAT32,
// SMB). Não dá para proibir o sistema de criá-los, então a extensão age em cinco frentes:
// 1) vigia a pasta e apaga cada ._ no instante em que aparece (inclusive ao salvar e ao criar arquivo);
// 2) varre a pasta inteira ao abrir e de tempos em tempos, porque outros programas também gravam nela;
// 3) recusa nomes que começam com ._ ao criar ou renomear pelo Explorer;
// 4) esconde ._ do Explorer e da busca;
// 5) define COPYFILE_DISABLE=1 nos terminais do VS Code no macOS.
// O que é ou não apagado se decide em limpeza.js, que tem testes próprios.
const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const { limpar, apagar: apagarArquivo, classificar, paraRegex, tamanho } = require("./limpeza");

const GLOB = "**/._*";
let log, barra, vigias = [], relogio, varrendo = false, encerrada = false, apagados = 0, bytes = 0;

const cfg = () => vscode.workspace.getConfiguration("barreiraAppleDouble");
const ehPontoSublinhado = (p) => path.basename(p).startsWith("._");
const hora = () => new Date().toLocaleTimeString("pt-BR");
const anotar = (t) => log.appendLine(`[${hora()}] ${t}`);
const plural = (n) => (n === 1 ? "1 arquivo ._" : `${n.toLocaleString("pt-BR")} arquivos ._`);
const regras = () => ({ conferir: cfg().get("apagarSomenteAppleDouble"), manterRecursos: cfg().get("manterComRecursos"), dsStore: cfg().get("apagarDSStore"), ignorar: cfg().get("ignorar") ?? [] });

function pastaValida(fsPath) {
  if (!cfg().get("somenteDiscosExternos")) return true;
  return process.platform === "darwin" ? fsPath.startsWith("/Volumes/") : true;
}

async function apagar(uri, motivo) {
  const p = uri.fsPath, ds = path.basename(p) === ".DS_Store";
  if (!(ehPontoSublinhado(p) || (ds && cfg().get("apagarDSStore"))) || !pastaValida(p)) return false;
  const { fim, bytes: n, erro } = await apagarArquivo(p, regras());
  if (fim === "apagado") { apagados++; bytes += n; atualizarBarra(); anotar(`apagado (${motivo}): ${p}`); return true; }
  if (fim === "outro") anotar(`mantido (não é AppleDouble): ${p}`);
  if (fim === "recurso") anotar(`mantido (guarda um ícone ou recurso de verdade): ${p}`);
  if (fim === "erro") anotar(`não deu para apagar ${p}: ${erro ?? "sem acesso"}`);
  return false;
}

function atualizarBarra() {
  if (!barra) return;
  const ativo = cfg().get("ativo");
  barra.text = varrendo ? `$(sync~spin) ._ ${apagados}` : ativo ? `$(shield) ._ ${apagados}` : "$(circle-slash) ._";
  barra.tooltip = ativo ? `Barreira ._ ligada: ${plural(apagados)} apagados nesta sessão (${tamanho(bytes)}). Clique para ver as opções.` : "Barreira ._ desligada. Clique para ver as opções.";
}

function ligarVigias() {
  vigias.forEach((v) => v.dispose());
  vigias = [];
  clearInterval(relogio);
  if (!cfg().get("ativo")) return;
  for (const pasta of vscode.workspace.workspaceFolders ?? []) {
    if (pasta.uri.scheme !== "file" || !pastaValida(pasta.uri.fsPath)) continue;
    const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(pasta, cfg().get("apagarDSStore") ? "**/{._*,.DS_Store}" : GLOB), false, false, true);
    // espera um instante: o macOS grava o ._ logo depois do arquivo principal
    const agir = (uri) => setTimeout(() => apagar(uri, "criado"), 150);
    w.onDidCreate(agir);
    w.onDidChange(agir);
    vigias.push(w);
  }
  const minutos = cfg().get("varrerACadaMinutos");
  if (minutos > 0) relogio = setInterval(() => varrer("varredura periódica"), Math.max(1, minutos) * 60000);
}

/** Varre as pastas abertas. Uma de cada vez: duas ao mesmo tempo só disputariam o disco. */
async function varrer(motivo, progresso, sinal) {
  const t = { apagados: 0, bytes: 0, mantidos: [], erros: [] };
  if (varrendo) return null;
  varrendo = true; atualizarBarra();
  try {
    for (const pasta of vscode.workspace.workspaceFolders ?? []) {
      if (pasta.uri.scheme !== "file" || !pastaValida(pasta.uri.fsPath)) continue;
      somar(t, await umaPasta(pasta.uri.fsPath, motivo, { progresso, sinal }));
    }
  } finally { varrendo = false; atualizarBarra(); }
  return t;
}

async function umaPasta(raiz, motivo, { progresso, sinal, contar = false } = {}) {
  let visto = 0;
  const r = await limpar(raiz, {
    ...regras(), contar, paralelo: progresso ? 8 : 2, cancelado: () => encerrada || sinal?.isCancellationRequested === true,
    aoAchar: (p) => { if (!contar) { apagados++; if (apagados <= 2000) anotar(`apagado (${motivo}): ${p}`); } },
    aoAndar: (a) => { if (progresso && Date.now() - visto > 200) { visto = Date.now(); progresso.report({ message: `${a.pastas.toLocaleString("pt-BR")} pastas, ${plural(a.apagados)}` }); } },
  });
  if (!contar) bytes += r.bytes;
  for (const p of r.mantidos) anotar(`mantido (tem conteúdo que não é lixo): ${p}`);
  for (const e of r.erros.slice(0, 50)) anotar(`sem acesso: ${e}`);
  if (r.apagados || progresso) anotar(`${motivo}: ${r.pastas} pastas, ${plural(r.apagados)} ${contar ? "encontrados" : "apagados"} (${tamanho(r.bytes)}) em ${raiz}`);
  return r;
}
const somar = (t, r) => { t.apagados += r.apagados; t.bytes += r.bytes; t.mantidos.push(...r.mantidos); t.erros.push(...r.erros); };

const comProgresso = (titulo, f) => vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: titulo, cancellable: true }, f);
async function contarResultado(r, contar) {
  if (!r) return vscode.window.showInformationMessage("Barreira ._: já há uma varredura em andamento.");
  let t = r.apagados ? `Barreira ._: ${plural(r.apagados)} ${contar ? "encontrados" : "apagados"} (${tamanho(r.bytes)}).` : "Barreira ._: nenhum arquivo ._ para apagar.";
  if (r.mantidos.length) t += ` ${r.mantidos.length} mantidos por terem conteúdo.`;
  if (r.erros.length) t += ` ${r.erros.length} sem acesso.`;
  if (await vscode.window.showInformationMessage(t, "Ver o registro")) log.show();
}

async function limparOutra() {
  const discos = process.platform === "darwin" ? await fs.promises.readdir("/Volumes").catch(() => []) : [];
  const itens = [];
  for (const d of discos) { const p = `/Volumes/${d}`; const st = await fs.promises.lstat(p).catch(() => null); if (st?.isDirectory() && !d.startsWith(".")) itens.push({ label: `$(server-environment) ${d}`, description: p, p }); }
  itens.push({ label: "$(folder) Escolher uma pasta...", p: "" });
  const e = await vscode.window.showQuickPick(itens, { placeHolder: "Qual disco ou pasta limpar?" });
  if (!e) return;
  const alvo = e.p || (await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: "Limpar esta pasta" }))?.[0]?.fsPath;
  if (!alvo) return;
  const achado = await comProgresso(`Procurando ._ em ${alvo}`, (progresso, sinal) => umaPasta(alvo, "contagem", { progresso, sinal, contar: true }));
  if (!achado.apagados) return contarResultado(achado, true);
  if ((await vscode.window.showWarningMessage(`Apagar ${plural(achado.apagados)} (${tamanho(achado.bytes)}) de ${alvo}?`, { modal: true, detail: "São restos do macOS, conferidos pela assinatura. Os que guardam ícone ou recurso de verdade ficam." }, "Apagar")) !== "Apagar") return;
  await contarResultado(await comProgresso(`Limpando ${alvo}`, (progresso, sinal) => umaPasta(alvo, "limpeza de disco", { progresso, sinal })));
  atualizarBarra();
}

async function esconder() {
  if (!cfg().get("ativo") || !cfg().get("esconderNoExplorer") || !vscode.workspace.workspaceFolders?.length) return;
  // files.watcherExclude fica de fora: esconderia os ._ do nosso próprio vigia
  for (const chave of ["files.exclude", "search.exclude"]) {
    const c = vscode.workspace.getConfiguration(), v = c.inspect(chave);
    const atual = v?.workspaceValue ?? {};
    if (GLOB in atual || v?.globalValue?.[GLOB] === true) continue; // já está, ou a pessoa decidiu mostrar
    try { await c.update(chave, { ...atual, [GLOB]: true }, vscode.ConfigurationTarget.Workspace); } catch (e) { anotar(`não deu para mudar ${chave}: ${e.message}`); }
  }
}

function terminal(ctx) {
  const env = ctx.environmentVariableCollection;
  if (process.platform === "darwin" && cfg().get("terminalSemAppleDouble") && cfg().get("ativo")) {
    env.replace("COPYFILE_DISABLE", "1");
    env.description = "Barreira ._: COPYFILE_DISABLE=1 para cp, tar e zip não criarem arquivos ._";
  } else env.clear();
}

function activate(ctx) {
  log = vscode.window.createOutputChannel("Barreira ._");
  barra = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 10);
  barra.command = "barreiraAppleDouble.opcoes";
  barra.show();
  ctx.subscriptions.push(log, barra);
  atualizarBarra();

  // criar ou renomear pelo Explorer com nome ._: desfaz na hora e avisa
  ctx.subscriptions.push(
    vscode.workspace.onDidCreateFiles((e) => {
      if (!cfg().get("ativo")) return;
      for (const uri of e.files) if (ehPontoSublinhado(uri.fsPath) && pastaValida(uri.fsPath)) recusar(uri, "criar");
    }),
    vscode.workspace.onDidRenameFiles((e) => {
      if (!cfg().get("ativo")) return;
      for (const { newUri } of e.files) if (ehPontoSublinhado(newUri.fsPath) && pastaValida(newUri.fsPath)) recusar(newUri, "renomear");
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (!cfg().get("ativo") || doc.uri.scheme !== "file") return;
      const irmao = vscode.Uri.file(path.join(path.dirname(doc.uri.fsPath), "._" + path.basename(doc.uri.fsPath)));
      setTimeout(() => apagar(irmao, "ao salvar"), 300);
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => { ligarVigias(); esconder(); }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration("barreiraAppleDouble")) return;
      ligarVigias(); terminal(ctx); atualizarBarra(); esconder();
    }),
    vscode.commands.registerCommand("barreiraAppleDouble.limparAgora", async () => {
      if (!vscode.workspace.workspaceFolders?.length) return limparOutra();
      await contarResultado(await comProgresso("Limpando arquivos ._", (p, s) => varrer("limpeza manual", p, s)));
    }),
    vscode.commands.registerCommand("barreiraAppleDouble.contar", async () => {
      const t = { apagados: 0, bytes: 0, mantidos: [], erros: [] };
      await comProgresso("Contando arquivos ._", async (progresso, sinal) => { for (const f of vscode.workspace.workspaceFolders ?? []) if (f.uri.scheme === "file") somar(t, await umaPasta(f.uri.fsPath, "contagem", { progresso, sinal, contar: true })); });
      await contarResultado(t, true);
    }),
    vscode.commands.registerCommand("barreiraAppleDouble.limparDisco", limparOutra),
    vscode.commands.registerCommand("barreiraAppleDouble.opcoes", async () => {
      const e = await vscode.window.showQuickPick([
        { label: "$(trash) Limpar a pasta agora", c: "limparAgora" }, { label: "$(search) Só contar, sem apagar", c: "contar" }, { label: "$(server-environment) Limpar outro disco ou pasta", c: "limparDisco" },
        { label: "$(output) Mostrar o registro", c: "mostrarRegistro" }, { label: cfg().get("ativo") ? "$(circle-slash) Desligar a barreira" : "$(shield) Ligar a barreira", c: "alternar" },
      ], { placeHolder: `${plural(apagados)} apagados nesta sessão (${tamanho(bytes)})` });
      if (e) await vscode.commands.executeCommand(`barreiraAppleDouble.${e.c}`);
    }),
    vscode.commands.registerCommand("barreiraAppleDouble.mostrarRegistro", () => log.show()),
    vscode.commands.registerCommand("barreiraAppleDouble.alternar", async () => {
      await cfg().update("ativo", !cfg().get("ativo"), vscode.ConfigurationTarget.Global);
    }),
  );

  ligarVigias();
  terminal(ctx);
  esconder();
  if (cfg().get("ativo") && cfg().get("limparAoAbrir")) varrer("varredura ao abrir");
}

async function recusar(uri, acao) {
  const p = uri.fsPath;
  if (cfg().get("ignorar")?.some((g) => paraRegex(g).test(vscode.workspace.asRelativePath(uri, false)))) return;
  let vazio = false;
  try { const st = fs.statSync(p); vazio = st.isFile() && st.size === 0; } catch { return; }
  // arquivo criado à mão pelo Explorer: vem vazio, pode apagar sem perder nada
  if (vazio || (await classificar(p)) === "lixo") {
    try { fs.unlinkSync(p); apagados++; atualizarBarra(); } catch {}
    log.appendLine(`[${hora()}] recusado ao ${acao}: ${p}`);
    vscode.window.showWarningMessage(`Barreira ._: nomes que começam com "._" não são permitidos nesta pasta (${path.basename(p)}).`);
  } else {
    vscode.window.showWarningMessage(`Barreira ._: "${path.basename(p)}" começa com "._" e tem conteúdo. Renomeie: a barreira não apaga arquivo com dados seus.`);
  }
}

function deactivate() { encerrada = true; clearInterval(relogio); vigias.forEach((v) => v.dispose()); }

module.exports = { activate, deactivate };
