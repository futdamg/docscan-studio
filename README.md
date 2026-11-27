# DocScan Studio — Scanner de Documentos & Conversor PDF

Aplicação web moderna em JavaScript puro para anexar fotos e páginas de PDF, reordenar livremente, aplicar filtro real de scanner (remoção de sombras, limpeza do fundo do papel e aumento de nitidez dos textos) e exportar tudo em um único PDF.

## Recursos
- **Upload versátil**: múltiplas fotos (`JPG`, `PNG`, `WebP`), páginas de PDFs existentes, arrastar e soltar, colar (`Ctrl+V`) e captura pela câmera.
- **Ordenação fácil**: arraste e solte os cartões, mova página por página, inverta a ordem ou ordene de A–Z.
- **Filtro Scanner Real**:
  - *Scanner Mágico (Cor)* — remove sombras e amarelado mantendo carimbos e canetas coloridas.
  - *Texto P&B Nítido* — texto preto intenso em papel branco puro.
  - *Tons de Cinza*, *Foto+* e *Original*.
  - Ajustes finos de **Limpeza de Fundo**, **Nitidez do Texto**, **Contraste**, **Brilho**, **Recorte** e **Rotação**.
  - Comparação **Antes / Depois** interativa.
- **Exportação PDF**: escolha A4, Carta ou tamanho original, orientação, margens, compressão e numeração de páginas.
- **100% Privado**: todo o processamento acontece localmente no navegador.

## Como rodar localmente
```bash
node server.js
```
Acesse `http://localhost:3000` (ou abra `index.html` diretamente no navegador).
