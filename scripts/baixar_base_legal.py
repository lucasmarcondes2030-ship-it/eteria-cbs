"""Baixa a legislação da reforma tributária do consumo para a pasta base_legal/.

Uso (na raiz do projeto):
    python -m scripts.baixar_base_legal
Depois, carregue no Supabase com:
    python -m scripts.ingerir_base_legal base_legal/

Fontes:
- Acervo ctresb/leis (Markdown das fontes oficiais): EC 132/2023, LC 227/2026, Regulamento da CBS
  (Decreto 12.955/2026 e alterações), atos conjuntos RFB/CGIBS, portarias e resoluções CGSN, e o Título VI
  da Constituição (Da Tributação e do Orçamento).
- Planalto, para a LC 214/2025: no acervo ela só tem a promulgação das partes vetadas.
  O texto compilado é convertido para texto, sem os trechos riscados (redações revogadas).
"""
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

import httpx

ACERVO = "https://raw.githubusercontent.com/ctresb/leis/main"
PLANALTO_LC214 = "https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm"
NAVEGADOR = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140 Safari/537.36"}

DO_ACERVO = {
    "ec-132-2023-sistema-tributario.md": "federal/emendas-constitucionais/2023/emc-132-2023-12-20.md",
    "lc-227-2026-comite-gestor-ibs.md": "federal/leis-complementares/2026/lcp-227-2026-01-13.md",
    # Regulamento da CBS e alterações
    "dec-12955-2026-regulamento-cbs.md": "federal/decretos/2026/dec-12955-2026-04-29.md",
    "dec-13075-2026-altera-regulamento-cbs.md": "federal/decretos/2026/dec-13075-2026-07-21.md",
    "dec-13133-2026-aliquotas-cbs-combustiveis.md": "federal/decretos/2026/dec-13133-2026-10-09.md",
    # Atos da Receita, do Comitê Gestor do IBS e do Simples Nacional sobre a reforma
    "portaria-rfb-549-2025-piloto-cbs.md": "reguladores/rfb/2025/rfb-sijut-144661.md",
    "portaria-rfb-596-2025-piloto-cbs.md": "reguladores/rfb/2025/rfb-sijut-147431.md",
    "ato-conjunto-rfb-cgibs-1-2025-obrigacoes.md": "reguladores/rfb/2025/rfb-sijut-148477.md",
    "ato-conjunto-rfb-cgibs-2-2026.md": "reguladores/rfb/2026/rfb-sijut-151582.md",
    "ato-conjunto-rfb-cgibs-3-2026.md": "reguladores/rfb/2026/rfb-sijut-151927.md",
    "ato-conjunto-rfb-cgibs-4-2026-documentos-fiscais.md": "reguladores/rfb/2026/rfb-sijut-152616.md",
    "ato-conjunto-rfb-cgibs-6-2026-cadastro.md": "reguladores/rfb/2026/rfb-sijut-153216.md",
    "portaria-conjunta-mf-cgibs-7-2026-regulamentos.md": "reguladores/rfb/2026/rfb-sijut-150871.md",
    "portaria-conjunta-mf-cgibs-14-2026-aliquotas.md": "reguladores/rfb/2026/rfb-sijut-153937.md",
    "portaria-mf-3074-2026-cbs-combustiveis.md": "reguladores/rfb/2026/rfb-sijut-154060.md",
    "resolucao-cgsn-186-2026-simples-regime-regular.md": "reguladores/rfb/2026/rfb-sijut-150653.md",
    "resolucao-cgsn-194-2026-simples-regime-regular.md": "reguladores/rfb/2026/rfb-sijut-153801.md",
}


class _TextoPlanalto(HTMLParser):
    """Extrai o texto vigente: ignora trechos riscados, scripts e estilos."""

    IGNORAR = {"strike", "s", "del", "script", "style"}
    BLOCOS = {"p", "br", "div", "tr", "li", "h1", "h2", "h3", "h4", "table"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.partes: list[str] = []
        self.ignorando = 0

    def handle_starttag(self, tag, attrs):
        if tag in self.IGNORAR:
            self.ignorando += 1
        elif tag in self.BLOCOS:
            self.partes.append("\n")

    def handle_endtag(self, tag):
        if tag in self.IGNORAR and self.ignorando:
            self.ignorando -= 1
        elif tag in self.BLOCOS:
            self.partes.append("\n")

    def handle_data(self, data):
        # Quebras de linha do código HTML não são parágrafos: viram espaço.
        if not self.ignorando:
            self.partes.append(re.sub(r"\s+", " ", data))

    def texto(self) -> str:
        bruto = "".join(self.partes).replace("\xa0", " ")
        linhas = [" ".join(linha.split()) for linha in bruto.splitlines()]
        return re.sub(r"\n{3,}", "\n\n", "\n".join(linhas)).strip()


def _sem_cabecalho(md: str) -> tuple[str, str]:
    """Separa o título do cabeçalho YAML do acervo e devolve (titulo, corpo)."""
    titulo = ""
    if md.startswith("---"):
        fim = md.index("\n---", 3)
        cabecalho, md = md[3:fim], md[fim + 4 :]
        achado = re.search(r'^titulo:\s*"?(.*?)"?\s*$', cabecalho, re.M)
        titulo = achado.group(1) if achado else ""
    return titulo, md.strip()


def baixar(destino: Path) -> None:
    destino.mkdir(exist_ok=True)
    with httpx.Client(timeout=120, follow_redirects=True, headers=NAVEGADOR) as cliente:
        for nome, caminho in DO_ACERVO.items():
            titulo, corpo = _sem_cabecalho(cliente.get(f"{ACERVO}/{caminho}").raise_for_status().text)
            (destino / nome).write_text(f"# {titulo}\n\n{corpo}\n", encoding="utf-8")
            print(f"{nome}: {len(corpo):,} caracteres")

        _, cf = _sem_cabecalho(cliente.get(f"{ACERVO}/constituicao.md").raise_for_status().text)
        inicio = cf.index("## TÍTULO VI —")
        fim = cf.index("## TÍTULO VII —")
        (destino / "cf-titulo-vi-tributacao.md").write_text(
            "# Constituição Federal - Título VI: Da Tributação e do Orçamento\n\n" + cf[inicio:fim].strip() + "\n",
            encoding="utf-8",
        )
        print(f"cf-titulo-vi-tributacao.md: {fim - inicio:,} caracteres")

        html = cliente.get(PLANALTO_LC214).raise_for_status().content.decode("latin-1")
        leitor = _TextoPlanalto()
        leitor.feed(html)
        texto = leitor.texto()
        texto = texto[texto.index("LEI COMPLEMENTAR Nº 214") :]
        (destino / "lc-214-2025-ibs-cbs-is.md").write_text(
            "# Lei Complementar nº 214 de 16/01/2025 (texto compilado)\n\n" + texto + "\n", encoding="utf-8"
        )
        print(f"lc-214-2025-ibs-cbs-is.md: {len(texto):,} caracteres")


if __name__ == "__main__":
    baixar(Path(sys.argv[1] if len(sys.argv) > 1 else "base_legal"))
