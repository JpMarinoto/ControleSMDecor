"""
Custos por variação Shopee e consumo de materiais.

- Lê o SKU/variação (ex.: RIP40X10-LOURO-150UNI) → família, cor e quantidade por kit.
- Resolve o custo de cada variação: manual, importado da precificação ou pelos materiais.
- Importa custos de uma planilha de precificação (mesma fórmula da tela de Precificação).
- Calcula quanto material saiu num período (ex.: 3 kits de 200 → 600 ripados).
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from .models import (
    PrecificacaoShopee,
    Produto,
    ShopeeVinculoMaterial,
    ShopeeVinculoProduto,
)

ZERO = Decimal("0")


def _dec(x, default=ZERO) -> Decimal:
    if x is None or x == "":
        return default
    try:
        return Decimal(str(x).replace(",", ".").strip())
    except (InvalidOperation, ValueError, TypeError):
        return default


def norm(s) -> str:
    s = unicodedata.normalize("NFD", str(s or ""))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", s.upper()).strip()


# ---------------------------------------------------------------------------
# Leitura do SKU / variação
# ---------------------------------------------------------------------------

FAMILIAS = [
    # (prefixo do SKU, nome igual à precificação, tokens que o material precisa ter)
    ("RIP40X10", "Ripado 40x10", ("RIPADO", "40X10")),
    ("RIP90X11", "Ripado 90x11", ("90X11",)),
    ("RIP90", "Ripado 90x11", ("90X11",)),
    ("PERFIL", "Perfil Acabamento 90x2,5", ("ACABAMENTO", "90X2")),
    ("ACAB", "Perfil Acabamento 90x2,5", ("ACABAMENTO", "90X2")),
    ("CAB", "Cabeceira Ripa 45x20", ("CABECEIRA",)),
    ("DUPLA", "Dupla Face 9cm", ("DUPLA FACE",)),
    ("DF", "Dupla Face 9cm", ("DUPLA FACE",)),
    ("ALMOFADA", "Almofada", ("ALMOFADA",)),
    ("VARAL", "Varal Retratil", ("VARAL",)),
    ("ARANDELA", "Arandela + Led", ("ARANDELA",)),
    ("RIP", "Ripado 45x11", ("RIPADO", "45X11")),
]
# Família pela 2ª parte do SKU (ex.: CABE-NUVEM-...)
SUBFAMILIAS = {
    ("Cabeceira Ripa 45x20", "NUVEM"): ("Cabeceira Nuvem 45x20", ("CABECEIRA", "NUVEM")),
}

CORES = {
    "LOURO": ("Freijó Louro", ("LOURO", "FREIJO")),
    "ESCURO": ("Freijó Escuro", ("ESCURO",)),
    "FREIJO": ("Freijó", ("FREIJO",)),
    "CASTANHO": ("Castanho", ("CASTANHO",)),
    "PRETO": ("Preto", ("PRETO", "PRETA")),
    "BRANCO": ("Branco", ("BRANCO",)),
    "VERDE": ("Verde", ("VERDE",)),
    "PEROLA": ("Pérola", ("PEROLA",)),
    "IMBUIA": ("Imbuia", ("IMBUIA",)),
    "OFF": ("Off White", ("BRANCO", "OFF")),
    "WHITE": ("Off White", ("BRANCO", "OFF")),
    "AZUL": ("Azul", ("AZUL",)),
    "BEGE": ("Bege", ("BEGE",)),
    "MARROM": ("Marrom", ("MARROM",)),
    "ROSA": ("Rosa", ("ROSA",)),
    "GOIABA": ("Rosa Goiaba", ("GOIABA",)),
    "CHUMBO": ("Chumbo", ("CHUMBO",)),
    "CINZA": ("Cinza", ("CINZA",)),
}
# OFF e WHITE são a mesma cor
COR_CANONICA = {"WHITE": "OFF"}
# Palavras de cor que excluem um material quando a variação é de outra cor
TODAS_CORES = {
    "LOURO", "ESCURO", "CASTANHO", "PRETO", "PRETA", "BRANCO", "VERDE", "PEROLA", "IMBUIA",
    "AZUL", "BEGE", "MARROM", "ROSA", "GOIABA", "CHUMBO", "CINZA",
}


@dataclass
class Variacao:
    familia: str = ""
    cor: str = ""  # chave de CORES
    quantidade: int = 0  # peças por kit

    @property
    def cor_label(self) -> str:
        return CORES.get(self.cor, (self.cor.title(),))[0] if self.cor else ""

    @property
    def grupo(self) -> str:
        return f"{self.familia}|{self.cor}" if self.familia else ""


def ler_variacao(sku: str, model_nome: str = "", item_nome: str = "") -> Variacao:
    v = Variacao()
    s = norm(sku)
    partes = [p for p in re.split(r"[-_ ]+", s) if p]

    if partes:
        pref = partes[0]
        for prefixo, familia, _tok in FAMILIAS:
            if pref.startswith(prefixo):
                v.familia = familia
                break
    if v.familia:
        for p in partes[1:3]:
            sub = SUBFAMILIAS.get((v.familia, p))
            if sub:
                v.familia = sub[0]
                break
    if not v.familia:
        texto = norm(f"{item_nome} {model_nome}")
        if "40X10" in texto:
            v.familia = "Ripado 40x10"
        elif "90X11" in texto:
            v.familia = "Ripado 90x11"
        elif "PERFIL" in texto or "ACABAMENTO" in texto:
            v.familia = "Perfil Acabamento 90x2,5"
        elif "RIPAD" in texto:
            v.familia = "Ripado 45x11"

    for p in partes[1:]:
        if p in CORES:
            v.cor = COR_CANONICA.get(p, p)
            break
    if not v.cor:
        texto = norm(f"{model_nome} {sku}")
        if "OFF WHITE" in texto:
            v.cor = "OFF"
        else:
            for chave in (
                "LOURO", "ESCURO", "CASTANHO", "PRETO", "BRANCO", "VERDE", "PEROLA", "IMBUIA",
                "GOIABA", "AZUL", "BEGE", "MARROM", "ROSA", "CHUMBO", "CINZA", "FREIJO",
            ):
                if re.search(rf"\b{chave}\b", texto):
                    v.cor = chave
                    break

    if len(partes) > 1:
        m = re.fullmatch(r"(\d+)\s*(UNI|UND|UN|UNID|PCS|PC|PECAS|P|PLACAS)?", partes[-1])
        if m:
            v.quantidade = int(m.group(1))
    if not v.quantidade:
        t = norm(model_nome)
        m = re.search(r"(\d+)\s*(PLACAS|PECAS|PECA|PERFIS|PERFIL|UNIDADES|UNIDADE|UNID|UN|RIPAS|TIRAS)", t) or re.search(
            r"KIT\s*(COM|DE)?\s*(\d+)", t
        )
        if m:
            nums = [g for g in m.groups() if g and g.isdigit()]
            if nums:
                v.quantidade = int(nums[0])
    return v


def sugerir_material(var: Variacao, produtos: list[Produto]) -> Produto | None:
    """Melhor produto do cadastro para o material principal da variação."""
    if not var.familia:
        return None
    tokens = next((t for _p, f, t in FAMILIAS if f == var.familia), None)
    if tokens is None:
        tokens = next((t for (_f, _s), (f, t) in SUBFAMILIAS.items() if f == var.familia), ())
    cor_tokens = CORES.get(var.cor, ("", ()))[1] if var.cor else ()
    outras = TODAS_CORES - set(cor_tokens)
    melhor, melhor_score = None, -1
    for p in produtos:
        n = norm(p.nome)
        if any(t not in n for t in tokens):
            continue
        if any(t in n for t in ("EMBALAGEM", "CAIXA", "ENVELOPE")):
            continue
        score = 0
        if cor_tokens:
            achou = [t for t in cor_tokens if t in n]
            if not achou:
                continue
            score += 10 * len(achou)
        if any(o in n.split() for o in outras):
            continue
        if "EMBALAD" in n:
            score += 2
        score -= len(n) / 100  # nomes mais curtos/genéricos primeiro
        if score > melhor_score:
            melhor, melhor_score = p, score
    return melhor


# ---------------------------------------------------------------------------
# Custo de cada variação
# ---------------------------------------------------------------------------

_CACHE_PLANILHA: dict[tuple, tuple[float, PrecificacaoShopee | None]] = {}


def planilha_da_loja(loja) -> PrecificacaoShopee | None:
    """Planilha de precificação da loja (a escolhida na importação, ou a com o nome da loja)."""
    import time

    agora = time.monotonic()
    chave = (loja.id, loja.precificacao_id, loja.nome)
    hit = _CACHE_PLANILHA.get(chave)
    if hit and agora - hit[0] < 10:
        return hit[1]
    plan = None
    if loja.precificacao_id:
        plan = PrecificacaoShopee.objects.filter(pk=loja.precificacao_id).first()
    if plan is None and loja.nome:
        plan = PrecificacaoShopee.objects.filter(nome__icontains=loja.nome).order_by("-atualizado_em").first()
    _CACHE_PLANILHA[chave] = (agora, plan)
    return plan


def custo_peca_precificacao(loja, var: "Variacao") -> Decimal | None:
    """Custo de UMA peça da família (vlrUnitário da precificação), não o preço do cadastro."""
    plan = planilha_da_loja(loja)
    if plan is None or not var.familia:
        return None
    fam = norm(var.familia)
    linhas = [l for l in (plan.linhas or []) if norm(l.get("descricao")) == fam and _dec(l.get("vlrUnitario")) > 0]
    if not linhas:
        return None
    if var.quantidade:
        linhas.sort(key=lambda l: abs(int(_dec(l.get("unidade"), ZERO)) - var.quantidade))
    return _dec(linhas[0].get("vlrUnitario"))


def custo_materiais(v: ShopeeVinculoProduto) -> Decimal | None:
    linhas = list(v.materiais.all())
    if not linhas:
        return None
    peca = custo_peca_precificacao(v.loja, ler_variacao(v.sku, v.model_nome, v.item_nome))
    total = ZERO
    for l in linhas:
        preco = peca if (l.principal and peca is not None) else _dec(l.material.preco_custo)
        total += preco * _dec(l.quantidade)
    return total


# ---- Gasto ligado à precificação (recalculado quando a planilha muda) -------------

_CACHE_LIGACAO: dict[int, tuple[float, PrecificacaoShopee | None, dict]] = {}


def limpar_cache_planilhas() -> None:
    _CACHE_LIGACAO.clear()
    _CACHE_PLANILHA.clear()


def _planilha_indexada(pid: int) -> tuple[PrecificacaoShopee | None, dict]:
    """(planilha, {descrição normalizada: [(unidade, linha)]}) com cache curto."""
    import time

    agora = time.monotonic()
    hit = _CACHE_LIGACAO.get(pid)
    if hit and agora - hit[0] < 30:
        return hit[1], hit[2]
    plan = PrecificacaoShopee.objects.filter(pk=pid).first()
    idx: dict[str, list] = {}
    for l in (plan.linhas or []) if plan else []:
        d = norm(l.get("descricao"))
        if d:
            idx.setdefault(d, []).append((int(_num_plan(l.get("unidade"))), l))
    _CACHE_LIGACAO[pid] = (agora, plan, idx)
    return plan, idx


def linha_ligada(pid: int | None, descricao: str, unidade: int | None) -> dict | None:
    """Acha o item na planilha pela descrição + tamanho do kit.

    Sem o tamanho exato, usa o mais próximo da mesma descrição (gasto proporcional às peças).
    Retorna {plan, linha, exata, detalhe} ou None se a planilha/descrição não existir mais.
    """
    if not pid or not descricao:
        return None
    plan, idx = _planilha_indexada(pid)
    opcoes = idx.get(norm(descricao)) or []
    if plan is None or not opcoes:
        return None
    un = int(unidade or 0)
    for u, l in opcoes:
        if u == un:
            return {"plan": plan, "linha": l, "exata": True, "detalhe": _detalhe_linha_precificacao(l, None, plan)}
    if un <= 0:
        return None
    u, l = min(opcoes, key=lambda o: abs(o[0] - un))
    return {"plan": plan, "linha": l, "exata": False, "detalhe": _detalhe_linha_precificacao(l, un, plan)}


def ligacao_vinculo(v: ShopeeVinculoProduto) -> dict | None:
    if v.custo_origem != ShopeeVinculoProduto.ORIGEM_PRECIFICACAO or not v.precificacao_id:
        return None
    return linha_ligada(v.precificacao_id, v.precificacao_descricao, v.precificacao_unidade)


def ligar_vinculo(v: ShopeeVinculoProduto, plan: PrecificacaoShopee, descricao: str, unidade: int) -> Decimal | None:
    """Liga a variação a um item da planilha (não salva). Retorna o gasto atual ou None se não achou."""
    achou = linha_ligada(plan.id, descricao, unidade)
    if achou is None:
        return None
    custo = achou["detalhe"]["total"]
    v.precificacao = plan
    v.precificacao_descricao = str(achou["linha"].get("descricao") or descricao)[:200]
    v.precificacao_unidade = int(unidade)
    v.custo_origem = ShopeeVinculoProduto.ORIGEM_PRECIFICACAO
    v.custo_unitario = custo  # cópia de segurança, caso a linha suma da planilha
    v.custo_referencia = f"{plan.nome}: {v.precificacao_descricao} × {unidade}"[:250]
    return custo


def custo_vinculo(v: ShopeeVinculoProduto) -> tuple[Decimal | None, str]:
    """(custo por unidade vendida, origem). None = sem custo definido."""
    origem = v.custo_origem or ""
    lig = ligacao_vinculo(v)
    if lig is not None:
        return lig["detalhe"]["total"], origem
    if origem in (ShopeeVinculoProduto.ORIGEM_MANUAL, ShopeeVinculoProduto.ORIGEM_PRECIFICACAO):
        if v.custo_unitario is not None:
            return _dec(v.custo_unitario), origem
    if origem == ShopeeVinculoProduto.ORIGEM_COMPOSICAO:
        c = custo_materiais(v)
        if c is not None:
            return c, origem
    if v.custo_unitario is not None:
        return _dec(v.custo_unitario), origem or ShopeeVinculoProduto.ORIGEM_MANUAL
    if v.produto_id:
        return _dec(v.produto.preco_custo) * _dec(v.quantidade_por_venda, Decimal("1")), "produto"
    c = custo_materiais(v)
    if c is not None:
        return c, ShopeeVinculoProduto.ORIGEM_COMPOSICAO
    return None, ""


def qs_vinculos(lojas):
    return (
        ShopeeVinculoProduto.objects.filter(loja__in=lojas)
        .select_related("produto", "loja")
        .prefetch_related("materiais__material")
    )


def mapa_custos(loja) -> dict[tuple[str, str], tuple[Decimal, int | None, str, bool]]:
    """{(item_id, model_id): (custo_unit, produto_id, descrição, já inclui imposto?)} só das com custo.

    O gasto vindo da precificação já traz o imposto da planilha: a loja não desconta de novo.
    """
    out = {}
    for v in qs_vinculos([loja]):
        custo, origem = custo_vinculo(v)
        if custo is None:
            continue
        desc = v.produto.nome if v.produto_id else (v.custo_referencia or origem)
        out[(v.item_id, v.model_id or "0")] = (
            custo, v.produto_id, desc, origem == ShopeeVinculoProduto.ORIGEM_PRECIFICACAO
        )
    return out


def _ligacao_payload(v: ShopeeVinculoProduto) -> dict | None:
    if v.custo_origem != ShopeeVinculoProduto.ORIGEM_PRECIFICACAO or not v.precificacao_id:
        return None
    lig = ligacao_vinculo(v)
    plan, _idx = _planilha_indexada(v.precificacao_id)
    return {
        "id": v.precificacao_id,
        "nome": plan.nome if plan else "",
        "descricao": v.precificacao_descricao,
        "unidade": v.precificacao_unidade,
        "encontrada": lig is not None,
        "exata": bool(lig and lig["exata"]),
    }


def vinculo_payload(v: ShopeeVinculoProduto) -> dict:
    custo, origem = custo_vinculo(v)
    var = ler_variacao(v.sku, v.model_nome, v.item_nome)
    p = v.produto
    peca = custo_peca_precificacao(v.loja, var)
    return {
        "id": v.id,
        "loja_id": v.loja_id,
        "item_id": v.item_id,
        "model_id": v.model_id,
        "item_nome": v.item_nome,
        "model_nome": v.model_nome,
        "sku": v.sku,
        "produto_id": v.produto_id,
        "produto_nome": p.nome if p else "",
        "produto_custo": float(p.preco_custo or 0) if p else None,
        "quantidade_por_venda": float(v.quantidade_por_venda or 1),
        "custo": float(custo) if custo is not None else None,
        "custo_origem": origem,
        "custo_origem_salva": v.custo_origem or "",
        "custo_unitario": float(v.custo_unitario) if v.custo_unitario is not None else None,
        "custo_referencia": v.custo_referencia or "",
        "precificacao_ligada": _ligacao_payload(v),
        "custo_materiais": float(c) if (c := custo_materiais(v)) is not None else None,
        "familia": var.familia,
        "cor": var.cor,
        "cor_label": var.cor_label,
        "pecas_por_kit": var.quantidade,
        "grupo": var.grupo,
        "custo_peca_precificacao": float(peca) if peca is not None else None,
        "materiais": [
            {
                "id": l.id,
                "material_id": l.material_id,
                "material_nome": l.material.nome,
                "material_custo": float(peca if (l.principal and peca is not None) else (l.material.preco_custo or 0)),
                "quantidade": float(l.quantidade),
                "principal": l.principal,
            }
            for l in v.materiais.all()
        ],
    }


# ---------------------------------------------------------------------------
# Precificação → custos
# ---------------------------------------------------------------------------

def _num_plan(x) -> Decimal:
    """Lê um número da planilha exatamente como a tela de Precificação (parseNum):
    tira símbolos, troca a 1ª vírgula por ponto e usa o número do começo ("239.,99" → 239)."""
    if x is None or x == "":
        return ZERO
    c = re.sub(r"[^\d,.\-]", "", str(x)).replace(",", ".", 1)
    m = re.match(r"-?(\d+\.?\d*|\.\d+)", c)
    return Decimal(m.group(0)) if m else ZERO


def _r2(x: Decimal) -> Decimal:
    """Arredonda como Math.round(x * 100) / 100 da tela (meio centavo sobe)."""
    return Decimal(x).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _imposto_linha(linha: dict, precificacao: PrecificacaoShopee | None) -> Decimal:
    """Imposto da linha como na tela de Precificação: venda bruta × NF% × alíquota%."""
    if precificacao is None:
        return ZERO
    bruto = _num_plan(linha.get("vlrVendaBruto"))
    nf = _num_plan(precificacao.nf_percent) / 100
    imp = _num_plan(precificacao.imposto_percent) / 100
    if bruto <= 0 or nf <= 0 or imp <= 0:
        return ZERO
    return _r2(bruto * nf * imp)


def _detalhe_linha_precificacao(
    linha: dict, unidades: int | None = None, precificacao: PrecificacaoShopee | None = None
) -> dict:
    """Gasto total do kit igual à tela de Precificação: peças + insumos + imposto."""
    un_linha = max(1, int(_num_plan(linha.get("unidade"))))
    un = unidades if unidades is not None else un_linha
    pecas_brutas = _num_plan(linha.get("vlrUnitario")) * un
    insumos = _r2(
        sum((_num_plan(linha.get(k)) for k in ("embalagem", "etiqueta", "fita", "mo", "nfe", "outros")), ZERO)
    )
    imposto = _imposto_linha(linha, precificacao)
    if un != un_linha:  # tamanho estimado pela linha mais próxima: imposto proporcional
        imposto = _r2(imposto * un / un_linha)
    total = _r2(pecas_brutas + insumos + imposto)
    return {"pecas": total - insumos - imposto, "insumos": insumos, "imposto": imposto, "total": total}


def _custo_linha_precificacao(
    linha: dict, unidades: int | None = None, precificacao: PrecificacaoShopee | None = None
) -> Decimal:
    return _detalhe_linha_precificacao(linha, unidades, precificacao)["total"]


def achar_linha_precificacao(linhas: list[dict], var: Variacao) -> tuple[dict | None, bool]:
    """(linha, exata). Se não houver o tamanho exato, usa a linha mais próxima da família."""
    if not var.familia or not var.quantidade:
        return None, False
    fam = norm(var.familia)
    da_familia = [l for l in linhas if norm(l.get("descricao")) == fam]
    if not da_familia:
        return None, False
    for l in da_familia:
        if int(_dec(l.get("unidade"), ZERO)) == var.quantidade:
            return l, True
    perto = min(da_familia, key=lambda l: abs(int(_dec(l.get("unidade"), ZERO)) - var.quantidade))
    return perto, False


def linhas_precificacao(precificacao: PrecificacaoShopee, vinculo: ShopeeVinculoProduto | None = None) -> dict:
    """Linhas da planilha com o custo do kit (mesma conta da tela de Precificação) e a sugerida."""
    linhas = precificacao.linhas or []
    sugerida = None
    if vinculo is not None:
        var = ler_variacao(vinculo.sku, vinculo.model_nome, vinculo.item_nome)
        l, exata = achar_linha_precificacao(linhas, var)
        if l is not None:
            sugerida = {"indice": linhas.index(l), "exata": exata}
    out = []
    for i, l in enumerate(linhas):
        if not str(l.get("descricao") or "").strip():
            continue
        det = _detalhe_linha_precificacao(l, None, precificacao)
        out.append(
            {
                "indice": i,
                "descricao": str(l.get("descricao") or ""),
                "unidade": int(_dec(l.get("unidade"), ZERO)),
                "custo": float(det["total"]),
                "pecas": float(det["pecas"]),
                "insumos": float(det["insumos"]),
                "imposto": float(det["imposto"]),
                "venda": float(_dec(l.get("vlrVendaBruto"))),
            }
        )
    return {"linhas": out, "sugerida": sugerida}


def aplicar_linha_precificacao(vinculo: ShopeeVinculoProduto, precificacao: PrecificacaoShopee, indice: int) -> Decimal:
    linhas = precificacao.linhas or []
    if not (0 <= indice < len(linhas)):
        raise ValueError("Linha da precificação não encontrada.")
    l = linhas[indice]
    if not str(l.get("descricao") or "").strip():
        raise ValueError("Linha da precificação sem descrição.")
    limpar_cache_planilhas()
    custo = ligar_vinculo(vinculo, precificacao, str(l.get("descricao")), int(_num_plan(l.get("unidade"))))
    if custo is None:
        raise ValueError("Linha da precificação não encontrada.")
    return custo


def previa_importacao(loja, precificacao: PrecificacaoShopee) -> list[dict]:
    """O que acontece com cada variação da loja ao usar esta planilha.

    - já ligada a um item da precificação → continua no MESMO item (descrição + tamanho) na planilha nova;
    - não ligada → procura o item pelo SKU (família + tamanho do kit).
    """
    limpar_cache_planilhas()
    out = []
    for v in qs_vinculos([loja]):
        var = ler_variacao(v.sku, v.model_nome, v.item_nome)
        atual, origem = custo_vinculo(v)
        ligada = v.custo_origem == ShopeeVinculoProduto.ORIGEM_PRECIFICACAO and bool(v.precificacao_descricao)
        if ligada:
            desc, un = v.precificacao_descricao, int(v.precificacao_unidade or 0)
        else:
            linha, _ex = achar_linha_precificacao(precificacao.linhas or [], var)
            desc, un = (str(linha.get("descricao") or ""), var.quantidade) if linha is not None else ("", 0)
        achou = linha_ligada(precificacao.id, desc, un) if desc else None
        novo = achou["detalhe"]["total"] if achou else None
        out.append(
            {
                "vinculo_id": v.id,
                "item_nome": v.item_nome,
                "model_nome": v.model_nome,
                "sku": v.sku,
                "familia": var.familia,
                "pecas_por_kit": var.quantidade,
                "custo_atual": float(atual) if atual is not None else None,
                "origem_atual": origem,
                "ja_ligada": ligada,
                "descricao": achou["linha"].get("descricao") if achou else desc,
                "unidade": un,
                "custo_novo": float(novo) if novo is not None else None,
                "exata": bool(achou and achou["exata"]),
                "referencia": (
                    f"{precificacao.nome}: {achou['linha'].get('descricao')} × {un}"
                    + ("" if achou["exata"] else " (estimado pelo tamanho mais próximo)")
                )
                if achou
                else "",
            }
        )
    return out


def importar_precificacao(loja, precificacao: PrecificacaoShopee, *, somente_sem_custo: bool, ids=None) -> dict:
    """Usa esta planilha na loja: liga as variações aos itens dela (o gasto passa a acompanhar a planilha)."""
    from .shopee_sync import congelar_semanas_fechadas

    congelar_semanas_fechadas(loja)  # semanas fechadas ficam com o gasto da planilha antiga
    previa = previa_importacao(loja, precificacao)
    alvo = set(ids) if ids else None
    vinculos = {v.id: v for v in ShopeeVinculoProduto.objects.filter(loja=loja)}
    atualizados = 0
    for p in previa:
        if p["custo_novo"] is None:
            continue
        if alvo is not None and p["vinculo_id"] not in alvo:
            continue
        if somente_sem_custo and p["custo_atual"] is not None:
            continue
        v = vinculos[p["vinculo_id"]]
        if ligar_vinculo(v, precificacao, p["descricao"], p["unidade"]) is not None:
            v.save()
            atualizados += 1
    # a loja passa a usar esta planilha (imposto e custo das peças nos Materiais)
    loja.nf_percent = _num_plan(precificacao.nf_percent)
    loja.imposto_percent = _num_plan(precificacao.imposto_percent)
    loja.precificacao_id = precificacao.id
    loja.save(update_fields=["nf_percent", "imposto_percent", "precificacao_id", "atualizado_em"])
    limpar_cache_planilhas()
    return {
        "atualizados": atualizados,
        "sem_linha": sum(1 for p in previa if p["custo_novo"] is None),
        "estimados": sum(1 for p in previa if p["custo_novo"] is not None and not p["exata"]),
        "ligadas_em_outra": ShopeeVinculoProduto.objects.filter(
            loja=loja, custo_origem=ShopeeVinculoProduto.ORIGEM_PRECIFICACAO
        )
        .exclude(precificacao_id=precificacao.id)
        .count(),
    }


# ---------------------------------------------------------------------------
# Materiais
# ---------------------------------------------------------------------------

def grupos_materiais(lojas) -> list[dict]:
    """Variações agrupadas por família+cor, com o material principal atual e uma sugestão."""
    produtos = list(Produto.objects.filter(ativo=True).only("id", "nome", "preco_custo"))
    grupos: dict[str, dict] = {}
    for v in qs_vinculos(lojas):
        var = ler_variacao(v.sku, v.model_nome, v.item_nome)
        if not var.grupo:
            continue
        g = grupos.setdefault(
            var.grupo,
            {
                "grupo": var.grupo,
                "familia": var.familia,
                "cor": var.cor,
                "cor_label": var.cor_label,
                "variacoes": 0,
                "sem_quantidade": 0,
                "materiais": {},
            },
        )
        g["variacoes"] += 1
        if not var.quantidade:
            g["sem_quantidade"] += 1
        for l in v.materiais.all():
            if l.principal:
                g["materiais"][l.material_id] = l.material.nome
    out = []
    for g in grupos.values():
        var = Variacao(g["familia"], g["cor"], 0)
        sug = sugerir_material(var, produtos)
        mats = g.pop("materiais")
        atual_id = next(iter(mats), None) if len(mats) == 1 else None
        out.append(
            {
                **g,
                "material_id": atual_id,
                "material_nome": mats.get(atual_id, "") if atual_id else "",
                "misto": len(mats) > 1,
                "sugestao_id": sug.id if sug else None,
                "sugestao_nome": sug.nome if sug else "",
            }
        )
    out.sort(key=lambda g: (g["familia"], g["cor_label"]))
    return out


def aplicar_material_grupo(lojas, grupo: str, material: Produto) -> int:
    """Define o material principal de todas as variações do grupo: quantidade = peças do kit."""
    n = 0
    for v in qs_vinculos(lojas):
        var = ler_variacao(v.sku, v.model_nome, v.item_nome)
        if var.grupo != grupo or not var.quantidade:
            continue
        ShopeeVinculoMaterial.objects.filter(vinculo=v, principal=True).delete()
        ShopeeVinculoMaterial.objects.create(
            vinculo=v, material=material, quantidade=Decimal(var.quantidade), principal=True
        )
        n += 1
    return n


def consumo_materiais(lojas, pedidos) -> dict:
    """Soma o material gasto pelos pedidos (já filtrados por período/status).

    Ordem: materiais definidos na variação → produto vinculado × qtd/venda → leitura automática
    do SKU (família/cor/peças do kit) com o material sugerido do cadastro. Assim o relatório já
    mostra o que saiu mesmo antes de qualquer configuração.
    """
    vinculos = {(v.loja_id, v.item_id, v.model_id or "0"): v for v in qs_vinculos(lojas)}
    produtos: list[Produto] | None = None
    sugestoes: dict[str, Produto | None] = {}
    materiais: dict[str, dict] = {}
    sem_composicao: dict[tuple, dict] = {}
    kits_total = 0
    for p in pedidos:
        for it in p.itens or []:
            qtd = int(it.get("quantidade") or 0)
            if qtd <= 0:
                continue
            kits_total += qtd
            chave = (p.loja_id, str(it.get("item_id") or ""), str(it.get("model_id") or "0"))
            v = vinculos.get(chave)
            var = ler_variacao(
                it.get("sku") or (v.sku if v else ""),
                it.get("model_nome") or (v.model_nome if v else ""),
                it.get("item_nome") or (v.item_nome if v else ""),
            )
            linha = f"{var.familia} · {var.cor_label}" if var.familia and var.cor_label else var.familia
            loja_obj = v.loja if v is not None else next((l for l in lojas if l.id == p.loja_id), None)
            peca = custo_peca_precificacao(loja_obj, var) if loja_obj is not None else None
            # (material | None, por kit, automático?)
            linhas: list[tuple[Produto | None, Decimal, bool, bool]] = []  # (+ é o principal?)
            if v is not None:
                linhas = [(l.material, _dec(l.quantidade), False, l.principal) for l in v.materiais.all()]
                if not linhas and v.produto_id:
                    linhas = [(v.produto, _dec(v.quantidade_por_venda, Decimal("1")), False, True)]
            if not linhas and var.familia and var.quantidade:
                if var.grupo not in sugestoes:
                    if produtos is None:
                        produtos = list(
                            Produto.objects.filter(ativo=True).only("id", "nome", "preco_custo", "estoque_atual")
                        )
                    sugestoes[var.grupo] = sugerir_material(var, produtos)
                linhas = [(sugestoes[var.grupo], Decimal(var.quantidade), True, True)]
            if not linhas:
                s = sem_composicao.setdefault(
                    chave,
                    {
                        "vinculo_id": v.id if v else None,
                        "item_nome": it.get("item_nome") or "",
                        "model_nome": it.get("model_nome") or "",
                        "sku": it.get("sku") or "",
                        "kits": 0,
                    },
                )
                s["kits"] += qtd
                continue
            for material, por_kit, auto, principal in linhas:
                total = por_kit * qtd
                if principal and peca is not None:
                    preco_peca = peca  # custo da peça na precificação
                else:
                    preco_peca = _dec(material.preco_custo) if material else ZERO
                mkey = f"p{material.id}" if material else f"g{var.grupo}"
                m = materiais.setdefault(
                    mkey,
                    {
                        "chave": mkey,
                        "material_id": material.id if material else None,
                        "material_nome": material.nome if material else (linha or "Sem material"),
                        "linhas": set(),
                        "grupo": var.grupo,
                        "automatico": False,
                        "custo": ZERO,
                        "estoque_atual": int(material.estoque_atual or 0) if material else None,
                        "quantidade": ZERO,
                        "kits": 0,
                        "detalhes": {},
                    },
                )
                m["automatico"] = m["automatico"] or auto
                if linha:
                    m["linhas"].add(linha)
                m["quantidade"] += total
                m["custo"] += total * preco_peca
                m["kits"] += qtd
                d = m["detalhes"].setdefault(
                    (chave, float(por_kit)),
                    {
                        "item_nome": (it.get("item_nome") or "").strip(),
                        "model_nome": (it.get("model_nome") or "").strip(),
                        "sku": it.get("sku") or "",
                        "por_kit": float(por_kit),
                        "kits": 0,
                        "quantidade": 0.0,
                    },
                )
                d["kits"] += qtd
                d["quantidade"] += float(total)
    lista = []
    for m in materiais.values():
        qtd = m["quantidade"]
        lista.append(
            {
                **{k: v for k, v in m.items() if k not in ("detalhes", "quantidade", "linhas", "custo")},
                "linha": " / ".join(sorted(m["linhas"])),
                "quantidade": float(qtd),
                "custo_unitario": float(m["custo"] / qtd) if qtd else 0.0,
                "custo_total": float(m["custo"]),
                "detalhes": sorted(m["detalhes"].values(), key=lambda d: -d["quantidade"]),
            }
        )
    lista.sort(key=lambda m: -m["quantidade"])
    return {
        "materiais": lista,
        "kits_vendidos": kits_total,
        "pecas_total": float(sum((m["quantidade"] for m in materiais.values()), ZERO)),
        "custo_total": sum(m["custo_total"] for m in lista),
        "automaticos": sum(1 for m in lista if m["automatico"]),
        "sem_composicao": sorted(sem_composicao.values(), key=lambda s: -s["kits"]),
    }


# ---------------------------------------------------------------------------
# Conferência: o que a precificação previa × o que a Shopee repassou
# ---------------------------------------------------------------------------

# Mesmas faixas da tela de Precificação (data/shopeeComissao.ts): (min, max, %, fixo)
FAIXAS_SHOPEE = [
    (Decimal("0"), Decimal("79.99"), Decimal("0.20"), Decimal("4")),
    (Decimal("80"), Decimal("99.99"), Decimal("0.14"), Decimal("16")),
    (Decimal("100"), Decimal("199.99"), Decimal("0.14"), Decimal("20")),
    (Decimal("200"), Decimal("499.99"), Decimal("0.14"), Decimal("26")),
    (Decimal("500"), Decimal("999999999"), Decimal("0.14"), Decimal("26")),
]
FAIXAS_LABEL = ["Até R$ 79,99", "R$ 80 a 99,99", "R$ 100 a 199,99", "R$ 200 a 499,99", "Acima de R$ 500"]


def _faixa(preco: Decimal) -> int:
    for i, (mn, mx, _p, _f) in enumerate(FAIXAS_SHOPEE):
        if mn <= preco <= mx:
            return i
    # centavos entre faixas (ex.: 79,995) caem na de cima
    return next((i for i, (mn, *_r) in enumerate(FAIXAS_SHOPEE) if preco < mn), len(FAIXAS_SHOPEE) - 1)


def comissao_planilha(preco: Decimal) -> Decimal:
    """Comissão que a tela de Precificação desconta: fixo + % sobre (preço − fixo)."""
    if preco <= 0:
        return ZERO
    _mn, _mx, pct, fixo = FAIXAS_SHOPEE[_faixa(preco)]
    return (fixo + max(ZERO, preco - fixo) * pct).quantize(Decimal("0.01"))


def conferencia_precificacao(loja, precificacao: PrecificacaoShopee, pedidos) -> dict:
    """Compara, kit a kit, o valor que a precificação diz que volta com o repasse real da Shopee.

    A diferença é separada em: preço praticado ≠ planilha, taxas da Shopee acima da tabela,
    cupom pago pela loja, comissão de afiliados e frete/outros (o que sobrar).
    Cupons e moedas da Shopee são pagos pela Shopee e não saem do repasse (só informativo).
    """
    linhas_plan = precificacao.linhas or []
    por_linha: dict[int, dict] = {}
    faixas: dict[int, dict] = {}
    sem_linha: dict[str, dict] = {}
    tot = {k: ZERO for k in ("previsto", "real", "preco", "taxas", "cupom_loja", "afiliados", "frete_outros",
                             "cupom_shopee", "moedas", "taxa_real", "taxa_tabela")}
    pedidos_n = 0
    for p in pedidos:
        d = p.repasse_detalhe or {}
        if p.repasse is None or not d:
            continue
        itens = [it for it in (p.itens or []) if int(it.get("quantidade") or 0) > 0]
        venda_itens = sum((_dec(it.get("preco_unitario")) * int(it["quantidade"]) for it in itens), ZERO)
        if not itens or venda_itens <= 0:
            continue
        pedidos_n += 1
        taxas_pedido = _dec(d.get("commission_fee")) + _dec(d.get("service_fee")) + _dec(d.get("seller_transaction_fee"))
        cupom_loja = _dec(d.get("voucher_from_seller"))
        afiliados = _dec(d.get("order_ams_commission_fee"))
        tot["cupom_shopee"] += _dec(d.get("voucher_from_shopee"))
        tot["moedas"] += _dec(d.get("coins"))
        for it in itens:
            q = int(it["quantidade"])
            preco = _dec(it.get("preco_unitario"))
            share = preco * q / venda_itens
            real = _dec(p.repasse) * share
            taxas_reais = taxas_pedido * share
            com_tabela = comissao_planilha(preco) * q

            fx = faixas.setdefault(_faixa(preco), {"venda": ZERO, "real": ZERO, "tabela": ZERO, "kits": 0})
            fx["venda"] += preco * q
            fx["real"] += taxas_reais
            fx["tabela"] += com_tabela
            fx["kits"] += q
            tot["taxa_real"] += taxas_reais
            tot["taxa_tabela"] += com_tabela

            var = ler_variacao(it.get("sku") or "", it.get("model_nome") or "", it.get("item_nome") or "")
            linha, exata = achar_linha_precificacao(linhas_plan, var)
            vb = _dec(linha.get("vlrVendaBruto")) if (linha and exata) else ZERO
            if vb <= 0:
                s = sem_linha.setdefault(it.get("sku") or it.get("model_nome") or "?", {"sku": it.get("sku") or "", "nome": it.get("model_nome") or "", "kits": 0})
                s["kits"] += q
                continue
            previsto = (vb - comissao_planilha(vb)) * q
            efeito_preco = (preco - comissao_planilha(preco)) * q - previsto
            efeito_taxas = com_tabela - taxas_reais
            ef_cupom = -cupom_loja * share
            ef_afil = -afiliados * share
            frete = real - (previsto + efeito_preco + efeito_taxas + ef_cupom + ef_afil)

            idx = linhas_plan.index(linha)
            r = por_linha.setdefault(
                idx,
                {
                    "descricao": str(linha.get("descricao") or ""),
                    "unidade": int(_dec(linha.get("unidade"), ZERO)),
                    "preco_planilha": float(vb),
                    "previsto_kit": float(vb - comissao_planilha(vb)),
                    "kits": 0,
                    "pedidos": 0,
                    "venda": ZERO,
                    "previsto": ZERO,
                    "real": ZERO,
                    "preco": ZERO,
                    "taxas": ZERO,
                    "cupom_loja": ZERO,
                    "afiliados": ZERO,
                    "frete_outros": ZERO,
                },
            )
            r["kits"] += q
            r["pedidos"] += 1
            r["venda"] += preco * q
            for k, v in (("previsto", previsto), ("real", real), ("preco", efeito_preco), ("taxas", efeito_taxas),
                         ("cupom_loja", ef_cupom), ("afiliados", ef_afil), ("frete_outros", frete)):
                r[k] += v
                tot[k] += v

    def f(x):
        return float(Decimal(x).quantize(Decimal("0.01")))

    linhas_out = []
    for r in por_linha.values():
        k = r["kits"]
        linhas_out.append(
            {
                **{c: r[c] for c in ("descricao", "unidade", "preco_planilha", "previsto_kit", "kits", "pedidos")},
                "preco_medio": f(r["venda"] / k),
                "real_kit": f(r["real"] / k),
                "diferenca_kit": f((r["real"] - r["previsto"]) / k),
                **{c: f(r[c]) for c in ("previsto", "real", "preco", "taxas", "cupom_loja", "afiliados", "frete_outros")},
                "diferenca": f(r["real"] - r["previsto"]),
            }
        )
    linhas_out.sort(key=lambda x: x["diferenca"])
    faixas_out = [
        {
            "faixa": FAIXAS_LABEL[i],
            "kits": fx["kits"],
            "taxa_real_pct": f(fx["real"] / fx["venda"] * 100) if fx["venda"] else 0,
            "taxa_tabela_pct": f(fx["tabela"] / fx["venda"] * 100) if fx["venda"] else 0,
            "a_mais": f(fx["real"] - fx["tabela"]),
        }
        for i, fx in sorted(faixas.items())
    ]
    return {
        "precificacao_id": precificacao.id,
        "precificacao_nome": precificacao.nome,
        "pedidos": pedidos_n,
        "linhas": linhas_out,
        "faixas": faixas_out,
        "totais": {**{k: f(v) for k, v in tot.items()}, "diferenca": f(tot["real"] - tot["previsto"])},
        "sem_linha": sorted(sem_linha.values(), key=lambda s: -s["kits"])[:20],
    }
