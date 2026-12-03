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
