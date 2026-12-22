import json
from datetime import date
from decimal import Decimal

from django.contrib.auth.models import User
from django.test import TestCase
from rest_framework.test import APIRequestFactory, force_authenticate

from financeiro.models import (
    CategoriaProduto,
    Cliente,
    CompraProduto,
    Fornecedor,
    OrdemCompra,
    PecaTerceirizada,
    Produto,
    RetornoTerceirizacaoHistorico,
    Venda,
)
from financeiro.views_api import (
    CompraDetail,
    CompraListCreate,
    FornecedorDetalhe,
    TerceirizacaoDetail,
    TerceirizacaoHistorico,
    TerceirizacaoHistoricoMarcarPago,
    TerceirizacaoRetornar,
    TerceirizacaoTerceiroDetalhe,
    VendaDetail,
    VendaListCreate,
)
from rest_framework import status


class VendaDataApiTest(TestCase):
    """Garante que POST /api/vendas/ grava data_venda conforme o corpo (não só o dia atual)."""

    def setUp(self):
        self.cliente = Cliente.objects.create(nome="Cliente Teste API")
        self.produto = Produto.objects.create(nome="Produto Teste", preco_venda=10)

    def test_post_com_data_grava_dia_correto(self):
        factory = APIRequestFactory()
        body = {
            "cliente": self.cliente.id,
            "itens": [
                {
                    "produto": self.produto.id,
                    "quantidade": 1,
                    "preco_unitario": 10,
                }
            ],
            "data": "2024-07-01",
            "data_venda": "2024-07-01",
        }
        request = factory.post(
            "/api/vendas/",
            data=json.dumps(body),
            content_type="application/json",
        )
        response = VendaListCreate.as_view()(request)
        if response.status_code != 201:
            self.fail(
                f"esperado 201, veio {response.status_code}: "
                f"{getattr(response, 'data', None)!r}"
            )
        payload = response.data
        self.assertEqual(payload.get("data"), "2024-07-01")
        v = Venda.objects.get(pk=payload["id"])
        self.assertEqual(v.data_venda.date().isoformat(), "2024-07-01")

    def test_post_so_data_venda_funciona(self):
        factory = APIRequestFactory()
        body = {
            "cliente": self.cliente.id,
            "itens": [{"produto": self.produto.id, "quantidade": 1, "preco_unitario": 5}],
            "data_venda": "2019-06-20",
        }
        request = factory.post(
            "/api/vendas/",
            data=json.dumps(body),
            content_type="application/json",
        )
        response = VendaListCreate.as_view()(request)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data.get("data"), "2019-06-20")

    def test_patch_altera_somente_data_venda(self):
        factory = APIRequestFactory()
        body_create = {
            "cliente": self.cliente.id,
            "itens": [{"produto": self.produto.id, "quantidade": 1, "preco_unitario": 10}],
            "data": "2025-01-10",
        }
        r0 = VendaListCreate.as_view()(
            factory.post(
                "/api/vendas/",
                data=json.dumps(body_create),
                content_type="application/json",
            )
        )
        self.assertEqual(r0.status_code, 201)
        vid = r0.data["id"]
        v = Venda.objects.get(pk=vid)
        lanc_iso = v.data_lancamento.date().isoformat() if v.data_lancamento else ""
        body_patch = {"data": "2025-06-01"}
        r1 = VendaDetail.as_view()(
            factory.patch(
                f"/api/vendas/{vid}/",
                data=json.dumps(body_patch),
                content_type="application/json",
            ),
            pk=vid,
        )
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.data.get("data"), "2025-06-01")
        self.assertEqual(r1.data.get("data_lancamento"), lanc_iso)
        v.refresh_from_db()
        self.assertEqual(v.data_venda.date().isoformat(), "2025-06-01")
        self.assertEqual(v.data_lancamento.date().isoformat(), lanc_iso)


class CompraDataApiTest(TestCase):
    """Garante que POST /api/compras/ grava data_compra conforme o corpo."""

    def setUp(self):
        self.user = User.objects.create_user("teste_compra", password="senha_segura_123")
        self.fornecedor = Fornecedor.objects.create(nome="Fornecedor Teste Compra")
        self.produto = Produto.objects.create(
            nome="Produto Teste Compra",
            fornecedor=self.fornecedor,
            preco_custo=Decimal("5.0000"),
        )

    def test_post_com_data_grava_ordem_e_itens(self):
        factory = APIRequestFactory()
        body = {
            "fornecedor_id": self.fornecedor.id,
            "itens": [
                {
                    "tipo": "produto",
                    "produto": self.produto.id,
                    "quantidade": 2,
                    "preco_no_dia": "3.50",
                }
            ],
            "data": "2024-11-10",
            "data_compra": "2024-11-10",
        }
        request = factory.post(
            "/api/compras/",
            data=json.dumps(body),
            content_type="application/json",
        )
        response = CompraListCreate.as_view()(request)
        if response.status_code != 201:
            self.fail(
                f"esperado 201, veio {response.status_code}: "
                f"{getattr(response, 'data', None)!r}"
            )
        payload = response.data
        self.assertEqual(payload.get("data"), "2024-11-10")
        ordem = OrdemCompra.objects.get(pk=payload["id"])
        self.assertEqual(ordem.data_compra.date().isoformat(), "2024-11-10")
        item = ordem.itens_produtos.first()
        self.assertIsNotNone(item)
        self.assertEqual(item.data_compra.date().isoformat(), "2024-11-10")

    def test_patch_ordem_altera_data_compra_nos_itens(self):
        factory = APIRequestFactory()
        body_create = {
            "fornecedor_id": self.fornecedor.id,
            "itens": [
                {
                    "tipo": "produto",
                    "produto": self.produto.id,
                    "quantidade": 1,
                    "preco_no_dia": "2.00",
                }
            ],
            "data": "2025-03-01",
        }
        r0 = CompraListCreate.as_view()(
            factory.post(
                "/api/compras/",
                data=json.dumps(body_create),
                content_type="application/json",
            )
        )
        self.assertEqual(r0.status_code, 201)
        oid = r0.data["id"]
        ordem = OrdemCompra.objects.get(pk=oid)
        from zoneinfo import ZoneInfo
        from django.utils import timezone as dj_tz
        dl = ordem.data_lancamento
        if dl and dj_tz.is_naive(dl):
            dl = dl.replace(tzinfo=ZoneInfo('UTC'))
        lanc_iso = dl.astimezone(ZoneInfo('America/Sao_Paulo')).date().isoformat() if dl else ""
        req_patch = factory.patch(
            f"/api/compras/{oid}/",
            data=json.dumps({"data": "2025-04-15"}),
            content_type="application/json",
        )
        force_authenticate(req_patch, user=self.user)
        r1 = CompraDetail.as_view()(req_patch, pk=oid)
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.data.get("data"), "2025-04-15")
        dl_resp = r1.data.get("data_lancamento")
        self.assertIsNotNone(dl_resp)
        self.assertTrue(str(dl_resp).startswith(lanc_iso), msg=f"data_lancamento={dl_resp!r} deve manter o dia {lanc_iso}")
        ordem.refresh_from_db()
        self.assertEqual(ordem.data_compra.date().isoformat(), "2025-04-15")
        dl2 = ordem.data_lancamento
        if dl2 and dj_tz.is_naive(dl2):
            dl2 = dl2.replace(tzinfo=ZoneInfo('UTC'))
        self.assertEqual(
            dl2.astimezone(ZoneInfo('America/Sao_Paulo')).date().isoformat() if dl2 else "",
            lanc_iso,
        )
        it = ordem.itens_produtos.first()
        self.assertEqual(it.data_compra.date().isoformat(), "2025-04-15")

    def test_delete_ordem_cancela_logicamente(self):
        factory = APIRequestFactory()
        body_create = {
            "fornecedor_id": self.fornecedor.id,
            "itens": [
                {
                    "tipo": "produto",
                    "produto": self.produto.id,
                    "quantidade": 1,
                    "preco_no_dia": "5.00",
                }
            ],
            "data": "2025-01-01",
        }
        r0 = CompraListCreate.as_view()(
            factory.post(
                "/api/compras/",
                data=json.dumps(body_create),
                content_type="application/json",
            )
        )
        self.assertEqual(r0.status_code, 201)
        oid = r0.data["id"]
        req_del = factory.delete(
            f"/api/compras/{oid}/",
            data=json.dumps(
                {
                    "motivo": "Cancelamento de teste",
                    "observacao": "Cancelamento de teste",
                    "password": "senha_segura_123",
                }
            ),
            content_type="application/json",
        )
        force_authenticate(req_del, user=self.user)
        r1 = CompraDetail.as_view()(req_del, pk=oid)
        self.assertEqual(r1.status_code, status.HTTP_204_NO_CONTENT)
        ordem = OrdemCompra.objects.get(pk=oid)
        self.assertTrue(ordem.cancelada)
        self.assertTrue(ordem.itens_produtos.exists())
        r2 = CompraDetail.as_view()(factory.get(f"/api/compras/{oid}/"), pk=oid)
        self.assertEqual(r2.status_code, 200)
        self.assertTrue(r2.data.get("cancelada"))

    def test_put_item_atualiza_saldo_fornecedor(self):
        """Alterar preço da linha reflete no saldo_devedor do fornecedor (API detalhe)."""
        factory = APIRequestFactory()
        body_create = {
            "fornecedor_id": self.fornecedor.id,
            "itens": [
                {
                    "tipo": "produto",
                    "produto": self.produto.id,
                    "quantidade": 2,
                    "preco_no_dia": "10.00",
                }
            ],
            "data": "2025-05-01",
        }
        r0 = CompraListCreate.as_view()(
            factory.post(
                "/api/compras/",
                data=json.dumps(body_create),
                content_type="application/json",
            )
        )
        self.assertEqual(r0.status_code, 201)
        item_id = r0.data["itens"][0]["id"]
        self.assertEqual(float(self.fornecedor.saldo_devedor), 20.0)

        req_put = factory.put(
            f"/api/compras/{item_id}/",
            data=json.dumps(
                {
                    "preco_no_dia": "15.00",
                    "tipo": "produto",
                }
            ),
            content_type="application/json",
        )
        force_authenticate(req_put, user=self.user)
        r1 = CompraDetail.as_view()(req_put, pk=item_id)
        self.assertEqual(r1.status_code, 200)
        self.fornecedor.refresh_from_db()
        self.assertEqual(float(self.fornecedor.saldo_devedor), 30.0)

        req_fd = factory.get(f"/api/fornecedores/{self.fornecedor.id}/")
        force_authenticate(req_fd, user=self.user)
        rfd = FornecedorDetalhe.as_view()(req_fd, pk=self.fornecedor.id)
        self.assertEqual(rfd.status_code, 200)
        self.assertEqual(float(rfd.data["saldo_devedor"]), 30.0)


class TerceirizacaoHistoricoResumoTest(TestCase):
    """O limite da lista não pode reduzir o total a pagar."""

    def test_resumo_soma_todos_os_retornos_mesmo_com_limite(self):
        terceiro = Fornecedor.objects.create(nome="Terceiro Teste", eh_terceiro=True)
        RetornoTerceirizacaoHistorico.objects.bulk_create([
            RetornoTerceirizacaoHistorico(
                terceiro=terceiro,
                terceiro_nome=terceiro.nome,
                produto_nome="Peça Teste",
                quantidade=100,
                valor_mao_obra=Decimal("0.04"),
                data_retorno=date(2026, 11, 24),
            )
            for _ in range(5)
        ])
        request = APIRequestFactory().get(
            "/api/terceirizacao/historico/",
            {"limit": 2, "data_inicio": "2026-11-23", "data_fim": "2026-11-29"},
        )
        force_authenticate(request, user=User.objects.create_superuser("chefe_resumo"))
        response = TerceirizacaoHistorico.as_view()(request)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data["itens"]), 2)
        resumo = response.data["resumo"]
        self.assertEqual(resumo["total_registros"], 5)
        self.assertEqual(resumo["quantidade"], 500)
        self.assertEqual(resumo["valor_mao_obra_total"], 20.0)
        self.assertEqual(resumo["por_terceiro"][0]["valor_mao_obra_total"], 20.0)


class TerceirizacaoFluxosTest(TestCase):
    """Troca de produto, retorno e pagamento na aba Terceirização."""

    def setUp(self):
        self.factory = APIRequestFactory()
        self.user = User.objects.create_superuser("chefe_terc")
        self.cat_mdf = CategoriaProduto.objects.create(nome="MDF", tipo=CategoriaProduto.TIPO_PRODUTO)
        self.prod_45 = Produto.objects.create(nome="MDF 45x10", categoria=self.cat_mdf, preco_venda=10)
        self.prod_40 = Produto.objects.create(nome="MDF 40x10", categoria=self.cat_mdf, preco_venda=10)
        self.fornecedor = Fornecedor.objects.create(nome="Fornecedor Compra")
        self.terceiro = Fornecedor.objects.create(nome="Terceiro A", eh_terceiro=True)
        self.ordem = OrdemCompra.objects.create(
            fornecedor=self.fornecedor,
            numero_venda_fornecedor="ROM-1",
        )
        self.item = CompraProduto.objects.create(
            produto=self.prod_45,
            fornecedor=self.fornecedor,
            quantidade=10,
            preco_no_dia=Decimal("5"),
            ordem=self.ordem,
        )
        self.peca = PecaTerceirizada.objects.create(
            compra_produto=self.item,
            terceiro=self.terceiro,
            quantidade=10,
            quantidade_retornada=0,
            valor_mao_obra=Decimal("1.00"),
            status=PecaTerceirizada.STATUS_NO_TERCEIRO,
        )

    def _auth(self, request):
        force_authenticate(request, user=self.user)
        return request

    def test_trocar_produto_atualiza_payload_e_categoria(self):
        req = self._auth(
            self.factory.patch(
                f"/api/terceirizacao/{self.peca.id}/",
                data=json.dumps({"produto_id": self.prod_40.id}),
                content_type="application/json",
            )
        )
        res = TerceirizacaoDetail.as_view()(req, pk=self.peca.id)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["produto_id"], self.prod_40.id)
        self.assertEqual(res.data["produto_nome"], "MDF 40x10")
        self.assertTrue(res.data["produto_alterado"])
        self.assertEqual(res.data["produto_original_id"], self.prod_45.id)
        self.assertEqual(res.data["categoria_nome"], "MDF")

        det_req = self._auth(self.factory.get(f"/api/terceirizacao/terceiro/{self.terceiro.id}/"))
        det = TerceirizacaoTerceiroDetalhe.as_view()(det_req, terceiro_id=self.terceiro.id)
        self.assertEqual(det.status_code, 200)
        pecas = det.data["romaneios_abertos"][0]["pecas"]
        self.assertEqual(pecas[0]["produto_nome"], "MDF 40x10")
        self.assertEqual(pecas[0]["categoria_nome"], "MDF")

        # Restaurar para o da compra limpa o override
        req2 = self._auth(
            self.factory.patch(
                f"/api/terceirizacao/{self.peca.id}/",
                data=json.dumps({"produto_id": None}),
                content_type="application/json",
            )
        )
        res2 = TerceirizacaoDetail.as_view()(req2, pk=self.peca.id)
        self.assertEqual(res2.status_code, 200)
        self.assertFalse(res2.data["produto_alterado"])
        self.assertEqual(res2.data["produto_nome"], "MDF 45x10")

    def test_retorno_ignora_compra_cancelada_no_fifo(self):
        ordem_canc = OrdemCompra.objects.create(
            fornecedor=self.fornecedor,
            numero_venda_fornecedor="ROM-CANC",
            cancelada=True,
        )
        item_canc = CompraProduto.objects.create(
            produto=self.prod_45,
            fornecedor=self.fornecedor,
            quantidade=8,
            preco_no_dia=Decimal("5"),
            ordem=ordem_canc,
        )
        PecaTerceirizada.objects.create(
            compra_produto=item_canc,
            terceiro=self.terceiro,
            quantidade=8,
            quantidade_retornada=0,
            valor_mao_obra=Decimal("1.00"),
            status=PecaTerceirizada.STATUS_NO_TERCEIRO,
        )

        # Excede o romaneio ativo: sem a peça cancelada, só há 10 disponíveis
        req = self._auth(
            self.factory.post(
                "/api/terceirizacao/retornar/",
                data=json.dumps({"peca_id": self.peca.id, "quantidade": 12}),
                content_type="application/json",
            )
        )
        res = TerceirizacaoRetornar.as_view()(req)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["aplicado"], 10)
        self.assertEqual(res.data["excedente"], 2)
        self.assertEqual(res.data["disponivel_total_produto"], 10)

        self.peca.refresh_from_db()
        self.assertEqual(self.peca.quantidade_retornada, 10)

    def test_historico_card_aberto_ignora_filtro_pago(self):
        RetornoTerceirizacaoHistorico.objects.create(
            terceiro=self.terceiro,
            terceiro_nome=self.terceiro.nome,
            compra_id=self.ordem.id,
            produto_nome="MDF 45x10",
            quantidade=4,
            valor_mao_obra=Decimal("1.00"),
            data_retorno=date(2026, 12, 1),
            pago=False,
        )
        RetornoTerceirizacaoHistorico.objects.create(
            terceiro=self.terceiro,
            terceiro_nome=self.terceiro.nome,
            compra_id=self.ordem.id,
            produto_nome="MDF 45x10",
            quantidade=3,
            valor_mao_obra=Decimal("1.00"),
            data_retorno=date(2026, 12, 1),
            pago=True,
        )
        req = self._auth(
            self.factory.get(
                "/api/terceirizacao/historico/",
                {
                    "pago": "pago",
                    "data_inicio": "2026-12-01",
                    "data_fim": "2026-12-03",
                    "limit": 50,
                },
            )
        )
        res = TerceirizacaoHistorico.as_view()(req)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.data["itens"]), 1)
        self.assertTrue(res.data["itens"][0]["pago"])
        # Card "Em aberto" continua mostrando o que falta pagar no período
        self.assertEqual(res.data["resumo"]["valor_em_aberto"], 4.0)
        self.assertEqual(res.data["resumo"]["quantidade_em_aberto"], 4)
        self.assertEqual(res.data["resumo"]["valor_pago"], 3.0)

    def test_pagar_romaneio_exige_terceiro(self):
        RetornoTerceirizacaoHistorico.objects.create(
            terceiro=self.terceiro,
            terceiro_nome=self.terceiro.nome,
            compra_id=self.ordem.id,
            produto_nome="MDF 45x10",
            quantidade=2,
            valor_mao_obra=Decimal("1.00"),
            data_retorno=date(2026, 12, 1),
            pago=False,
        )
        req_sem = self._auth(
            self.factory.post(
                "/api/terceirizacao/historico/marcar-pago/",
                data=json.dumps({"compra_id": self.ordem.id, "pago": True}),
                content_type="application/json",
            )
        )
        res_sem = TerceirizacaoHistoricoMarcarPago.as_view()(req_sem)
        self.assertEqual(res_sem.status_code, 400)

        req_ok = self._auth(
            self.factory.post(
                "/api/terceirizacao/historico/marcar-pago/",
                data=json.dumps(
                    {
                        "compra_id": self.ordem.id,
                        "terceiro_id": self.terceiro.id,
                        "pago": True,
                    }
                ),
                content_type="application/json",
            )
        )
        res_ok = TerceirizacaoHistoricoMarcarPago.as_view()(req_ok)
        self.assertEqual(res_ok.status_code, 200)
        self.assertEqual(res_ok.data["afetados"], 1)


class ShopeeSyncTests(TestCase):
    """Sincronização Shopee com a API simulada (sem rede)."""

    def setUp(self):
        from datetime import timedelta
        from django.utils import timezone as djtz
        from financeiro.models import ShopeeLoja

        self.loja = ShopeeLoja.objects.create(
            nome="Loja Teste",
            partner_id="123",
            partner_key="chave",
            redirect_url="https://x/cb/",
            shop_id="999",
            access_token="tok",
            refresh_token="ref",
            token_expires_at=djtz.now() + timedelta(hours=3),
            conectado=True,
        )
        self.produto = Produto.objects.create(nome="Vaso", preco_custo=Decimal("10"))

    def _fake(self, chamadas):
        import time as _t
        from financeiro import shopee_client as sc

        agora = int(_t.time()) - 60

        def fake_shop_request(**kw):
            chamadas.append(kw["path"])
            path = kw["path"]
            if path == sc.PATH_ORDER_LIST:
                return {"response": {"more": False, "order_list": [{"order_sn": "A1"}, {"order_sn": "B2"}]}}
            if path == sc.PATH_ORDER_DETAIL:
                return {
                    "response": {
                        "order_list": [
                            {
                                "order_sn": "A1",
                                "order_status": "COMPLETED",
                                "create_time": agora,
                                "total_amount": 110,
                                "item_list": [
                                    {
                                        "item_id": 1,
                                        "model_id": 2,
                                        "item_name": "Vaso",
                                        "model_name": "Azul",
                                        "model_quantity_purchased": 2,
                                        "model_discounted_price": 50,
                                    }
                                ],
                            },
                            {
                                "order_sn": "B2",
                                "order_status": "CANCELLED",
                                "create_time": agora,
                                "item_list": [],
                            },
                        ]
                    }
                }
            if path == sc.PATH_ESCROW_DETAIL_BATCH:
                return {
                    "response": [
                        {
                            "escrow_detail": {
                                "order_sn": "A1",
                                "order_income": {
                                    "escrow_amount": 70,
                                    "commission_fee": 20,
                                    "service_fee": 5,
                                    "seller_transaction_fee": 0,
                                },
                            }
                        }
                    ]
                }
            if path == sc.PATH_ADS_DAILY:
                from financeiro.shopee_sync import hoje_br

                return {"response": [{"date": hoje_br().strftime("%d-%m-%Y"), "expense": 12, "broad_gmv": 120, "impression": 1000, "clicks": 50}]}
            raise AssertionError(path)

        return fake_shop_request

    def test_sincroniza_e_calcula_lucro(self):
        from unittest import mock
        from financeiro import shopee_sync
        from financeiro.models import ShopeePedido, ShopeeVinculoProduto

        chamadas = []
        with mock.patch("financeiro.shopee_client.shop_request", side_effect=self._fake(chamadas)):
            hoje = shopee_sync.hoje_br()
            res = shopee_sync.sincronizar_pedidos(self.loja, hoje, hoje)
        self.assertEqual(res["pedidos_encontrados"], 2)
        self.assertEqual(res["repasses"], 1)
        self.assertEqual(ShopeePedido.objects.count(), 2)

        v = ShopeeVinculoProduto.objects.get(item_id="1", model_id="2")
        v.produto = self.produto
        v.save()

        r = shopee_sync.resumo_lucro(self.loja, hoje, hoje)
        self.assertEqual(r["pedidos"], 1)
        self.assertEqual(r["pedidos_cancelados"], 1)
        self.assertAlmostEqual(r["receita_bruta"], 100.0)
        self.assertAlmostEqual(r["comissao_shopee"], 25.0)
        self.assertAlmostEqual(r["taxas_logistica"], 5.0)  # 100 - 25 - 70
        self.assertAlmostEqual(r["repasse"], 70.0)
        self.assertAlmostEqual(r["custo_produtos"], 20.0)
        self.assertAlmostEqual(r["lucro_antes_ads"], 50.0)
        self.assertAlmostEqual(r["ads"], 12.0)
        self.assertAlmostEqual(r["lucro_liquido"], 38.0)  # 70 - 20 - 12 de Ads

    def test_renova_token_expirado(self):
        from datetime import timedelta
        from unittest import mock
        from django.utils import timezone as djtz
        from financeiro import shopee_sync

        self.loja.token_expires_at = djtz.now() - timedelta(minutes=1)
        self.loja.save()
        novo = {"access_token": "novo", "refresh_token": "ref2", "expire_in": 14400}
        with mock.patch("financeiro.shopee_client.refresh_access_token", return_value=novo) as m:
            shopee_sync.garantir_token(self.loja)
        m.assert_called_once()
        self.loja.refresh_from_db()
        self.assertEqual(self.loja.access_token, "novo")
        self.assertEqual(self.loja.refresh_token, "ref2")

    def test_endpoints_resumo_pedidos_vinculos(self):
        from unittest import mock
        from financeiro import views_api
        from financeiro.models import ShopeeVinculoProduto

        chefe = User.objects.create_superuser("chefe_shopee")
        factory = APIRequestFactory()

        def chamar(view, method, url, data=None, **kw):
            req = getattr(factory, method)(url, data, format="json") if data is not None else getattr(factory, method)(url)
            force_authenticate(req, user=chefe)
            return view.as_view()(req, **kw)

        chamadas = []
        with mock.patch("financeiro.shopee_client.shop_request", side_effect=self._fake(chamadas)):
            r = chamar(views_api.ShopeeSincronizar, "post", "/x/", {"periodo": "dia"}, pk=self.loja.pk)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["pedidos_encontrados"], 2)

        r = chamar(views_api.ShopeeVinculosList, "get", "/x/", pk=self.loja.pk)
        self.assertEqual(len(r.data), 1)
        vid = r.data[0]["id"]
        r = chamar(views_api.ShopeeVinculoDetail, "patch", "/x/", {"produto_id": self.produto.pk, "quantidade_por_venda": "2"}, pk=vid)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(ShopeeVinculoProduto.objects.get(pk=vid).produto_id, self.produto.pk)

        r = chamar(views_api.ShopeeResumoLucro, "get", f"/x/?periodo=dia&loja_id={self.loja.pk}")
        self.assertEqual(r.data["fonte"], "api")
        self.assertAlmostEqual(r.data["custo_produtos"], 40.0)  # 2 vendidos × 2 por venda × R$10
        self.assertAlmostEqual(r.data["lucro_liquido"], 18.0)  # 70 - 40 - 12 Ads

        r = chamar(views_api.ShopeePedidosList, "get", "/x/?periodo=7dias", pk=self.loja.pk)
        self.assertEqual(len(r.data), 2)


class ShopeeCustosMateriaisTests(TestCase):
    """Custo por variação, importação da precificação, imposto e consumo de material."""

    def setUp(self):
        from django.utils import timezone as djtz
        from financeiro.models import PrecificacaoShopee, ShopeeLoja, ShopeePedido, ShopeeVinculoProduto

        from financeiro.shopee_custos import _CACHE_PLANILHA

        _CACHE_PLANILHA.clear()
        self.loja = ShopeeLoja.objects.create(nome="L", partner_id="1", partner_key="k", redirect_url="https://x/", shop_id="9")
        self.ripado = Produto.objects.create(nome="RIPADO FREIJO LOURO 40X10", preco_custo=Decimal("0.59"))
        self.v200 = ShopeeVinculoProduto.objects.create(
            loja=self.loja, item_id="1", model_id="2", item_nome="Kit Ripado", model_nome="Freijó Louro,200 Peças", sku="RIP40X10-LOURO-200UNI"
        )
        self.usuario = User.objects.create_user("dono_prec")
        self.prec = PrecificacaoShopee.objects.create(
            usuario=self.usuario,
            nome="SM",
            nf_percent="70",
            imposto_percent="10",
            linhas=[
                {"descricao": "Ripado 40x10", "unidade": "200", "vlrUnitario": "0,60", "embalagem": "1,50", "etiqueta": "0,05", "fita": "", "mo": "", "nfe": "0,10", "outros": "", "vlrVendaBruto": "259,40"},
            ],
        )
        self.pedido = ShopeePedido.objects.create(
            loja=self.loja,
            order_sn="X1",
            status="READY_TO_SHIP",
            criado_em_shopee=djtz.now(),
            receita_produtos=Decimal("300"),
            repasse=Decimal("200"),
            itens=[{"item_id": "1", "model_id": "2", "item_nome": "Kit Ripado", "model_nome": "Freijó Louro,200 Peças", "sku": "RIP40X10-LOURO-200UNI", "quantidade": 3}],
        )

    def test_custo_do_material_vem_da_precificacao(self):
        from financeiro import shopee_custos, shopee_sync

        self.loja.precificacao_id = self.prec.id
        self.loja.save()
        ini, fim = shopee_sync.semana_br(shopee_sync.hoje_br())
        m = shopee_sync.materiais_periodo([self.loja], ini, fim)["materiais"][0]
        self.assertAlmostEqual(m["custo_total"], 360.0)  # 600 peças × 0,60 da planilha (cadastro: 0,59)
        shopee_custos.aplicar_material_grupo([self.loja], "Ripado 40x10|LOURO", self.ripado)
        v = shopee_custos.qs_vinculos([self.loja]).get(pk=self.v200.pk)
        self.assertEqual(shopee_custos.custo_materiais(v), Decimal("120.00"))  # 200 × 0,60

    def test_escolher_linha_da_precificacao(self):
        from financeiro import shopee_custos

        out = shopee_custos.linhas_precificacao(self.prec, self.v200)
        self.assertEqual(out["sugerida"], {"indice": 0, "exata": True})
        # gasto total = peças 120 + insumos 1,65 + imposto da planilha (259,40 × 70% × 10% = 18,16)
        self.assertEqual(out["linhas"][0]["imposto"], 18.16)
        self.assertEqual(out["linhas"][0]["custo"], 139.81)
        custo = shopee_custos.aplicar_linha_precificacao(self.v200, self.prec, 0)
        self.v200.save()
        self.assertEqual(custo, Decimal("139.81"))
        self.assertEqual(self.v200.custo_origem, "precificacao")
        self.assertEqual(self.v200.custo_referencia, "SM: Ripado 40x10 × 200")
        with self.assertRaises(ValueError):
            shopee_custos.aplicar_linha_precificacao(self.v200, self.prec, 5)

    # ---- gasto ligado à precificação ------------------------------------------------

    def _linha(self, desc, un, vlr, venda="259,40", emb="1,50"):
        return {"descricao": desc, "unidade": str(un), "vlrUnitario": vlr, "embalagem": emb, "etiqueta": "0,05",
                "fita": "", "mo": "", "nfe": "0,10", "outros": "", "vlrVendaBruto": venda}

    def _custo(self, v):
        from financeiro import shopee_custos

        v = shopee_custos.qs_vinculos([v.loja]).get(pk=v.pk)
        return shopee_custos.custo_vinculo(v)[0]

    def test_mudar_precificacao_muda_o_gasto(self):
        from financeiro import shopee_custos, shopee_sync

        shopee_custos.aplicar_linha_precificacao(self.v200, self.prec, 0)
        self.v200.save()
        self.assertEqual(self._custo(self.v200), Decimal("139.81"))
        # a peça subiu de 0,60 para 0,70 na precificação → gasto sobe 200 × 0,10 sem mexer na Shopee
        self.prec.linhas = [self._linha("Ripado 40x10", 200, "0,70")]
        self.prec.save()
        self.assertEqual(self._custo(self.v200), Decimal("159.81"))
        hoje = shopee_sync.hoje_br()
        r = shopee_sync.resumo_lucro(self.loja, hoje, hoje)
        self.assertAlmostEqual(r["custo_produtos"], 479.43)  # 3 kits × 159,81
        self.assertAlmostEqual(r["imposto"], 0.0)  # já está no gasto da planilha

    def test_linha_mudou_de_lugar_continua_ligada(self):
        shopee_custos = __import__("financeiro.shopee_custos", fromlist=["x"])
        shopee_custos.aplicar_linha_precificacao(self.v200, self.prec, 0)
        self.v200.save()
        # inseriram linhas antes: o índice mudou, mas a ligação é por descrição + tamanho
        self.prec.linhas = [self._linha("Almofada", 1, "2,70", venda="20"), self._linha("Ripado 40x10", 50, "0,60"),
                            self._linha("Ripado 40x10", 200, "0,60")]
        self.prec.save()
        self.assertEqual(self._custo(self.v200), Decimal("139.81"))

    def test_linha_apagada_usa_ultimo_gasto_e_avisa(self):
        from financeiro import shopee_custos

        shopee_custos.aplicar_linha_precificacao(self.v200, self.prec, 0)
        self.v200.save()
        self.prec.linhas = [self._linha("Ripado 45x11", 200, "0,90")]
        self.prec.save()
        v = shopee_custos.qs_vinculos([self.loja]).get(pk=self.v200.pk)
        self.assertEqual(shopee_custos.custo_vinculo(v)[0], Decimal("139.81"))  # cópia de segurança
        lig = shopee_custos.vinculo_payload(v)["precificacao_ligada"]
        self.assertFalse(lig["encontrada"])
        self.assertEqual(lig["descricao"], "Ripado 40x10")

    def test_cada_loja_com_a_sua_precificacao(self):
        from financeiro.models import PrecificacaoShopee, ShopeeLoja, ShopeeVinculoProduto
        from financeiro import shopee_custos

        outra = ShopeeLoja.objects.create(nome="ML", partner_id="1", partner_key="k", redirect_url="https://x/", shop_id="11")
        v_outra = ShopeeVinculoProduto.objects.create(
            loja=outra, item_id="1", model_id="2", item_nome="Kit Ripado", model_nome="Freijó Louro,200 Peças",
            sku="RIP40X10-LOURO-200UNI",
        )
        prec_ml = PrecificacaoShopee.objects.create(
            usuario=self.usuario, nome="ML", nf_percent="100", imposto_percent="5",
            linhas=[self._linha("Ripado 40x10", 200, "0,55", venda="239,99")],
        )
        shopee_custos.importar_precificacao(self.loja, self.prec, somente_sem_custo=False)
        shopee_custos.importar_precificacao(outra, prec_ml, somente_sem_custo=False)
        self.assertEqual(self._custo(self.v200), Decimal("139.81"))
        self.assertEqual(self._custo(v_outra), Decimal("123.65"))  # 110 + 1,65 + 239,99 × 5% (12,00)
        # mudar a planilha de uma loja não mexe na outra
        prec_ml.linhas = [self._linha("Ripado 40x10", 200, "0,50", venda="239,99")]
        prec_ml.save()
        self.assertEqual(self._custo(self.v200), Decimal("139.81"))
        self.assertEqual(self._custo(v_outra), Decimal("113.65"))

    def test_trocar_para_precificacao_nova_mantem_o_item_escolhido(self):
        from financeiro.models import PrecificacaoShopee
        from financeiro import shopee_custos

        self.prec.linhas = [self._linha("Ripado 40x10", 200, "0,60"), self._linha("Ripado 40x11", 50, "0,80")]
        self.prec.save()
        # escolhido à mão um item diferente do que o SKU sugeriria
        shopee_custos.aplicar_linha_precificacao(self.v200, self.prec, 1)
        self.v200.save()
        nova = PrecificacaoShopee.objects.create(
            usuario=self.usuario, nome="SM 21/12", nf_percent="70", imposto_percent="10",
            linhas=[self._linha("Ripado 40x10", 200, "0,65"), self._linha("Ripado 40x11", 50, "0,90")],
        )
        previa = shopee_custos.previa_importacao(self.loja, nova)
        self.assertTrue(previa[0]["ja_ligada"])
        res = shopee_custos.importar_precificacao(self.loja, nova, somente_sem_custo=False)
        self.assertEqual(res["atualizados"], 1)
        self.v200.refresh_from_db()
        self.assertEqual(self.v200.precificacao_id, nova.id)
        self.assertEqual((self.v200.precificacao_descricao, self.v200.precificacao_unidade), ("Ripado 40x11", 50))
        self.assertEqual(self._custo(self.v200), Decimal("64.81"))  # 50 × 0,90 + 1,65 + 18,16
        self.loja.refresh_from_db()
        self.assertEqual(self.loja.precificacao_id, nova.id)

    def test_tamanho_sem_linha_exata_usa_o_mais_proximo(self):
        from financeiro import shopee_custos

        self.prec.linhas = [self._linha("Ripado 40x10", 175, "0,60")]
        self.prec.save()
        shopee_custos.importar_precificacao(self.loja, self.prec, somente_sem_custo=False)
        v = shopee_custos.qs_vinculos([self.loja]).get(pk=self.v200.pk)
        self.assertEqual(v.precificacao_unidade, 200)
        # 200 peças × 0,60 + 1,65 + imposto proporcional (18,16 × 200/175 = 20,75)
        self.assertEqual(shopee_custos.custo_vinculo(v)[0], Decimal("142.40"))
        self.assertFalse(shopee_custos.vinculo_payload(v)["precificacao_ligada"]["exata"])

    def test_api_ligar_e_trocar_precificacao(self):
        from financeiro import views_api
        from financeiro.models import PrecificacaoShopee

        chefe = User.objects.create_superuser("chefe_prec")
        factory = APIRequestFactory()

        def chamar(view, method, data=None, **kw):
            req = getattr(factory, method)("/x/", data, format="json") if data is not None else getattr(factory, method)("/x/")
            force_authenticate(req, user=chefe)
            return view.as_view()(req, **kw)

        r = chamar(views_api.ShopeeVinculoDetail, "patch",
                   {"precificacao_linha": {"precificacao_id": self.prec.id, "indice": 0}}, pk=self.v200.pk)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["custo"], 139.81)
        self.assertEqual(r.data["precificacao_ligada"]["nome"], "SM")
        self.assertTrue(r.data["precificacao_ligada"]["encontrada"])
        # indice inválido
        r = chamar(views_api.ShopeeVinculoDetail, "patch",
                   {"precificacao_linha": {"precificacao_id": self.prec.id, "indice": 9}}, pk=self.v200.pk)
        self.assertEqual(r.status_code, 400)

        nova = PrecificacaoShopee.objects.create(usuario=self.usuario, nome="SM 21/12", nf_percent="70", imposto_percent="10",
                                                 linhas=[self._linha("Ripado 40x10", 200, "0,62")])
        r = chamar(views_api.ShopeeCustosImportar, "get", None, pk=self.loja.pk)  # loja ainda sem planilha
        self.assertEqual(r.status_code, 400)
        req = factory.get("/x/", {"precificacao_id": nova.id})
        force_authenticate(req, user=chefe)
        r = views_api.ShopeeCustosImportar.as_view()(req, pk=self.loja.pk)
        self.assertEqual(r.data["linhas"][0]["custo_novo"], 143.81)
        r = chamar(views_api.ShopeeCustosImportar, "post", {"precificacao_id": nova.id}, pk=self.loja.pk)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["atualizados"], 1)
        r = chamar(views_api.ShopeeVinculosList, "get", None, pk=self.loja.pk)
        v = next(x for x in r.data if x["id"] == self.v200.pk)
        self.assertEqual(v["custo"], 143.81)
        self.assertEqual(v["precificacao_ligada"]["nome"], "SM 21/12")

    # ---- semana passada × esta semana ----------------------------------------------

    def _semanas(self):
        """Cria um pedido da semana passada (3 kits) e usa o self.pedido (3 kits) como desta semana."""
        from datetime import timedelta
        from financeiro.models import ShopeePedido
        from financeiro import shopee_sync

        ini, fim = shopee_sync.semana_br(shopee_sync.hoje_br())
        ini_p, fim_p = ini - timedelta(days=7), ini - timedelta(days=1)
        ShopeePedido.objects.create(
            loja=self.loja, order_sn="PASSADA", status="COMPLETED",
            criado_em_shopee=shopee_sync.inicio_dia_br(ini_p) + timedelta(days=2, hours=10),
            receita_produtos=Decimal("300"), repasse=Decimal("200"), itens=self.pedido.itens,
        )
        return (ini_p, fim_p), (ini, fim)

    def _gasto(self, periodo):
        from financeiro import shopee_sync

        return shopee_sync.resultado_variacoes(self.loja, *periodo)[("1", "2")]["gasto_total"]

    def test_mudar_precificacao_nao_muda_semana_passada(self):
        from financeiro import shopee_custos

        passada, atual = self._semanas()
        shopee_custos.aplicar_linha_precificacao(self.v200, self.prec, 0)
        self.v200.save()
        # ninguém abriu a tela antes da mudança: salvar a planilha já guarda o gasto da semana passada
        self.prec.linhas = [self._linha("Ripado 40x10", 200, "0,70")]
        self.prec.save()
        self.assertEqual(self._gasto(passada), Decimal("139.81") * 3)  # gasto antigo
        self.assertEqual(self._gasto(atual), Decimal("159.81") * 3)  # gasto novo
        r = __import__("financeiro.shopee_sync", fromlist=["x"]).resultado_variacoes(self.loja, *passada)[("1", "2")]
        self.assertEqual(r["kits_salvos"], 3)

    def test_trocar_planilha_da_loja_nao_muda_semana_passada(self):
        from financeiro.models import PrecificacaoShopee
        from financeiro import shopee_custos

        passada, atual = self._semanas()
        shopee_custos.importar_precificacao(self.loja, self.prec, somente_sem_custo=False)
        nova = PrecificacaoShopee.objects.create(usuario=self.usuario, nome="SM 21/12", nf_percent="70",
                                                 imposto_percent="10", linhas=[self._linha("Ripado 40x10", 200, "0,50")])
        shopee_custos.importar_precificacao(self.loja, nova, somente_sem_custo=False)
        self.assertEqual(self._gasto(passada), Decimal("139.81") * 3)
        self.assertEqual(self._gasto(atual), Decimal("119.81") * 3)

    def test_gasto_digitado_no_lapis_nao_muda_semana_passada(self):
        from financeiro import views_api

        passada, atual = self._semanas()
        chefe = User.objects.create_superuser("chefe_sem")
        factory = APIRequestFactory()

        def patch(valor):
            req = factory.patch("/x/", {"custo_unitario": valor}, format="json")
            force_authenticate(req, user=chefe)
            return views_api.ShopeeVinculoDetail.as_view()(req, pk=self.v200.pk)

        self.assertEqual(patch("100").status_code, 200)
        self.assertEqual(patch("150").status_code, 200)
        self.assertEqual(self._gasto(passada), Decimal("300"))
        self.assertEqual(self._gasto(atual), Decimal("450"))

    def test_gasto_definido_depois_vale_para_semana_passada_sem_gasto(self):
        from financeiro.models import ShopeePedido
        from financeiro import shopee_custos, shopee_sync

        passada, _atual = self._semanas()
        self.assertIsNone(self._gasto(passada))  # ainda sem gasto: nada fica salvo
        self.assertFalse(ShopeePedido.objects.get(order_sn="PASSADA").custos_congelados_ok)
        shopee_custos.aplicar_linha_precificacao(self.v200, self.prec, 0)
        self.v200.save()
        self.assertEqual(self._gasto(passada), Decimal("139.81") * 3)
        shopee_sync.congelar_semanas_fechadas(self.loja)
        self.assertTrue(ShopeePedido.objects.get(order_sn="PASSADA").custos_congelados_ok)

    def test_imposto_mudado_nao_muda_semana_passada(self):
        from financeiro import shopee_sync

        passada, atual = self._semanas()
        self.v200.custo_unitario, self.v200.custo_origem = Decimal("100"), "manual"
        self.v200.save()
        self.loja.nf_percent, self.loja.imposto_percent = Decimal("50"), Decimal("10")
        self.loja.save()
        self.assertAlmostEqual(shopee_sync.resumo_lucro(self.loja, *passada)["imposto"], 15.0)
        self.loja.nf_percent = Decimal("0")
        self.loja.save()
        self.assertAlmostEqual(shopee_sync.resumo_lucro(self.loja, *passada)["imposto"], 15.0)  # salvo
        self.assertAlmostEqual(shopee_sync.resumo_lucro(self.loja, *atual)["imposto"], 0.0)

    def test_semana_que_fecha_guarda_o_gasto(self):
        from datetime import timedelta
        from unittest import mock
        from financeiro import shopee_custos, shopee_sync

        _passada, atual = self._semanas()
        shopee_custos.aplicar_linha_precificacao(self.v200, self.prec, 0)
        self.v200.save()
        self.assertEqual(self._gasto(atual), Decimal("139.81") * 3)  # semana aberta: acompanha a planilha
        # vira a semana: abrir a tela salva o gasto da semana que fechou
        with mock.patch.object(shopee_sync, "hoje_br", return_value=atual[0] + timedelta(days=7)):
            shopee_sync.resultado_variacoes(self.loja, *atual)
            self.prec.linhas = [self._linha("Ripado 40x10", 200, "0,90")]
            self.prec.save()
            self.assertEqual(self._gasto(atual), Decimal("139.81") * 3)

    def test_refazer_periodo_com_gastos_de_hoje(self):
        from financeiro import shopee_custos, views_api

        passada, _atual = self._semanas()
        shopee_custos.aplicar_linha_precificacao(self.v200, self.prec, 0)
        self.v200.save()
        self.prec.linhas = [self._linha("Ripado 40x10", 200, "0,70")]
        self.prec.save()
        self.assertEqual(self._gasto(passada), Decimal("139.81") * 3)
        chefe = User.objects.create_superuser("chefe_refaz")
        req = APIRequestFactory().post("/x/", {"periodo": "semana_passada"}, format="json")
        force_authenticate(req, user=chefe)
        r = views_api.ShopeeCustosRefazer.as_view()(req, pk=self.loja.pk)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["pedidos"], 1)
        self.assertEqual(self._gasto(passada), Decimal("159.81") * 3)  # agora com o gasto de hoje

    def test_imposto_de_cada_loja_no_resumo(self):
        from financeiro.models import ShopeeLoja, ShopeePedido
        from financeiro import shopee_sync
        from django.utils import timezone as djtz

        outra = ShopeeLoja.objects.create(
            nome="Outra", partner_id="1", partner_key="k", redirect_url="https://x/", shop_id="10",
            nf_percent=Decimal("100"), imposto_percent=Decimal("5"),
        )
        ShopeePedido.objects.create(loja=outra, order_sn="Y1", status="READY_TO_SHIP", criado_em_shopee=djtz.now(),
                                    receita_produtos=Decimal("100"), repasse=Decimal("80"), itens=[])
        self.loja.nf_percent, self.loja.imposto_percent = Decimal("50"), Decimal("10")
        self.loja.save()
        hoje = shopee_sync.hoje_br()
        self.assertAlmostEqual(shopee_sync.resumo_lucro(self.loja, hoje, hoje)["imposto"], 15.0)  # 300 × 50% × 10%
        self.assertAlmostEqual(shopee_sync.resumo_lucro(outra, hoje, hoje)["imposto"], 5.0)  # 100 × 100% × 5%

    def test_extrato_taxas_pedido_real(self):
        from financeiro.shopee_sync import extrato_pedido

        d = {
            "escrow_amount": 141.21, "original_price": 376.41, "seller_discount": 153.69,
            "order_selling_price": 222.72, "commission_fee": 28.06, "service_fee": 41.82,
            "net_commission_fee_info_list": [{"fee_amount": 28.06, "rule_display_name": "", "rule_id": 1000076}],
            "net_service_fee_info_list": [
                {"fee_amount": 1.56, "rule_display_name": "Taxa de Serviço Afiliados do Vendedor", "rule_id": 0},
                {"fee_amount": 3.12, "rule_display_name": "", "rule_id": 1000074},
                {"fee_amount": 26, "rule_display_name": "", "rule_id": 1000075},
                {"fee_amount": 11.14, "rule_display_name": "", "rule_id": 1000091},
            ],
            "order_ams_commission_fee": 11.14, "shipping_seller_protection_fee_amount": 0.49,
            "actual_shipping_fee": 18.11, "shopee_shipping_rebate": 18.11,
        }
        e = extrato_pedido(d)
        nomes = {l["nome"]: l["valor"] for l in e["linhas"]}
        self.assertEqual(nomes["Taxa de 5% (programa da loja — provável frete grátis)"], -11.14)
        self.assertEqual(nomes["Taxa fixa por item"], -26.0)
        self.assertEqual(nomes["Comissão de afiliados"], -11.14)
        self.assertEqual(nomes["Proteção de frete do vendedor"], -0.49)
        self.assertNotIn("Outros ajustes da Shopee", nomes)  # bate centavo a centavo
        self.assertEqual(e["total_taxas"], -81.51)
        self.assertEqual(e["repasse"], 141.21)
        self.assertEqual([i["nome"] for i in e["informativo"]], ["Frete pago pela Shopee"])

    def test_le_sku(self):
        from financeiro.shopee_custos import ler_variacao

        v = ler_variacao("RIP40X10-LOURO-200UNI")
        self.assertEqual((v.familia, v.cor, v.quantidade), ("Ripado 40x10", "LOURO", 200))
        v = ler_variacao("RIP40X10-ESCURO")  # sem quantidade: não confundir com 40x10
        self.assertEqual(v.quantidade, 0)
        v = ler_variacao("", "CASTANHO,KIT COM 100", "Kit Placas Ripados")
        self.assertEqual((v.familia, v.cor, v.quantidade), ("Ripado 45x11", "CASTANHO", 100))
        v = ler_variacao("PERFIL-FREIJO-6UNI")
        self.assertEqual((v.familia, v.quantidade), ("Perfil Acabamento 90x2,5", 6))

    def test_importa_precificacao_e_imposto(self):
        from financeiro import shopee_custos, shopee_sync

        res = shopee_custos.importar_precificacao(self.loja, self.prec, somente_sem_custo=False)
        self.assertEqual(res["atualizados"], 1)
        self.v200.refresh_from_db()
        self.assertEqual(self.v200.custo_unitario, Decimal("139.81"))  # 0,60×200 + insumos 1,65 + imposto 18,16
        self.loja.refresh_from_db()
        hoje = shopee_sync.hoje_br()
        r = shopee_sync.resumo_lucro(self.loja, hoje, hoje)
        self.assertAlmostEqual(r["custo_produtos"], 419.43)  # 3 kits
        self.assertAlmostEqual(r["imposto"], 0.0)  # já está no gasto da precificação: não desconta de novo
        self.assertAlmostEqual(r["lucro_liquido"], 200 - 419.43)
        # gasto digitado à mão: aí sim desconta o imposto da loja
        self.v200.custo_origem = "manual"
        self.v200.save()
        self.assertAlmostEqual(shopee_sync.resumo_lucro(self.loja, hoje, hoje)["imposto"], 21.0)

    def test_materiais_por_dia_de_envio(self):
        from datetime import timedelta
        from financeiro import shopee_sync

        hoje = shopee_sync.hoje_br()
        amanha = hoje + timedelta(days=1)
        self.pedido.enviar_ate = shopee_sync.inicio_dia_br(amanha) + timedelta(hours=12)
        self.pedido.save()
        out = shopee_sync.materiais_dia_envio([self.loja], amanha)
        self.assertEqual(out["pedidos"], 1)
        self.assertEqual(out["a_enviar"], 1)
        self.assertAlmostEqual(out["materiais"][0]["quantidade"], 600.0)  # 3 kits × 200
        self.assertEqual(out["dias"], [{"data": amanha.isoformat(), "pedidos": 1, "kits": 3, "a_enviar": 1}])
        # no dia de hoje não sai nada
        self.assertEqual(shopee_sync.materiais_dia_envio([self.loja], hoje)["pedidos"], 0)
        # cancelado não entra
        self.pedido.status = "CANCELLED"
        self.pedido.save()
        self.assertEqual(shopee_sync.materiais_dia_envio([self.loja], amanha)["pedidos"], 0)

    def test_consumo_material_automatico_sem_configurar(self):
        from financeiro import shopee_sync

        ini, fim = shopee_sync.semana_br(shopee_sync.hoje_br())
        out = shopee_sync.materiais_periodo([self.loja], ini, fim)
        m = out["materiais"][0]
        self.assertTrue(m["automatico"])
        self.assertEqual(m["material_nome"], "RIPADO FREIJO LOURO 40X10")
        self.assertAlmostEqual(m["quantidade"], 600.0)  # lido do SKU: 3 kits × 200
        self.assertEqual(out["pecas_total"], 600.0)

    def test_consumo_material_semana(self):
        from financeiro import shopee_custos, shopee_sync

        n = shopee_custos.aplicar_material_grupo([self.loja], "Ripado 40x10|LOURO", self.ripado)
        self.assertEqual(n, 1)
        ini, fim = shopee_sync.semana_br(shopee_sync.hoje_br())
        out = shopee_sync.materiais_periodo([self.loja], ini, fim)
        self.assertEqual(len(out["materiais"]), 1)
        m = out["materiais"][0]
        self.assertEqual(m["material_nome"], "RIPADO FREIJO LOURO 40X10")
        self.assertAlmostEqual(m["quantidade"], 600.0)  # 3 kits × 200
        self.assertAlmostEqual(m["custo_total"], 354.0)
        self.assertEqual(out["sem_composicao"], [])

        # custo pelos materiais
        self.v200.custo_origem = "composicao"
        self.v200.save()
        custo, origem = shopee_custos.custo_vinculo(shopee_custos.qs_vinculos([self.loja]).get(pk=self.v200.pk))
        self.assertEqual((custo, origem), (Decimal("118.000"), "composicao"))

    def test_resultado_por_variacao_com_gasto_total(self):
        from financeiro import shopee_sync

        # gasto total digitado: R$ 100 por kit
        self.v200.custo_unitario = Decimal("100")
        self.v200.custo_origem = "manual"
        self.v200.save()
        hoje = shopee_sync.hoje_br()
        res = shopee_sync.resultado_variacoes(self.loja, hoje, hoje)
        r = res[("1", "2")]
        self.assertEqual(r["kits"], 3)
        self.assertEqual(r["repasse"], Decimal("200"))  # voltou para a carteira
        self.assertEqual(r["gasto_total"], Decimal("300"))  # 3 × 100
        self.assertEqual(r["lucro"], Decimal("-100"))  # 200 − 300
