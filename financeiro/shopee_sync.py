"""
Sincronização de pedidos Shopee e cálculo de lucro.

Fluxo:
  1. garantir_token(loja)          → renova access_token se estiver a expirar
  2. sincronizar_pedidos(loja, ...) → get_order_list (janelas de 15 dias)
                                      → get_order_detail (lotes de 50)
                                      → get_escrow_detail(_batch) (repasse e taxas reais)
  3. resumo_lucro / pedidos_payload → lê da base local + custo dos produtos vinculados
"""
from __future__ import annotations

from datetime import date, datetime, time as dtime, timedelta, timezone as dt_tz
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo

from django.db import transaction
from django.utils import timezone

from .models import ShopeeAdsDia, ShopeeLoja, ShopeePedido, ShopeeVinculoProduto
from . import shopee_client as sc
from . import shopee_custos

TZ_BR = ZoneInfo("America/Sao_Paulo")
JANELA_MAX_DIAS = 15  # limite da Shopee em get_order_list
LOTE = 50
MAX_ESCROW_INDIVIDUAL = 40  # se o batch falhar, no máximo isto por chamada

STATUS_IGNORADOS_LUCRO = {"UNPAID", "CANCELLED", "IN_CANCEL"}
STATUS_SEM_ESCROW = {"UNPAID", "CANCELLED"}

STATUS_LABEL = {
    "UNPAID": "Não pago",
    "READY_TO_SHIP": "A enviar",
    "PROCESSED": "Processado",
    "RETRY_SHIP": "Reenvio",
    "SHIPPED": "Enviado",
    "TO_CONFIRM_RECEIVE": "Entregue (a confirmar)",
    "COMPLETED": "Concluído",
    "IN_CANCEL": "Em cancelamento",
    "CANCELLED": "Cancelado",
    "TO_RETURN": "Devolução",
    "INVOICE_PENDING": "Nota fiscal pendente",
}


def hoje_br() -> date:
    return timezone.now().astimezone(TZ_BR).date()


def _dec(x, default=Decimal("0")) -> Decimal:
    if x is None or x == "":
        return default
    try:
        return Decimal(str(x))
    except (InvalidOperation, ValueError, TypeError):
        return default


def _ts_to_dt(ts):
    try:
        ts = int(ts)
    except (TypeError, ValueError):
        return None
    if ts <= 0:
        return None
    return datetime.fromtimestamp(ts, tz=dt_tz.utc)


def inicio_dia_br(d: date) -> datetime:
    return datetime.combine(d, dtime.min, tzinfo=TZ_BR)


def fim_dia_br(d: date) -> datetime:
    return datetime.combine(d, dtime.max, tzinfo=TZ_BR)


# ---------------------------------------------------------------------------
# Token
# ---------------------------------------------------------------------------

def _salvar_tokens(loja: ShopeeLoja, payload: dict):
    access = str(payload.get("access_token") or "").strip()
    refresh = str(payload.get("refresh_token") or "").strip()
    if not access:
        raise sc.ShopeeApiError("Shopee não devolveu access_token ao renovar.", payload=payload)
    try:
        expire_in = int(payload.get("expire_in") or payload.get("expires_in") or 14400)
    except (TypeError, ValueError):
        expire_in = 14400
    loja.access_token = access
    if refresh:
        loja.refresh_token = refresh
    loja.token_expires_at = timezone.now() + timedelta(seconds=max(60, expire_in - 60))
    loja.conectado = True
    loja.save(update_fields=["access_token", "refresh_token", "token_expires_at", "conectado", "atualizado_em"])


def renovar_token(loja: ShopeeLoja):
    if not (loja.refresh_token or "").strip():
        raise sc.ShopeeApiError("Loja sem refresh_token. Clique em Reconectar.")
    try:
        payload = sc.refresh_access_token(
            partner_id=loja.partner_id,
            partner_key=loja.partner_key,
            refresh_token=loja.refresh_token,
            shop_id=loja.shop_id or None,
            ambiente=loja.ambiente or "producao",
        )
    except sc.ShopeeApiError as e:
        # refresh_token expirado (30 dias) → precisa autorizar de novo
        loja.conectado = False
        loja.save(update_fields=["conectado", "atualizado_em"])
        raise sc.ShopeeApiError(
            f"Não foi possível renovar o acesso ({e}). Clique em Reconectar na aba Conexão API.",
            payload=e.payload,
        ) from e
    _salvar_tokens(loja, payload)


def garantir_token(loja: ShopeeLoja):
    if not (loja.shop_id or "").strip() or not (loja.access_token or "").strip():
        raise sc.ShopeeApiError("Loja ainda não autorizada. Clique em Conectar Loja.")
    exp = loja.token_expires_at
    if exp is None or exp <= timezone.now() + timedelta(minutes=5):
        renovar_token(loja)


def chamar(loja: ShopeeLoja, path: str, *, params=None, body=None, method="GET") -> dict:
    """Shop API com renovação automática do token (uma tentativa extra)."""
    garantir_token(loja)
    kwargs = dict(
        partner_id=loja.partner_id,
        partner_key=loja.partner_key,
        shop_id=loja.shop_id,
        path=path,
        ambiente=loja.ambiente or "producao",
        params=params,
        body=body,
        method=method,
    )
    try:
        return sc.shop_request(access_token=loja.access_token, **kwargs)
    except sc.ShopeeApiError as e:
        if not sc.erro_de_token(e):
            raise
        renovar_token(loja)
        return sc.shop_request(access_token=loja.access_token, **kwargs)


# ---------------------------------------------------------------------------
# Sincronização
# ---------------------------------------------------------------------------

def _listar_order_sn(loja: ShopeeLoja, inicio: datetime, fim: datetime) -> list[str]:
    sns: list[str] = []
    t0 = int(inicio.timestamp())
    t_end = int(fim.timestamp())
    janela = JANELA_MAX_DIAS * 86400 - 1
    while t0 <= t_end:
        t1 = min(t0 + janela, t_end)
        cursor = ""
        for _ in range(500):  # proteção contra loop infinito
            data = chamar(
                loja,
                sc.PATH_ORDER_LIST,
                params={
                    "time_range_field": "create_time",
                    "time_from": t0,
                    "time_to": t1,
                    "page_size": 100,
                    "cursor": cursor,
                    "response_optional_fields": "order_status",
                },
            )
            resp = data.get("response") or {}
            for o in resp.get("order_list") or []:
                sn = str(o.get("order_sn") or "").strip()
                if sn:
                    sns.append(sn)
            if not resp.get("more"):
                break
            cursor = str(resp.get("next_cursor") or "")
            if not cursor:
                break
        t0 = t1 + 1
    # remove duplicados mantendo ordem
    vistos = set()
    return [s for s in sns if not (s in vistos or vistos.add(s))]


def _itens_do_detalhe(order: dict) -> tuple[list[dict], Decimal]:
    itens = []
    receita = Decimal("0")
    for it in order.get("item_list") or []:
        qtd = int(it.get("model_quantity_purchased") or it.get("quantity") or 0)
        preco = _dec(it.get("model_discounted_price"))
        if preco <= 0:
            preco = _dec(it.get("model_original_price"))
        receita += preco * qtd
        img = ""
        info = it.get("image_info") or {}
        if isinstance(info, dict):
            img = str(info.get("image_url") or "")
        itens.append(
            {
                "item_id": str(it.get("item_id") or ""),
                "model_id": str(it.get("model_id") or "0"),
                "item_nome": str(it.get("item_name") or ""),
                "model_nome": str(it.get("model_name") or ""),
                "sku": str(it.get("model_sku") or it.get("item_sku") or ""),
                "quantidade": qtd,
                "preco_unitario": float(preco),
                "preco_original": float(_dec(it.get("model_original_price"))),
                "imagem": img,
            }
        )
    return itens, receita


def _buscar_detalhes(loja: ShopeeLoja, sns: list[str]) -> list[dict]:
    out = []
    for i in range(0, len(sns), LOTE):
        lote = sns[i : i + LOTE]
        data = chamar(
            loja,
            sc.PATH_ORDER_DETAIL,
            params={
                "order_sn_list": ",".join(lote),
                "response_optional_fields": sc.ORDER_DETAIL_FIELDS,
            },
        )
        out.extend((data.get("response") or {}).get("order_list") or [])
    return out


def _extrair_escrow_batch(data: dict) -> dict[str, dict]:
    """Aceita as variações de formato do get_escrow_detail_batch."""
    resp = data.get("response")
    if isinstance(resp, dict):
        lista = resp.get("order_income_list") or resp.get("escrow_detail_list") or resp.get("list") or []
    elif isinstance(resp, list):
        lista = resp
    else:
        lista = []
    out = {}
    for entry in lista:
        if not isinstance(entry, dict):
            continue
        det = entry.get("escrow_detail") if isinstance(entry.get("escrow_detail"), dict) else entry
        sn = str(det.get("order_sn") or entry.get("order_sn") or "").strip()
        income = det.get("order_income")
        if sn and isinstance(income, dict):
            out[sn] = income
    return out


def _buscar_escrows(loja: ShopeeLoja, sns: list[str]) -> tuple[dict[str, dict], int]:
    """Devolve {order_sn: order_income} e quantos ficaram pendentes."""
    resultado: dict[str, dict] = {}
    batch_ok = True
    for i in range(0, len(sns), LOTE):
        lote = sns[i : i + LOTE]
        try:
            data = chamar(
                loja,
                sc.PATH_ESCROW_DETAIL_BATCH,
                method="POST",
                body={"order_sn_list": lote},
            )
            resultado.update(_extrair_escrow_batch(data))
        except sc.ShopeeApiError as e:
            if sc.erro_de_token(e):
                raise
            batch_ok = False
            break
    faltam = [s for s in sns if s not in resultado]
    if faltam and not batch_ok:
        for sn in faltam[:MAX_ESCROW_INDIVIDUAL]:
            try:
                data = chamar(loja, sc.PATH_ESCROW_DETAIL, params={"order_sn": sn})
                income = (data.get("response") or {}).get("order_income")
                if isinstance(income, dict):
                    resultado[sn] = income
            except sc.ShopeeApiError as e:
                if sc.erro_de_token(e):
                    raise
                continue
    pendentes = len([s for s in sns if s not in resultado])
    return resultado, pendentes


def _aplicar_escrow(pedido: ShopeePedido, income: dict):
    pedido.comissao = _dec(income.get("commission_fee"))
    pedido.taxa_servico = _dec(income.get("service_fee"))
    pedido.taxa_transacao = _dec(income.get("seller_transaction_fee"))
    pedido.taxa_afiliados = _dec(income.get("order_ams_commission_fee"))
    if income.get("escrow_amount") is not None:
        pedido.repasse = _dec(income.get("escrow_amount"))
    # Extrato completo (sem os itens e sem campos vazios/zerados) para o "pente fino" das taxas
    pedido.repasse_detalhe = {
        k: v for k, v in income.items() if k != "items" and v not in (None, "", 0, 0.0, [], {})
    }
    pedido.repasse_detalhe.setdefault("escrow_amount", income.get("escrow_amount"))


def sincronizar_pedidos(loja: ShopeeLoja, data_inicio: date, data_fim: date) -> dict:
    """Importa/atualiza pedidos criados entre data_inicio e data_fim (datas BR)."""
    inicio = inicio_dia_br(data_inicio)
    fim = min(fim_dia_br(data_fim), timezone.now())
    if fim < inicio:
        return {"pedidos_encontrados": 0, "novos": 0, "atualizados": 0, "repasses": 0, "repasses_pendentes": 0}

    sns = _listar_order_sn(loja, inicio, fim)
    detalhes = _buscar_detalhes(loja, sns) if sns else []

    # 1) Rede primeiro (fora da transação, para não travar o SQLite esperando a Shopee)
    ja_finais = set(
        ShopeePedido.objects.filter(loja=loja, order_sn__in=sns, status="COMPLETED")
        .exclude(repasse=None)
        .filter(repasse_detalhe__has_key="net_service_fee_info_list")  # extrato completo já guardado
        .values_list("order_sn", flat=True)
    )
    precisa_escrow = [
        str(o.get("order_sn") or "")
        for o in detalhes
        if str(o.get("order_status") or "") not in STATUS_SEM_ESCROW
        and str(o.get("order_sn") or "") not in ja_finais  # repasse de concluído não muda
    ]
    escrows, pendentes = _buscar_escrows(loja, precisa_escrow) if precisa_escrow else ({}, 0)

    ads_dias, ads_erro = 0, ""
    try:
        ads_dias = sincronizar_ads(loja, data_inicio, min(data_fim, hoje_br()))
    except sc.ShopeeApiError as e:
        if sc.erro_de_token(e):
            raise
        ads_erro = str(e)

    # 2) Gravação numa transação só (rápido no SQLite)
    with transaction.atomic():
        novos, atualizados = _gravar_pedidos(loja, sns, detalhes, escrows)

    return {
        "pedidos_encontrados": len(sns),
        "novos": novos,
        "atualizados": atualizados,
        "repasses": len(escrows),
        "repasses_pendentes": pendentes,
        "ads_dias": ads_dias,
        "ads_erro": ads_erro,
    }


def _gravar_pedidos(loja, sns, detalhes, escrows) -> tuple[int, int]:
    existentes = {p.order_sn: p for p in ShopeePedido.objects.filter(loja=loja, order_sn__in=sns)}
    novos = atualizados = 0
    vistos: dict[tuple[str, str], dict] = {}
    for o in detalhes:
        sn = str(o.get("order_sn") or "").strip()
        if not sn:
            continue
        p = existentes.get(sn)
        if p is None:
            p = ShopeePedido(loja=loja, order_sn=sn)
            novos += 1
        else:
            atualizados += 1
        itens, receita = _itens_do_detalhe(o)
        p.status = str(o.get("order_status") or "")
        p.criado_em_shopee = _ts_to_dt(o.get("create_time"))
        p.atualizado_em_shopee = _ts_to_dt(o.get("update_time"))
        p.pago_em = _ts_to_dt(o.get("pay_time"))
        p.enviar_ate = _ts_to_dt(o.get("ship_by_date"))
        p.coletado_em = _ts_to_dt(o.get("pickup_done_time"))
        p.comprador = str(o.get("buyer_username") or "")[:200]
        p.transportadora = str(o.get("shipping_carrier") or "")[:200]
        p.metodo_pagamento = str(o.get("payment_method") or "")[:100]
        p.total_pago_comprador = _dec(o.get("total_amount"))
        p.receita_produtos = receita
        p.itens = itens
        income = escrows.get(sn)
        if income is not None:
            _aplicar_escrow(p, income)
        p.save()
        for it in itens:
            if it.get("item_id"):
                vistos[(it["item_id"], it.get("model_id") or "0")] = it
    _registrar_vinculos(loja, list(vistos.values()))
    return novos, atualizados


def sincronizar_ads(loja: ShopeeLoja, data_inicio: date, data_fim: date) -> int:
    """Gasto diário de Ads (todas as campanhas CPC da loja)."""
    if data_fim < data_inicio:
        return 0
    n = 0
    ini = data_inicio
    while ini <= data_fim:
        fim = min(ini + timedelta(days=JANELA_MAX_DIAS - 1), data_fim)
        data = chamar(
            loja,
            sc.PATH_ADS_DAILY,
            params={"start_date": ini.strftime("%d-%m-%Y"), "end_date": fim.strftime("%d-%m-%Y")},
        )
        resp = data.get("response") or []
        if isinstance(resp, dict):
            resp = resp.get("list") or resp.get("data") or []
        for d in resp:
            try:
                dia = datetime.strptime(str(d.get("date") or ""), "%d-%m-%Y").date()
            except ValueError:
                continue
            ShopeeAdsDia.objects.update_or_create(
                loja=loja,
                data=dia,
                defaults={
                    "gasto": _dec(d.get("expense")),
                    "impressoes": int(d.get("impression") or 0),
                    "cliques": int(d.get("clicks") or 0),
                    "pedidos": int(d.get("broad_order") or d.get("direct_order") or 0),
                    "gmv": _dec(d.get("broad_gmv") or d.get("direct_gmv")),
                },
            )
            n += 1
        ini = fim + timedelta(days=1)
    return n


def _registrar_vinculos(loja: ShopeeLoja, itens: list[dict]):
    """Cria (sem produto) as variações vistas nos pedidos, para o usuário vincular."""
    for it in itens:
        if not it.get("item_id"):
            continue
        obj, created = ShopeeVinculoProduto.objects.get_or_create(
            loja=loja,
            item_id=it["item_id"],
            model_id=it.get("model_id") or "0",
            defaults={
                "item_nome": (it.get("item_nome") or "")[:300],
                "model_nome": (it.get("model_nome") or "")[:300],
                "sku": (it.get("sku") or "")[:120],
            },
        )
        if not created:
            mudou = False
            for campo, limite in (("item_nome", 300), ("model_nome", 300), ("sku", 120)):
                novo = (it.get(campo) or "")[:limite]
                if novo and getattr(obj, campo) != novo:
                    setattr(obj, campo, novo)
                    mudou = True
            if mudou:
                obj.save()


# ---------------------------------------------------------------------------
# Lucro
# ---------------------------------------------------------------------------

def _mapa_custos(loja: ShopeeLoja):
    return shopee_custos.mapa_custos(loja)


def taxa_imposto(loja: ShopeeLoja) -> Decimal:
    """Fração da receita paga de imposto (nf% × imposto%)."""
    return _dec(getattr(loja, "nf_percent", 0)) / 100 * _dec(getattr(loja, "imposto_percent", 0)) / 100


def taxa_media_shopee(loja: ShopeeLoja) -> Decimal:
    """% médio que a Shopee fica (taxas + ajustes) nos pedidos com repasse — para estimar os pendentes."""
    rec = desc = Decimal("0")
    for p in (
        ShopeePedido.objects.filter(loja=loja)
        .exclude(repasse=None)
        .exclude(status__in=STATUS_IGNORADOS_LUCRO)
        .order_by("-criado_em_shopee")[:300]
    ):
        r = _dec(p.receita_produtos)
        if r <= 0:
            continue
        rec += r
        desc += r - _dec(p.repasse)
    if rec <= 0:
        return Decimal("0.30")
    return max(Decimal("0"), min(Decimal("0.8"), desc / rec))


# ---------------------------------------------------------------------------
# Semanas fechadas: o gasto de cada pedido fica salvo
# ---------------------------------------------------------------------------

def _chave_item(it: dict) -> str:
    return f"{it.get('item_id') or ''}:{it.get('model_id') or '0'}"


def inicio_semana_atual():
    return inicio_dia_br(semana_br(hoje_br())[0])


def congelar_semanas_fechadas(loja: ShopeeLoja) -> int:
    """Salva no pedido o gasto atual de cada item, para pedidos de semanas que já fecharam.

    Só grava o que ainda não foi salvo; itens sem gasto ficam abertos até você definir o gasto.
    Deve rodar ANTES de qualquer mudança de gasto (precificação, lápis, troca de planilha, imposto).
    """
    qs = ShopeePedido.objects.filter(
        loja=loja, custos_congelados_ok=False, criado_em_shopee__lt=inicio_semana_atual()
    ).only("id", "itens", "custos_congelados", "custos_congelados_ok")
    pendentes = list(qs)
    if not pendentes:
        return 0
    custos = _mapa_custos(loja)
    imposto = taxa_imposto(loja)
    mudados = []
    for p in pendentes:
        cg = dict(p.custos_congelados or {})
        antes = dict(cg)
        cg.setdefault("_imp", str(imposto))
        completo = True
        for it in p.itens or []:
            k = _chave_item(it)
            if k in cg:
                continue
            info = custos.get((str(it.get("item_id") or ""), str(it.get("model_id") or "0")))
            if info is None:
                completo = False
                continue
            cg[k] = {"c": str(info[0]), "i": bool(len(info) > 3 and info[3])}
        if cg != antes or completo:
            p.custos_congelados = cg
            p.custos_congelados_ok = completo
            mudados.append(p)
    ShopeePedido.objects.bulk_update(mudados, ["custos_congelados", "custos_congelados_ok"], batch_size=500)
    return len(mudados)


def congelar_todas_as_lojas() -> None:
    for loja in ShopeeLoja.objects.all():
        congelar_semanas_fechadas(loja)


def reabrir_custos(loja: ShopeeLoja, data_inicio: date, data_fim: date) -> int:
    """Apaga o gasto salvo do período e salva de novo com os gastos de hoje."""
    n = _qs_periodo(loja, data_inicio, data_fim).update(custos_congelados={}, custos_congelados_ok=False)
    congelar_semanas_fechadas(loja)
    return n


def _custo_item(p: ShopeePedido, it: dict, custos: dict):
    """(custo unitário | None, já inclui imposto?, veio do salvo?)"""
    fz = (p.custos_congelados or {}).get(_chave_item(it))
    if fz:
        return _dec(fz.get("c")), bool(fz.get("i")), True
    info = custos.get((str(it.get("item_id") or ""), str(it.get("model_id") or "0")))
    if info is None:
        return None, False, False
    return info[0], bool(len(info) > 3 and info[3]), False


def _imposto_pedido(p: ShopeePedido, imposto: Decimal) -> Decimal:
    cg = p.custos_congelados or {}
    return _dec(cg["_imp"]) if "_imp" in cg else imposto


def calcular_pedido(p: ShopeePedido, custos: dict, imposto: Decimal = Decimal("0"), taxa_est: Decimal = Decimal("0")) -> dict:
    receita = _dec(p.receita_produtos)
    taxas = _dec(p.comissao) + _dec(p.taxa_servico) + _dec(p.taxa_transacao) + _dec(p.taxa_afiliados)
    custo = Decimal("0")
    itens_sem_custo = 0
    itens_out = []
    qtd_total = 0
    rec_total = rec_com_imposto = Decimal("0")
    qtd_com_imposto = 0
    for it in p.itens or []:
        qtd = int(it.get("quantidade") or 0)
        qtd_total += qtd
        chave = (str(it.get("item_id") or ""), str(it.get("model_id") or "0"))
        info = custos.get(chave)
        rec_it = _dec(it.get("preco_unitario")) * qtd
        rec_total += rec_it
        custo_unit, inclui_imp, _salvo = _custo_item(p, it, custos)
        if custo_unit is not None:
            custo += custo_unit * qtd
            if inclui_imp:
                rec_com_imposto += rec_it
                qtd_com_imposto += qtd
        if custo_unit is None:
            itens_sem_custo += 1
        itens_out.append(
            {
                **it,
                "custo_unitario": float(custo_unit) if custo_unit is not None else None,
                "produto_id": info[1] if info else None,
                "produto_nome": info[2] if info else "",
            }
        )
    tem_repasse = p.repasse is not None
    if tem_repasse:
        repasse = _dec(p.repasse)
        outros = receita - taxas - repasse  # cupons do vendedor, frete, ajustes
    else:
        # Shopee ainda não informou: estima pelo % médio que a loja paga
        taxas = (receita * taxa_est).quantize(Decimal("0.01"))
        repasse = receita - taxas
        outros = Decimal("0")
    # o gasto vindo da precificação já inclui o imposto: só tributa a parte restante
    if rec_total > 0:
        base_imposto = receita * (1 - rec_com_imposto / rec_total)
    elif qtd_total > 0:
        base_imposto = receita * (1 - Decimal(qtd_com_imposto) / qtd_total)
    else:
        base_imposto = receita
    imp = (base_imposto * _imposto_pedido(p, imposto)).quantize(Decimal("0.01"))
    lucro = repasse - custo - imp
    return {
        "receita": receita,
        "taxas": taxas,
        "outros": outros,
        "repasse": repasse,
        "custo": custo,
        "imposto": imp,
        "lucro": lucro,
        "tem_repasse": tem_repasse,
        "itens_sem_custo": itens_sem_custo,
        "custo_salvo": bool(p.custos_congelados),
        "quantidade": qtd_total,
        "itens": itens_out,
    }


def _qs_periodo(loja: ShopeeLoja, data_inicio: date, data_fim: date):
    return ShopeePedido.objects.filter(
        loja=loja,
        criado_em_shopee__gte=inicio_dia_br(data_inicio),
        criado_em_shopee__lte=fim_dia_br(data_fim),
    )


def resumo_lucro(loja: ShopeeLoja, data_inicio: date, data_fim: date) -> dict:
    congelar_semanas_fechadas(loja)
    custos = _mapa_custos(loja)
    imposto = taxa_imposto(loja)
    taxa_est = taxa_media_shopee(loja)
    tot = {k: Decimal("0") for k in ("receita", "taxas", "outros", "repasse", "custo", "imposto", "lucro")}
    pedidos = itens = sem_repasse = sem_custo = cancelados = 0
    por_dia: dict[str, dict] = {}
    for p in _qs_periodo(loja, data_inicio, data_fim):
        if p.status in STATUS_IGNORADOS_LUCRO:
            if p.status != "UNPAID":
                cancelados += 1
            continue
        c = calcular_pedido(p, custos, imposto, taxa_est)
        for k in tot:
            tot[k] += c[k]
        pedidos += 1
        itens += c["quantidade"]
        if not c["tem_repasse"]:
            sem_repasse += 1
        if c["itens_sem_custo"]:
            sem_custo += 1
        dia = p.criado_em_shopee.astimezone(TZ_BR).date().isoformat() if p.criado_em_shopee else ""
        d = por_dia.setdefault(dia, {"data": dia, "receita": 0.0, "lucro": 0.0, "ads": 0.0, "pedidos": 0})
        d["receita"] += float(c["receita"])
        d["lucro"] += float(c["lucro"])
        d["pedidos"] += 1
    ads_total = Decimal("0")
    ads_gmv = Decimal("0")
    for a in ShopeeAdsDia.objects.filter(loja=loja, data__gte=data_inicio, data__lte=data_fim):
        ads_total += _dec(a.gasto)
        ads_gmv += _dec(a.gmv)
        dia = a.data.isoformat()
        d = por_dia.setdefault(dia, {"data": dia, "receita": 0.0, "lucro": 0.0, "ads": 0.0, "pedidos": 0})
        d["ads"] += float(a.gasto)
    for d in por_dia.values():
        d["lucro"] -= d["ads"]  # lucro do dia já com Ads
    ultima = (
        ShopeePedido.objects.filter(loja=loja).order_by("-sincronizado_em").values_list("sincronizado_em", flat=True).first()
    )
    lucro_final = tot["lucro"] - ads_total
    return {
        "receita_bruta": float(tot["receita"]),
        "comissao_shopee": float(tot["taxas"]),
        "taxas_logistica": float(tot["outros"]),
        "repasse": float(tot["repasse"]),
        "custo_produtos": float(tot["custo"]),
        "imposto": float(tot["imposto"]),
        "imposto_percentual": float(imposto * 100),
        "ads": float(ads_total),
        "ads_roas": float(ads_gmv / ads_total) if ads_total > 0 else None,
        "lucro_antes_ads": float(tot["lucro"]),
        "lucro_liquido": float(lucro_final),
        "pedidos": pedidos,
        "itens_vendidos": itens,
        "pedidos_sem_repasse": sem_repasse,
        "pedidos_sem_custo": sem_custo,
        "pedidos_cancelados": cancelados,
        "por_dia": sorted(por_dia.values(), key=lambda x: x["data"]),
        "ultima_sincronizacao": ultima.isoformat() if ultima else None,
    }


def pedido_payload(p: ShopeePedido, custos: dict, imposto: Decimal = Decimal("0"), taxa_est: Decimal = Decimal("0")) -> dict:
    c = calcular_pedido(p, custos, imposto, taxa_est)
    return {
        "id": p.id,
        "order_sn": p.order_sn,
        "status": p.status,
        "status_label": STATUS_LABEL.get(p.status, p.status),
        "criado_em": p.criado_em_shopee.isoformat() if p.criado_em_shopee else None,
        "pago_em": p.pago_em.isoformat() if p.pago_em else None,
        "comprador": p.comprador,
        "transportadora": p.transportadora,
        "metodo_pagamento": p.metodo_pagamento,
        "total_pago_comprador": float(_dec(p.total_pago_comprador)),
        "receita": float(c["receita"]),
        "taxas": float(c["taxas"]),
        "comissao": float(_dec(p.comissao)),
        "taxa_servico": float(_dec(p.taxa_servico)),
        "taxa_transacao": float(_dec(p.taxa_transacao)),
        "taxa_afiliados": float(_dec(p.taxa_afiliados)),
        "outros": float(c["outros"]),
        "repasse": float(c["repasse"]),
        "repasse_confirmado": c["tem_repasse"],
        "custo": float(c["custo"]),
        "imposto": float(c["imposto"]),
        "lucro": float(c["lucro"]),
        "conta_no_lucro": p.status not in STATUS_IGNORADOS_LUCRO,
        "itens_sem_custo": c["itens_sem_custo"],
        "itens": c["itens"],
        "repasse_detalhe": p.repasse_detalhe or {},
        "extrato": extrato_pedido(p.repasse_detalhe or {}) if p.repasse is not None else None,
    }


def pedidos_periodo(loja: ShopeeLoja, data_inicio: date, data_fim: date, status: str = "") -> list[dict]:
    congelar_semanas_fechadas(loja)
    custos = _mapa_custos(loja)
    imposto = taxa_imposto(loja)
    taxa_est = taxa_media_shopee(loja)
    qs = _qs_periodo(loja, data_inicio, data_fim).order_by("-criado_em_shopee")
    if status:
        qs = qs.filter(status=status)
    return [pedido_payload(p, custos, imposto, taxa_est) for p in qs]


def semana_br(ref: date) -> tuple[date, date]:
    """Segunda a domingo da semana de `ref`."""
    ini = ref - timedelta(days=ref.weekday())
    return ini, ini + timedelta(days=6)


STATUS_JA_ENVIADO = {"SHIPPED", "TO_CONFIRM_RECEIVE", "COMPLETED", "TO_RETURN"}


def _qs_envio(lojas):
    """Pedidos pagos (não cancelados) com o dia em que saem: coletado → prazo da Shopee → pago."""
    from django.db.models.functions import Coalesce

    return (
        ShopeePedido.objects.filter(loja__in=lojas)
        .exclude(status__in=STATUS_IGNORADOS_LUCRO)
        .annotate(data_envio=Coalesce("coletado_em", "enviar_ate", "pago_em", "criado_em_shopee"))
    )


def dia_envio_br(p) -> date | None:
    dt = getattr(p, "data_envio", None) or p.coletado_em or p.enviar_ate or p.pago_em or p.criado_em_shopee
    return dt.astimezone(TZ_BR).date() if dt else None


def materiais_dia_envio(lojas, dia: date, janela: int = 7) -> dict:
    """Material dos pedidos pagos e confirmados que saem em `dia` + contagem dos dias vizinhos."""
    pedidos = list(
        _qs_envio(lojas).filter(data_envio__gte=inicio_dia_br(dia), data_envio__lte=fim_dia_br(dia))
    )
    out = shopee_custos.consumo_materiais(lojas, pedidos)
    out["pedidos"] = len(pedidos)
    out["ja_enviados"] = sum(1 for p in pedidos if p.status in STATUS_JA_ENVIADO or p.coletado_em)
    out["a_enviar"] = out["pedidos"] - out["ja_enviados"]

    hoje = hoje_br()
    ini, fim = min(dia, hoje) - timedelta(days=janela), max(dia, hoje) + timedelta(days=janela)
    dias: dict[date, dict] = {}
    for p in _qs_envio(lojas).filter(
        data_envio__gte=inicio_dia_br(ini), data_envio__lte=fim_dia_br(fim)
    ).only("status", "coletado_em", "enviar_ate", "pago_em", "criado_em_shopee", "itens"):
        d = dia_envio_br(p)
        x = dias.setdefault(d, {"data": d.isoformat(), "pedidos": 0, "kits": 0, "a_enviar": 0})
        x["pedidos"] += 1
        x["kits"] += sum(int(it.get("quantidade") or 0) for it in (p.itens or []))
        if not (p.status in STATUS_JA_ENVIADO or p.coletado_em):
            x["a_enviar"] += 1
    out["dias"] = [dias[d] for d in sorted(dias)]
    out["data"] = dia.isoformat()
    return out


def materiais_periodo(lojas, data_inicio: date, data_fim: date) -> dict:
    pedidos = (
        ShopeePedido.objects.filter(
            loja__in=lojas,
            criado_em_shopee__gte=inicio_dia_br(data_inicio),
            criado_em_shopee__lte=fim_dia_br(data_fim),
        )
        .exclude(status__in=STATUS_IGNORADOS_LUCRO)
    )
    out = shopee_custos.consumo_materiais(lojas, pedidos)
    out["pedidos"] = pedidos.count()
    return out


def resultado_variacoes(loja: ShopeeLoja, data_inicio: date, data_fim: date) -> dict[tuple[str, str], dict]:
    """Por variação: kits vendidos, receita, quanto voltou para a carteira (repasse) e lucro.

    O repasse de um pedido com vários itens é dividido pela participação de cada item na receita.
    Pedidos ainda sem repasse usam o % médio que a Shopee fica nesta loja.
    """
    congelar_semanas_fechadas(loja)
    custos = _mapa_custos(loja)
    imposto = taxa_imposto(loja)
    taxa_est = taxa_media_shopee(loja)
    out: dict[tuple[str, str], dict] = {}
    for p in _qs_periodo(loja, data_inicio, data_fim).exclude(status__in=STATUS_IGNORADOS_LUCRO):
        itens = p.itens or []
        rec_itens = [
            _dec(it.get("preco_unitario")) * int(it.get("quantidade") or 0) for it in itens
        ]
        total = sum(rec_itens, Decimal("0"))
        repasse_pedido = _dec(p.repasse) if p.repasse is not None else total * (1 - taxa_est)
        for it, rec in zip(itens, rec_itens):
            qtd = int(it.get("quantidade") or 0)
            if qtd <= 0:
                continue
            share = (rec / total) if total > 0 else Decimal(1) / len(itens)
            chave = (str(it.get("item_id") or ""), str(it.get("model_id") or "0"))
            r = out.setdefault(
                chave,
                {"kits": 0, "pedidos": 0, "receita": Decimal("0"), "repasse": Decimal("0"),
                 "imposto": Decimal("0"), "estimado": False, "gasto": Decimal("0"), "sem_gasto": 0,
                 "kits_salvos": 0},
            )
            r["kits"] += qtd
            r["pedidos"] += 1
            r["receita"] += rec
            r["repasse"] += repasse_pedido * share
            custo_unit, inclui_imp, salvo = _custo_item(p, it, custos)
            if custo_unit is None:
                r["sem_gasto"] += qtd
            else:
                r["gasto"] += custo_unit * qtd
                if salvo:
                    r["kits_salvos"] += qtd
            if not inclui_imp:
                r["imposto"] += rec * _imposto_pedido(p, imposto)
            if p.repasse is None:
                r["estimado"] = True
    for chave, r in out.items():
        gasto = r["gasto"] if r["sem_gasto"] == 0 else None
        r["gasto_total"] = gasto
        r["lucro"] = (r["repasse"] - r["imposto"] - gasto) if gasto is not None else None
    return out



# ---------------------------------------------------------------------------
# Extrato da Shopee: todas as taxas, uma a uma, até o valor que volta
# ---------------------------------------------------------------------------

# Regras sem nome no extrato da API (rule_id → nome), identificadas pelos valores
REGRAS_SHOPEE = {
    1000076: "Comissão Shopee",
    1000074: "Comissão Shopee (complemento)",
    1000075: "Taxa fixa por item",
    1000091: "Taxa de 5% (programa da loja — provável frete grátis)",
}

# (campo, nome) — valores positivos que SAEM do repasse
DESCONTOS = [
    ("seller_transaction_fee", "Taxa de transação"),
    ("order_ams_commission_fee", "Comissão de afiliados"),
    ("shipping_seller_protection_fee_amount", "Proteção de frete do vendedor"),
    ("delivery_seller_protection_fee_premium_amount", "Proteção de entrega"),
    ("lff_seller_protection_fee_amount", "Proteção (LFF)"),
    ("voucher_from_seller", "Cupom da sua loja"),
    ("seller_coin_cash_back", "Moedas (cashback) pagas pela loja"),
    ("campaign_fee", "Taxa de campanha"),
    ("seller_order_processing_fee", "Taxa de processamento do pedido"),
    ("ads_escrow_top_up_fee_or_technical_support_fee", "Recarga de Ads / suporte técnico"),
    ("pay_per_sale", "Pagamento por venda"),
    ("return_handling_fee", "Taxa de devolução"),
    ("reverse_shipping_fee", "Frete de devolução"),
    ("escrow_tax", "Impostos retidos"),
    ("withholding_tax", "Imposto retido na fonte"),
]
# Campos com sinal (negativo = custo para você)
COM_SINAL = [
    ("seller_return_refund", "Reembolso de devolução"),
    ("drc_adjustable_refund", "Ajuste de disputa/reembolso"),
]
# Pagos pela Shopee/comprador — não saem do seu repasse (só para saber)
INFORMATIVOS = [
    ("voucher_from_shopee", "Cupom da Shopee"),
    ("coins", "Moedas usadas pelo comprador"),
    ("shopee_shipping_rebate", "Frete pago pela Shopee"),
    ("buyer_paid_shipping_fee", "Frete pago pelo comprador"),
]


def _nome_regra(info: dict, padrao: str) -> tuple[str, str]:
    rid = info.get("rule_id")
    nome = (info.get("rule_display_name") or "").strip() or REGRAS_SHOPEE.get(rid) or f"{padrao} (regra {rid})"
    return (f"regra:{rid}:{nome}" if rid else f"nome:{nome}"), nome


def extrato_pedido(d: dict) -> dict:
    """Linhas do extrato: venda → cada taxa descontada → valor que volta (+ resíduo, se houver)."""
    venda = _dec(d.get("order_selling_price") or d.get("cost_of_goods_sold"))
    linhas: list[dict] = []

    def add(chave, nome, valor, grupo):
        valor = _dec(valor)
        if abs(valor) < Decimal("0.005"):
            return
        linhas.append({"chave": chave, "nome": nome, "valor": valor, "grupo": grupo})

    # As listas por regra vêm LÍQUIDAS: quando o comprador usa desconto Pix ou cupom da Shopee,
    # a Shopee tira esse valor de dentro das taxas. O que sai do repasse é o valor BRUTO
    # (commission_fee + service_fee); a diferença vira uma linha própria.
    bancado = Decimal("0")
    for lista_k, bruto_k, padrao, grupo in (
        ("net_commission_fee_info_list", "commission_fee", "Comissão Shopee", "comissao"),
        ("net_service_fee_info_list", "service_fee", "Taxa de serviço", "servico"),
    ):
        lista = d.get(lista_k) or []
        bruto = _dec(d.get(bruto_k))
        if lista:
            liquido = Decimal("0")
            for info in lista:
                k, n = _nome_regra(info, padrao)
                add(k, n, -_dec(info.get("fee_amount")), grupo)
                liquido += _dec(info.get("fee_amount"))
            if bruto > liquido:
                bancado += bruto - liquido
        else:
            add(bruto_k, padrao, -bruto, grupo)
    if bancado >= Decimal("0.01"):
        add(
            "pix_cupom_shopee",
            "Desconto Pix / cupom Shopee (parte das taxas)",
            -bancado,
            "servico",
        )

    for campo, nome in DESCONTOS:
        add(campo, nome, -_dec(d.get(campo)), "outras")
    for campo, nome in COM_SINAL:
        add(campo, nome, _dec(d.get(campo)), "outras")
    # Frete: só sai do repasse a parte que nem a Shopee nem o comprador cobriram
    frete_vendedor = _dec(d.get("final_shipping_fee")) + _dec(d.get("buyer_paid_shipping_fee"))
    if frete_vendedor < 0:
        add("frete_vendedor", "Frete pago por você", frete_vendedor, "outras")
    # Desconto da loja que não veio embutido no preço de venda (é descontado do repasse)
    original = _dec(d.get("original_price"))
    desc_fora = _dec(d.get("seller_discount")) - (original - venda if original > venda else Decimal("0"))
    if original and desc_fora >= Decimal("0.01"):
        add("desconto_fora", "Desconto da sua loja (abatido no repasse)", -desc_fora, "outras")

    repasse = _dec(d.get("escrow_amount_after_adjustment") or d.get("escrow_amount"))
    calculado = venda + sum((l["valor"] for l in linhas), Decimal("0"))
    residuo = repasse - calculado
    if abs(residuo) >= Decimal("0.01"):
        add("residuo", "Outros ajustes da Shopee", residuo, "outras")

    def f(x):
        return float(_dec(x).quantize(Decimal("0.01")))

    return {
        "preco_original": f(d.get("original_price") or venda),
        "desconto_loja": f(d.get("seller_discount")),
        "venda": f(venda),
        "linhas": [
            {**l, "valor": f(l["valor"]), "pct": f(l["valor"] / venda * 100) if venda else 0.0} for l in linhas
        ],
        "total_taxas": f(sum((l["valor"] for l in linhas), Decimal("0"))),
        "repasse": f(repasse),
        "repasse_pct": f(repasse / venda * 100) if venda else 0.0,
        "informativo": [
            {"nome": n, "valor": f(d.get(c))} for c, n in INFORMATIVOS if abs(_dec(d.get(c))) >= Decimal("0.005")
        ],
        "completo": bool(d.get("net_service_fee_info_list") or d.get("net_commission_fee_info_list")),
    }


def extrato_periodo(loja: ShopeeLoja, data_inicio: date, data_fim: date) -> dict:
    """Soma do extrato de todos os pedidos do período (só os que já têm repasse da Shopee)."""
    linhas: dict[str, dict] = {}
    info: dict[str, Decimal] = {}
    venda = repasse = preco_original = desconto = Decimal("0")
    n = incompletos = 0
    for p in _qs_periodo(loja, data_inicio, data_fim).exclude(status__in=STATUS_IGNORADOS_LUCRO).exclude(repasse=None):
        e = extrato_pedido(p.repasse_detalhe or {})
        n += 1
        if not e["completo"]:
            incompletos += 1
        venda += _dec(e["venda"])
        repasse += _dec(e["repasse"])
        preco_original += _dec(e["preco_original"])
        desconto += _dec(e["desconto_loja"])
        for l in e["linhas"]:
            x = linhas.setdefault(l["chave"], {"chave": l["chave"], "nome": l["nome"], "grupo": l["grupo"], "valor": Decimal("0"), "pedidos": 0})
            x["valor"] += _dec(l["valor"])
            x["pedidos"] += 1
        for i in e["informativo"]:
            info[i["nome"]] = info.get(i["nome"], Decimal("0")) + _dec(i["valor"])

    def f(x):
        return float(_dec(x).quantize(Decimal("0.01")))

    ordem = {"comissao": 0, "servico": 1, "outras": 2}
    out = sorted(linhas.values(), key=lambda x: (ordem.get(x["grupo"], 9), x["valor"]))
    return {
        "pedidos": n,
        "pedidos_sem_detalhe": incompletos,
        "preco_original": f(preco_original),
        "desconto_loja": f(desconto),
        "venda": f(venda),
        "linhas": [
            {**x, "valor": f(x["valor"]), "pct": f(x["valor"] / venda * 100) if venda else 0.0} for x in out
        ],
        "total_taxas": f(sum((x["valor"] for x in out), Decimal("0"))),
        "repasse": f(repasse),
        "repasse_pct": f(repasse / venda * 100) if venda else 0.0,
        "informativo": [{"nome": k, "valor": f(v)} for k, v in info.items()],
    }
