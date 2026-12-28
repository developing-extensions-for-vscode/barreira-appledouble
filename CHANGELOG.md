# Mudanças

## 1.1.0 (28/12/2026)

- **Corrigido:** a varredura podia não achar nada. Ela usava a busca do editor, que respeita `files.exclude`, e é ali que a própria extensão esconde os `._`. Agora lê o disco diretamente.
- **Corrigido:** o `.git` e o `node_modules` eram pulados. Os `._` dentro do `.git` são os que mais atrapalham (`non-monotonic index`). Agora a varredura passa por tudo.
- Varredura a cada 10 minutos, para pegar o que outros programas gravam (`varrerACadaMinutos`).
- Comandos novos: contar sem apagar, limpar outro disco ou pasta (com confirmação) e um menu de opções na barra de status.
- Mantém os `._` que guardam um ícone ou recurso de verdade (`manterComRecursos`).
- Opção para apagar também os `.DS_Store` (`apagarDSStore`, desligada de fábrica).
- Progresso com botão de cancelar, espaço liberado no resumo e testes automáticos.
- Funciona também sem o editor: `node src/limpeza.js <pasta> --contar`.

## 1.0.2 (21/12/2026)

- Documentação refeita, com logo, índice e a lista completa do que a extensão oferece.
- Repositório próprio no GitHub, com conferência automática e publicação pela Encaixe.

## 1.0.1

- Mais palavras de busca no Marketplace (fat32, external drive, dot underscore).

## 1.0.0 (21/12/2026)
- Primeira versão: vigia, recusa ao criar e renomear, varredura ao abrir, esconder no Explorer, terminal com COPYFILE_DISABLE.
