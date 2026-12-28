const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), os = require("os"), path = require("path");
const { limpar, classificar, apagar, paraRegex } = require("../src/limpeza");
const dupla = (recurso = 286, n = 4096) => { const b = Buffer.alloc(Math.max(n, 60)); b.writeUInt32BE(0x00051607, 0); b.writeUInt32BE(0x20000, 4); b.writeUInt16BE(2, 24); b.writeUInt32BE(9, 26); b.writeUInt32BE(50, 30); b.writeUInt32BE(3760, 34); b.writeUInt32BE(2, 38); b.writeUInt32BE(3810, 42); b.writeUInt32BE(recurso, 46); return b; };
const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), "barreira-"));
const por = (r, n, c) => { const p = path.join(r, n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); return p; };

test("apaga em toda parte, inclusive .git e node_modules, e não toca no resto", async () => {
  const r = pasta(); for (const n of ["._a", "b/._c", ".git/objects/pack/._pack-1.idx", "node_modules/x/._y"]) por(r, n, dupla());
  const bons = [por(r, "a", "x"), por(r, ".git/objects/pack/pack-1.idx", "x")];
  const res = await limpar(r); assert.equal(res.apagados, 4); assert.equal(res.erros.length, 0); for (const b of bons) assert.ok(fs.existsSync(b));
  assert.equal((await limpar(r)).apagados, 0);
});
test("mantém o que é seu: sem assinatura, com recurso de verdade, pasta com nome ._", async () => {
  const r = pasta(), meu = por(r, "._notas", "meus dados que importam muito, com mais de 26 letras"), icone = por(r, "._Icon", dupla(40000)), dentro = por(r, "._pasta/arquivo.txt", "x"), curto = por(r, "._c", "x");
  const res = await limpar(r); assert.equal(res.apagados, 0); assert.equal(res.mantidos.length, 3); for (const p of [meu, icone, dentro, curto]) assert.ok(fs.existsSync(p));
  assert.equal(await classificar(icone), "recurso"); assert.equal((await apagar(icone, { manterRecursos: false })).fim, "apagado");
});
test("contar não apaga; .DS_Store só quando pedido; ignorar é respeitado", async () => {
  const r = pasta(); por(r, "._a", dupla()); por(r, ".DS_Store", "x"); por(r, "x/node_modules/._b", dupla());
  assert.equal((await limpar(r, { contar: true })).apagados, 2); assert.ok(fs.existsSync(path.join(r, "._a")));
  assert.equal((await limpar(r, { ignorar: ["**/node_modules/**"] })).apagados, 1); assert.ok(fs.existsSync(path.join(r, "x/node_modules/._b")));
  assert.equal((await limpar(r, { dsStore: true })).apagados, 2);
});
test("não segue atalho para fora da pasta e aguenta muitos arquivos", async () => {
  const r = pasta(), fora = pasta(); por(fora, "._f", dupla()); fs.symlinkSync(fora, path.join(r, "atalho"));
  for (let i = 0; i < 3000; i++) por(r, `d${i % 60}/._${i}`, dupla(286, 64));
  assert.equal((await limpar(r)).apagados, 3000); assert.ok(fs.existsSync(path.join(fora, "._f")));
});
test("cancelar para no meio", async () => { const r = pasta(); for (let i = 0; i < 200; i++) por(r, `d${i}/._x`, dupla(286, 64)); let n = 0; const res = await limpar(r, { aoAchar: () => n++, cancelado: () => n >= 10 }); assert.ok(res.apagados < 200); });
test("padrões", () => { assert.ok(paraRegex("**/node_modules/**").test("a/node_modules/")); assert.ok(paraRegex("**/node_modules/**").test("node_modules/b/c")); assert.ok(!paraRegex("**/node_modules/**").test("a/meu_node_modules/")); });
